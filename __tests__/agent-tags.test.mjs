import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const helper = fileURLToPath(
  new URL("../plugins/release/bin/agent-tags.mjs", import.meta.url),
);
let cwd;
let home;
// The helper reads the user's approvals from its own HOME, never the real one.
const env = () => ({ ...process.env, HOME: home, CODEX_HOME: "" });
function approve(value) {
  const dir = path.join(home, ".claude");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, "release.json"),
    JSON.stringify({ [realpathSync(cwd)]: { tag: value } }),
  );
}
function git(...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}
function commit() {
  git("add", ".");
  git("commit", "--allow-empty", "-qm", "revision");
  return git("rev-parse", "HEAD");
}
// Sets or removes release_tag_by under the release: key the test wrote.
function tagBy(value) {
  const file = path.join(cwd, ".releasetools.yaml");
  const text = readFileSync(file, "utf8").replace(
    /^  release_tag_by: .*\n/m,
    "",
  );
  if (value === null) return writeFileSync(file, text);
  const line = "release:\n  release_tag_by: " + value + "\n";
  writeFileSync(
    file,
    /^release:\n/m.test(text)
      ? text.replace(/^release:\n/m, line)
      : line + text,
  );
}
function policy(sha) {
  return call("policy", "--commit", sha);
}
function refused(run) {
  try {
    run();
  } catch (error) {
    return JSON.parse(error.stdout);
  }
  throw Error("Expected refusal");
}
beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "tag-policy-"));
  home = mkdtempSync(path.join(tmpdir(), "tag-home-"));
  approve(true);
  git("init", "-q");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  git("config", "commit.gpgSign", "false");
});
afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});
test("policy reads a reviewed commit and leaves an unset release_tag_by without an owner", () => {
  const absent = commit();
  writeFileSync(
    path.join(cwd, ".releasetools.yaml"),
    "projects:\n  - path: [one, two]\n    manifest: package.json\n",
  );
  const manual = commit();
  expect(policy(absent)).toMatchObject({ configured: false, policy: null });
  expect(policy(manual)).toMatchObject({ configured: true, policy: null });
});
test("release_tag_by comes from the commit's .releasetools.yaml, and the replaced places are refused", () => {
  writeFileSync(
    path.join(cwd, ".releasetools.yaml"),
    "release:\n  publish: publish.yml\nprojects:\n  - path: .\n    manifest: package.json\n",
  );
  tagBy("github");
  expect(policy(commit())).toMatchObject({ policy: "github" });
  tagBy("ci");
  expect(policy(commit())).toMatchObject({ policy: "ci" });
  tagBy(null);
  expect(policy(commit())).toMatchObject({ policy: null });
  const toolfile = path.join(cwd, ".toolfile");
  writeFileSync(toolfile, '[releasetools]\nrelease_tag_by = "user"\n');
  expect(() => policy(commit())).toThrow(/Move release_tag_by from \.toolfile/);
  writeFileSync(toolfile, "[dialogue]\ndecisions = true\n");
  expect(policy(commit())).toMatchObject({ policy: null });
  rmSync(toolfile);
  tagBy("manual");
  expect(() => policy(commit())).toThrow(/user, github or ci/);
  writeFileSync(
    path.join(cwd, ".releasetools.yaml"),
    "release:\n  release_tag_by: user\n  trigger: dispatch\n  publish: publish.yml\nprojects:\n  - path: .\n    manifest: package.json\n",
  );
  expect(() => policy(commit())).toThrow(/tag alone/);
  writeFileSync(
    path.join(cwd, ".releasetools.yaml"),
    "release:\n  tagging: manual\nprojects:\n  - path: .\n    manifest: package.json\n",
  );
  expect(() => policy(commit())).toThrow(/release_tag_by/);
});
function call(command, ...args) {
  if (command === "publish" && !args.includes("--repository"))
    args.push("--repository", path.join(cwd, ".git", "remote.git"));
  return JSON.parse(
    execFileSync(process.execPath, [helper, command, ...args], {
      cwd,
      env: env(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
}
function setupRelease() {
  const remote = path.join(cwd, ".git", "remote.git");
  git("init", "--bare", "-q", "--initial-branch=main", remote);
  git("branch", "-M", "main");
  git("remote", "add", "origin", remote);
  writeFileSync(
    path.join(cwd, ".releasetools.yaml"),
    "release:\n  trigger: tag\nprojects:\n  - path: .\n    manifest: [package.json, generated.json]\n    changelog: CHANGELOG.md\n",
  );
  tagBy("user");
  const key = path.join(cwd, ".git", "release-key");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key]);
  const signers = path.join(cwd, ".git", "signers");
  writeFileSync(signers, "tester " + readFileSync(key + ".pub", "utf8"));
  git("config", "gpg.format", "ssh");
  git("config", "user.signingKey", key);
  git("config", "gpg.ssh.allowedSignersFile", signers);
  return remote;
}
function bump(version) {
  writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ version }));
  writeFileSync(path.join(cwd, "CHANGELOG.md"), "## " + version + "\n");
  const sha = commit();
  git("push", "-q", "origin", "main");
  return sha;
}
test("impact checks the prospective tree against the target without changing the checkout", () => {
  setupRelease();
  const start = bump("1.0.0");
  git("switch", "-qc", "readme");
  writeFileSync(path.join(cwd, "README.md"), "usage");
  const docs = commit();
  git("switch", "-q", "main");
  const target = bump("1.1.0");
  const impact = (base, sha) => call("impact", "--base", base, "--commit", sha);
  expect(impact(target, docs)).toMatchObject({
    policy: "user",
    changesVersion: false,
  });
  expect(impact(start, target)).toMatchObject({
    policy: "user",
    changesVersion: true,
  });
  expect(git("rev-parse", "HEAD")).toBe(target);
  expect(git("status", "--porcelain")).toBe("");
  expect(git("tag", "-l")).toBe("");
  git("switch", "-qc", "other", start);
  writeFileSync(path.join(cwd, "package.json"), '{"version":"1.2.0"}');
  const conflict = commit();
  expect(() => impact(target, conflict)).toThrow(/merge-tree/);
});

