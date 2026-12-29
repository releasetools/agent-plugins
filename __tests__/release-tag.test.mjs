import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const plugin = fileURLToPath(new URL("../plugins/release", import.meta.url));
const script = path.join(plugin, "bin/release-tag");
const launcher = path.join(plugin, "skills/preflight/launcher.sh");
let root;
let cwd;
let remote;

function run(command, ...args) {
  return spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: root,
      CODEX_HOME: path.join(root, ".codex"),
      CLAUDE_CONFIG_DIR: path.join(root, ".claude"),
    },
  });
}
function git(...args) {
  const result = run("git", ...args);
  if (result.status !== 0) throw Error(result.stderr);
  return result.stdout.trim();
}
function commit() {
  git("add", ".");
  git("commit", "--allow-empty", "-qm", "revision");
  return git("rev-parse", "HEAD");
}
function landed() {
  const sha = commit();
  git("push", "-q", "origin", "main");
  return sha;
}
const published = () => git("ls-remote", "--tags", "--refs", "origin");
function refuses(message, ...args) {
  const result = run(script, ...args);
  expect(result.stderr).toMatch(message);
  expect(result.status).not.toBe(0);
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "release-tag-")));
  cwd = path.join(root, "work");
  remote = path.join(root, "remote.git");
  mkdirSync(cwd);
  git("init", "-q", "--initial-branch=main");
  git("init", "--bare", "-q", "--initial-branch=main", remote);
  git("remote", "add", "origin", remote);
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  git("config", "commit.gpgSign", "false");
  const key = path.join(root, "key");
  run("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", key);
  const signers = path.join(root, "signers");
  writeFileSync(signers, "tester " + readFileSync(key + ".pub", "utf8"));
  git("config", "gpg.format", "ssh");
  git("config", "user.signingKey", key);
  git("config", "gpg.ssh.allowedSignersFile", signers);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("signs and pushes the named commit, and a second run changes nothing", () => {
  const sha = landed();
  landed();
  const first = run(script, "v1.2.3", "--commit", sha);
  expect(first.stderr).not.toMatch(/ERROR/);
  expect(first.stdout).toBe("published v1.2.3 " + sha + "\n");
  expect(git("rev-parse", "v1.2.3^{commit}")).toBe(sha);
  const refs = published();
  expect(refs).toBe(git("rev-parse", "v1.2.3") + "\trefs/tags/v1.2.3");
  expect(run(script, "v1.2.3", "--commit", sha).status).toBe(0);
  expect(published()).toBe(refs);
});

test("tags a project's prefix only where the commit declares it", () => {
  const undeclared = landed();
  refuses(/no project .* app\/v/, "app/v1.2.3", "--commit", undeclared);
  writeFileSync(
    path.join(cwd, ".releasetools.yaml"),
    "projects:\n  - path: [app, web]\n    manifest: package.json\n    tag: '{project}/v{version}'\n",
  );
  const sha = landed();
  refuses(/no project .* other\/v/, "other/v1.2.3", "--commit", sha);
  refuses(/not a version tag/, "app/v1", "--commit", sha);
  expect(published()).toBe("");
  expect(run(script, "app/v1.2.3", "--commit", sha).stdout).toBe(
    "published app/v1.2.3 " + sha + "\n",
  );
  expect(published()).toMatch(/\trefs\/tags\/app\/v1\.2\.3$/);
});

test("refuses to move a tag, here or on the remote", () => {
  const first = landed();
  expect(run(script, "v1.2.3", "--commit", first).status).toBe(0);
  const refs = published();
  const second = landed();
  refuses(/names another commit/, "v1.2.3", "--commit", second);
  git("tag", "-d", "v1.2.3");
  refuses(/already exists on 'origin'/, "v1.2.3", "--commit", second);
  expect(published()).toBe(refs);
});

test("refuses an unsigned tag, a commit off the branch and bad arguments", () => {
  const sha = landed();
  git("tag", "-a", "v1.0.0", "-m", "unsigned", sha);
  refuses(/no signature/, "v1.0.0", "--commit", sha);
  refuses(/not on 'main'/, "v1.2.3", "--commit", commit());
  refuses(/full commit SHA/, "v1.2.3", "--commit", sha.slice(0, 12));
  refuses(/usage/, "v1.2.3");
  refuses(/usage/, "v1.2.3", "--commit", sha, "--force");
  refuses(/not a version tag/, "v1", "--commit", sha);
  expect(published()).toBe("");
});

test("leaves a repository that names its tag owner to that owner", () => {
  for (const [owner, message] of [
    ["user", /release-tag publish/],
    ["github", /its workflow creates the tag/],
  ]) {
    writeFileSync(
      path.join(cwd, ".releasetools.yaml"),
      `release:\n  release_tag_by: ${owner}\n  publish: publish.yml\nprojects:\n  - path: .\n    manifest: package.json\n`,
    );
    refuses(message, "v1.2.3", "--commit", landed());
  }
  expect(published()).toBe("");
});

test("needs one remote or checkout.defaultRemote, and refuses an unreachable one", () => {
  const sha = landed();
  git("remote", "add", "fork", path.join(root, "missing.git"));
  refuses(/expected one remote/, "v1.2.3", "--commit", sha);
  git("config", "checkout.defaultRemote", "fork");
  refuses(/could not/, "v1.2.3", "--commit", sha);
  git("config", "checkout.defaultRemote", "origin");
  expect(run(script, "v1.2.3", "--commit", sha).status).toBe(0);
});

test("passes every other command to the tag helper", () => {
  const sha = commit();
  const result = run(script, "policy", "--commit", sha);
  expect(JSON.parse(result.stdout)).toMatchObject({ policy: null });
  expect(run(script, "nonsense").status).not.toBe(0);
});

test("the launcher runs the newest installed version and passes its arguments", () => {
  expect(run(launcher, "v1.2.3").stderr).toMatch(/no installed release plugin/);
  const install = (home, version) => {
    const bin = path.join(
      root,
      home,
      "plugins/cache/release-tools/release",
      version,
      "bin",
    );
    mkdirSync(bin, { recursive: true });
    const file = path.join(bin, "release-tag");
    writeFileSync(file, `#!/bin/sh\necho ${version} "$@"\n`);
    chmodSync(file, 0o755);
  };
  install(".codex", "0.9.0");
  install(".codex", "0.21.0");
  install(".claude", "0.3.0");
  const copy = path.join(root, "release-tag");
  copyFileSync(launcher, copy);
  expect(run(copy, "v1.2.3", "--commit", "a b").stdout).toBe(
    "0.21.0 v1.2.3 --commit a b\n",
  );
  install(".claude", "0.100.0");
  expect(run(copy, "plan").stdout).toBe("0.100.0 plan\n");
});
