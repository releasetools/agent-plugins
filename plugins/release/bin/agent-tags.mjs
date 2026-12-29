#!/usr/bin/env node
import { once } from "node:events";
import { createInterface } from "node:readline";
import { execFileSync, spawn } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";
import { readFileSync, realpathSync } from "node:fs";
import { changelogVersions, versionIn } from "./agent-notes.mjs";
import { approved, missingApproval } from "./approvals.mjs";
import config from "./releasetools-config.cjs";

function git(...args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    env: { ...process.env, GIT_NO_REPLACE_OBJECTS: "1" },
    maxBuffer: 64 * 1024 * 1024,
  });
}
function revision(value) {
  if (
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(value) ||
    git("cat-file", "-t", value).trim() !== "commit"
  )
    throw Error("Expected a full commit SHA");
  return value;
}
function fileAt(commit, file) {
  const entry = git("ls-tree", "-z", commit, "--", ":(top,literal)" + file);
  if (!entry) return null;
  if (!/^100(?:644|755) blob /.test(entry))
    throw Error("Expected a regular file at " + file);
  return git("cat-file", "blob", commit + ":" + file);
}
function settings(commit) {
  const text = fileAt(commit, config.CONFIG_FILE);
  if (text === null && fileAt(commit, config.MISSPELLED) !== null)
    throw Error("Rename " + config.MISSPELLED + " to " + config.CONFIG_FILE);
  return text === null ? null : config.settingsFrom(text, config.CONFIG_FILE);
}
function declaration(commit) {
  const declared = settings(commit);
  const toolfile = fileAt(commit, ".toolfile");
  if (toolfile !== null && /^\s*\[\s*releasetools\s*\]/mu.test(toolfile))
    throw Error(
      "Move release_tag_by from .toolfile to release: in " +
        config.CONFIG_FILE +
        ", as .releasetools/mind-the-diff/0.19.0.md in the release plugin says",
    );
  return (
    declared && {
      ...declared,
      releaseTagBy: declared.release.release_tag_by ?? null,
    }
  );
}
function byWorkflow(policy) {
  return policy === "github" || policy === "ci";
}
function policyOf(declared) {
  const policy = declared?.releaseTagBy ?? null;
  if (policy === "user") {
    if (!declared.projects.length)
      throw Error("release_tag_by user needs declared projects");
    for (const group of declared.projects)
      for (const project of group.path)
        config.projectTagPrefix(declared.projects, project);
  }
  return {
    configured: declared !== null,
    branch: declared?.release.branch ?? null,
    policy,
  };
}
function lines(text) {
  return text.trimEnd().split("\n").filter(Boolean);
}
function remoteTip(url, branch) {
  git("check-ref-format", "refs/heads/" + branch);
  const ref = "refs/heads/" + branch;
  const listing = git("ls-remote", "--refs", "--", url, ref).trim().split("\t");
  if (listing[1] !== ref) throw Error("Remote branch unavailable: " + branch);
  git(
    "fetch",
    "--no-tags",
    "--no-write-fetch-head",
    "--refmap=",
    "--",
    url,
    ref,
  );
  return revision(listing[0]);
}
function repositoryOf(url) {
  if (path.isAbsolute(url)) return realpathSync(url);
  // These transports share a project namespace on GitHub and GitLab.
  const match =
    /^(?:https:\/\/|ssh:\/\/git@|git@)((?:github|gitlab)\.[a-z0-9.-]+)([/:])([\w.-]+(?:\/[\w.-]+)+)$/iu.exec(
      url,
    );
  if (
    !match ||
    (url.startsWith("git@") ? ":" : "/") !== match[2] ||
    match[3].split("/").some((part) => part === "." || part === "..")
  )
    throw Error("Cannot identify publication repository");
  return match[1].toLowerCase() + "/" + match[3].replace(/\.git$/u, "");
}
function synchronize(expected) {
  if (git("rev-parse", "--is-shallow-repository").trim() !== "false")
    throw Error("A complete release history is required");
  const remotes = lines(git("remote"));
  let configured;
  try {
    configured = git("config", "--get", "checkout.defaultRemote").trimEnd();
  } catch (error) {
    if (error.status !== 1) throw error;
  }
  const remote = configured || (remotes.length === 1 && remotes[0]);
  if (!remotes.includes(remote))
    throw Error("Cannot select an unambiguous publication remote");
  const urls = lines(git("remote", "get-url", "--push", "--all", "--", remote));
  if (urls.length !== 1)
    throw Error("Expected one publication destination for " + remote);
  const url = urls[0];
  if (expected !== undefined) {
    const fetchUrls = lines(git("remote", "get-url", "--all", "--", remote));
    const repository = repositoryOf(expected);
    if (
      fetchUrls.length !== 1 ||
      repositoryOf(fetchUrls[0]) !== repository ||
      repositoryOf(url) !== repository
    )
      throw Error(
        "Publication repository differs from the confirmed repository",
      );
  }
  // Freeze the checked destination for the named remote that pre-push hooks receive.
  const pushConfig = [
    "-c",
    "remote." + remote + ".pushurl=",
    "-c",
    "remote." + remote + ".pushurl=" + url,
  ];
  if (
    expected &&
    git(
      ...pushConfig,
      "remote",
      "get-url",
      "--push",
      "--all",
      "--",
      remote,
    ).trimEnd() !== url
  )
    throw Error("Cannot pin the confirmed publication repository");
  const head = /^ref: refs\/heads\/(.+)\tHEAD$/m.exec(
    git("ls-remote", "--symref", "--", url, "HEAD"),
  )?.[1];
  if (!head) throw Error("Cannot resolve remote default branch");
  let tip = remoteTip(url, head);
  let declared = declaration(tip);
  const branch = declared?.release.branch ?? head;
  if (branch !== head) {
    tip = remoteTip(url, branch);
    declared = declaration(tip);
    if ((declared?.release.branch ?? head) !== branch)
      throw Error("Release branches disagree");
  }
  return {
    remote,
    pushConfig,
    url,
    branch,
    tip,
    declared,
    history: lines(git("rev-list", "--first-parent", tip)),
  };
}
function projects(declared) {
  const result = new Map();
  for (const group of declared?.projects ?? [])
    for (const raw of group.path) {
      const project = raw
        .split("/")
        .filter((p) => p && p !== ".")
        .join("/");
      if (!result.has(project)) result.set(project, group);
    }
  return result;
}
function manifest(commit, project, group) {
  const manifests = [];
  let version;
  for (const file of group.manifest) {
    const name = path.posix.join(project, file);
    const text = fileAt(commit, name);
    if (text === null) continue;
    const found = versionIn(file, text);
    if (
      found !== found.trim() ||
      found.startsWith("v") ||
      !config.parseVersion(found)
    )
      throw Error("Invalid manifest version at " + commit + ":" + name);
    if (version !== undefined && version !== found)
      throw Error("Conflicting manifests at " + commit + ":" + project);
    version = found;
    manifests.push(name);
  }
  if (!manifests.length)
    throw Error("No readable manifest at " + commit + ":" + project);
  return { version, manifests };
}
function firstParent(commit) {
  return git("rev-list", "--parents", "-1", commit).trim().split(" ")[1];
}
function transitions(commit, declared, parent = firstParent(commit)) {
  const result = [];
  // The parent of the commit that removes .toolfile still has it, so only its projects are read.
  const before = projects(parent ? settings(parent) : null);
  const after = projects(declared);
  for (const [project, group] of after) {
    const { version, manifests } = manifest(commit, project, group);
    const previous = before.has(project)
      ? manifest(parent, project, before.get(project)).version
      : null;
    if (previous !== null) {
      const order = config.compareVersions(
        config.parseVersion(version),
        config.parseVersion(previous),
      );
      if (order < 0)
        throw Error("Version decreased at " + commit + ":" + project);
      if (!order) continue;
    } else if (
      parent &&
      group.manifest.some(
        (file) => fileAt(parent, path.posix.join(project, file)) !== null,
      )
    ) {
      throw Error("Unmapped previous project at " + parent + ":" + project);
    }
    if (group.changelog) {
      const log = fileAt(commit, path.posix.join(project, group.changelog));
      if (log === null || !changelogVersions(log).includes(version))
        throw Error(
          "Missing changelog version " +
            version +
            " at " +
            commit +
            ":" +
            project,
        );
    }
    const tag =
      config.projectTagPrefix(declared.projects, project) + "v" + version;
    result.push({ project, version, tag, commit, manifests });
  }
  return result;
}
function verifyTag(oid, tag, commit) {
  if (git("cat-file", "-t", oid).trim() !== "tag") return false;
  const header = git("cat-file", "tag", oid).split("\n\n", 1)[0].split("\n");
  if (
    !header.includes("tag " + tag) ||
    !header.includes("object " + commit) ||
    !header.includes("type commit")
  )
    return false;
  try {
    git("verify-tag", oid);
    return true;
  } catch {
    return false;
  }
}
function workflowTarget(oid, candidate, tip) {
  const read = (args) => {
    try {
      return { status: 0, stdout: git(...args) };
    } catch (error) {
      if (args[0] === "merge-base" && error.status === 1)
        return { status: 1, stdout: "" };
      throw error;
    }
  };
  const origin = config.releaseCommitOf(read, oid, tip);
  return (
    origin !== null &&
    git("rev-parse", origin + "^{commit}").trim() === candidate.commit
  );
}
function inspect(url, candidate, policy = "user", tip = null, expectedOid) {
  const ref = "refs/tags/" + candidate.tag;
  git("check-ref-format", ref);
  const local = git("for-each-ref", "--format=%(refname)%09%(objectname)", ref)
    .split("\n")
    .find((line) => line.startsWith(ref + "\t"))
    ?.split("\t")[1];
  const remote = git("ls-remote", "--refs", "--", url, ref).trim().split("\t");
  const remoteOid = remote[0] || null;
  if (remoteOid && remote[1] !== ref)
    throw Error("Unexpected remote ref " + remote[1]);
  if (remoteOid)
    git(
      "fetch",
      "--no-tags",
      "--no-write-fetch-head",
      "--refmap=",
      "--",
      url,
      ref,
    );
  const objects = new Set([local, remoteOid].filter(Boolean));
  const valid = [...objects].every((oid) =>
    byWorkflow(policy)
      ? workflowTarget(oid, candidate, tip)
      : verifyTag(oid, candidate.tag, candidate.commit),
  );
  return {
    ...candidate,
    state:
      !valid || (expectedOid && remoteOid && expectedOid !== remoteOid)
        ? "conflict"
        : remoteOid
          ? "published"
          : local
            ? "local-only"
            : "missing",
  };
}
function workflowRepository(url) {
  const repo =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(
      url,
    )?.[1];
  if (!repo)
    throw Error("Cannot identify GitHub repository for configured workflow");
  return repo;
}
function ownerAudit(repo, name, candidate, singleProject) {
  const runs = JSON.parse(
    execFileSync(
      "gh",
      [
        "run",
        "list",
        "--repo",
        repo,
        "--workflow",
        name,
        "--limit",
        "100",
        "--json",
        "displayTitle,event,headSha,headBranch,status,conclusion",
      ],
      { encoding: "utf8" },
    ),
  );
  const title = "Release v" + candidate.version;
  const run = runs.find(
    (r) =>
      (r.event === "push" &&
        r.headBranch === candidate.tag &&
        r.headSha === candidate.commit) ||
      (singleProject &&
        r.event === "workflow_dispatch" &&
        r.displayTitle === title + " at " + candidate.commit),
  );
  const outcome = (r) =>
    r.status === "completed" ? r.conclusion || "unconfirmed" : "pending";
  if (run) {
    const result = outcome(run);
    return result === "success"
      ? { assessment: "missing-after-workflow" }
      : { state: "unconfirmed", assessment: "workflow-" + result };
  }
  const ambiguous = runs.find(
    (r) =>
      r.event === "workflow_dispatch" &&
      (r.displayTitle === title || r.displayTitle === title + " at HEAD"),
  );
  return {
    state: "unconfirmed",
    assessment: "workflow-unconfirmed",
    ...(singleProject && ambiguous && { observed: outcome(ambiguous) }),
  };
}
function workflow(repo, name, candidate, kind, branch) {
  const gh = (...args) =>
    execFileSync("gh", [...args, "--repo", repo], { encoding: "utf8" });
  const args = [
    "run",
    "list",
    "--workflow",
    name,
    "--limit",
    "100",
    "--json",
    "databaseId,displayTitle,headSha,headBranch,event,status,conclusion",
  ];
  const findRun = () => {
    const run = JSON.parse(gh(...args, "--commit", candidate.commit)).find(
      (r) =>
        r.headSha === candidate.commit &&
        (kind !== "checks"
          ? r.event === "push" && r.headBranch === candidate.tag
          : r.event !== "workflow_dispatch" &&
            !r.event.startsWith("pull_request")),
    );
    if (run || kind !== "checks") return run;
    return JSON.parse(
      gh(...args, "--event", "workflow_dispatch", "--branch", branch),
    ).find(
      (r) =>
        r.event === "workflow_dispatch" &&
        r.headBranch === branch &&
        r.displayTitle === "Validate at " + candidate.commit,
    );
  };
  let run = findRun();
  const deadline = Date.now() + 120_000;
  while (!run && Date.now() < deadline) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
    run = findRun();
  }
  if (!run) return "pending";
  if (run.status === "completed") return run.conclusion;
  try {
    gh("run", "watch", String(run.databaseId), "--exit-status");
  } catch (error) {
    const finished = JSON.parse(
      gh("run", "view", String(run.databaseId), "--json", "conclusion,status"),
    );
    if (finished.status !== "completed") throw error;
    return finished.conclusion;
  }
  return "success";
}
function permissionRules(client) {
  // Neither rule names a plugin version, so an upgrade needs no new rule.
  if (client === "codex") {
    const launcher = path.join(homedir(), ".local", "bin", "release-tag");
    // Codex matches an absolute path by its file name, in any directory,
    // unless host_executable names the paths it may have.
    return (
      'host_executable(name="release-tag", paths=' +
      JSON.stringify([launcher]) +
      ")\n" +
      'prefix_rule(pattern=["release-tag"], decision="allow")'
    );
  }
  if (client !== "claude")
    throw Error("Expected permissions claude or permissions codex");
  return JSON.parse(
    readFileSync(
      new URL("../skills/preflight/rules.json", import.meta.url),
      "utf8",
    ),
  );
}
async function pushVerified(remote, pushConfig, verified) {
  const tx = spawn("git", ["update-ref", "--no-deref", "--stdin"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const closed = once(tx, "close");
  const replies = createInterface({ input: tx.stdout });
  try {
    tx.stdin.write(
      "start\n" +
        [...verified]
          .map(([ref, oid]) => "verify " + ref + " " + oid + "\n")
          .join("") +
        "prepare\n",
    );
    for await (const reply of replies) {
      if (reply !== "prepare: ok") continue;
      const refs = [...verified.keys()];
      if (git("for-each-ref", "--format=%(symref)", ...refs).trim())
        throw Error("Publication requires direct tag refs");
      git(
        ...pushConfig,
        "push",
        "--atomic",
        "--no-follow-tags",
        "--",
        remote,
        ...refs.map((ref) => ref + ":" + ref),
      );
      return;
    }
    throw Error("Could not lock the verified release tags");
  } finally {
    tx.stdin.end();
    await closed;
  }
}
async function main([command, ...args]) {
  if (command === "check-project") {
    const project = args.shift();
    const commit =
      args[0] === "--commit" ? revision(args.splice(0, 2)[1]) : "HEAD";
    const dispatch = args[0] === "--dispatch";
    if (!project || args.length !== Number(dispatch))
      throw Error("Expected check-project PROJECT [--commit SHA] [--dispatch]");
    const declared = declaration(commit);
    const groups = declared?.projects ?? [];
    // A repository that declares no project is one project, at its root.
    if (!groups.length && path.posix.normalize(project + "/") !== "./")
      throw Error(
        project +
          " is not declared: add it to projects in " +
          config.CONFIG_FILE,
      );
    const tagPrefix = groups.length
      ? config.projectTagPrefix(groups, project)
      : "";
    if (dispatch && projects(declared).size > 1)
      throw Error(
        "The workflow inputs cannot identify " +
          project +
          " in a multi-project dispatch",
      );
    return { project, ...policyOf(declared), tagPrefix };
  }
  if (command === "impact") {
    if (args.length !== 4 || args[0] !== "--base" || args[2] !== "--commit")
      throw Error("Expected impact --base TARGET_SHA --commit REVIEW_SHA");
    const base = revision(args[1]);
    const tree = git(
      "merge-tree",
      "--write-tree",
      base,
      revision(args[3]),
    ).trim();
    const declared = declaration(tree);
    const policy = policyOf(declared);
    return {
      ...policy,
      changesVersion:
        policy.policy === "user"
          ? transitions(tree, declared, base).length > 0
          : null,
      approved: approved(process.cwd(), "tag"),
    };
  }
  if (command === "permissions" && args.length === 1)
    return permissionRules(args[0]);
  if (command === "policy" && args.length === 2 && args[0] === "--commit")
    return policyOf(declaration(revision(args[1])));
  if (command === "tag-prefix" && args.length === 3 && args[1] === "--commit") {
    const declared = declaration(revision(args[2]));
    const prefixes = config.projectTagPrefixes(declared?.projects ?? []);
    if (![...prefixes.values()].includes(args[0]))
      throw Error(
        "no project in " +
          config.CONFIG_FILE +
          " is tagged " +
          args[0] +
          "v{version}",
      );
    return { tagPrefix: args[0] };
  }
  let commits = [];
  let range;
  let repository;
  if (command === "publish") {
    if (args.at(-2) !== "--repository" || !args.at(-1))
      throw Error("Expected the confirmed --repository URL after the commits");
    repository = args.splice(-2)[1];
  }
  if (
    command === "missing" &&
    args.length === 4 &&
    args[0] === "--since" &&
    args[2] === "--until"
  )
    range = [args[1], args[3]];
  else if (
    ["plan", "publish"].includes(command) &&
    args.length &&
    !(args.length % 2)
  ) {
    for (let i = 0; i < args.length; i += 2) {
      if (args[i] !== "--commit") throw Error("Expected --commit COMMIT");
      commits.push(args[i + 1]);
    }
  } else
    throw Error("Expected policy, plan, publish or missing with exact commits");
  const { remote, pushConfig, url, branch, tip, declared, history } =
    synchronize(repository);
  for (const sha of range ?? commits) revision(sha);
  const metadata = { ...policyOf(declared), branch, tip };
  if (range) {
    const start = history.indexOf(range[0]),
      end = history.indexOf(range[1]);
    if (start < 0 || end < 0 || end > start)
      throw Error("Expected a first-parent history range");
    commits = history.slice(end, start).reverse();
  }
  if (commits.some((sha) => !history.includes(sha)))
    throw Error("Commit outside first-parent release history");
  if (!range && metadata.policy !== "user")
    return command === "publish"
      ? {
          ...metadata,
          tags: [],
          error: "Only release_tag_by: user permits publication by this helper",
        }
      : { ...metadata, tags: [] };
  // release_tag_by comes from the repository, so it cannot authorize the user's signature.
  if (command === "publish" && !approved(process.cwd(), "tag"))
    throw Error(missingApproval(process.cwd(), "tag"));
  let tags = [];
  const seen = new Set();
  for (const commit of new Set(commits)) {
    const historical = declaration(commit);
    const policy = policyOf(historical).policy;
    if (!range && policy !== metadata.policy)
      throw Error("Release policy changed since " + commit);
    if (!historical && range)
      throw Error("No historical declaration at " + commit);
    for (const candidate of transitions(commit, historical)) {
      if (
        !range &&
        config.projectTagPrefix(declared.projects, candidate.project) !==
          config.projectTagPrefix(historical.projects, candidate.project)
      )
        throw Error("Release namespace changed since " + commit);
      if (seen.has(candidate.tag))
        throw Error("Version reused: " + candidate.tag);
      seen.add(candidate.tag);
      const row = { ...inspect(url, candidate, policy, tip), policy };
      if (range && row.state !== "published") {
        if (policy === null) row.assessment = "unreleased-candidate";
        if (
          byWorkflow(policy) &&
          ["missing", "local-only"].includes(row.state)
        ) {
          Object.assign(
            row,
            ownerAudit(
              workflowRepository(url),
              historical.release.publish,
              candidate,
              projects(historical).size === 1,
            ),
          );
        }
      }
      if (!range || row.state !== "published") tags.push(row);
    }
  }
  if (command === "publish") {
    if (tags.some((row) => row.state === "conflict"))
      return { ...metadata, tags, error: "Conflicting release tags" };
    const selected = tags.filter((row) => row.state !== "published");
    const repo =
      (tags.length && declared.release.publish) ||
      (selected.length && declared.release.checks)
        ? workflowRepository(url)
        : null;
    if (declared.release.publish && selected.length > 3)
      return {
        ...metadata,
        tags,
        error:
          "GitHub starts tag workflows for at most three new tags in one atomic push",
      };
    for (const row of selected)
      if (
        declared.release.checks &&
        workflow(repo, declared.release.checks, row, "checks", branch) !==
          "success"
      )
        throw Error("Checks pending or failed for " + row.commit);
    const verified = new Map();
    for (const row of selected) {
      if (row.state === "missing")
        git("tag", "-s", "-m", row.tag, "--", row.tag, row.commit);
      const ref = "refs/tags/" + row.tag;
      const oid = git("rev-parse", ref).trim();
      if (!verifyTag(oid, row.tag, row.commit))
        throw Error("Invalid local tag " + row.tag);
      verified.set(ref, oid);
    }
    if (selected.length) {
      let failure;
      try {
        await pushVerified(remote, pushConfig, verified);
      } catch (error) {
        failure = error;
      }
      tags = tags.map((row) => ({
        ...row,
        ...inspect(
          url,
          row,
          row.policy,
          tip,
          verified.get("refs/tags/" + row.tag),
        ),
      }));
      if (failure || tags.some((row) => row.state !== "published"))
        return {
          ...metadata,
          tags,
          error: "Tag push failed. See the confirmed ref states.",
        };
    }
    if (declared.release.publish) {
      for (const row of tags) row.publication = "unconfirmed";
      try {
        for (const row of tags)
          row.publication = workflow(
            repo,
            declared.release.publish,
            row,
            "tag",
          );
      } catch (error) {
        return {
          ...metadata,
          tags,
          error: "Cannot observe publication: " + error.message,
        };
      }
    }
  }
  return { ...metadata, tags };
}
try {
  const result = await main(process.argv.slice(2));
  console.log(typeof result === "string" ? result : JSON.stringify(result));
  if (
    result.error ||
    result.tags?.some(
      (row) =>
        row.state === "conflict" ||
        (row.publication && row.publication !== "success"),
    )
  )
    process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