test("impact uses the prospective policy and the net version across the review", () => {
  const manual = commit();
  expect(call("impact", "--base", manual, "--commit", manual)).toMatchObject({
    policy: null,
    changesVersion: null,
  });
  setupRelease();
  const version = bump("1.0.0");
  writeFileSync(path.join(cwd, "README.md"), "documentation after the bump");
  const head = commit();
  expect(call("impact", "--base", manual, "--commit", head)).toMatchObject({
    policy: "user",
    changesVersion: true,
  });
  expect(
    call("impact", "--base", version, "--commit", head).changesVersion,
  ).toBe(false);
});

test("a rejected local hook leaves the signed tag for a retry and sends only exact refs", () => {
  const remote = setupRelease();
  const sha = bump("1.0.0");
  const expected = {
    commit: sha,
    project: "",
    tag: "v1.0.0",
    version: "1.0.0",
    manifests: ["package.json"],
  };
  expect(call("plan", "--commit", sha).tags).toMatchObject([
    { ...expected, state: "missing" },
  ]);
  const hooks = path.join(cwd, ".git", "hooks");
  git("config", "core.hooksPath", hooks);
  const hook = path.join(hooks, "pre-push");
  writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  expect(() => call("publish", "--commit", sha)).toThrow();
  const oid = git("rev-parse", "refs/tags/v1.0.0");
  expect(call("plan", "--commit", sha).tags[0].state).toBe("local-only");
  writeFileSync(
    hook,
    '#!/bin/sh\nread localref localsha remote remotetip\ntest "$localref" = refs/tags/v1.0.0\n',
  );
  git("tag", "-s", "-m", "other", "other", sha);
  git("config", "push.followTags", "true");
  expect(call("publish", "--commit", sha, "--commit", sha).tags).toMatchObject([
    { ...expected, state: "published" },
  ]);
  expect(git("--git-dir=" + remote, "tag")).toBe("v1.0.0");
  expect(git("--git-dir=" + remote, "rev-parse", "refs/tags/v1.0.0")).toBe(oid);
  git("tag", "-d", "v1.0.0");
  expect(call("publish", "--commit", sha).tags[0].state).toBe("published");
  expect(git("tag", "--list", "v1.0.0")).toBe("");
});
test("each merge retains its exact SHA, unchanged versions have no candidate, and conflicts refuse the batch", () => {
  const remote = setupRelease();
  const first = bump("1.0.0"),
    second = bump("2.0.0"),
    unchanged = bump("2.0.0");
  expect(
    call(
      "plan",
      "--commit",
      first,
      "--commit",
      second,
      "--commit",
      unchanged,
    ).tags.map((t) => t.commit),
  ).toEqual([first, second]);
  expect(
    call("missing", "--since", first, "--until", unchanged).tags.map(
      (t) => t.commit,
    ),
  ).toEqual([second]);
  git("tag", "v2.0.0", first);
  expect(() =>
    call("publish", "--commit", first, "--commit", second),
  ).toThrow();
  expect(git("--git-dir=" + remote, "tag")).toBe("");
  expect(git("tag", "--list", "v1.0.0")).toBe("");
});
test("multiple destinations and unreachable remote refuse the assessment", () => {
  setupRelease();
  const sha = bump("1.0.0");
  git("remote", "set-url", "--push", "origin", path.join(cwd, "absent"));
  expect(() => call("plan", "--commit", sha)).toThrow();
  git(
    "remote",
    "set-url",
    "--add",
    "--push",
    "origin",
    path.join(cwd, ".git", "remote.git"),
  );
  expect(() => call("publish", "--commit", sha)).toThrow(
    /one publication destination/,
  );
});
test("multi-project changes share the merge SHA and the losing remote race leaves the batch unpushed", () => {
  const remote = setupRelease();
  writeFileSync(
    path.join(cwd, ".releasetools.yaml"),
    "release:\n  release_tag_by: user\n  trigger: tag\nprojects:\n  - path: [a,b]\n    manifest: package.json\n    tag: '{project}/v{version}'\n",
  );
  for (const project of ["a", "b"]) {
    mkdirSync(path.join(cwd, project));
    writeFileSync(
      path.join(cwd, project, "package.json"),
      '{"version":"1.0.0"}',
    );
  }
  const sha = commit();
  git("push", "-q", "origin", "main");
  expect(
    call("plan", "--commit", sha).tags.map((t) => [t.tag, t.commit]),
  ).toEqual([
    ["a/v1.0.0", sha],
    ["b/v1.0.0", sha],
  ]);
  const hooks = path.join(cwd, ".git", "hooks");
  git("config", "core.hooksPath", hooks);
  writeFileSync(
    path.join(hooks, "pre-push"),
    '#!/bin/sh\ngit --git-dir="' +
      remote +
      '" update-ref refs/tags/b/v1.0.0 ' +
      sha +
      "\n",
    { mode: 0o755 },
  );
  try {
    call("publish", "--commit", sha);
    throw Error("expected conflict");
  } catch (error) {
    expect(JSON.parse(error.stdout).tags.map((t) => t.state)).toEqual([
      "local-only",
      "conflict",
    ]);
  }
  expect(git("--git-dir=" + remote, "tag")).toBe("b/v1.0.0");
});
test("inconsistent manifests, decreases and missing changelog entries stop before tagging", () => {
  setupRelease();
  bump("2.0.0");
  const down = bump("1.0.0");
  expect(() => call("publish", "--commit", down)).toThrow(/decreased/);
  writeFileSync(path.join(cwd, "generated.json"), '{"version":"3.0.0"}');
  const mismatch = commit();
  git("push", "-q", "origin", "main");
  expect(() => call("publish", "--commit", mismatch)).toThrow(
    /Conflicting manifests/,
  );
  git("rm", "generated.json");
  writeFileSync(path.join(cwd, "package.json"), '{"version":"4.0.0"}');
  const invalidParent = commit();
  git("push", "-q", "origin", "main");
  expect(() => call("publish", "--commit", invalidParent)).toThrow(
    /Conflicting manifests/,
  );
  writeFileSync(path.join(cwd, "package.json"), '{"version":"5.0.0"}');
  const missingEntry = commit();
  git("push", "-q", "origin", "main");
  expect(() => call("publish", "--commit", missingEntry)).toThrow(
    /Missing changelog/,
  );
});
test("unset and workflow owners leave publication to their owner and historical audits keep their original policy", () => {
  setupRelease();
  const filename = path.join(cwd, ".releasetools.yaml");
  const declared = readFileSync(filename, "utf8");
  tagBy(null);
  const start = bump("1.0.0"),
    manual = bump("2.0.0");
  expect(refused(() => call("publish", "--commit", manual))).toMatchObject({
    policy: null,
    error: expect.any(String),
  });
  expect(call("plan", "--commit", manual)).toMatchObject({
    policy: null,
    tags: [],
  });
  writeFileSync(
    filename,
    declared.replace("trigger: tag", "trigger: tag\n  publish: publish.yml"),
  );
  tagBy("github");
  const workflowSha = bump("3.0.0");
  expect(refused(() => call("publish", "--commit", workflowSha))).toMatchObject(
    { policy: "github", error: expect.any(String) },
  );
  expect(call("plan", "--commit", workflowSha)).toMatchObject({
    policy: "github",
    tags: [],
  });
  expect(
    call("missing", "--since", start, "--until", manual).tags,
  ).toMatchObject([{ tag: "v2.0.0", assessment: "unreleased-candidate" }]);
  expect(git("tag")).toBe("");
  git("tag", "v3.0.0", workflowSha);
  git("push", "-q", "origin", "refs/tags/v3.0.0");
  expect(
    call("missing", "--since", manual, "--until", workflowSha).tags,
  ).toEqual([]);
});
test("feature-only commits, shallow history, and ambiguous user-tagged namespaces refuse", () => {
  const remote = setupRelease();
  const sha = bump("1.0.0");
  git("switch", "-qc", "feature");
  writeFileSync(path.join(cwd, "package.json"), '{"version":"2.0.0"}');
  const feature = commit();
  expect(() => call("publish", "--commit", feature)).toThrow(
    /outside first-parent/,
  );
  writeFileSync(
    path.join(cwd, ".releasetools.yaml"),
    "release:\n  release_tag_by: user\n  trigger: tag\nprojects:\n  - path: [a,b]\n    manifest: package.json\n",
  );
  expect(() => policy(commit())).toThrow();
  const clone = path.join(cwd, ".git", "shallow");
  git("clone", "-q", "--depth", "1", "file://" + remote, clone);
  expect(() =>
    execFileSync(process.execPath, [helper, "plan", "--commit", sha], {
      cwd: clone,
      stdio: "pipe",
    }),
  ).toThrow(/complete release history/);
});
test("checks use the release SHA and existing tags still observe the exact publication workflow", () => {
  const remote = setupRelease();
  const filename = path.join(cwd, ".releasetools.yaml");
  writeFileSync(
    filename,
    readFileSync(filename, "utf8").replace(
      "trigger: tag",
      "trigger: tag\n  checks: checks.yml\n  publish: publish.yml",
    ),
  );
  const sha = bump("1.0.0");
  const { execute, results } = forge(remote, sha);
  const run = {
    databaseId: 123,
    headSha: sha,
    event: "push",
    headBranch: "main",
    status: "completed",
    conclusion: "failure",
  };
  writeFileSync(
    results,
    JSON.stringify({ "checks.yml": [run], "publish.yml": [] }),
  );
  expect(() => execute()).toThrow(/Checks pending or failed/);
  expect(git("tag")).toBe("");
  const passed = { ...run, conclusion: "success" };
  writeFileSync(
    results,
    JSON.stringify({
      "checks.yml": [passed],
      "publish.yml": [passed, { ...run, headBranch: "v1.0.0" }],
    }),
  );
  try {
    execute();
    throw Error("expected publication refusal");
  } catch (error) {
    expect(JSON.parse(error.stdout).tags[0]).toMatchObject({
      state: "published",
      publication: "failure",
    });
  }
  writeFileSync(
    results,
    JSON.stringify({
      "checks.yml": [],
      "publish.yml": [{ ...passed, headBranch: "v1.0.0" }],
    }),
  );
  expect(execute().tags[0]).toMatchObject({
    state: "published",
    publication: "success",
  });
});

