#!/usr/bin/env node
// Lists the open Renovate and Dependabot pull requests, and the open Dependabot
// alerts, across the GitHub owners named in the user's settings, and rules on
// which pull requests are safe to merge without a person. It reads and never
// writes: the skill merges, so every merge is a command the user's permission
// rules see.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const BOTS = ["app/renovate", "app/dependabot"];

// Files a dependency update may touch and still be merged unread.
const MANIFESTS = new Set([
  ".mise.toml",
  ".pre-commit-config.yaml",
  ".terraform.lock.hcl",
  ".tool-versions",
  "Cargo.lock",
  "Cargo.toml",
  "Dockerfile",
  "Gemfile",
  "Gemfile.lock",
  "Pipfile",
  "Pipfile.lock",
  "action.yaml",
  "action.yml",
  "bun.lock",
  "composer.json",
  "composer.lock",
  "go.mod",
  "go.sum",
  "mise.toml",
  "npm-shrinkwrap.json",
  "package-lock.json",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "poetry.lock",
  "pyproject.toml",
  "uv.lock",
  "yarn.lock",
]);

const MERGEABLE = new Set(["CLEAN", "HAS_HOOKS"]);

export class UpkeepError extends Error {}

/**
 * The owners to sweep, joined from upkeep.json in each agent's directory.
 * Agents guard writes there, and no repository can widen what is merged.
 */
export function owners(home = os.homedir()) {
  const files = [
    path.join(home, ".claude", "upkeep.json"),
    path.join(
      process.env.CODEX_HOME || path.join(home, ".codex"),
      "upkeep.json",
    ),
  ];
  const found = [];
  for (const file of files) {
    let value;
    try {
      value = JSON.parse(fs.readFileSync(file, "utf8"))?.owners;
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw new UpkeepError(`cannot read ${file}: ${error.message}`);
    }
    if (
      !Array.isArray(value) ||
      !value.every((owner) => typeof owner === "string" && owner !== "")
    ) {
      throw new UpkeepError(
        `owners in ${file} must be a list of GitHub owners`,
      );
    }
    found.push(...value);
  }
  if (found.length === 0) {
    throw new UpkeepError(
      `set owners in ${files[0]} or ${files[1]} to the GitHub owners to sweep, such as {"owners": ["octo-org"]}`,
    );
  }
  return [...new Set(found)];
}

/**
 * The paths that are not a manifest, a lockfile or a workflow. Go's vendor/
 * counts when go.sum changes with it, since `go mod vendor` writes it from
 * the modules go.sum pins.
 */
export function beyondManifests(paths) {
  const vendored = paths.some((file) => path.posix.basename(file) === "go.sum");
  return paths.filter(
    (file) =>
      !MANIFESTS.has(path.posix.basename(file)) &&
      !/(^|\/)requirements[^/]*\.txt$/u.test(file) &&
      !/^\.github\/workflows\/[^/]+\.ya?ml$/u.test(file) &&
      !(vendored && /(^|\/)vendor\//u.test(file)),
  );
}

const VERSION = /^[\^~<>=]*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+][\w.]+)?$/u;

function parts(token) {
  const match = VERSION.exec(token);
  return match ? match.slice(1, 4).map((part) => Number(part ?? 0)) : null;
}

function partBetween(from, to) {
  if (from[0] !== to[0] || (from[0] === 0 && from[1] !== to[1])) {
    return "major";
  }
  return from[1] !== to[1] ? "minor" : "patch";
}

/**
 * The largest semver part an update moves: Renovate's `a → b` table rows, or
 * Dependabot's `from a to b`. Null when no pair reads as two versions, such
 * as a digest update, which then goes to a person.
 */
export function updatePart(title, body) {
  const rank = { patch: 1, minor: 2, major: 3 };
  let largest = null;
  const pairs = [
    ...`${body}`.matchAll(/`([^`\s]+)`\s*(?:→|->)\s*`([^`\s]+)`/gu),
    ...`${title}\n${body.split("\n", 1)[0]}`.matchAll(
      /\bfrom\s+(\S+)\s+to\s+(\S+?)\.?(?=\s|$)/giu,
    ),
  ];
  for (const [, before, after] of pairs) {
    const from = parts(before);
    const to = parts(after);
    if (!from || !to) {
      continue;
    }
    const part = partBetween(from, to);
    if (largest === null || rank[part] > rank[largest]) {
      largest = part;
    }
  }
  return largest;
}

/** passed, failed, pending, or none, from GitHub's statusCheckRollup. */
export function ciState(rollup) {
  if (rollup.length === 0) {
    return "none";
  }
  let state = "passed";
  for (const check of rollup) {
    const finished = check.status ? check.status === "COMPLETED" : true;
    const outcome = check.conclusion ?? check.state;
    if (!finished || ["PENDING", "EXPECTED"].includes(outcome)) {
      state = "pending";
    } else if (!["SUCCESS", "SKIPPED", "NEUTRAL"].includes(outcome)) {
      return "failed";
    }
  }
  return state;
}

