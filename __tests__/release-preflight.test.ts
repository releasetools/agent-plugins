/*
 * Copyright (c) 2025-2026 Mihai Bojin
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Preflight shows the release rules before writing them and preserves the
 * user's other permissions.
 */

const PREFLIGHT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "plugins",
  "release",
  "skills",
  "preflight",
);
const CODEX = path.join(PREFLIGHT, "codex.mjs");
const RULES = path.join(PREFLIGHT, "rules.json");
const SKILL = fs.readFileSync(path.join(PREFLIGHT, "SKILL.md"), "utf8");
const RELEASE = fs.readFileSync(
  path.join(PREFLIGHT, "..", "release", "SKILL.md"),
  "utf8",
);
const WANTED = JSON.parse(fs.readFileSync(RULES, "utf8")).permissions as {
  allow: string[];
};

/** A `Bash(...)` rule as a whole-command pattern, `*` matching anything. */
function matches(rule: string, command: string): boolean {
  const body = rule.replace(/^Bash\((.*)\)$/, "$1");
  const pattern = body
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${pattern}$`).test(command);
}

/** The jq program the skill runs in `shape`, the text after its target. */
function program(shape: string): string {
  const found = [
    ...SKILL.matchAll(/^jq --slurpfile want RULES '(.+)' TARGET(.*)$/gm),
  ].filter((match) => match[2] === shape);
  expect(found).toHaveLength(1);
  return found[0][1];
}

function jq(source: string, settings: object | null): unknown {
  const args = ["--slurpfile", "want", RULES];
  let input: string[] = [];
  if (settings === null) {
    args.unshift("-n");
    source = `{} | ${source}`;
  } else {
    const file = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "preflight-")),
      "settings.json",
    );
    fs.writeFileSync(file, JSON.stringify(settings));
    input = [file];
  }
  const result = spawnSync("jq", [...args, source, ...input], {
    encoding: "utf8",
  });
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout);
}

describe("/release:preflight", () => {
  it("runs only when called by name, in both clients", () => {
    const front = SKILL.split("---")[1];
    expect(front).toMatch(/^disable-model-invocation: true$/m);
    expect(
      fs.readFileSync(path.join(PREFLIGHT, "agents", "openai.yaml"), "utf8"),
    ).toBe("policy:\n  allow_implicit_invocation: false\n");
  });

  it("pre-approves no write, so the copy reaches the client's prompt", () => {
    const tools = [...SKILL.split("---")[1].matchAll(/^ {2}- (.+)$/gm)].map(
      (match) => match[1],
    );
    for (const tool of tools) {
      expect(["Write", "Edit"]).not.toContain(tool);
      expect(tool).not.toMatch(/^Bash\((cp|mv|tee|mkdir|rm)\b/);
    }
  });

  it("allows the release-tag command, and no direct push", () => {
    expect(WANTED.allow).toEqual(["Bash(release-tag *)"]);
    for (const command of [
      'release-tag v1.2.3 --commit "$RELEASE_SHA"',
      'release-tag app/v1.2.3 --commit "$RELEASE_SHA"',
      "release-tag publish --commit abc --repository https://example.com/a/b",
    ]) {
      expect(WANTED.allow.some((rule) => matches(rule, command))).toBe(true);
    }
    for (const command of ["git push origin refs/tags/v1.2.3", "gw push"]) {
      expect(WANTED.allow.some((rule) => matches(rule, command))).toBe(false);
    }
    expect(RELEASE).toContain('release-tag <tag> --commit "$RELEASE_SHA"');
  });

  it("appends each missing rule once and keeps everything else", () => {
    const held = "Bash(git status)";
    const settings = {
      env: { TOKEN: "x" },
      permissions: { allow: ["Bash(mutex list:*)", held], ask: ["Bash(rm *)"] },
      autoMode: { environment: ["trusted"] },
    };
    const missing = program("");
    const merge = program(" > TEMP");

    expect(jq(missing, settings)).toEqual(WANTED.allow);
    const merged = jq(merge, settings) as typeof settings;
    expect(Object.keys(merged)).toEqual(["env", "permissions", "autoMode"]);
    expect(merged.env).toEqual(settings.env);
    expect(merged.autoMode).toEqual(settings.autoMode);
    expect(merged.permissions).toEqual({
      allow: ["Bash(mutex list:*)", held, ...WANTED.allow],
      ask: ["Bash(rm *)"],
    });
    expect(jq(merge, merged)).toEqual(merged);
    expect(jq(missing, merged)).toEqual([]);
  });

  it("writes every rule into a file that does not exist yet", () => {
    expect(jq(program(" > TEMP"), null)).toEqual({ permissions: WANTED });
  });
});

it("prepares rules that name no plugin version", () => {
  const rules = (client: string) => {
    const result = spawnSync(
      process.execPath,
      [path.join(PREFLIGHT, "../../bin/agent-tags.mjs"), "permissions", client],
      { encoding: "utf8", env: { ...process.env, HOME: "/home/me" } },
    );
    expect(result.status).toBe(0);
    return result.stdout.trim();
  };
  expect(JSON.parse(rules("claude"))).toEqual({ permissions: WANTED });
  expect(rules("codex")).toBe(
    'host_executable(name="release-tag", paths=["/home/me/.local/bin/release-tag"])\n' +
      'prefix_rule(pattern=["release-tag"], decision="allow")',
  );
});

describe("Codex release rules", () => {
  let cwd: string;
  let home: string;
  let target: string;
  let launcher: string;
  beforeEach(() => {
    cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "preflight-")));
    home = path.join(cwd, "codex home");
    target = path.join(home, "rules/release.rules");
    launcher = path.join(cwd, ".local/bin/release-tag");
    // The test job runs before the Codex CLI is installed.
    fs.writeFileSync(
      path.join(cwd, "codex"),
      `#!/bin/sh
set -eu
test "$1 $2 $3 $4" = "execpolicy check --resolve-host-executables --rules"
grep -q 'host_executable(name="release-tag"' "$5"
grep -q 'prefix_rule(pattern=."release-tag".' "$5"
echo "$*" >> checks
if grep -q 'forbidden' "$5"; then
  echo '{"decision":"forbidden"}'
else
  echo '{"decision":"allow"}'
fi
`,
      { mode: 0o700 },
    );
  });
  afterEach(() => fs.rmSync(cwd, { recursive: true, force: true }));

  function run(...args: string[]) {
    return spawnSync(args[0], args.slice(1), {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: cwd,
        CODEX_HOME: home,
        PATH: cwd + path.delimiter + process.env.PATH,
      },
    });
  }
  function preview(scope = "user") {
    const r = run(process.execPath, CODEX, scope);
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    return JSON.parse(r.stdout);
  }

  it("can finish in a separate terminal and validates the installed file", () => {
    const plan = preview();
    expect(plan.target).toBe(target);
    expect(plan.missing).toHaveLength(2);
    expect(plan.launcher).toBe(launcher);
    expect(fs.existsSync(launcher)).toBe(false);
    expect(fs.existsSync(target)).toBe(false);
    expect(run("sh", "-c", plan.install).status).toBe(0);
    expect(fs.readFileSync(target, "utf8")).toBe(
      plan.missing.join("\n") + "\n",
    );
    const checks = fs.readFileSync(path.join(cwd, "checks"), "utf8");
    expect(checks).toContain(target + " -- release-tag publish --commit ");
    expect(checks).toContain(target + " -- " + launcher + " v1.2.3 ");
    expect(fs.readFileSync(launcher, "utf8")).toBe(
      fs.readFileSync(path.join(PREFLIGHT, "launcher.sh"), "utf8"),
    );
    expect(fs.statSync(launcher).mode & 0o777).toBe(0o755);
    expect(preview()).toEqual({ target, missing: [], launcher: null });
  });

  it("updates its own launcher and refuses to replace another program", () => {
    expect(run("sh", "-c", preview().install).status).toBe(0);
    fs.appendFileSync(launcher, "# older\n");
    const plan = preview();
    expect(plan).toMatchObject({ missing: [], launcher });
    expect(run("sh", "-c", plan.install).status).toBe(0);
    expect(preview().launcher).toBe(null);
    fs.writeFileSync(launcher, "#!/bin/sh\n");
    const result = run(process.execPath, CODEX, "user");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Another program");
    expect(fs.readFileSync(launcher, "utf8")).toBe("#!/bin/sh\n");
  });

  it("adds only the missing project rule and preserves existing text", () => {
    expect(run("git", "init", "-q").status).toBe(0);
    const project = path.join(cwd, ".codex/rules/release.rules");
    const [pin, allow] = preview("project").missing;
    fs.mkdirSync(path.dirname(project), { recursive: true });
    const held = "# keep this\n" + allow;
    fs.writeFileSync(project, held);
    const plan = preview("project");
    expect(plan).toMatchObject({ target: project, missing: [pin] });
    expect(run("sh", "-c", plan.install).status).toBe(0);
    expect(fs.readFileSync(project, "utf8")).toBe(held + "\n" + pin + "\n");
    expect(fs.existsSync(target)).toBe(false);
  });

  it("refuses a stale review and leaves a stricter decision in place", () => {
    const plan = preview();
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, "# someone edited this");
    expect(run("sh", "-c", plan.install).status).toBe(1);
    expect(fs.readFileSync(target, "utf8")).toBe("# someone edited this");
    const deny = 'prefix_rule(pattern=["release-tag"], decision="forbidden")\n';
    fs.writeFileSync(target, deny);
    const result = run(process.execPath, CODEX, "user");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("forbidden");
    expect(fs.readFileSync(target, "utf8")).toBe(deny);
  });

  it("refuses a redirected rules directory after review", () => {
    const plan = preview();
    fs.mkdirSync(home);
    fs.symlinkSync(cwd, path.dirname(target), "dir");
    const result = run("sh", "-c", plan.install);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("symbolic link");
    expect(fs.existsSync(path.join(cwd, "release.rules"))).toBe(false);
  });
});