test.each(["main", "stable"])(
  "checks accept an exact historical dispatch from release branch %s",
  (branch) => {
    const remote = setupRelease();
    const filename = path.join(cwd, ".releasetools.yaml");
    writeFileSync(
      filename,
      readFileSync(filename, "utf8").replace(
        "trigger: tag",
        "trigger: tag\n  checks: checks.yml\n  branch: " + branch,
      ),
    );
    const sha = bump("1.0.0");
    const head = bump("1.0.0");
    if (branch !== "main") {
      git("branch", branch);
      git("push", "-q", "origin", branch);
    }
    const { execute, results } = forge(remote, sha);
    writeFileSync(
      results,
      JSON.stringify({
        "checks.yml": [
          ...Array.from({ length: 100 }, () => ({
            headSha: head,
            headBranch: "feature",
            event: "pull_request",
            status: "completed",
            conclusion: "success",
          })),
          {
            databaseId: 123,
            displayTitle: "Validate at " + sha,
            headSha: head,
            headBranch: branch,
            event: "workflow_dispatch",
            status: "completed",
            conclusion: "success",
          },
        ],
      }),
    );
    expect(execute().tags[0]).toMatchObject({
      commit: sha,
      state: "published",
    });
    expect(git("--git-dir=" + remote, "rev-parse", "v1.0.0^{commit}")).toBe(
      sha,
    );
    git("verify-tag", "v1.0.0");
  },
);

