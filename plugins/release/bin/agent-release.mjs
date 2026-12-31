#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { versionIn } from "./agent-notes.mjs";
import {
  declaration,
  git,
  selectProject,
  revision,
} from "./release-project.mjs";
import config from "./releasetools-config.cjs";

function releaseVersion(text) {
  // The skill accepts bare versions whose exact spelling can trigger a release.
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(text)) return null;
  return config.parseVersion(text);
}

async function prechecks({ remote, branch }, version, declared, prefix) {
  if (!remote || !git("remote").trim().split("\n").includes(remote))
    throw Error("Select the configured release remote with --remote");
  if (
    !branch ||
    (declared?.release.branch && branch !== declared.release.branch)
  )
    throw Error("Expected the release branch in --branch");
  git("check-ref-format", "refs/heads/" + branch);
  const tag = prefix + "v" + version;
  git("check-ref-format", "refs/tags/" + tag);
  if (git("status", "--porcelain"))
    throw Error("The working tree is dirty. Commit or stash first.");
  if (git("rev-parse", "--is-shallow-repository").trim() !== "false")
    throw Error(
      "Fetch the full history before releasing from a shallow clone.",
    );

  // One remote read proves both tag availability and the latest version.
  const start = "refs/tags/" + prefix + "v";
  const refs = git("ls-remote", "--refs", "--tags", "--", remote, start + "*");
  let latest;
  for (const row of refs.trim().split("\n").filter(Boolean)) {
    const ref = row.split("\t")[1];
    if (!ref?.startsWith(start)) throw Error("Unexpected remote tag record");
    const name = ref.slice(start.length);
    if (name === version) throw Error(tag + " already exists on " + remote);
    const parsed = releaseVersion(name);
    if (
      parsed &&
      (!latest || config.compareVersions(parsed, latest.parsed) > 0)
    )
      latest = { name, parsed };
  }
  latest ??= { name: "0.0.0", parsed: config.parseVersion("0.0.0") };
  if (config.compareVersions(releaseVersion(version), latest.parsed) <= 0)
    throw Error(version + " must follow " + latest.name);
  if (
    latest.parsed.prerelease.length &&
    latest.name.split("-")[0] !== version.split("-")[0]
  )
    throw Error("Finish the prerelease series " + latest.name + " first");
  git("fetch", "--quiet", "--no-tags", "--", remote, "refs/heads/" + branch);
  git("merge-base", "--is-ancestor", "HEAD", "FETCH_HEAD");
  const registry = declared?.release.registry;
  if (registry) {
    const url = registry.replaceAll("{version}", version);
    const response = await fetch(url, {
      headers: {
        "user-agent":
          "releasetools/agent-plugins (https://github.com/releasetools/agent-plugins)",
      },
      signal: AbortSignal.timeout(30000),
    });
    await response.body?.cancel();
    if (response.status === 200)
      throw Error("Registry already carries " + version);
    if (response.status !== 404)
      throw Error("Registry returned " + response.status + ", expected 404");
  }
  console.log("Prechecks passed for " + tag + " on " + remote + "/" + branch);
}

function bump(project, group, version) {
  if (!group?.bump) throw Error("No bump command declared for " + project);
  const cwd = realpathSync(project || ".");
  if (cwd !== path.resolve(project))
    throw Error("Expected a project directory without symlinks");
  function matches(file) {
    const name = path.join(cwd, file);
    if (realpathSync(name) !== name)
      throw Error("Expected a regular manifest at " + name);
    return versionIn(file, readFileSync(name, "utf8")) === version;
  }
  if (group.manifest.every(matches)) {
    console.log("Manifests already declare " + version);
    return;
  }
  // Only the pinned project declaration supplies shell code.
  const command = group.bump.replaceAll("{version}", version);
  console.log("Running " + command);
  execFileSync("bash", ["-c", command], { cwd, stdio: "inherit" });
  for (const file of group.manifest)
    if (!matches(file))
      throw Error(file + " does not declare " + version + " after the bump");
  console.log(git("status", "--porcelain", "--", project || ".").trimEnd());
}

async function awaitWorkflow(sha, workflow, timeout = "1800") {
  if (
    !workflow ||
    !/^\d+$/.test(timeout) ||
    !Number.isSafeInteger(Number(timeout) * 1000)
  )
    throw Error("Expected a workflow and an integer timeout in seconds");
  const deadline = Date.now() + Number(timeout) * 1000;
  for (;;) {
    const rows = JSON.parse(
      execFileSync(
        "gh",
        [
          "run",
          "list",
          "--commit",
          sha,
          "--workflow",
          workflow,
          "--limit",
          "1",
          "--json",
          "headSha,status,conclusion,url",
        ],
        { encoding: "utf8", timeout: Math.max(1000, deadline - Date.now()) },
      ),
    );
    if (
      !Array.isArray(rows) ||
      (rows.length && (rows[0]?.headSha !== sha || !rows[0].status))
    )
      throw Error("Invalid workflow result for " + sha);
    const run = rows[0];
    const label = workflow + " on " + sha;
    if (run?.status === "completed") {
      if (run.conclusion !== "success")
        throw Error(
          label + " ended with " + run.conclusion + " " + (run.url ?? ""),
        );
      console.log(label + " passed");
      return;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw Error("Timed out waiting for " + label);
    console.error(
      "Waiting for " + label + " (" + (run?.status ?? "not started") + ")",
    );
    await sleep(Math.min(15000, remaining));
  }
}

async function main([command, value, ...args]) {
  if (command === "await-workflow") {
    const [workflow, ...flags] = args;
    const { values } = parseArgs({
      args: flags,
      options: { timeout: { type: "string" } },
    });
    return awaitWorkflow(revision(value), workflow, values.timeout);
  }
  const options = {
    commit: { type: "string" },
    path: { type: "string", default: "." },
  };
  if (command === "prechecks")
    Object.assign(options, {
      remote: { type: "string" },
      branch: { type: "string" },
    });
  else if (command !== "bump")
    throw Error("Expected prechecks, bump or await-workflow");
  const { values } = parseArgs({ args, options });
  if (!releaseVersion(value)) throw Error("Expected a bare release version");
  if (git("rev-parse", "--show-prefix").trim())
    throw Error("Run at the repository root");
  const commit = revision(values.commit);
  if (git("rev-parse", "HEAD").trim() !== commit)
    throw Error("HEAD differs from the release base");
  const declared = declaration(commit);
  const { directory, group, tagPrefix } = selectProject(declared, values.path);
  if (command === "prechecks")
    return prechecks(values, value, declared, tagPrefix);
  bump(directory, group, value);
}
main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