/** Whether a pull request can merge with nobody reading it, and why not. */
export function verdict(pr) {
  const reasons = [];
  const part = updatePart(pr.title, pr.body ?? "");
  const ci = ciState(pr.statusCheckRollup ?? []);
  const files = (pr.files ?? []).map((file) => file.path);
  if (pr.isDraft) {
    reasons.push("draft");
  }
  if (part === null) {
    reasons.push("no version change reads from the title or body");
  } else if (part === "major") {
    reasons.push("major update");
  }
  if (/🚦 \*\*Automerge\*\*: Disabled/u.test(pr.body ?? "")) {
    reasons.push("the repository's Renovate config leaves it to a person");
  }
  if (pr.changedFiles !== undefined && files.length < pr.changedFiles) {
    // GitHub lists at most 100 files; the rest cannot be checked.
    reasons.push(`lists ${files.length} of ${pr.changedFiles} changed files`);
  }
  const beyond = beyondManifests(files);
  if (beyond.length > 0) {
    const shown = beyond.slice(0, 3).join(", ");
    const more = beyond.length > 3 ? ` and ${beyond.length - 3} more` : "";
    reasons.push(`touches more than manifests: ${shown}${more}`);
  }
  if (ci !== "passed") {
    reasons.push(`CI ${ci}`);
  }
  if (!MERGEABLE.has(pr.mergeStateStatus)) {
    reasons.push(`merge state ${pr.mergeStateStatus}`);
  }
  return {
    verdict: reasons.length === 0 ? "merge" : "review",
    reasons,
    part,
    ci,
  };
}

function gh(...args) {
  const run = spawnSync("gh", args, {
    encoding: "utf8",
    env: process.env,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (run.error) {
    throw new UpkeepError(`gh could not run: ${run.error.message}`);
  }
  if (run.status !== 0) {
    return { ok: false, error: run.stderr.trim().split("\n", 1)[0] };
  }
  return { ok: true, value: JSON.parse(run.stdout || "null") };
}

function required(result, what) {
  if (!result.ok) {
    throw new UpkeepError(`${what}: ${result.error}`);
  }
  return result.value;
}

const PR_FIELDS =
  "headRefOid,mergeStateStatus,isDraft,files,changedFiles,statusCheckRollup,body,title";

/** The sweep: every open bot pull request with a verdict, and open alerts. */
export function sweep(names) {
  const pulls = [];
  for (const author of BOTS) {
    const found = required(
      gh(
        "search",
        "prs",
        ...names.flatMap((owner) => ["--owner", owner]),
        "--state",
        "open",
        "--archived=false",
        "--author",
        author,
        "--limit",
        "1000",
        "--json",
        "number,repository,url",
      ),
      `searching ${author} pull requests`,
    );
    for (const hit of found) {
      const repository = hit.repository.nameWithOwner;
      const pr = required(
        gh(
          "pr",
          "view",
          String(hit.number),
          "--repo",
          repository,
          "--json",
          PR_FIELDS,
        ),
        `reading ${repository}#${hit.number}`,
      );
      pulls.push({
        repository,
        number: hit.number,
        url: hit.url,
        author,
        title: pr.title,
        head: pr.headRefOid,
        ...verdict(pr),
      });
    }
  }

  const alerts = [];
  const unread = [];
  for (const owner of names) {
    const repositories = required(
      gh(
        "repo",
        "list",
        owner,
        "--no-archived",
        "--source",
        "--limit",
        "1000",
        "--json",
        "nameWithOwner",
      ),
      `listing ${owner}'s repositories`,
    );
    for (const { nameWithOwner } of repositories) {
      const result = gh(
        "api",
        "--paginate",
        "--slurp",
        `repos/${nameWithOwner}/dependabot/alerts?state=open&per_page=100`,
      );
      if (!result.ok) {
        // Alerts switched off, or no right to read them: say so, never guess.
        unread.push({ repository: nameWithOwner, error: result.error });
        continue;
      }
      for (const alert of result.value.flat()) {
        const name = alert.dependency.package.name;
        alerts.push({
          repository: nameWithOwner,
          number: alert.number,
          package: name,
          manifest: alert.dependency.manifest_path,
          severity: alert.security_advisory.severity,
          advisory: alert.security_advisory.ghsa_id,
          patched:
            alert.security_vulnerability.first_patched_version?.identifier ??
            null,
          pullRequest:
            pulls.find(
              (pr) =>
                pr.repository === nameWithOwner && pr.title.includes(name),
            )?.url ?? null,
        });
      }
    }
  }
  return { owners: names, pullRequests: pulls, alerts, alertsUnread: unread };
}

export function main(
  argv,
  {
    stdout = process.stdout,
    stderr = process.stderr,
    home = os.homedir(),
  } = {},
) {
  if (argv.length !== 1 || argv[0] !== "sweep") {
    stderr.write("usage: upkeep.mjs sweep\n");
    return 2;
  }
  try {
    stdout.write(`${JSON.stringify(sweep(owners(home)), null, 2)}\n`);
    return 0;
  } catch (error) {
    if (error instanceof UpkeepError || error instanceof SyntaxError) {
      stderr.write(`upkeep: ${error.message}\n`);
      return 1;
    }
    throw error;
  }
}

// Run directly, rather than imported by a test.
if (
  process.argv[1] &&
  import.meta.url.endsWith(path.basename(process.argv[1]))
) {
  process.exit(main(process.argv.slice(2)));
}