test.each([
  ["another commit", (older) => ({ displayTitle: "Validate at " + older })],
  ["another branch", () => ({ headBranch: "feature" })],
])("a dispatch at the release SHA cannot validate %s", (_reason, overrides) => {
  const remote = setupRelease();
  const filename = path.join(cwd, ".releasetools.yaml");
  writeFileSync(
    filename,
    readFileSync(filename, "utf8").replace(
      "trigger: tag",
      "trigger: tag\n  checks: checks.yml",
    ),
  );
  const older = bump("1.0.0");
  const sha = bump("1.1.0");
  const { execute, results } = forge(remote, sha);
  writeFileSync(
    results,
    JSON.stringify({
      "checks.yml": [
        {
          databaseId: 123,
          displayTitle: "Validate at " + sha,
          headSha: sha,
          headBranch: "main",
          event: "workflow_dispatch",
          status: "completed",
          conclusion: "success",
          ...overrides(older),
        },
      ],
    }),
  );
  expect(() => execute()).toThrow(/Checks pending or failed/);
  expect(git("tag")).toBe("");
  expect(git("--git-dir=" + remote, "tag")).toBe("");
});

test.each([
  ["another SHA", () => ({ displayTitle: "Validate at " + "0".repeat(40) })],
  [
    "a partial SHA",
    (sha) => ({ displayTitle: "Validate at " + sha.slice(0, 12) }),
  ],
  [
    "a longer title",
    (sha) => ({ displayTitle: "Validate at " + sha + " extra" }),
  ],
  ["another branch", () => ({ headBranch: "feature" })],
  ["a pull request", () => ({ event: "pull_request" })],
  ["a target pull request", () => ({ event: "pull_request_target" })],
  ["a push title", () => ({ event: "push" })],
  ["a failed dispatch", () => ({ conclusion: "failure" })],
])("historical checks refuse %s before signing", (_reason, overrides) => {
  const remote = setupRelease();
  const filename = path.join(cwd, ".releasetools.yaml");
  writeFileSync(
    filename,
    readFileSync(filename, "utf8").replace(
      "trigger: tag",
      "trigger: tag\n  checks: checks.yml",
    ),
  );
  const sha = bump("1.0.0");
  const head = bump("1.0.0");
  const { execute, results } = forge(remote, sha);
  writeFileSync(
    results,
    JSON.stringify({
      "checks.yml": [
        {
          databaseId: 123,
          displayTitle: "Validate at " + sha,
          headSha: head,
          headBranch: "main",
          event: "workflow_dispatch",
          status: "completed",
          conclusion: "success",
          ...overrides(sha),
        },
      ],
    }),
  );
  expect(() => execute()).toThrow(/Checks pending or failed/);
  expect(git("tag")).toBe("");
  expect(git("--git-dir=" + remote, "tag")).toBe("");
});

