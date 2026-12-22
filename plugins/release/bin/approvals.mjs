// What the user approved for a checkout, from release.json in the directory of
// each agent. Agents guard writes there, and no repository can change it. The
// plugin reads these files and never writes them.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function approvalFiles(home = os.homedir()) {
  return [
    path.join(home, ".claude", "release.json"),
    path.join(
      process.env.CODEX_HOME || path.join(home, ".codex"),
      "release.json",
    ),
  ];
}

/** The main checkout around `dir`, so that linked worktrees share one entry. */
export function checkoutKey(dir) {
  const common = execFileSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
  return path.basename(common) === ".git" ? path.dirname(common) : common;
}

/** Whether either file approves `action`, "tag" or "propose", for the checkout around `dir`. */
export function approved(dir, action) {
  const key = checkoutKey(dir);
  return approvalFiles()
    .map((file) => {
      let value;
      try {
        value = JSON.parse(fs.readFileSync(file, "utf8"))?.[key]?.[action];
      } catch (error) {
        if (error.code === "ENOENT") return false;
        throw Error(`cannot read ${file}: ${error.message}`);
      }
      // A typo must not read as a choice.
      if (value !== undefined && typeof value !== "boolean")
        throw Error(`${file}: ${action} for ${key} must be true or false`);
      return value === true;
    })
    .includes(true);
}

export function missingApproval(dir, action) {
  return `the user has not approved "${action}" for ${checkoutKey(dir)} in release.json, in ~/.claude or the Codex home`;
}
