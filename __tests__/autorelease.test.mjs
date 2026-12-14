import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  NOT_RELEASABLE,
  allowed,
  ciState,
  main,
} from "../plugins/autorelease/bin/autorelease.mjs";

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

describe("allowed", () => {
  it("is true only for enabled = true", () => {
    const dir = scratch();
    expect(allowed(dir)).toBe(false);
    writeFileSync(
      path.join(dir, ".toolfile"),
      "[autorelease]\nenabled = false\n",
    );
    expect(allowed(dir)).toBe(false);
    writeFileSync(
      path.join(dir, ".toolfile"),
      "[autorelease]\nenabled = true\n",
    );
    expect(allowed(dir)).toBe(true);
  });

  it("refuses a value that is not a boolean", () => {
    const dir = scratch();
    writeFileSync(
      path.join(dir, ".toolfile"),
      '[autorelease]\nenabled = "yes"\n',
    );
    expect(() => allowed(dir)).toThrow("must be true or false");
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

describe("main", () => {
  let checkout;
  let saved;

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

    const bin = scratch();
    const gh = path.join(bin, "gh");
    writeFileSync(
      gh,
      `#!${process.execPath}\nconst out = process.argv[2] === "repo" ? "octo/app" : JSON.stringify([{ check_runs: ${JSON.stringify(runs)} }]);\nprocess.stdout.write(out);\n`,
    );
    chmodSync(gh, 0o755);
    saved = process.env.PATH;
    process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  }
  afterEach(() => {
    process.env.PATH = saved;
  });

  function decide() {
    let printed = "";
    let errors = "";
    const code = main(["check"], {
      stdout: { write: (text) => (printed += text) },
      stderr: { write: (text) => (errors += text) },
      cwd: checkout,
    });
    return { code, errors, decision: printed ? JSON.parse(printed) : null };
  }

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