function forge(remote, sha) {
  const bin = path.join(cwd, ".git", "fake-bin");
  mkdirSync(bin);
  const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const url = "https://github.com/example/release.git";
  writeFileSync(
    path.join(bin, "git"),
    `#!/usr/bin/env node
const a=process.argv.slice(2);
if(['remote get-url --all -- origin','remote get-url --push --all -- origin'].includes(a.join(' ')) || (a[0]==='-c' && a.includes('get-url'))){console.log(${JSON.stringify(url)});process.exit(0);}
process.exit(require('node:child_process').spawnSync(${JSON.stringify(realGit)},a.map(arg=>arg.replace(${JSON.stringify(url)},${JSON.stringify(remote)})),{stdio:'inherit'}).status ?? 1);
`,
    { mode: 0o755 },
  );
  const results = path.join(cwd, ".git", "runs.json");
  const gh = path.join(bin, "gh");
  writeFileSync(
    gh,
    `#!/usr/bin/env node
const a=process.argv.slice(2),fs=require('node:fs');
if(a[0]!=='run'||a[1]!=='list'||a[a.indexOf('--repo')+1]!=='example/release'||(a.includes('--commit')&&a[a.indexOf('--commit')+1]!==${JSON.stringify(sha)}))process.exit(2);
let runs=JSON.parse(fs.readFileSync(${JSON.stringify(results)}))[a[a.indexOf('--workflow')+1]];
for (const [flag,field] of [['--commit','headSha'],['--event','event'],['--branch','headBranch']])
  if(a.includes(flag)) runs=runs.filter(r=>r[field]===a[a.indexOf(flag)+1]);
console.log(JSON.stringify(runs.slice(0,Number(a[a.indexOf('--limit')+1]))));
`,
    { mode: 0o755 },
  );
  const clock = path.join(bin, "clock.mjs");
  writeFileSync(clock, "let now = 0;\nDate.now = () => (now += 120_001);\n");
  return {
    results,
    execute: (...args) =>
      JSON.parse(
        execFileSync(
          process.execPath,
          [
            "--import",
            clock,
            helper,
            ...(args.length
              ? args
              : [
                  "publish",
                  "--commit",
                  sha,
                  "--repository",
                  "ssh://git@github.com/example/release",
                ]),
          ],
          {
            cwd,
            env: {
              ...env(),
              PATH: bin + path.delimiter + process.env.PATH,
            },
            stdio: ["ignore", "pipe", "pipe"],
          },
        ),
      ),
  };
}

