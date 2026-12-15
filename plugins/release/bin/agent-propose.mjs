#!/usr/bin/env node
// Decides whether a checkout can be released without a person choosing to:
// first whether its toolfile allows it, then whether the release branch holds
// changes that call for a release, at the version they imply, with CI green.
// It changes nothing. The skill asks the user, and a yes goes to the release
// plugin.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import {
  commitsInRange,
  increment,
  previousRelease,
  requiredPart,
} from "./agent-notes.mjs";

const { load } = createRequire(import.meta.url)("./toolfile.cjs");

export const NOT_RELEASABLE = 3;

export class AutoreleaseError extends Error {}

// agent-notes refuses with a HelperError it does not export.
const refusal = (error) =>
  error instanceof AutoreleaseError ||
  error?.constructor?.name === "HelperError";

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: process.env,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    throw new AutoreleaseError(
      `${command} could not run: ${result.error.message}`,
    );
  }
  if (result.status !== 0) {
    throw new AutoreleaseError(
      `${command} ${args.join(" ")}: ${result.stderr.trim().split("\n", 1)[0]}`,
    );
  }
  return result.stdout.trim();
}

/**
 * Whether `[autorelease] enabled` is true for this directory. Unset means no.
 * Anything but a boolean is refused, so a typo cannot read as a choice.
 */
export function allowed(dir) {
  let value;
  try {
    value = load(dir).autorelease?.enabled;
  } catch (error) {
    throw new AutoreleaseError(error.message);
  }
  if (value !== undefined && typeof value !== "boolean") {
    throw new AutoreleaseError(
      `[autorelease] enabled must be true or false, not ${JSON.stringify(value)}`,
    );
  }
  return value === true;
}

/** passed, failed, pending, or none, from GitHub's check runs for a commit. */
export function ciState(runs) {
  if (runs.length === 0) {
    return "none";
  }
  let state = "passed";
  for (const check of runs) {
    if (check.status !== "completed") {
      state = "pending";
    } else if (!["success", "skipped", "neutral"].includes(check.conclusion)) {
      return "failed";
    }
  }
  return state;
}

/** The whole decision, for the checkout at `dir`. */
export function check(dir) {
  if (!allowed(dir)) {
    return {
      releasable: false,
      reasons: ["the toolfile does not set [autorelease] enabled = true"],
    };
  }

  const reasons = [];
  const branch = run(
    "git",
    ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
    dir,
  ).replace(/^origin\//u, "");
  run("git", ["fetch", "--quiet", "--tags", "origin", branch], dir);
  const head = run("git", ["rev-parse", "HEAD"], dir);
  const tip = run("git", ["rev-parse", `refs/remotes/origin/${branch}`], dir);
  if (head !== tip) {
    reasons.push(
      `this checkout is at ${head.slice(0, 12)}, not origin/${branch} at ${tip.slice(0, 12)}`,
    );
  }

  let previous;
  try {
    previous = previousRelease(dir);
  } catch (error) {
    if (refusal(error)) {
      return { releasable: false, reasons: [error.message] };
    }
    throw error;
  }
  if (previous === null) {
    return {
      releasable: false,
      reasons: [
        "no release tag yet: the first release needs a person to choose it",
      ],
    };
  }

  const commits = commitsInRange(dir, `${previous.base}..HEAD`).filter(
    (commit) => !commit.merge,
  );
  const part = requiredPart(commits);
  const current = previous.tag.match(/\d+\.\d+\.\d+\S*$/u)?.[0] ?? null;
  if (part === null) {
    reasons.push(`no change since ${previous.tag} calls for a release`);
  } else if (part === "major" && !current?.startsWith("0.")) {
    reasons.push("a breaking change: the major version is a person's call");
  }
  const version =
    part === null || current === null ? null : increment(current, part);

  const repository = run(
    "gh",
    ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"],
    dir,
  );
  const runs = JSON.parse(
    run(
      "gh",
      [
        "api",
        "--paginate",
        "--slurp",
        `repos/${repository}/commits/${head}/check-runs?per_page=100`,
      ],
      dir,
    ),
  ).flatMap((page) => page.check_runs);
  const ci = ciState(runs);
  if (ci !== "passed") {
    reasons.push(`CI ${ci} on ${head.slice(0, 12)}`);
  }

  return {
    releasable: reasons.length === 0,
    reasons,
    repository,
    branch,
    head,
    previous: previous.tag,
    part,
    version,
    ci,
    failing: runs
      .filter(
        (check) =>
          check.status === "completed" &&
          !["success", "skipped", "neutral"].includes(check.conclusion),
      )
      .map((check) => check.name),
    commits: commits.map(({ sha, subject }) => ({ sha, subject })),
  };
}

export function main(
  argv,
  {
    stdout = process.stdout,
    stderr = process.stderr,
    cwd = process.cwd(),
  } = {},
) {
  if (argv[0] !== "check" || argv.length > 2) {
    stderr.write("usage: autorelease.mjs check [<dir>]\n");
    return 2;
  }
  try {
    const decision = check(path.resolve(cwd, argv[1] ?? "."));
    stdout.write(`${JSON.stringify(decision, null, 2)}\n`);
    return decision.releasable ? 0 : NOT_RELEASABLE;
  } catch (error) {
    if (refusal(error)) {
      stderr.write(`autorelease: ${error.message}\n`);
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
