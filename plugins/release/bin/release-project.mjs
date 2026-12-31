import { execFileSync } from "node:child_process";
import config from "./releasetools-config.cjs";

export function git(...args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    env: { ...process.env, GIT_NO_REPLACE_OBJECTS: "1" },
    maxBuffer: 64 * 1024 * 1024,
  });
}
export function revision(value) {
  if (
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(value) ||
    git("cat-file", "-t", value).trim() !== "commit"
  )
    throw Error("Expected a full commit SHA");
  return value;
}
export function fileAt(commit, file) {
  const entry = git("ls-tree", "-z", commit, "--", ":(top,literal)" + file);
  if (!entry) return null;
  if (!/^100(?:644|755) blob /.test(entry))
    throw Error("Expected a regular file at " + file);
  return git("cat-file", "blob", commit + ":" + file);
}
export function settings(commit) {
  const text = fileAt(commit, config.CONFIG_FILE);
  if (text === null && fileAt(commit, config.MISSPELLED) !== null)
    throw Error("Rename " + config.MISSPELLED + " to " + config.CONFIG_FILE);
  return text === null ? null : config.settingsFrom(text, config.CONFIG_FILE);
}
export function declaration(commit) {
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
export function projects(declared) {
  const result = new Map();
  for (const group of declared?.projects ?? [])
    for (const raw of group.path) {
      const project = projectPath(raw);
      if (!result.has(project)) result.set(project, group);
    }
  return result;
}

function projectPath(raw) {
  return raw
    .split("/")
    .filter((p) => p && p !== ".")
    .join("/");
}

export function selectProject(declared, project) {
  if (!project || project.startsWith("/") || project.split("/").includes(".."))
    throw Error("Expected a project path inside the repository");
  const groups = declared?.projects ?? [];
  // A repository that declares no project is one project, at its root.
  if (!groups.length && projectPath(project))
    throw Error(
      project + " is not declared: add it to projects in " + config.CONFIG_FILE,
    );
  const tagPrefix = groups.length
    ? config.projectTagPrefix(groups, project)
    : "";

  const directory = projectPath(project);
  return { directory, group: projects(declared).get(directory), tagPrefix };
}