function multi(policy, projects) {
  writeFileSync(
    path.join(cwd, ".releasetools.yaml"),
    "release:\n  publish: publish.yml\nprojects:\n  - path: [" +
      projects.join(",") +
      "]\n    manifest: package.json\n    tag: '{project}/v{version}'\n",
  );
  tagBy(policy);
  for (const name of projects) {
    mkdirSync(path.join(cwd, name), { recursive: true });
    writeFileSync(path.join(cwd, name, "package.json"), '{"version":"1.0.0"}');
  }
}
test("a tag workflow refuses four new refs before signing and permits three beside an existing tag", () => {
  const remote = setupRelease();
  multi("user", ["a", "b", "c", "d"]);
  const sha = commit();
  git("push", "-q", "origin", "main");
  const { execute, results } = forge(remote, sha);
  const runs = ["a", "b", "c", "d"].map((p) => ({
    headSha: sha,
    headBranch: p + "/v1.0.0",
    event: "push",
    status: "completed",
    conclusion: "success",
  }));
  writeFileSync(results, JSON.stringify({ "publish.yml": runs }));
  expect(refused(execute).error).toMatch(/three|3/);
  expect(git("tag")).toBe("");
  expect(git("--git-dir=" + remote, "tag")).toBe("");
  git("tag", "-s", "-m", "existing", "a/v1.0.0", sha);
  git("push", "-q", "origin", "refs/tags/a/v1.0.0");
  expect(execute().tags.map((row) => row.publication)).toEqual([
    "success",
    "success",
    "success",
    "success",
  ]);
});
test("unknown workflow destination refuses before local or remote tag writes", () => {
  const remote = setupRelease();
  multi("user", ["a", "b"]);
  const sha = commit();
  git("push", "-q", "origin", "main");
  expect(() => call("publish", "--commit", sha)).toThrow();
  expect(git("tag")).toBe("");
  expect(git("--git-dir=" + remote, "tag")).toBe("");
});
test("a workflow observation error returns published ref evidence", () => {
  const remote = setupRelease();
  multi("user", ["a", "b"]);
  const sha = commit();
  git("push", "-q", "origin", "main");
  const { execute, results } = forge(remote, sha);
  writeFileSync(results, "invalid workflow response");
  expect(refused(execute)).toMatchObject({
    error: expect.any(String),
    tags: [
      { state: "published", publication: "unconfirmed" },
      { state: "published", publication: "unconfirmed" },
    ],
  });
});
test("workflow audit keeps a project unconfirmed when only another tag has a successful run", () => {
  const remote = setupRelease();
  const start = commit();
  multi("github", ["a", "b"]);
  const sha = commit();
  git("push", "-q", "origin", "main");
  const { execute, results } = forge(remote, sha);
  const base = { headSha: sha, status: "completed", conclusion: "success" };
  writeFileSync(
    results,
    JSON.stringify({
      "publish.yml": [
        { ...base, event: "push", headBranch: "a/v1.0.0" },
        { ...base, event: "workflow_dispatch", headBranch: "main" },
      ],
    }),
  );
  const rows = execute("missing", "--since", start, "--until", sha).tags;
  expect(rows.find((r) => r.project === "b").state).toBe("unconfirmed");
});
test("the full release checks every ownership mode before the prechecks", () => {
  const read = (name) =>
    readFileSync(
      new URL(
        "../plugins/release/skills/" + name + "/SKILL.md",
        import.meta.url,
      ),
      "utf8",
    );
  const release = read("release");
  expect(release.indexOf("For every release_tag_by")).toBeGreaterThan(0);
  expect(release.indexOf("For every release_tag_by")).toBeLessThan(
    release.indexOf('node "<release-helper>" prechecks <version>'),
  );
  expect(release).toMatch(
    /check-project "<path>" --commit "\$RELEASE_BASE" \[--dispatch\]/,
  );
  expect(read("prepare")).toMatch(/declared tag namespace/);
});
test("a repository that declares no project releases its root", () => {
  const undeclared = commit();
  for (const root of [".", "./"])
    expect(call("check-project", root, "--commit", undeclared)).toEqual({
      project: root,
      configured: false,
      branch: null,
      policy: null,
      tagPrefix: "",
    });
  expect(call("check-project", ".", "--dispatch")).toMatchObject({
    configured: false,
  });
  expect(() => call("check-project", "app")).toThrow(
    /app is not declared.*\.releasetools\.yaml/,
  );
  writeFileSync(
    path.join(cwd, ".releasetools.yaml"),
    "release:\n  branch: stable\n",
  );
  commit();
  expect(call("check-project", ".")).toMatchObject({
    configured: true,
    branch: "stable",
  });
});
test("full release names the project's tag prefix, and rejects a multi-project dispatch", () => {
  writeFileSync(
    path.join(cwd, ".releasetools.yaml"),
    "release:\n  publish: publish.yml\n  trigger: [tag, dispatch]\nprojects:\n  - path: app\n    manifest: package.json\n    tag: 'v{version}'\n  - path: tools\n    manifest: package.json\n    tag: 'tools/v{version}'\n",
  );
  commit();
  expect(call("check-project", "app")).toMatchObject({
    project: "app",
    tagPrefix: "",
  });
  expect(call("check-project", "tools")).toMatchObject({
    project: "tools",
    tagPrefix: "tools/",
  });
  for (const project of ["app", "tools"])
    expect(() => call("check-project", project, "--dispatch")).toThrow(
      /multi-project dispatch/,
    );
  expect(() => call("check-project", "undeclared")).toThrow(/declared path/);
  writeFileSync(
    path.join(cwd, ".releasetools.yaml"),
    "release:\n  publish: publish.yml\n  trigger: dispatch\nprojects:\n  - path: app\n    manifest: package.json\n",
  );
  commit();
  expect(call("check-project", "app", "--dispatch")).toMatchObject({
    project: "app",
  });
});
test("checks-only publication reuses an existing signed tag without resolving a workflow destination", () => {
  const remote = setupRelease();
  const file = path.join(cwd, ".releasetools.yaml");
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace(
      "trigger: tag",
      "trigger: tag\n  checks: tests.yml",
    ),
  );
  const sha = bump("1.0.0");
  expect(() => call("publish", "--commit", sha)).toThrow(
    /Cannot identify GitHub repository/,
  );
  expect(git("tag")).toBe("");
  git("tag", "-s", "-m", "existing", "v1.0.0", sha);
  git("push", "-q", "origin", "refs/tags/v1.0.0");
  const before = git("--git-dir=" + remote, "rev-parse", "refs/tags/v1.0.0");
  expect(call("publish", "--commit", sha).tags).toMatchObject([
    { state: "published", commit: sha },
  ]);
  expect(git("--git-dir=" + remote, "rev-parse", "refs/tags/v1.0.0")).toBe(
    before,
  );
});

