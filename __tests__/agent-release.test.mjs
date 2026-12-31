import { execFileSync, spawnSync, execFile } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const helper = fileURLToPath(
  new URL("../plugins/release/bin/agent-release.mjs", import.meta.url),
);
let root, cwd, env, sha;
function git(...args) {
  return execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
}
function file(name, text) {
  writeFileSync(path.join(cwd, name), text);
}
function commit() {
  git("add", ".");
  git("commit", "-qm", "change", "--allow-empty");
  sha = git("rev-parse", "HEAD");
}
function publish() {
  commit();
  git("push", "-q", "upstream", "main");
}
function run(...args) {
  const r = spawnSync(process.execPath, [helper, ...args], {
    cwd,
    env,
    encoding: "utf8",
  });
  if (r.status !== 0) throw Error(r.stderr);
  return r.stdout;
}
function check(version = "1.0.0", project = ".") {
  return [
    "prechecks",
    version,
    "--commit",
    sha,
    "--path",
    project,
    "--branch",
    "main",
    "--remote",
    "upstream",
  ];
}
function tag(name) {
  git("tag", name);
  git("push", "-q", "upstream", "refs/tags/" + name);
}
beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "agent-release-")));
  cwd = path.join(root, "repo");
  mkdirSync(cwd);
  env = {
    ...process.env,
    HOME: root,
    GIT_CONFIG_NOSYSTEM: "1",
    PATH: root + path.delimiter + process.env.PATH,
  };
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.org");
  git("init", "-q", "--bare", path.join(root, "remote"));
  git("remote", "add", "upstream", path.join(root, "remote"));
  publish();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("prechecks require a clean pinned checkout in the fetched branch history", () => {
  git("switch", "-q", "--detach");
  expect(run(...check())).toMatch(/passed/);
  expect(() => run(...check("v1.0.0"))).toThrow(/bare/);
  expect(() => run(...check("0.0.0"))).toThrow(/must follow/);
  file("dirty", "untracked");
  expect(() => run(...check())).toThrow(/dirty/);
  const previous = check();
  commit();
  expect(() => run(...previous)).toThrow(/differs/);
  expect(() => run(...check())).toThrow(/merge-base/);
  git("remote", "set-url", "upstream", path.join(root, "missing"));
  expect(() => run(...check())).toThrow(/ls-remote/);
});
test("remote tags are compared by project and SemVer, including unfinished prereleases", () => {
  file(
    ".releasetools.yaml",
    'projects:\n  - path: [app, lib]\n    manifest: VERSION\n    tag: "{project}/v{version}"\n',
  );
  publish();
  for (const t of [
    "lib/v9.0.0",
    "app/v1.0.0-rc.2",
    "app/v1.0.0-rc.10",
    "app/v1",
  ]) {
    tag(t);
    git("tag", "-d", t);
  }
  expect(() => run(...check("1.0.0-rc.2", "app"))).toThrow(/already exists/);
  expect(() => run(...check("1.0.0-rc.9", "app"))).toThrow(/must follow/);
  expect(() => run(...check("1.0.1", "app"))).toThrow(/prerelease/);
  expect(run(...check("1.0.0", "app"))).toContain("app/v1.0.0");
  expect(() => run(...check("1.0.0", "missing"))).toThrow(/declared/);
});
test("only a registry 404 at the expanded URL permits release", async () => {
  let status = 404;
  const server = createServer((req, res) => {
    res.writeHead(req.url === "/1.0.0" ? status : 400);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    file(
      ".releasetools.yaml",
      "release:\n  registry: http://127.0.0.1:" +
        server.address().port +
        "/{version}\n",
    );
    publish();
    const request = () =>
      promisify(execFile)(process.execPath, [helper, ...check()], { cwd, env });
    await expect(request()).resolves.toMatchObject({
      stdout: expect.stringContaining("passed"),
    });
    status = 200;
    await expect(request()).rejects.toThrow(/already carries/);
    status = 503;
    await expect(request()).rejects.toThrow(/503/);
  } finally {
    server.close();
  }
});
test("bump uses the committed project command and checks all manifests on every run", () => {
  mkdirSync(path.join(cwd, "app"));
  const config =
    "projects:\n  - path: app\n    manifest: [package.json, VERSION]\n    bump: ";
  file(
    ".releasetools.yaml",
    config +
      'echo \'{"version":"{version}"}\' > package.json && echo {version} > VERSION && echo ran >> runs\n',
  );
  file("app/package.json", '{"version":"0.1.0","dependency":"1.0.0"}');
  file("app/VERSION", "0.1.0");
  commit();
  const bump = (version = "1.0.0") =>
    run("bump", version, "--commit", sha, "--path", "app");
  file(".releasetools.yaml", config + "exit 1 # {version}\n");
  expect(() => bump("1.0.0; exit")).toThrow(/bare/);
  expect(bump()).toMatch(/Running/);
  expect(bump()).toMatch(/already declare/);
  expect(readFileSync(path.join(cwd, "app/runs"), "utf8")).toBe("ran\n");
  file("app/VERSION", "0.1.0");
  file(".releasetools.yaml", config + "echo {version}\n");
  commit();
  expect(() => bump()).toThrow(/VERSION does not declare/);
  file(".releasetools.yaml", config + "false {version}\n");
  commit();
  expect(() => bump()).toThrow(/Command failed/);
});
test("workflow wait accepts only success for the requested SHA and workflow", () => {
  writeFileSync(
    path.join(root, "gh"),
    '#!/bin/sh\n[ "$1 $2 $3 $4 $5 $6" = "run list --commit ' +
      sha +
      ' --workflow tests.yml" ] || exit 1\ncat runs\n',
    { mode: 0o755 },
  );
  function wait(rows) {
    file("runs", JSON.stringify(rows));
    return run("await-workflow", sha, "tests.yml", "--timeout", "0");
  }
  const ok = { headSha: sha, status: "completed", conclusion: "success" };
  expect(wait([ok])).toMatch(/passed/);
  expect(() => wait([])).toThrow(/Timed out/);
  expect(() => wait([{ ...ok, status: "queued" }])).toThrow(/Timed out/);
  expect(() => wait([{ ...ok, headSha: "another" }])).toThrow(
    /Invalid workflow/,
  );
  expect(() => wait([{ ...ok, conclusion: "cancelled" }, ok])).toThrow(
    /cancelled/,
  );
});
