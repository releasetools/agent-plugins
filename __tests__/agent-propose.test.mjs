import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  NOT_RELEASABLE,
  ciState,
} from "../plugins/release/bin/agent-propose.mjs";

const helper = fileURLToPath(
  new URL("../plugins/release/bin/agent-propose.mjs", import.meta.url),
);

function run(cwd, { home = scratch(), bin = null } = {}) {
  const result = spawnSync(process.execPath, [helper, "check"], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: home,
      CODEX_HOME: "",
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
  const dir = mkdtempSync(path.join(tmpdir(), "propose-"));
  dirs.push(dir);
  return dir;
}
function repo() {
  const dir = scratch();
  execFileSync("git", ["init", "-q", dir]);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const ok = { status: "completed", conclusion: "success" };

function approve(home, checkout, propose) {
  const dir = path.join(home, ".claude");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, "release.json"),
    JSON.stringify({ [realpathSync(checkout)]: { propose } }),
  );
}

describe("the user's approval", () => {
  it("stops without it, whatever the repository says", () => {
    const dir = repo();
    const home = scratch();
    writeFileSync(path.join(dir, ".toolfile"), "[release]\nauto = true\n");
    writeFileSync(
      path.join(dir, ".releasetools.yaml"),
      "release:\n  auto: true\n",
    );
    const { code, decision } = run(dir, { home });
    expect(code).toBe(NOT_RELEASABLE);
    expect(decision.reasons[0]).toContain('has not approved "propose"');
    approve(home, dir, false);
    expect(run(dir, { home }).code).toBe(NOT_RELEASABLE);
  });

  it("covers a subdirectory of the approved checkout", () => {
    const dir = repo();
    const home = scratch();
    approve(home, dir, true);
    mkdirSync(path.join(dir, "sub"));
    // Past the approval, it fails on the missing remote.
    expect(run(path.join(dir, "sub"), { home }).code).toBe(1);
  });

  it("refuses a value that is not a boolean", () => {
    const dir = repo();
    const home = scratch();
    approve(home, dir, "yes");
    const { code, errors } = run(dir, { home });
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
  let home;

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
    home = scratch();
    approve(home, checkout, true);

    bin = scratch();
    const gh = path.join(bin, "gh");
    writeFileSync(
      gh,
      `#!${process.execPath}\nconst out = process.argv[2] === "repo" ? "octo/app" : JSON.stringify([{ check_runs: ${JSON.stringify(runs)} }]);\nprocess.stdout.write(out);\n`,
    );
    chmodSync(gh, 0o755);
  }

  const decide = () => run(checkout, { bin, home });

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

  it("reads a break declared in a commit's footer", () => {
    repository(["fix: a bug\n\nBREAKING CHANGE: pass --new instead"]);
    expect(decide().decision).toMatchObject({
      part: "major",
      version: "0.3.0",
    });
  });

  it("stops before anything else without the approval", () => {
    repository(["feat: a thing"]);
    approve(home, checkout, false);
    const { code, decision } = decide();
    expect(code).toBe(NOT_RELEASABLE);
    expect(decision.reasons).toHaveLength(1);
    expect(decision.reasons[0]).toContain('has not approved "propose"');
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