test.each(["plan", "missing"])(
  "file URL remotes support receipt-free %s",
  (command) => {
    const remote = setupRelease();
    const start = bump("1.0.0");
    const sha = bump("2.0.0");
    git("remote", "set-url", "origin", "file://" + remote);
    const candidate = { tag: "v2.0.0", commit: sha, state: "missing" };
    const args =
      command === "plan"
        ? ["--commit", sha]
        : ["--since", start, "--until", sha];
    expect(call(command, ...args).tags).toMatchObject([candidate]);
    expect(() =>
      call(
        "publish",
        "--commit",
        sha,
        "--repository",
        "https://github.com/o/r",
      ),
    ).toThrow(/repository/);
    expect(git("tag")).toBe("");
    expect(git("--git-dir=" + remote, "tag")).toBe("");
  },
);

test("the receipt binds a synchronized fork and upstream to their own publications", () => {
  const upstream = setupRelease();
  const sha = bump("1.0.0");
  const fork = path.join(cwd, ".git", "fork.git");
  git("clone", "--bare", "-q", upstream, fork);
  git("remote", "rename", "origin", "upstream");
  git("remote", "add", "origin", fork);
  const publish = () =>
    call("publish", "--commit", sha, "--repository", upstream);
  expect(publish).toThrow(/unambiguous/);
  git("config", "checkout.defaultRemote", "origin");
  expect(publish).toThrow(/repository/);
  git("config", "checkout.defaultRemote", "upstream");
  git("remote", "set-url", "--push", "upstream", fork);
  expect(publish).toThrow(/repository/);
  expect(git("tag")).toBe("");
  git("remote", "set-url", "--push", "upstream", upstream);
  git("config", "url." + fork + ".pushInsteadOf", upstream);
  expect(publish().tags[0].state).toBe("published");
  expect(git("--git-dir=" + upstream, "tag")).toBe("v1.0.0");
  expect(git("--git-dir=" + fork, "tag")).toBe("");
});

