#!/usr/bin/env node
// Lists the open Renovate and Dependabot pull requests, and the open Dependabot
// alerts, across the GitHub owners named in the user's settings, and says what
// each pull request needs before it can merge. It reads and never writes: the
// skill fixes and merges, so every change is a command the user's permission
// rules see.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const BOTS = ["app/renovate", "app/dependabot"];

// Files a dependency update is expected to touch.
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

// The merge states that a rule in verdict() covers, or that need no rule.
const KNOWN_STATES = new Set([
  "BEHIND",
  "CLEAN",
  "DIRTY",
  "HAS_HOOKS",
  "UNKNOWN",
  "UNSTABLE",
]);

const RELEASE_AGE = "renovate/stability-days";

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
 * Each version pair: Renovate's `a → b` table rows, or Dependabot's `from a to
 * b` in the title, the first line, and a line for each update in a group.
 */
function versionPairs(title, body) {
  const lines = body.split("\n");
  const rows = lines.filter((line) => line.startsWith("|"));
  const updates = lines.filter((line) => line.startsWith("Updates `"));
  return [
    ...rows.join("\n").matchAll(/`([^`\n]+)`\s*(?:→|->)\s*`([^`\n]+)`/gu),
    ...[title, lines[0], ...updates]
      .join("\n")
      .matchAll(/\bfrom\s+(\S+)\s+to\s+(\S+?)\.?(?=\s|$)/giu),
  ].map(([, before, after]) => [before, after]);
}

/**
 * The largest semver part an update moves. Null when no pair reads as two
 * versions, such as a digest update.
 */
export function updatePart(title, body) {
  const rank = { patch: 1, minor: 2, major: 3 };
  let largest = null;
  for (const [before, after] of versionPairs(title, body)) {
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

const finished = (check) => !check.status || check.status === "COMPLETED";

/** passed, failed, cancelled or pending, for one check. */
function outcome(check) {
  const result = check.conclusion ?? check.state;
  if (!finished(check) || ["PENDING", "EXPECTED"].includes(result)) {
    return "pending";
  }
  if (result === "CANCELLED") {
    return "cancelled";
  }
  return ["SUCCESS", "SKIPPED", "NEUTRAL"].includes(result)
    ? "passed"
    : "failed";
}

/** The newest run of each check. GitHub also lists the runs it replaced. */
function newest(rollup) {
  // A queued run has no start time yet, and is newer than any finished one.
  const started = (check) => (finished(check) ? (check.startedAt ?? "") : "~");
  const runs = new Map();
  for (const check of rollup) {
    const key = `${check.workflowName ?? ""}/${check.name ?? check.context}`;
    if (!runs.has(key) || started(check) >= started(runs.get(key))) {
      runs.set(key, check);
    }
  }
  return [...runs.values()];
}

const isRenovates = (check) => `${check.context}`.startsWith("renovate/");

/** passed, failed, cancelled, pending, or none, from statusCheckRollup. */
export function ciState(rollup) {
  const states = newest(rollup)
    // Renovate's own checks say nothing about the code unless they fail.
    .filter((check) => !isRenovates(check) || outcome(check) === "failed")
    .map(outcome);
  return (
    ["failed", "pending", "cancelled", "passed"].find((state) =>
      states.includes(state),
    ) ?? "none"
  );
}

/**
 * What a pull request needs before it merges:
 *
 * - merge: nothing but a read of its diff;
 * - fix: work an agent can try;
 * - wait: a result that is on its way;
 * - ask: an answer from the user;
 * - blocked: something neither can change.
 */
export function verdict(pr, { preventMajor = false } = {}) {
  const part = updatePart(pr.title, pr.body ?? "");
  const checks = newest(pr.statusCheckRollup ?? []);
  const ci = ciState(checks);
  const state = pr.mergeStateStatus;
  const aging = checks.some(
    (check) => check.context === RELEASE_AGE && outcome(check) === "pending",
  );
  // The first rule that applies sets the status, and each one adds its reason.
  const held = [
    [aging, "blocked", "minimum release age not met"],
    [pr.isDraft, "ask", "draft"],
    [preventMajor && part === "major", "ask", "major update"],
    [preventMajor && part === null, "ask", "may be major: no version reads"],
    [state === "DIRTY", "fix", "conflicts with its base branch"],
    [state === "BEHIND", "fix", "behind its base branch"],
    [ci === "failed" || ci === "cancelled", "fix", `CI ${ci}`],
    [ci === "pending", "wait", "CI pending"],
    [state === "UNKNOWN", "wait", "GitHub is still working out if it merges"],
    [ci === "none", "ask", "CI none"],
    [!KNOWN_STATES.has(state), "ask", `merge state ${state}`],
  ].filter(([applies]) => applies);

  const files = (pr.files ?? []).map((file) => file.path);
  const outside = beyondManifests(files);
  if (pr.changedFiles > files.length) {
    // GitHub lists at most 100 files.
    outside.push(`${pr.changedFiles - files.length} files GitHub did not list`);
  }
  return {
    status: held[0]?.[1] ?? "merge",
    reasons: held.map(([, , reason]) => reason),
    part,
    versions: [
      ...new Set(
        versionPairs(pr.title, pr.body ?? "").map((pair) => pair.join(" → ")),
      ),
    ],
    ci,
    checks: checks
      .filter((check) => outcome(check) !== "passed")
      .map((check) => ({
        name: check.name ?? check.context,
        state: outcome(check),
        url: check.detailsUrl ?? check.targetUrl ?? null,
      })),
    outside,
  };
}

/** Whether a title names this package: `vite`, and not `vite-plugin`. */
export function namesPackage(title, name) {
  return title.split(/[\s,`]+/u).includes(name);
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

/** The sweep: every open bot pull request with its status, and open alerts. */
export function sweep(names, options) {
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
        ...verdict(pr, options),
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
          url: alert.html_url,
          package: name,
          ecosystem: alert.dependency.package.ecosystem,
          manifest: alert.dependency.manifest_path,
          relationship: alert.dependency.relationship,
          scope: alert.dependency.scope,
          severity: alert.security_advisory.severity,
          advisory: alert.security_advisory.ghsa_id,
          vulnerable: alert.security_vulnerability.vulnerable_version_range,
          patched:
            alert.security_vulnerability.first_patched_version?.identifier ??
            null,
          pullRequest:
            pulls.find(
              (pr) =>
                pr.repository === nameWithOwner && namesPackage(pr.title, name),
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
  const [command, ...flags] = argv;
  const preventMajor = flags.length > 0;
  if (
    command !== "sweep" ||
    flags.some((flag) => flag !== "--prevent-major-upgrades")
  ) {
    stderr.write("usage: upkeep.mjs sweep [--prevent-major-upgrades]\n");
    return 2;
  }
  try {
    const found = sweep(owners(home), { preventMajor });
    stdout.write(`${JSON.stringify(found, null, 2)}\n`);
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
