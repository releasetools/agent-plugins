import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const helper = fs.realpathSync(
  new URL("../../bin/agent-tags.mjs", import.meta.url),
);
// Codex puts no plugin command on PATH, and a plugin's path changes with its
// version. The rules name this fixed launcher instead.
const launcher = path.join(os.homedir(), ".local", "bin", "release-tag");
const launcherText = fs.readFileSync(
  new URL("launcher.sh", import.meta.url),
  "utf8",
);

function run(command, ...args) {
  return execFileSync(command, args, {
    encoding: "utf8",
    stdio: "pipe",
  }).trimEnd();
}

function check(file) {
  for (const command of [
    ["release-tag", "publish", "--commit", "a".repeat(40)],
    [launcher, "v1.2.3", "--commit", "a".repeat(40)],
  ]) {
    const result = run(
      "codex",
      "execpolicy",
      "check",
      "--resolve-host-executables",
      "--rules",
      file,
      "--",
      ...command,
    );
    const { decision } = JSON.parse(result);
    if (decision !== "allow")
      throw Error(
        command.join(" ") + " received " + (decision ?? "no decision"),
      );
  }
}

function current(target) {
  const directory = path.dirname(target);
  for (const dir of [path.dirname(directory), directory]) {
    if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink())
      throw Error("Refusing a symbolic link at " + dir);
  }
  return regular(target);
}

function regular(target) {
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1)
    throw Error("Refusing a link or special file at " + target);
  return fs.readFileSync(target, "utf8");
}

/** What is at the launcher's path, or null. Another program there is refused. */
function installedLauncher() {
  const text = regular(launcher);
  if (text !== null && !text.includes("\n# release-tag launcher: "))
    throw Error("Another program is installed at " + launcher);
  return text;
}

function preflight(args) {
  const [scope, option, review] = args;
  if (
    !["user", "project"].includes(scope) ||
    !(args.length === 1 || (args.length === 3 && option === "--install"))
  )
    throw Error(
      "Expected user or project, optionally followed by --install REVIEW",
    );
  const home =
    scope === "user"
      ? path.resolve(
          process.env.CODEX_HOME || path.join(os.homedir(), ".codex"),
        )
      : path.join(run("git", "rev-parse", "--show-toplevel"), ".codex");
  const directory = path.join(home, "rules");
  const target = path.join(directory, "release.rules");
  const before = current(target);
  const held = new Set((before ?? "").split(/\r?\n/));
  const missing = run(process.execPath, helper, "permissions", "codex")
    .split("\n")
    .filter((line) => !held.has(line));
  const present = installedLauncher();
  const write = present === launcherText ? null : launcher;
  if (!missing.length && !write) {
    check(target);
    return { target, missing, launcher: write };
  }

  const addition = missing.length
    ? (before && !before.endsWith("\n") ? "\n" : "") + missing.join("\n") + "\n"
    : "";
  const candidate = (before ?? "") + addition;
  const id = hash(
    "sha256",
    JSON.stringify([scope, target, before, addition, present, launcherText]),
  );
  const stale = "The reviewed rules changed. Run preflight again.";
  if (option && review !== id) throw Error(stale);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "release-preflight-"));
  try {
    const file = path.join(temp, "release.rules");
    fs.writeFileSync(file, candidate, { mode: 0o600 });
    check(file);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  if (!option) {
    const script = "'" + import.meta.filename.replaceAll("'", "'\\''") + "'";
    return {
      target,
      missing,
      launcher: write,
      install: ["node", script, scope, "--install", id].join(" "),
    };
  }

  if (write) {
    if (installedLauncher() !== present) throw Error(stale);
    fs.mkdirSync(path.dirname(launcher), { recursive: true });
    const temporary = launcher + "." + process.pid;
    fs.writeFileSync(temporary, launcherText, { flag: "wx", mode: 0o755 });
    fs.renameSync(temporary, launcher);
  }
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (current(target) !== before) throw Error(stale);
  const { O_WRONLY, O_APPEND, O_NOFOLLOW } = fs.constants;
  fs.writeFileSync(target, addition, {
    flag: before === null ? "wx" : O_WRONLY | O_APPEND | O_NOFOLLOW,
    mode: 0o600,
  });
  if (fs.readFileSync(target, "utf8") !== candidate)
    throw Error("Check the installed rules at " + target);
  check(target);
  return { target, missing: [], launcher: null };
}

try {
  console.log(JSON.stringify(preflight(process.argv.slice(2))));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