test("each verified tag is locked against concurrent writers through the named-ref hook", () => {
  const remote = setupRelease();
  const first = bump("1.0.0");
  const second = bump("2.0.0");
  const other = path.join(cwd, ".git", "other-worktree");
  git("worktree", "add", "-q", "--detach", other, first);
  const hooks = path.join(cwd, ".git", "hooks");
  git("config", "core.hooksPath", hooks);
  writeFileSync(
    path.join(hooks, "pre-push"),
    '#!/bin/sh\ntest "$1" = origin || exit 1\nwhile read -r ref oid destination old; do\n' +
      '  test "$ref" = "$destination" || exit 1\n' +
      `  if git -C "${other}" update-ref -d "$ref" "$oid"; then exit 1; fi\n` +
      "done\n",
    { mode: 0o755 },
  );
  expect(
    call("publish", "--commit", first, "--commit", second).tags.map(
      (r) => r.state,
    ),
  ).toEqual(["published", "published"]);
  for (const tag of ["v1.0.0", "v2.0.0"]) {
    const ref = "refs/tags/" + tag;
    const oid = git("rev-parse", ref);
    expect(git("--git-dir=" + remote, "rev-parse", ref)).toBe(oid);
    git("update-ref", ref, oid, oid);
  }
});

test("full releases read the branch and landed policy independently of HEAD", () => {
  setupRelease();
  const main = bump("1.0.0");
  git("switch", "-qc", "stable");
  multi("github", ["a", "b"]);
  const prefixed = commit();
  const file = path.join(cwd, ".releasetools.yaml");
  writeFileSync(
    file,
    "release:\n  publish: publish.yml\nprojects:\n  - path: .\n    manifest: package.json\n",
  );
  tagBy("github");
  const landed = commit();
  git("switch", "-q", "main");
  expect(call("check-project", ".", "--commit", main)).toMatchObject({
    policy: "user",
  });
  expect(call("check-project", "a", "--commit", prefixed)).toMatchObject({
    policy: "github",
    tagPrefix: "a/",
  });
  expect(
    call("check-project", ".", "--commit", landed, "--dispatch"),
  ).toMatchObject({ policy: "github" });
});

test("dispatch audit reads the release version and commit independently of the workflow head", () => {
  const remote = setupRelease();
  const start = bump("0.9.0");
  writeFileSync(
    path.join(cwd, ".releasetools.yaml"),
    "release:\n  publish: publish.yml\nprojects:\n  - path: .\n    manifest: package.json\n",
  );
  tagBy("github");
  const sha = bump("1.0.0");
  const { execute, results } = forge(remote, sha);
  const run = {
    databaseId: 42,
    event: "workflow_dispatch",
    headSha: start,
    status: "completed",
    conclusion: "failure",
  };
  const audit = (displayTitle, headSha) => {
    writeFileSync(
      results,
      JSON.stringify({ "publish.yml": [{ ...run, displayTitle, headSha }] }),
    );
    return execute("missing", "--since", start, "--until", sha).tags[0];
  };
  expect(audit("Release v1.0.0 at " + sha, start)).toMatchObject({
    state: "unconfirmed",
    assessment: "workflow-failure",
  });
  expect(audit("Release v1.0.0", sha)).toMatchObject({
    state: "unconfirmed",
    assessment: "workflow-unconfirmed",
    observed: "failure",
  });
  expect(audit("Release v1.0.0 at " + start, sha)).toMatchObject({
    state: "unconfirmed",
    assessment: "workflow-unconfirmed",
  });
});

test("publish and impact follow the user's approval, not the repository's setting", () => {
  setupRelease();
  const sha = bump("1.0.0");
  for (const value of [false, undefined]) {
    approve(value);
    expect(() => call("publish", "--commit", sha)).toThrow(
      /has not approved "tag"/,
    );
    expect(git("tag")).toBe("");
  }
  approve("yes");
  expect(() => call("publish", "--commit", sha)).toThrow(/true or false/);
  approve(true);
  expect(call("publish", "--commit", sha).tags[0].state).toBe("published");
  expect(call("impact", "--base", sha, "--commit", sha).approved).toBe(true);
});

test("the commit that removes .toolfile is released, and its parent is not", () => {
  setupRelease();
  const toolfile = path.join(cwd, ".toolfile");
  writeFileSync(toolfile, '[releasetools]\nrelease_tag_by = "user"\n');
  const before = bump("1.0.0");
  rmSync(toolfile);
  const sha = bump("1.1.0");
  expect(call("impact", "--base", before, "--commit", sha)).toMatchObject({
    policy: "user",
    changesVersion: true,
  });
  expect(() => call("publish", "--commit", before)).toThrow(
    /Move release_tag_by from \.toolfile/,
  );
  expect(call("publish", "--commit", sha).tags).toMatchObject([
    { tag: "v1.1.0", state: "published" },
  ]);
});
