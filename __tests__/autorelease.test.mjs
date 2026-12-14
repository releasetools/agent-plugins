import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  NOT_RELEASABLE,
  ciState,
} from "../plugins/autorelease/bin/autorelease.mjs";

const helper = fileURLToPath(
  new URL("../plugins/autorelease/bin/autorelease.mjs", import.meta.url),
);

// The helper runs as a child with its own HOME, so the toolfile it reads is
// the test's and never the user's own ~/.toolfile.
function run(cwd, { home = scratch(), bin = null } = {}) {
  const result = spawnSync(process.execPath, [helper, "check"], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: home,
      PATH: bin
        ? `${bin}${path.delimiter}${process.env.PATH}`
        : process.env.PATH,
    },
  });
  return {
    code: result.status,
    errors: result.stderr,
    decision: result.stdout ? JSON.parse(result.stdout) : null,
  };
}

let dirs = [];
function scratch() {
  const dir = mkdtempSync(path.join(tmpdir(), "autorelease-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const ok = { status: "completed", conclusion: "success" };

describe("the toolfile setting", () => {
  it("stops unless enabled = true", () => {
    const dir = scratch();
    expect(run(dir).decision).toEqual({
      releasable: false,
      reasons: ["the toolfile does not set [autorelease] enabled = true"],
    });
    writeFileSync(
      path.join(dir, ".toolfile"),
      "[autorelease]\nenabled = false\n",
    );
    expect(run(dir).code).toBe(NOT_RELEASABLE);
  });

  it("refuses a value that is not a boolean", () => {
    const dir = scratch();
    writeFileSync(
      path.join(dir, ".toolfile"),
      '[autorelease]\nenabled = "yes"\n',
    );
    const { code, errors } = run(dir);
    expect(code).toBe(1);
    expect(errors).toContain("must be true or false");
  });
});

describe("ciState", () => {
  it("passes only when every run finished well", () => {
    expect(ciState([])).toBe("none");
    expect(ciState([ok, { status: "completed", conclusion: "skipped" }])).toBe(
      "passed",
    );
    expect(ciState([ok, { status: "in_progress", conclusion: null }])).toBe(
      "pending",
    );
    expect(ciState([ok, { status: "completed", conclusion: "failure" }])).toBe(
      "failed",
    );
  });
});

describe("check", () => {
  let checkout;
  let bin;

  // A remote and a clone of it, released at v0.2.0, with a stand-in gh that
  // names the repository and reports the given check runs.
  function repository(subjects, runs = [ok]) {
    const origin = scratch();
    checkout = scratch();
    const git = (cwd, ...args) =>
      execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    git(origin, "init", "-q", "--bare", "-b", "main");
    git(checkout, "clone", "-q", origin, ".");
    git(checkout, "config", "user.email", "t@example.com");
    git(checkout, "config", "user.name", "t");
    git(checkout, "config", "commit.gpgsign", "false");
    git(checkout, "config", "tag.gpgsign", "false");
    git(checkout, "commit", "-q", "--allow-empty", "-m", "feat: first");
    git(checkout, "tag", "v0.2.0");
    for (const subject of subjects) {
      git(checkout, "commit", "-q", "--allow-empty", "-m", subject);
    }
    git(checkout, "push", "-q", "--tags", "origin", "main");
    git(checkout, "remote", "set-head", "origin", "main");
    writeFileSync(
      path.join(checkout, ".toolfile"),
      "[autorelease]\nenabled = true\n",
    );

    bin = scratch();
    const gh = path.join(bin, "gh");
    writeFileSync(
      gh,
      `#!${process.execPath}\nconst out = process.argv[2] === "repo" ? "octo/app" : JSON.stringify([{ check_runs: ${JSON.stringify(runs)} }]);\nprocess.stdout.write(out);\n`,
    );
    chmodSync(gh, 0o755);
  }

  const decide = () => run(checkout, { bin });

  it("proposes the next version when a change calls for one", () => {
    repository(["chore: tidy", "fix: a bug", "feat: a thing"]);
    const { code, errors, decision } = decide();
    expect(errors).toBe("");
    expect(code).toBe(0);
    expect(decision).toMatchObject({
      releasable: true,
      repository: "octo/app",
      previous: "v0.2.0",
      part: "minor",
      version: "0.3.0",
      ci: "passed",
    });
    expect(decision.commits.map((commit) => commit.subject)).toEqual([
      "chore: tidy",
      "fix: a bug",
      "feat: a thing",
    ]);
  });

  it("stops before anything else without the toolfile setting", () => {
    repository(["feat: a thing"]);
    rmSync(path.join(checkout, ".toolfile"));
    const { code, decision } = decide();
    expect(code).toBe(NOT_RELEASABLE);
    expect(decision).toEqual({
      releasable: false,
      reasons: ["the toolfile does not set [autorelease] enabled = true"],
    });
  });

  it("says why when nothing calls for a release, or CI failed", () => {
    repository(
      ["chore: tidy", "docs: words"],
      [{ status: "completed", conclusion: "failure", name: "tests" }],
    );
    const { code, decision } = decide();
    expect(code).toBe(NOT_RELEASABLE);
    expect(decision.reasons).toEqual([
      "no change since v0.2.0 calls for a release",
      `CI failed on ${decision.head.slice(0, 12)}`,
    ]);
    expect(decision.failing).toEqual(["tests"]);
  });
});
