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
// @ts-expect-error - plugin tooling, deliberately plain JS with no types
import * as notes from "../plugins/release/bin/agent-notes.mjs";

const {
  PATCH_LINE_LIMIT,
  changelogVersions,
  counts,
  declaredType,
  insertEntry,
  insertSection,
  main,
  parseYaml,
  projectFor,
  projectsIn,
  readConfig,
  readVersion,
  releaseNote,
  scratchPath,
  today,
  versionIn,
  withBlock,
} = notes;

/**
 * The half of drafting release notes that has to be the same every time.
 *
 * What the model does with the evidence is not checked here. What is checked
 * is that it gets all of it, that a diff nobody can read is replaced by its
 * length rather than sent anyway, and that the two files the entry lands in
 * cannot end up carrying different bodies - which is the failure that reaches
 * a user, since one of them is what gets published.
 */

const repositories: string[] = [];

afterAll(() => {
  for (const root of repositories) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function git(root: string, args: string[]): string {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result.stdout;
}

function repository(): string {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "notes-")),
  );
  repositories.push(root);
  git(root, ["init", "--quiet", "--initial-branch=main"]);
  git(root, ["config", "user.email", "test@example.com"]);
  git(root, ["config", "user.name", "Test"]);
  git(root, ["config", "commit.gpgsign", "false"]);
  git(root, ["config", "tag.gpgsign", "false"]);
  return root;
}

function commit(root: string, message: string, files: Record<string, string>) {
  for (const [name, contents] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), contents);
  }
  git(root, ["add", "--all"]);
  git(root, ["commit", "--quiet", "--message", message]);
}

function declare(root: string, body: string) {
  fs.writeFileSync(path.join(root, ".releasetools.yaml"), body);
}

function notePath(root: string): string {
  return notes.notePath(root);
}

function run(root: string, argv: string[], stdin?: string) {
  let out = "";
  let err = "";
  const code = main(argv, {
    cwd: root,
    stdin,
    stdout: {
      write: (text: string) => {
        out += text;
      },
    },
    stderr: {
      write: (text: string) => {
        err += text;
      },
    },
  });
  return { code, out, err };
}

function json(root: string, argv: string[], stdin?: string) {
  const result = run(root, argv, stdin);
  expect(result.err).toBe("");
  expect(result.code).toBe(0);
  return JSON.parse(result.out);
}

describe("what is in scope", () => {
  it("takes the whole history when nothing has been released", () => {
    const root = repository();
    commit(root, "First", { "a.txt": "one\n" });
    commit(root, "Second", { "b.txt": "two\n" });

    const scope = json(root, ["commits"]);

    expect(scope.previousTag).toBeNull();
    expect(scope.firstRelease).toBe(true);
    expect(scope.range).toBe("HEAD");
    expect(
      scope.commits.map((entry: { subject: string }) => entry.subject),
    ).toEqual(["First", "Second"]);
  });

  it("stops at the previous tag", () => {
    const root = repository();
    commit(root, "Released", { "a.txt": "one\n" });
    git(root, ["tag", "v0.1.0"]);
    commit(root, "Since", { "b.txt": "two\n" });

    const scope = json(root, ["commits"]);

    expect(scope.previousTag).toBe("v0.1.0");
    expect(scope.range).toBe("v0.1.0..HEAD");
    expect(scope.commits).toHaveLength(1);
    expect(scope.commits[0].files).toBe(1);
    expect(scope.commits[0].insertions).toBe(1);
  });

  it("skips a floating major tag for the version tag on the same commit", () => {
    const root = repository();
    commit(root, "Released", { "a.txt": "one\n" });
    git(root, ["tag", "v0.1.0"]);
    git(root, ["tag", "v0"]);
    commit(root, "Since", { "b.txt": "two\n" });

    const scope = json(root, ["commits"]);

    expect(scope.previousTag).toBe("v0.1.0");
    expect(scope.range).toBe("v0.1.0..HEAD");
  });

  it("starts where a tag on a published branch says it was built from", () => {
    const root = repository();
    commit(root, "Before", { "a.txt": "one\n" });
    commit(root, "Released", { "a.txt": "two\n" });
    const source = git(root, ["rev-parse", "HEAD"]).trim();
    git(root, ["switch", "--quiet", "--orphan", "release/v1"]);
    commit(
      root,
      `release: v1.0.0\n\nSource-Commit: <https://github.com/o/r/commit/${source}>`,
      { "dist.js": "built\n" },
    );
    git(root, ["tag", "v1.0.0"]);
    git(root, ["switch", "--quiet", "main"]);
    commit(root, "Since", { "b.txt": "three\n" });

    const scope = json(root, ["commits"]);

    expect(scope.previousTag).toBe("v1.0.0");
    expect(scope.range).toBe(`${source}..HEAD`);
    expect(
      scope.commits.map((entry: { subject: string }) => entry.subject),
    ).toEqual(["Since"]);
  });

  it("reads the Workflow-Commit trailer signed-push writes", () => {
    const root = repository();
    commit(root, "Released", { "a.txt": "one\n" });
    const source = git(root, ["rev-parse", "HEAD"]).trim();
    git(root, ["switch", "--quiet", "--orphan", "release/v0"]);
    commit(
      root,
      `release: v0.2.0\n\n---\n\nWorkflow-Commit: <https://github.com/o/r/commit/${source}>`,
      { "dist.js": "built\n" },
    );
    git(root, ["tag", "v0.2.0"]);
    git(root, ["switch", "--quiet", "main"]);
    commit(root, "Since", { "b.txt": "two\n" });

    const scope = json(root, ["commits"]);

    expect(scope.previousTag).toBe("v0.2.0");
    expect(scope.range).toBe(`${source}..HEAD`);
    expect(scope.firstRelease).toBe(false);
  });

  it("passes over a newer tag on another line, and lists it", () => {
    const root = repository();
    commit(root, "Released", { "a.txt": "one\n" });
    git(root, ["tag", "v0.1.0"]);
    git(root, ["switch", "--quiet", "--create", "stable"]);
    commit(root, "Backport", { "c.txt": "fix\n" });
    git(root, ["tag", "v0.9.0"]);
    git(root, ["switch", "--quiet", "main"]);
    commit(root, "Since", { "b.txt": "two\n" });

    const scope = json(root, ["commits"]);

    expect(scope.previousTag).toBe("v0.1.0");
    expect(scope.range).toBe("v0.1.0..HEAD");
    expect(scope.skippedTags).toEqual(["v0.9.0"]);
  });

  it("refuses to guess when no version tag leads back here", () => {
    const root = repository();
    commit(root, "First", { "a.txt": "one\n" });
    git(root, ["switch", "--quiet", "--orphan", "release/v1"]);
    commit(root, "release: v1.0.0", { "dist.js": "built\n" });
    git(root, ["tag", "v1.0.0"]);
    git(root, ["switch", "--quiet", "main"]);

    const result = run(root, ["commits"]);

    expect(result.code).not.toBe(0);
    expect(result.err).toMatch(/no version tag leads back.*v1\.0\.0.*--since/s);
  });

  it("keeps the nearest tag where no tag is a version tag", () => {
    const root = repository();
    commit(root, "Released", { "a.txt": "one\n" });
    git(root, ["tag", "release-2026"]);
    commit(root, "Since", { "b.txt": "two\n" });

    const scope = json(root, ["commits"]);

    expect(scope.previousTag).toBe("release-2026");
    expect(scope.skippedTags).toEqual([]);
  });

  it("clears the scratch file before it reads anything", () => {
    const root = repository();
    commit(root, "First", { "a.txt": "one\n" });
    const scratch = scratchPath(root);
    fs.writeFileSync(scratch, "the previous release's body\n");

    const scope = json(root, ["commits"]);

    expect(scope.scratchFile).toBe(scratch);
    expect(fs.readFileSync(scratch, "utf8")).toBe("");
  });
});

describe("the versions a release can take next", () => {
  function since(tag: string, messages: string[]) {
    const root = repository();
    commit(root, "Released", { "a.txt": "one\n" });
    git(root, ["tag", tag]);
    messages.forEach((message, index) =>
      commit(root, message, { [`${index}.txt`]: "one\ntwo\n" }),
    );
    return root;
  }

  it.each([
    ["v1.2.3", ["docs: x", "fix: y"], "patch"],
    ["v1.2.3", ["fix: x", "feat: y"], "minor"],
    ["v1.2.3", ["feat!: x", "fix: y"], "major"],
    ["v1.2.3", ["fix: x\n\nBREAKING CHANGE: do y"], "major"],
    ["v0.2.3", ["feat!: x"], "minor"],
    ["v1.2.3", ["docs: x"], null],
  ])("after %s, %j suggests %s", (tag, messages, suggested) => {
    const next = json(since(tag, messages), ["next"]);

    expect(next.suggested).toBe(suggested);
    expect(next.untyped).toBe(0);
  });

  it("offers a real major under 0.y.z, for the user to choose", () => {
    const next = json(since("v0.2.3", ["feat!: x"]), ["next"]);

    expect(next.versions).toEqual({
      patch: "0.2.4",
      minor: "0.3.0",
      major: "1.0.0",
    });
  });

  it("warns when nothing changed, and says how to prevent it", () => {
    const next = json(since("v1.2.3", []), ["next"]);

    expect(next.commits).toBe(0);
    expect(next.noChanges.allowed).toBe(true);
    expect(next.noChanges.message).toMatch(/^⚠️ .*since v1\.2\.3/);
    expect(next.noChanges.message).toContain("allow_no_changes: false");
    expect(next.noChanges.message).toContain(".releasetools.yaml");
  });

  it("refuses when nothing changed and the repository says so", () => {
    const root = repository();
    commit(root, "Released", {
      ".releasetools.yaml": "release:\n  allow_no_changes: false\n",
    });
    git(root, ["tag", "v1.2.3"]);

    const { noChanges } = json(root, ["next"]);

    expect(noChanges.allowed).toBe(false);
    expect(noChanges.message).toContain("allow_no_changes");
  });

  it("counts only the project's own commits as its changes", () => {
    const root = repository();
    commit(root, "Released", { "one/a.txt": "one\n", "two/a.txt": "one\n" });
    git(root, ["tag", "v1.2.3"]);
    commit(root, "fix: x", { "two/a.txt": "two\n" });

    expect(json(root, ["next", "--path", "one"]).noChanges.allowed).toBe(true);
    expect(json(root, ["next", "--path", "two"]).noChanges).toBeNull();
  });

  it("says nothing of the kind about changes, or a first release", () => {
    const first = repository();
    commit(first, "First", { "a.txt": "one\n" });

    expect(json(first, ["next"]).noChanges).toBeNull();
    expect(json(since("v1.2.3", ["docs: x"]), ["next"]).noChanges).toBeNull();
  });

  it("lists only the largest commits whose title says no type", () => {
    const root = since("v1.0.0", [
      "fix: typed",
      ...Array.from({ length: 11 }, (_, index) => `Change ${index}`),
    ]);
    commit(root, "Rewrite", { "big.txt": "x\n".repeat(50) });

    const next = json(root, ["next"]);

    expect(next.commits).toBe(13);
    expect(next.untyped).toBe(12);
    expect(next.largestUntyped).toHaveLength(10);
    expect(next.largestUntyped[0]).toMatch(
      /^[0-9a-f]+ Rewrite \(1 files, \+50 -0\)$/,
    );
  });

  it("reports a version the manifest already moved to", () => {
    const root = since("v1.0.0", ["feat: x"]);
    declare(
      root,
      "projects:\n  - path: ./\n    manifest: package.json\n    changelog: CHANGELOG.md\n",
    );
    const manifest = path.join(root, "package.json");

    fs.writeFileSync(manifest, '{"version":"1.0.0"}');
    expect(json(root, ["next"]).pending).toBeNull();
    fs.writeFileSync(manifest, '{"version":"1.1.0"}');
    expect(json(root, ["next"]).pending).toBe("1.1.0");
  });

  it("covers one project, and leaves the scratch file alone", () => {
    const root = since("one/v1.0.0", []);
    commit(root, "fix: one", { "one/package.json": '{"version":"1.0.0"}' });
    commit(root, "feat!: two", { "two/package.json": '{"version":"1.0.0"}' });
    declare(
      root,
      'projects:\n  - path: [one, two]\n    manifest: package.json\n    tag: "{project}/v{version}"\n',
    );
    fs.writeFileSync(scratchPath(root, "one"), "drafted\n");

    const next = json(root, ["next", "--path", "one"]);

    expect(next.previousTag).toBe("one/v1.0.0");
    expect(next.suggested).toBe("patch");
    expect(fs.readFileSync(scratchPath(root, "one"), "utf8")).toBe("drafted\n");
  });

  it("offers no version before the first release", () => {
    const root = repository();
    commit(root, "feat: first", { "a.txt": "one\n" });

    const next = json(root, ["next"]);

    expect(next.previousTag).toBeNull();
    expect(next.versions).toBeNull();
  });
});

describe("one commit's evidence", () => {
  it("hands over the patch, so the message can be checked against it", () => {
    const root = repository();
    commit(root, "Refuse where it used to delete", {
      "cli.txt": "delete = false\n",
    });

    const evidence = json(root, ["evidence", "HEAD"]);

    expect(evidence.subject).toBe("Refuse where it used to delete");
    expect(evidence.merge).toBe(false);
    expect(evidence.files).toEqual(["cli.txt"]);
    expect(evidence.patch).toContain("+delete = false");
    expect(evidence.patchOmitted).toBeNull();
  });

  it("replaces a patch nobody would read with its length", () => {
    const root = repository();
    const long = Array.from(
      { length: PATCH_LINE_LIMIT + 200 },
      (_unused, index) => `line ${index}`,
    ).join("\n");
    commit(root, "Vendor a generated file", { "generated.txt": `${long}\n` });

    const evidence = json(root, ["evidence", "HEAD"]);

    expect(evidence.patch).toBeNull();
    expect(evidence.patchOmitted.limit).toBe(PATCH_LINE_LIMIT);
    expect(evidence.patchOmitted.lines).toBeGreaterThan(PATCH_LINE_LIMIT);
    expect(evidence.stat).toContain("generated.txt");
    expect(evidence.files).toEqual(["generated.txt"]);
  });

  it("says when a commit is a merge, whose body is usually the pull request", () => {
    const root = repository();
    commit(root, "First", { "a.txt": "one\n" });
    git(root, ["switch", "--quiet", "--create", "feature"]);
    commit(root, "On the branch", { "b.txt": "two\n" });
    git(root, ["switch", "--quiet", "main"]);
    git(root, [
      "merge",
      "--no-ff",
      "--quiet",
      "--message",
      "Merge #1",
      "feature",
    ]);

    const evidence = json(root, ["evidence", "HEAD"]);

    expect(evidence.subject).toBe("Merge #1");
    expect(evidence.merge).toBe(true);
  });

  it("never hands over the author, who must not reach an entry", () => {
    const root = repository();
    commit(root, "First", { "a.txt": "one\n" });

    expect(Object.keys(json(root, ["evidence", "HEAD"]))).not.toContain(
      "author",
    );
  });
});

describe("what a change declares about itself", () => {
  const NOTE = [
    "feat(api): batch mode",
    "",
    "Reviewer prose that is not the note.",
    "",
    "```release-note",
    "Batch mode processes up to 10,000 records per request. Enable it with",
    "the batch=true query parameter.",
    "```",
    "",
    "More prose after it.",
  ].join("\n");

  it("hands over the note the author wrote, and nothing around it", () => {
    const root = repository();
    commit(root, NOTE, { "api.txt": "batch = true\n" });

    const evidence = json(root, ["evidence", "HEAD"]);

    expect(evidence.note.declared).toBe(true);
    expect(evidence.note.none).toBe(false);
    expect(evidence.note.text).toBe(
      "Batch mode processes up to 10,000 records per request. Enable it with\nthe batch=true query parameter.",
    );
    expect(evidence.note.text).not.toContain("Reviewer prose");
  });

  it("reads NONE as an answer rather than a missing block", () => {
    const root = repository();
    commit(root, "refactor: extract the parser\n\n```release-note\nNONE\n```", {
      "parser.txt": "one\n",
    });

    const evidence = json(root, ["evidence", "HEAD"]);

    expect(evidence.note.declared).toBe(true);
    expect(evidence.note.none).toBe(true);
    expect(evidence.note.text).toBeNull();
  });

  it("says when a change declared none, so the diff is all there is", () => {
    const root = repository();
    commit(root, "fix: refuse a bad ref", { "cli.txt": "one\n" });

    const evidence = json(root, ["evidence", "HEAD"]);

    expect(evidence.note).toEqual({
      declared: false,
      none: false,
      text: null,
      blocks: 0,
    });
  });

  it("counts a second block rather than merging it", () => {
    const note = "```release-note\nOne.\n```\n\n```release-note\nTwo.\n```";

    expect(releaseNote(note)).toEqual({
      declared: true,
      none: false,
      text: "One.",
      blocks: 2,
    });
  });

  it("never reads a note out of prose nobody fenced", () => {
    expect(releaseNote("release-note: batch mode is faster").declared).toBe(
      false,
    );
    expect(releaseNote("```text\nBatch mode.\n```").declared).toBe(false);
  });

  it("reads the section and the breaking marker off the subject", () => {
    const root = repository();
    commit(
      root,
      "feat(cli)!: rename the output\n\nBREAKING CHANGE: use --json instead of --format json",
      { "cli.txt": "json\n" },
    );

    const evidence = json(root, ["evidence", "HEAD"]);

    expect(evidence.declares).toEqual({
      type: "feat",
      scope: "cli",
      known: true,
      section: "Added",
      breaking: true,
      breakingSaysHow: true,
    });
  });

  it("leaves a subject that follows no convention with nothing declared", () => {
    expect(declaredType("Refuse where it used to delete", "")).toEqual({
      type: null,
      scope: null,
      known: false,
      section: null,
      breaking: false,
      breakingSaysHow: false,
    });
  });

  it("keeps an unknown type, and gives it no section", () => {
    const declared = declaredType("wip: something", "");

    expect(declared.type).toBe("wip");
    expect(declared.known).toBe(false);
    expect(declared.section).toBeNull();
  });

  it("takes a breaking marker from either the subject or the footer", () => {
    expect(declaredType("fix!: drop the flag", "").breaking).toBe(true);
    expect(
      declaredType("fix: drop the flag", "BREAKING CHANGE: pass --keep")
        .breaking,
    ).toBe(true);
    expect(
      declaredType("fix: drop the flag", "BREAKING CHANGE:").breakingSaysHow,
    ).toBe(false);
  });
});

describe("the declaration every releasetools tool reads", () => {
  it("reads the shape the format defines", () => {
    expect(
      parseYaml(`# How this repository releases.
projects:
  - path: plugins/*
    manifest: plugin.json
    changelog: CHANGELOG.md
  - path:
      - crates/*
      - tools/build
    manifest: Cargo.toml

ignore-files: [CHANGELOG.md, "README.md"]
case-sensitive: false

conventions:
  except:
    - changelog-per-change
`),
    ).toEqual({
      projects: [
        {
          path: "plugins/*",
          manifest: "plugin.json",
          changelog: "CHANGELOG.md",
        },
        { path: ["crates/*", "tools/build"], manifest: "Cargo.toml" },
      ],
      "ignore-files": ["CHANGELOG.md", "README.md"],
      "case-sensitive": false,
      conventions: { except: ["changelog-per-change"] },
    });
  });

  it("leaves a # inside a value alone", () => {
    expect(parseYaml('changelog: "CHANGELOG.md # not a comment"')).toEqual({
      changelog: "CHANGELOG.md # not a comment",
    });
  });

  it("refuses YAML it does not read, rather than guessing", () => {
    expect(() => parseYaml("projects:\n\t- path: ./")).toThrow(
      /indents with spaces/,
    );
    expect(() => parseYaml("projects: &anchor\n  - path: ./")).toThrow(
      /does not read/,
    );
    expect(() => parseYaml("projects:\n  - path: |\n      ./")).toThrow(
      /does not read/,
    );
  });

  it("declares nothing where there is no file, so nothing is written", () => {
    const root = repository();

    const config = readConfig(root);

    // A note written into a changelog nobody named is worse than one nobody
    // wrote, so only the caller can name one.
    expect(config.found).toBe(false);
    expect(config.groups).toEqual([]);
    expect(config.ignoreFiles).toEqual([
      "CHANGELOG.md",
      "README.md",
      "LICENSE",
      ".releasetools/mind-the-diff/**",
    ]);
  });

  it("names the spelling that would otherwise be read as silence", () => {
    const root = repository();
    fs.writeFileSync(
      path.join(root, ".releasetools.yml"),
      "projects:\n  - path: ./\n",
    );

    expect(() => readConfig(root)).toThrow(/\.releasetools\.yml is not read/);
  });

  it("carries the command that sets a project's version, without running it", () => {
    const root = repository();
    declare(
      root,
      "projects:\n  - path: ./\n    manifest: package.json\n    bump: npm version {version} --no-git-tag-version\n",
    );

    expect(readConfig(root).groups[0].bump).toBe(
      "npm version {version} --no-git-tag-version",
    );
  });

  it("resolves the directories the declaration names", () => {
    const root = repository();
    declare(
      root,
      "projects:\n  - path:\n      - plugins/one\n      - plugins/two\n    manifest: plugin.json\n    changelog: CHANGELOG.md\n",
    );
    for (const name of ["one", "two"]) {
      fs.mkdirSync(path.join(root, "plugins", name), { recursive: true });
      fs.writeFileSync(
        path.join(root, "plugins", name, "plugin.json"),
        JSON.stringify({ version: "1.0.0" }),
      );
    }
    fs.mkdirSync(path.join(root, ".hidden"), { recursive: true });

    const projects = projectsIn(root, readConfig(root));

    expect(projects.map((one: { path: string }) => one.path)).toEqual([
      "plugins/one",
      "plugins/two",
    ]);
    expect(projects[0].manifests).toEqual(["plugin.json"]);
  });

  it("gives a file to the deepest project that holds it", () => {
    const projects = [
      { path: "", label: "repo", manifests: [], changelog: "CHANGELOG.md" },
      {
        path: "plugins/one",
        label: "plugins/one",
        manifests: [],
        changelog: "CHANGELOG.md",
      },
    ];

    expect(projectFor(projects, "plugins/one/skills/x.md").path).toBe(
      "plugins/one",
    );
    expect(projectFor(projects, "scripts/build.mjs").path).toBe("");
  });

  it("does not count what a release writes, or what the ignores name", () => {
    const project = {
      path: "plugins/one",
      label: "plugins/one",
      manifests: ["plugin.json"],
      changelog: "CHANGELOG.md",
    };
    const config = {
      ignoreFiles: ["README.md", "docs/**"],
      caseSensitive: false,
    };

    expect(counts("plugins/one/skills/x.md", project, config)).toBe(true);
    expect(counts("plugins/one/plugin.json", project, config)).toBe(false);
    expect(counts("plugins/one/CHANGELOG.md", project, config)).toBe(false);
    expect(counts("plugins/one/ReadMe.md", project, config)).toBe(false);
    expect(counts("plugins/one/docs/deep/page.md", project, config)).toBe(
      false,
    );
  });

  it("reads a version out of whichever manifest an ecosystem uses", () => {
    expect(versionIn("package.json", '{"version": "1.2.3"}')).toBe("1.2.3");
    expect(
      versionIn("Cargo.toml", '[package]\nname = "x"\nversion = "0.4.0"\n'),
    ).toBe("0.4.0");
    expect(versionIn("Chart.yaml", "name: x\nversion: 2.0.1\n")).toBe("2.0.1");
    expect(versionIn("VERSION", "3.1.4\n")).toBe("3.1.4");
  });
});

describe("where one change's entry goes", () => {
  const existing = [
    "# Changelog",
    "",
    "## 0.4.0 - 2026-09-19",
    "",
    "### Added",
    "",
    "The first thing.",
    "",
    "### Fixed",
    "",
    "A fix.",
    "",
    "## 0.3.0 - 2026-09-11",
    "",
    "Older.",
    "",
  ].join("\n");

  it("opens the section when the version has none", () => {
    const { text, added } = insertEntry(existing, {
      version: "0.5.0",
      date: "2026-09-20",
      section: "Added",
      entry: "A second thing.",
    });

    expect(added).toBe(true);
    expect(text).toMatch(
      /## 0\.5\.0 - 2026-09-20\n\n### Added\n\nA second thing\./,
    );
    expect(text.indexOf("## 0.5.0")).toBeLessThan(text.indexOf("## 0.4.0"));
  });

  it("appends under the category the section already has", () => {
    const { text } = insertEntry(existing, {
      version: "0.4.0",
      date: "2026-09-19",
      section: "Added",
      entry: "A second thing.",
    });

    expect(text).toContain("The first thing.\n\nA second thing.\n\n### Fixed");
  });

  it("puts a new category where Keep a Changelog puts it", () => {
    const { text } = insertEntry(existing, {
      version: "0.4.0",
      date: "2026-09-19",
      section: "Removed",
      entry: "A thing went.",
    });

    const section = text.slice(
      text.indexOf("## 0.4.0"),
      text.indexOf("## 0.3.0"),
    );
    expect(section.indexOf("### Added")).toBeLessThan(
      section.indexOf("### Removed"),
    );
    expect(section.indexOf("### Removed")).toBeLessThan(
      section.indexOf("### Fixed"),
    );
  });

  it("leaves an entry that is already there alone, so a second run changes nothing", () => {
    const { text, added } = insertEntry(existing, {
      version: "0.4.0",
      date: "2026-09-19",
      section: "Added",
      entry: "The first thing.",
    });

    expect(added).toBe(false);
    expect(text).toBe(existing);
  });

  it.each([
    [
      "an unwrapped paragraph",
      "`/release:tag` publishes signed project tags at their confirmed merge commits.",
      "`/release:tag` publishes signed project tags at their\nconfirmed merge commits.",
    ],
    [
      "a wrapped paragraph",
      "`/release:tag` publishes signed project tags at their\nconfirmed merge commits.",
      "`/release:tag` publishes signed project tags at their confirmed merge commits.",
    ],
    [
      "several paragraphs",
      "Tags name the merged commit.\n\nThe release keeps its existing notes.",
      "Tags name the\nmerged commit.\n\nThe release keeps\nits existing notes.",
    ],
    [
      "prose after a Markdown comment close",
      "<!--\nAn example.\n-->\n\nTags name commits.",
      "Tags name\ncommits.",
    ],
    [
      "prose after a fenced example",
      "````text\n```\n\nAn example.\n````\n\nTags name the merged commit.",
      "Tags name the\nmerged commit.",
    ],
  ])(
    "preserves %s when the note differs only in soft wrapping",
    (_name, held, entry) => {
      const before = existing.replace("The first thing.", held);
      const result = insertEntry(before, {
        version: "0.4.0",
        date: "2026-09-19",
        section: "Added",
        entry,
      });

      expect(result).toEqual({ text: before, added: false });
    },
  );

  it.each([
    ["the same prose", "Tags name commits."],
    ["rewrapped prose", "Tags name\ncommits."],
    ["a CRLF note", "Tags name\r\ncommits."],
  ])("preserves CRLF bytes for %s", (_name, entry) => {
    const before = existing
      .replace("The first thing.", "Tags name commits.")
      .replace(/\n/g, "\r\n");
    const result = insertEntry(before, {
      version: "0.4.0",
      date: "2026-09-19",
      section: "Added",
      entry,
    });

    expect(result).toEqual({ text: before, added: false });
  });

  it("preserves a repeated literal HTML entry with blank lines", () => {
    const entry = "<pre>\n\nTags name\ncommits.\n\n</pre>";
    const before = existing.replace("The first thing.", entry);

    expect(
      insertEntry(before, {
        version: "0.4.0",
        date: "2026-09-19",
        section: "Added",
        entry,
      }),
    ).toEqual({ text: before, added: false });
  });

  it("folds ordinary prose after a literal HTML block containing a fence", () => {
    const before = existing.replace(
      "The first thing.",
      "<pre>\n```\n\nExample.\n</pre>\n\nTags name commits.",
    );

    expect(
      insertEntry(before, {
        version: "0.4.0",
        date: "2026-09-19",
        section: "Added",
        entry: "Tags name\ncommits.",
      }),
    ).toEqual({ text: before, added: false });
  });

  it.each([
    [
      "a paragraph prefix",
      "Tags name commits. Releases keep notes.",
      "Tags name commits.",
    ],
    [
      "a paragraph suffix",
      "Releases keep notes. Tags name commits.",
      "Tags name commits.",
    ],
    [
      "paragraph boundaries",
      "Tags name commits.\n\nReleases keep notes.",
      "Tags name commits. Releases keep notes.",
    ],
    ["a space hard break", "Tags name  \ncommits.", "Tags name commits."],
    ["a backslash hard break", "Tags name\\\ncommits.", "Tags name commits."],
    ["inline spaces", "Tags  name commits.", "Tags name commits."],
    ["inline code spaces", "Use `a \nb` now.", "Use `a b` now."],
    ["long inline delimiters", "Use ``a \nb`` now.", "Use ``a b`` now."],
    [
      "escaped inline delimiters",
      "Use \\`a `b \nc` now.",
      "Use \\`a `b c` now.",
    ],
    [
      "literal HTML",
      "<pre>\n\nTags name\ncommits.\n\n</pre>",
      "Tags name commits.",
    ],
    [
      "an HTML parser comment ending",
      "<!--\n--!>\n\nTags name\ncommits.\n\n-->",
      "Tags name commits.",
    ],
    [
      "an HTML comment",
      "<!--\n\nTags name\ncommits.\n\n-->",
      "Tags name commits.",
    ],
    [
      "literal script HTML",
      "<SCRIPT>\n\nTags name\ncommits.\n\n</SCRIPT>",
      "Tags name commits.",
    ],
    [
      "literal style HTML",
      "<style>\n\nTags name\ncommits.\n\n</style>",
      "Tags name commits.",
    ],
    [
      "literal textarea HTML",
      "<textarea>\n\nTags name\ncommits.\n\n</textarea>",
      "Tags name commits.",
    ],
    [
      "an HTML processing instruction",
      "<?\n\nTags name\ncommits.\n\n?>",
      "Tags name commits.",
    ],
    [
      "an HTML declaration",
      "<!DOCTYPE\n\nTags name\ncommits.\n\n>",
      "Tags name commits.",
    ],
    [
      "HTML CDATA",
      "<![CDATA[\n\nTags name\ncommits.\n\n]]>",
      "Tags name commits.",
    ],

    [
      "indented code",
      "Example:\n\n    Tags name\n    commits.",
      "Tags name commits.",
    ],
    [
      "a fenced paragraph",
      "```text\n\nTags name commits.\n\n```",
      "Tags name commits.",
    ],
    [
      "fenced wrapping",
      "~~~text\nTags name\ncommits.\n~~~",
      "~~~text\nTags name commits.\n~~~",
    ],
    [
      "list boundaries",
      "Tags name commits.\n- Releases keep notes.",
      "Tags name commits. - Releases keep notes.",
    ],
    [
      "numbered list boundaries",
      "Tags name commits.\n1. Releases keep notes.",
      "Tags name commits. 1. Releases keep notes.",
    ],
    [
      "a short setext heading",
      "Tags name commits.\n--",
      "Tags name commits. --",
    ],
    ["a setext heading", "Tags name commits.\n---", "Tags name commits. ---"],
    ["a block quote", "> Tags name\ncommits.", "> Tags name commits."],
    [
      "table rows",
      "Tags | Notes\n--- | ---\nkept | kept",
      "Tags | Notes --- | --- kept | kept",
    ],
  ])("inserts an entry distinct in %s", (_name, held, entry) => {
    const before = existing.replace("The first thing.", held);
    const result = insertEntry(before, {
      version: "0.4.0",
      date: "2026-09-19",
      section: "Added",
      entry,
    });

    expect(result.added).toBe(true);
    expect(result.text).toContain(`${held}\n\n${entry}\n\n### Fixed`);
  });

  it("writes without a category where the change declared no type", () => {
    const { text } = insertEntry(null, {
      version: "0.1.0",
      date: "2026-09-20",
      section: null,
      entry: "The first release.",
    });

    expect(text).toContain("## 0.1.0 - 2026-09-20\n\nThe first release.");
    expect(text).not.toContain("###");
  });
});

describe("the block in a description", () => {
  it("appends one where there is none", () => {
    expect(
      withBlock("Reviewer prose.", {
        none: false,
        text: "Batch mode is faster.",
      }),
    ).toBe("Reviewer prose.\n\n```release-note\nBatch mode is faster.\n```\n");
  });

  it("replaces the one that is there rather than adding a second", () => {
    const body = "Before.\n\n```release-note\nOld.\n```\n\nAfter.";

    const updated = withBlock(body, { none: false, text: "New." });

    expect(updated).toBe("Before.\n\n```release-note\nNew.\n```\n\nAfter.");
    expect(releaseNote(updated).blocks).toBe(1);
  });

  it("writes NONE as the whole block", () => {
    expect(withBlock("", { none: true, text: null })).toBe(
      "```release-note\nNONE\n```\n",
    );
  });
});

describe("one change, from the branch it is on", () => {
  function project(root: string, version: string, changelog?: string) {
    const at = path.join(root, "plugins", "docket");
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(
      path.join(at, "plugin.json"),
      `${JSON.stringify({ version })}\n`,
    );
    if (changelog !== undefined) {
      fs.writeFileSync(path.join(at, "CHANGELOG.md"), changelog);
    }
  }

  function branch(root: string) {
    git(root, ["switch", "--quiet", "--create", "work"]);
  }

  it("finds the project from the declaration, not from the path", () => {
    const root = repository();
    declare(
      root,
      "projects:\n  - path: plugins/docket\n    manifest: plugin.json\n    changelog: CHANGELOG.md\n",
    );
    project(root, "0.1.0", "# docket\n\n## 0.1.0 - 2026-09-01\n\nFirst.\n");
    commit(root, "feat: the project", {});
    branch(root);
    commit(root, "fix(docket): refuse a bad ref", {
      "plugins/docket/skills/x.md": "# x\n",
    });

    const change = json(root, ["change", "--base", "main"]);

    expect(change.config.found).toBe(true);
    expect(change.config.entryPerChange).toBe(true);
    expect(change.projects).toHaveLength(1);
    expect(change.projects[0].path).toBe("plugins/docket");
    expect(change.projects[0].version).toBe("0.1.0");
    expect(change.requires).toBe("patch");
  });

  it("writes the entry into that project's changelog", () => {
    const root = repository();
    declare(
      root,
      "projects:\n  - path: plugins/docket\n    manifest: plugin.json\n    changelog: CHANGELOG.md\n",
    );
    project(root, "0.2.0", "# docket\n\n## 0.1.0 - 2026-09-01\n\nFirst.\n");
    commit(root, "feat: the project", {});
    branch(root);
    commit(root, "feat(docket): a second line", {
      "plugins/docket/skills/x.md": "# x\n",
    });
    json(root, ["change", "--base", "main"]);
    fs.writeFileSync(
      notePath(root),
      "Docket reads a second line, and says which one it took.\n",
    );

    const result = json(root, ["note", "--base", "main"]);

    expect(result.wrote).toHaveLength(1);
    expect(result.section).toBe("Added");
    const changelog = fs.readFileSync(
      path.join(root, "plugins/docket/CHANGELOG.md"),
      "utf8",
    );
    expect(changelog).toContain("## 0.2.0 - ");
    expect(changelog).toContain("### Added\n\nDocket reads a second line");
    expect(changelog.indexOf("## 0.2.0")).toBeLessThan(
      changelog.indexOf("## 0.1.0"),
    );
  });

  it("takes the note on standard input, so the agent never writes under .git", () => {
    const root = repository();
    declare(
      root,
      "projects:\n  - path: plugins/docket\n    manifest: plugin.json\n    changelog: CHANGELOG.md\n",
    );
    project(root, "0.2.0", "# docket\n\n## 0.1.0 - 2026-09-01\n\nFirst.\n");
    commit(root, "feat: the project", {});
    branch(root);
    commit(root, "feat(docket): a second line", {
      "plugins/docket/skills/x.md": "# x\n",
    });
    json(root, ["change", "--base", "main"]);

    const result = json(
      root,
      ["note", "--base", "main", "--stdin"],
      "Docket reads a second line.\n",
    );

    expect(result.wrote).toHaveLength(1);
    expect(fs.readFileSync(notePath(root), "utf8")).toBe(
      "Docket reads a second line.\n",
    );
    expect(
      fs.readFileSync(path.join(root, "plugins/docket/CHANGELOG.md"), "utf8"),
    ).toContain("Docket reads a second line.");
  });

  it("leaves the changelog unchanged when a repeated note is rewrapped", () => {
    const root = repository();
    declare(
      root,
      "projects:\n  - path: plugins/docket\n    manifest: plugin.json\n    changelog: CHANGELOG.md\n",
    );
    project(root, "0.2.0", "# docket\n\n## 0.1.0 - 2026-09-01\n\nFirst.\n");
    commit(root, "feat: the project", {});
    branch(root);
    commit(root, "fix(docket): preserve notes", {
      "plugins/docket/skills/x.md": "# x\n",
    });
    const argv = ["note", "--base", "main", "--stdin"];
    const first = json(
      root,
      argv,
      "`/release:tag` publishes signed project tags.\n",
    );
    const file = path.join(root, "plugins/docket/CHANGELOG.md");
    const before = fs.readFileSync(file, "utf8");
    const second = json(
      root,
      argv,
      "`/release:tag` publishes\nsigned project tags.\n",
    );

    expect(first.wrote[0].added).toBe(true);
    expect(second.wrote[0].added).toBe(false);
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  });

  it("withholds the changelog entry when a legacy project has no tag namespace", () => {
    const root = repository();
    declare(
      root,
      "projects:\n  - path: [plugins/docket, plugins/other]\n    manifest: plugin.json\n    changelog: CHANGELOG.md\n",
    );
    project(root, "1.0.0", "## 1.0.0\nReleased.\n");
    fs.mkdirSync(path.join(root, "plugins/other"), { recursive: true });
    commit(root, "feat: project", {
      "plugins/other/plugin.json": '{"version":"1.0.0"}',
    });
    git(root, ["tag", "docket/v1.0.0"]);
    branch(root);
    commit(root, "feat: file", { "plugins/docket/file": "text" });
    const result = json(
      root,
      ["note", "--base", "main", "--stdin"],
      "New work.\n",
    );
    expect(result.wrote).toEqual([]);
    expect(result.skipped[0].why).toMatch(/namespace/);
    expect(
      fs.readFileSync(path.join(root, "plugins/docket/CHANGELOG.md"), "utf8"),
    ).toBe("## 1.0.0\nReleased.\n");
  });
  it("refuses to write into a version that is already released, and says what to bump to", () => {
    const root = repository();
    declare(
      root,
      "projects:\n  - path: plugins/docket\n    manifest: plugin.json\n    changelog: CHANGELOG.md\n",
    );
    project(root, "0.1.0", "# docket\n\n## 0.1.0 - 2026-09-01\n\nFirst.\n");
    commit(root, "feat: the project", {});
    git(root, ["tag", "v0.1.0"]);
    branch(root);
    commit(root, "feat(docket): a second line", {
      "plugins/docket/skills/x.md": "# x\n",
    });
    json(root, ["change", "--base", "main"]);
    fs.writeFileSync(notePath(root), "A second line.\n");

    const result = json(root, ["note", "--base", "main"]);

    expect(result.wrote).toEqual([]);
    expect(result.skipped[0].why).toContain("0.1.0 is already released");
    expect(result.skipped[0].why).toContain("0.2.0");
    // The note itself is not lost: it is still where it was drafted.
    expect(fs.readFileSync(notePath(root), "utf8")).toContain("A second line.");
  });

  it("writes nothing down for a change that declares NONE", () => {
    const root = repository();
    declare(
      root,
      "projects:\n  - path: plugins/docket\n    manifest: plugin.json\n    changelog: CHANGELOG.md\n",
    );
    project(root, "0.2.0", "# docket\n\n## 0.1.0 - 2026-09-01\n\nFirst.\n");
    commit(root, "feat: the project", {});
    branch(root);
    commit(root, "refactor(docket): extract the parser", {
      "plugins/docket/skills/x.md": "# x\n",
    });

    const result = json(root, ["note", "--base", "main", "--none"]);

    expect(result.note.none).toBe(true);
    expect(result.wrote).toEqual([]);
    expect(result.skipped[0].why).toContain("NONE");
  });

  it("leaves the changelog to the release where the repository excepts the convention", () => {
    const root = repository();
    declare(
      root,
      "projects:\n  - path: plugins/docket\n    manifest: plugin.json\n    changelog: CHANGELOG.md\nconventions:\n  except:\n    - changelog-per-change\n",
    );
    project(root, "0.2.0", "# docket\n\n## 0.1.0 - 2026-09-01\n\nFirst.\n");
    commit(root, "feat: the project", {});
    branch(root);
    commit(root, "feat(docket): a second line", {
      "plugins/docket/skills/x.md": "# x\n",
    });
    fs.writeFileSync(notePath(root), "A second line.\n");

    const result = json(root, ["note", "--base", "main"]);

    expect(result.wrote).toEqual([]);
    expect(result.skipped[0].why).toContain("collates");
  });
});

describe("one change, where the repository declares nothing", () => {
  const named = ["--changelog", "CHANGELOG.md", "--manifest", "package.json"];

  function undeclared(tag = "v1.0.0") {
    const root = repository();
    commit(root, "feat: the project", {
      "package.json": '{ "version": "1.1.0" }\n',
      "CHANGELOG.md": "# Changelog\n\n## 1.0.0 - 2026-09-01\n\nFirst.\n",
    });
    git(root, ["tag", tag]);
    git(root, ["switch", "--quiet", "--create", "change"]);
    commit(root, "fix: refuse a bad ref", { "a.txt": "one\n" });
    return root;
  }

  const changelog = (root: string) =>
    fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8");

  it("keeps the note for the pull request when no changelog is named", () => {
    const root = undeclared();
    const before = changelog(root);

    const change = json(root, ["change", "--base", "main"]);
    const result = json(
      root,
      ["note", "--base", "main", "--stdin"],
      "It refuses a bad ref.\n",
    );

    expect(change.config.found).toBe(false);
    expect(change.changes).toHaveLength(1);
    expect(result.wrote).toEqual([]);
    expect(result.skipped[0].why).toBe("declares no changelog");
    expect(changelog(root)).toBe(before);
    expect(fs.readFileSync(notePath(root), "utf8")).toContain("a bad ref");
  });

  it("writes the entry in the changelog the caller names", () => {
    const root = undeclared();

    const result = json(
      root,
      ["note", "--base", "main", "--stdin", ...named],
      "It refuses a bad ref.\n",
    );

    expect(result.wrote).toHaveLength(1);
    expect(result.wrote[0].version).toBe("1.1.0");
    expect(changelog(root)).toMatch(
      /## 1\.1\.0 - .*\n\n### Fixed\n\nIt refuses a bad ref\.\n\n## 1\.0\.0/,
    );
    expect(fs.existsSync(path.join(root, ".releasetools.yaml"))).toBe(false);
  });

  it.each(["v1.1.0", "api/v1.1.0"])(
    "leaves the changelog alone where %s may be this version",
    (tag) => {
      const root = undeclared(tag);
      const before = changelog(root);

      const result = json(
        root,
        ["note", "--base", "main", "--stdin", ...named],
        "It refuses a bad ref.\n",
      );

      expect(result.wrote).toEqual([]);
      expect(result.skipped).toHaveLength(1);
      expect(changelog(root)).toBe(before);
    },
  );

  it("plans no upgrade file, since the repository adopted no convention", () => {
    const root = undeclared();
    commit(root, "feat!: drop a flag", { "b.txt": "one\n" });

    const change = json(root, ["change", "--base", "main", ...named]);

    expect(change.breaking).toBe(true);
    expect(change.projects[0].upgradeFile).toBeNull();
    expect(change.projects[0].upgradeFileWhy).toMatch(/no project is declared/);
  });

  it.each(["../CHANGELOG.md", "/tmp/CHANGELOG.md"])(
    "refuses %s, which is outside the repository",
    (file) => {
      const result = run(undeclared(), [
        "change",
        "--base",
        "main",
        "--changelog",
        file,
        "--manifest",
        "package.json",
      ]);

      expect(result.code).toBe(2);
      expect(result.err).toMatch(/must be inside the repository/);
    },
  );

  it("refuses a named changelog where the file declares the projects", () => {
    const root = undeclared();
    declare(root, "projects:\n  - path: ./\n    manifest: package.json\n");

    const result = run(root, ["change", "--base", "main", ...named]);

    expect(result.code).toBe(2);
    expect(result.err).toMatch(/leave out --changelog/);
  });
});

describe("which upgrade file a breaking change writes to", () => {
  const ONE = "projects:\n  - path: .\n    manifest: package.json\n";

  function breaking(declaration: string, released: boolean) {
    const root = repository();
    declare(root, declaration);
    commit(root, "feat: the project", {
      "package.json": '{"version":"1.2.0"}\n',
      "CHANGELOG.md": "# Changelog\n",
    });
    if (released) {
      git(root, ["tag", "v1.2.0"]);
    }
    git(root, ["switch", "--quiet", "--create", "work"]);
    commit(root, "feat!: drop the old flag", { "src/flag.js": "// gone\n" });
    return { root, out: json(root, ["change", "--base", "main"]) };
  }

  it("names <version>.md when the version is not released", () => {
    const { root, out } = breaking(ONE, false);

    expect(out.breaking).toBe(true);
    expect(out.projects[0].upgradeFile).toBe(
      path.join(root, ".releasetools/mind-the-diff/1.2.0.md"),
    );
    expect(out.projects[0].upgradeFileWhy).toBeNull();
  });

  it("names unreleased.md when the version is released and no entry per change is owed", () => {
    const { root, out } = breaking(ONE, true);

    expect(out.projects[0].upgradeFile).toBe(
      path.join(root, ".releasetools/mind-the-diff/unreleased.md"),
    );
  });

  const note = ["note", "--base", "main", "--stdin"];
  const entry = fs.readFileSync(
    new URL("./mind-the-diff/unreleased.md", import.meta.url),
    "utf8",
  );

  it.each([true, false])(
    "creates the guide only after an upgrade entry exists (released: %s)",
    (released) => {
      const { root, out } = breaking(ONE, released);
      const file = out.projects[0].upgradeFile;
      const dir = path.dirname(file);
      const readme = path.join(dir, "README.md");
      json(root, note, "Use the new flag.");
      expect(fs.existsSync(dir)).toBe(false);
      fs.mkdirSync(dir, { recursive: true });
      const title = released ? "# Unreleased" : "# 1.2.0";
      fs.writeFileSync(file, title + "\n");
      json(root, note, "Use the new flag.");
      expect(fs.existsSync(readme)).toBe(false);
      fs.writeFileSync(file, entry.replace("# Unreleased", title));
      expect(json(root, note, "Use the new flag.").guides).toEqual([readme]);
      const guide = fs.readFileSync(readme, "utf8");
      expect(guide).toContain("<!-- BEGIN:mind-the-diff -->");
      expect(guide).toContain("<!-- END:mind-the-diff -->");
      fs.appendFileSync(readme, "\nOwner notes.\n");
      expect(json(root, note, "Use the new flag.").guides).toEqual([]);
      expect(fs.readFileSync(readme, "utf8")).toBe(guide + "\nOwner notes.\n");
    },
  );

  it("respects the repository's mind-the-diff exception", () => {
    const { root, out } = breaking(
      ONE + "conventions:\n  except: [mind-the-diff]\n",
      true,
    );
    expect(out.projects[0].upgradeFile).toBeNull();
    expect(out.projects[0].upgradeFileWhy).toContain("mind-the-diff");
    const dir = path.join(root, ".releasetools/mind-the-diff");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "unreleased.md"), entry);
    json(root, note, "Use the new flag.");
    expect(fs.existsSync(path.join(dir, "README.md"))).toBe(false);
  });

  it("refuses to write the guide through a README symlink", () => {
    const { root, out } = breaking(ONE, true);
    const file = out.projects[0].upgradeFile;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, entry);
    const target = path.join(root, "README.md");
    fs.writeFileSync(target, "# Project\n");
    fs.symlinkSync(target, path.join(path.dirname(file), "README.md"));
    const result = run(root, note, "Use the new flag.");
    expect(result.code).toBe(1);
    expect(result.err).toContain("refusing to append");
    expect(fs.readFileSync(target, "utf8")).toBe("# Project\n");
  });

  it("adds the prompt once beside an entry in the selected project, preserving project notes", () => {
    const root = repository();
    declare(
      root,
      'projects:\n  - path: [one, two]\n    manifest: package.json\n    tag: "{project}/v{version}"\n',
    );
    commit(root, "feat: start both projects", {
      "one/package.json": '{"version":"1.2.0"}\n',
      "two/package.json": '{"version":"1.2.0"}\n',
      "one/.releasetools/mind-the-diff/README.md": "# Local notes\n",
    });
    git(root, ["switch", "--quiet", "--create", "work"]);
    const dir = ".releasetools/mind-the-diff";
    commit(root, "feat!: drop the flag", {
      [`one/${dir}/1.2.0.md`]: entry.replace("# Unreleased", "# 1.2.0"),
      [`two/${dir}/1.2.0.md`]: entry.replace("# Unreleased", "# 1.2.0"),
    });
    const args = [...note, "--path", "one"];
    json(root, args, "Use the new flag.");
    json(root, args, "Use the new flag.");
    const text = fs.readFileSync(
      path.join(root, "one", dir, "README.md"),
      "utf8",
    );
    expect(text.startsWith("# Local notes\n")).toBe(true);
    expect(text.match(/<!-- BEGIN:mind-the-diff -->/g)).toHaveLength(1);
    expect(fs.existsSync(path.join(root, "two", dir, "README.md"))).toBe(false);
    expect(fs.existsSync(path.join(root, dir))).toBe(false);
  });

  it("names no file, and says to bump first, when the version is released and an entry per change is owed", () => {
    const { out } = breaking(`${ONE}    changelog: CHANGELOG.md\n`, true);

    expect(out.projects[0].upgradeFile).toBeNull();
    expect(out.projects[0].upgradeFileWhy).toMatch(
      /1\.2\.0 is already released.*Bump it/,
    );
  });

  it("names unreleased.md when the repository excepts an entry per change", () => {
    const { root, out } = breaking(
      `${ONE}    changelog: CHANGELOG.md\nconventions:\n  except:\n    - changelog-per-change\n`,
      true,
    );

    expect(out.projects[0].upgradeFile).toBe(
      path.join(root, ".releasetools/mind-the-diff/unreleased.md"),
    );
  });

  it("names no file when the project has no tag namespace", () => {
    const root = repository();
    declare(
      root,
      "projects:\n  - path: [plugins/one, plugins/two]\n    manifest: plugin.json\n",
    );
    commit(root, "feat: the projects", {
      "plugins/one/plugin.json": '{"version":"1.2.0"}\n',
      "plugins/two/plugin.json": '{"version":"1.2.0"}\n',
    });
    git(root, ["switch", "--quiet", "--create", "work"]);
    commit(root, "feat!: drop the old flag", { "plugins/one/flag.js": "//\n" });

    const out = json(root, ["change", "--base", "main"]);

    expect(out.projects[0].upgradeFile).toBeNull();
    expect(out.projects[0].upgradeFileWhy).toMatch(/namespace/);
  });

  it("says a branch with no breaking change is not breaking", () => {
    const root = repository();
    declare(root, ONE);
    commit(root, "feat: the project", {
      "package.json": '{"version":"1.2.0"}\n',
    });
    git(root, ["switch", "--quiet", "--create", "work"]);
    commit(root, "fix: a typo", { "src/flag.js": "// kept\n" });

    expect(json(root, ["change", "--base", "main"]).breaking).toBe(false);
  });
});

describe("a stacked pull request", () => {
  const HELPER = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "plugins",
    "release",
    "bin",
    "agent-notes.mjs",
  );

  // `--pr` asks gh for the branch a pull request merges into, and `note --pr`
  // also reads and edits its description. This gh answers all three for one
  // pull request that merges into `base`, and logs every call it gets.
  function stubGh(base: string) {
    const bin = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gh-")));
    repositories.push(bin);
    const log = path.join(bin, "calls");
    fs.writeFileSync(
      path.join(bin, "gh"),
      `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\ncase "$*" in\n  "pr edit"*) exit 0;;\n  *baseRefName*) echo ${base};;\n  *body*) echo;;\n  *) exit 1;;\nesac\n`,
    );
    fs.chmodSync(path.join(bin, "gh"), 0o755);
    return { bin, log };
  }

  // The helper runs as its own process here, because a PATH changed inside a
  // test does not reach the gh that the helper starts.
  function cli(root: string, bin: string, argv: string[]) {
    const result = spawnSync(process.execPath, [HELPER, ...argv], {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      },
    });
    return { code: result.status, out: result.stdout, err: result.stderr };
  }

  function cliJson(root: string, bin: string, argv: string[]) {
    const result = cli(root, bin, argv);
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    return JSON.parse(result.out);
  }

  // main holds p1 and p2 at 0.1.0. Branch a adds a feature to p1 with its own
  // note, and branch b, on top of a, fixes p2. The pull request is b's, and it
  // merges into a.
  function stacked(): string {
    const root = repository();
    declare(
      root,
      "projects:\n  - path:\n      - plugins/p1\n      - plugins/p2\n    manifest: plugin.json\n    changelog: CHANGELOG.md\n    tag: '{project}/v{version}'\n",
    );
    const at = (name: string, version: string) => ({
      [`plugins/${name}/plugin.json`]: `${JSON.stringify({ version })}\n`,
    });
    commit(root, "feat: two projects", {
      ...at("p1", "0.1.0"),
      ...at("p2", "0.1.0"),
      "plugins/p1/CHANGELOG.md": "# p1\n\n## 0.1.0 - 2026-09-01\n\nFirst.\n",
      "plugins/p2/CHANGELOG.md": "# p2\n\n## 0.1.0 - 2026-09-01\n\nFirst.\n",
    });
    git(root, ["switch", "--quiet", "--create", "a"]);
    commit(
      root,
      "feat(p1): a new feature\n\n```release-note\np1 has a new feature.\n```\n",
      { ...at("p1", "0.2.0"), "plugins/p1/feature.txt": "feature\n" },
    );
    git(root, ["update-ref", "refs/remotes/origin/a", "a"]);
    git(root, ["switch", "--quiet", "--create", "b"]);
    commit(root, "fix(p2): refuse a bad input", {
      ...at("p2", "0.1.1"),
      "plugins/p2/fix.txt": "fix\n",
    });
    return root;
  }

  it("measures from the branch the pull request merges into", () => {
    const root = stacked();
    const gh = stubGh("a");

    const change = cliJson(root, gh.bin, ["change", "--pr", "7"]);

    expect(change.base).toBe("origin/a");
    expect(change.forkPoint).toBe(git(root, ["rev-parse", "a"]).trim());
    expect(change.requires).toBe("patch");
    expect(change.projects.map((p: { path: string }) => p.path)).toEqual([
      "plugins/p2",
    ]);
    expect(change.note).toBeNull();
  });

  it("takes --base over the pull request, without asking gh", () => {
    const root = stacked();
    const gh = stubGh("a");

    const change = cliJson(root, gh.bin, [
      "change",
      "--pr",
      "7",
      "--base",
      "main",
    ]);

    expect(change.base).toBe("main");
    expect(fs.existsSync(gh.log)).toBe(false);
  });

  it("writes the entry for that pull request alone", () => {
    const root = stacked();
    const gh = stubGh("a");
    cliJson(root, gh.bin, ["change", "--pr", "7"]);
    fs.writeFileSync(notePath(root), "p2 refuses a bad input.\n");

    const result = cliJson(root, gh.bin, ["note", "--pr", "7"]);

    expect(result.section).toBe("Fixed");
    expect(result.wrote.map((w: { project: string }) => w.project)).toEqual([
      "plugins/p2",
    ]);
    expect(result.pullRequest).toEqual({ number: "7", changed: true });
    expect(
      fs.readFileSync(path.join(root, "plugins/p2/CHANGELOG.md"), "utf8"),
    ).toContain("### Fixed\n\np2 refuses a bad input.");
  });

  it("says to fetch when the branch it merges into is not here", () => {
    const root = stacked();
    const gh = stubGh("gone");

    const result = cli(root, gh.bin, ["change", "--pr", "7"]);

    expect(result.code).toBe(2);
    expect(result.err).toContain("origin/gone is not here");
  });
});

describe("where the entry lands", () => {
  function drafted(root: string, body: string) {
    fs.writeFileSync(scratchPath(root), body);
  }

  it("creates a changelog for a repository that has none", () => {
    const root = repository();
    commit(root, "First", { "a.txt": "one\n" });
    drafted(root, "### Added\n\nIt runs.\n");

    expect(run(root, ["section", "0.1.0"]).code).toBe(0);

    const changelog = fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    expect(changelog).toContain("# Changelog");
    expect(changelog).toContain(`## 0.1.0 - ${today()}`);
    expect(changelog).toContain("It runs.");
  });

  it("puts the new version above the old one and below the preamble", () => {
    const root = repository();
    commit(root, "First", { "a.txt": "one\n" });
    fs.writeFileSync(
      path.join(root, "CHANGELOG.md"),
      "# Changelog\n\nA preamble.\n\n## 0.1.0 - 2026-01-01\n\nThe first one.\n",
    );
    drafted(root, "### Fixed\n\nIt stopped deleting things.\n");

    expect(run(root, ["section", "v0.2.0"]).code).toBe(0);

    const lines = fs
      .readFileSync(path.join(root, "CHANGELOG.md"), "utf8")
      .split("\n");
    expect(lines[0]).toBe("# Changelog");
    expect(lines.filter((line) => line.startsWith("## "))).toEqual([
      `## 0.2.0 - ${today()}`,
      "## 0.1.0 - 2026-01-01",
    ]);
    expect(lines).toContain("A preamble.");
    expect(lines).toContain("The first one.");
  });

  it("takes the body on standard input, so the agent never writes under .git", () => {
    const root = repository();
    commit(root, "First", { "a.txt": "one\n" });

    expect(run(root, ["section", "0.1.0", "--stdin"], "It runs.\n").code).toBe(
      0,
    );

    expect(fs.readFileSync(scratchPath(root), "utf8")).toBe("It runs.\n");
    expect(fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8")).toContain(
      "It runs.",
    );
  });

  it("leaves the same body in the scratch file, with no heading", () => {
    const root = repository();
    commit(root, "First", { "a.txt": "one\n" });
    drafted(root, "\n### Added\n\nIt runs.\n\n\n");

    run(root, ["section", "0.1.0"]);

    const scratch = fs.readFileSync(scratchPath(root), "utf8");
    expect(scratch).toBe("### Added\n\nIt runs.\n");
    expect(fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8")).toContain(
      scratch,
    );
  });

  it("refuses a version the changelog already carries", () => {
    const root = repository();
    commit(root, "First", { "a.txt": "one\n" });
    fs.writeFileSync(
      path.join(root, "CHANGELOG.md"),
      "# Changelog\n\n## 0.2.0 - 2026-01-01\n\nAlready written.\n",
    );
    drafted(root, "### Added\n\nSomething else.\n");

    const result = run(root, ["section", "0.2.0"]);

    expect(result.code).toBe(1);
    expect(result.err).toContain("already has a section for 0.2.0");
    expect(
      fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8"),
    ).not.toContain("Something else.");
  });

  it("refuses an empty scratch file rather than writing a blank release", () => {
    const root = repository();
    commit(root, "First", { "a.txt": "one\n" });
    drafted(root, "   \n\n");

    const result = run(root, ["section", "0.1.0"]);

    expect(result.code).toBe(2);
    expect(result.err).toContain("is empty");
    expect(fs.existsSync(path.join(root, "CHANGELOG.md"))).toBe(false);
  });
});

describe("the date an entry carries", () => {
  it("dates an entry from the commit it names", () => {
    const root = repository();
    commit(root, "First", { "a.txt": "one\n" });
    // The committer date is when the release landed on the branch, which is
    // what a changelog heading is claiming. --date would move the author's.
    spawnSync("git", ["commit", "--amend", "--quiet", "--no-edit"], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, GIT_COMMITTER_DATE: "2026-08-19T10:00:00+02:00" },
    });
    git(root, ["tag", "released-in-august"]);
    commit(root, "Later", { "b.txt": "two\n" });
    fs.writeFileSync(scratchPath(root), "What shipped in August.\n");

    const result = run(root, [
      "section",
      "0.1.0",
      "--at",
      "released-in-august",
    ]);

    expect(result.code).toBe(0);
    expect(fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8")).toContain(
      "## 0.1.0 - 2026-08-19",
    );
  });

  it("dates from today when no commit is named", () => {
    const root = repository();
    commit(root, "First", { "a.txt": "one\n" });
    fs.writeFileSync(scratchPath(root), "What shipped.\n");

    expect(run(root, ["section", "0.1.0"]).code).toBe(0);

    expect(fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8")).toContain(
      `## 0.1.0 - ${today()}`,
    );
  });

  it("refuses a revision that is not a commit, writing nothing", () => {
    const root = repository();
    commit(root, "First", { "a.txt": "one\n" });
    fs.writeFileSync(scratchPath(root), "What shipped.\n");

    const result = run(root, ["section", "0.1.0", "--at", "nowhere"]);

    expect(result.code).toBe(2);
    expect(result.err).toContain("--at 'nowhere' is not a commit");
    expect(fs.existsSync(path.join(root, "CHANGELOG.md"))).toBe(false);
  });
});

describe("versions and headings", () => {
  it("takes a version with or without its v, and refuses anything else", () => {
    expect(readVersion("v1.2.3")).toBe("1.2.3");
    expect(readVersion("1.2.3")).toBe("1.2.3");
    expect(readVersion("1.2.3-rc.1")).toBe("1.2.3-rc.1");
    expect(() => readVersion("next")).toThrow(/not a version/);
    expect(() => readVersion("1.2")).toThrow(/not a version/);
  });

  it("reads a heading with or without its date", () => {
    expect(
      changelogVersions("## 0.2.0 - 2026-01-01\n\ntext\n\n## 0.1.0\n"),
    ).toEqual(["0.2.0", "0.1.0"]);
  });

  it("appends to a changelog that has no versions yet", () => {
    expect(
      insertSection("# Changelog\n", "0.1.0 - 2026-01-01", "It runs."),
    ).toBe("# Changelog\n\n## 0.1.0 - 2026-01-01\n\nIt runs.\n");
  });
});

describe("one subtree at a time", () => {
  function monorepo(): string {
    const root = repository();
    commit(root, "Both", {
      "plugins/one/README.md": "one\n",
      "plugins/two/README.md": "two\n",
    });
    commit(root, "Only one", { "plugins/one/SKILL.md": "one\n" });
    commit(root, "Only two", { "plugins/two/SKILL.md": "two\n" });
    return root;
  }

  it("counts only the commits that touched it", () => {
    const root = monorepo();

    const scope = json(root, ["commits", "--path", "plugins/one"]);

    expect(scope.path).toBe("plugins/one");
    expect(
      scope.commits.map((entry: { subject: string }) => entry.subject),
    ).toEqual(["Both", "Only one"]);
  });

  it("puts the entry in the subtree's changelog, not the repository's", () => {
    const root = monorepo();
    fs.writeFileSync(
      scratchPath(root, "plugins/one"),
      "The one plugin refuses an empty vault.\n",
    );

    const result = run(root, ["section", "0.1.0", "--path", "plugins/one"]);

    expect(result.code).toBe(0);
    expect(
      fs.readFileSync(path.join(root, "plugins/one/CHANGELOG.md"), "utf8"),
    ).toContain("## 0.1.0 - ");
    expect(fs.existsSync(path.join(root, "CHANGELOG.md"))).toBe(false);
  });

  it("gives the subtree its own scratch file, so two drafts can be in flight", () => {
    const root = monorepo();

    expect(scratchPath(root, "plugins/one")).not.toBe(scratchPath(root));
    expect(scratchPath(root, "plugins/one")).toMatch(
      /RELEASE_EDITMSG-plugins-one$/,
    );
  });

  it("clears only its own scratch file", () => {
    const root = monorepo();
    fs.writeFileSync(scratchPath(root), "the repository's draft\n");
    fs.writeFileSync(scratchPath(root, "plugins/one"), "stale\n");

    json(root, ["commits", "--path", "plugins/one"]);

    expect(fs.readFileSync(scratchPath(root), "utf8")).toBe(
      "the repository's draft\n",
    );
    expect(fs.readFileSync(scratchPath(root, "plugins/one"), "utf8")).toBe("");
  });

  it("reads the repository root as no subtree at all", () => {
    const root = monorepo();

    const scope = json(root, ["commits", "--path", "."]);

    expect(scope.path).toBeNull();
    expect(scope.commits).toHaveLength(3);
  });

  it("refuses a path outside the repository", () => {
    const root = monorepo();

    const result = run(root, ["commits", "--path", os.tmpdir()]);

    expect(result.code).toBe(2);
    expect(result.err).toContain("outside the repository");
  });

  it("refuses a path that is not there", () => {
    const root = monorepo();

    const result = run(root, ["commits", "--path", "plugins/three"]);

    expect(result.code).toBe(2);
    expect(result.err).toContain("is not there");
  });
});

it("selects the declared project's release across overlapping versions", () => {
  const root = repository();
  declare(
    root,
    "projects:\n  - path: [plugins/mutex, plugins/release]\n    manifest: plugin.json\n    tag: '{project}/v{version}'\n",
  );
  commit(root, "feat: release", {
    "plugins/release/plugin.json": '{"version":"1.1.0"}',
  });
  git(root, ["tag", "release/v1.1.0"]);
  commit(root, "feat: mutex", {
    "plugins/mutex/plugin.json": '{"version":"9.0.0"}',
  });
  git(root, ["tag", "mutex/v9.0.0"]);
  expect(notes.previousRelease(root, "plugins/release").tag).toBe(
    "release/v1.1.0",
  );
  expect(() => notes.previousRelease(root)).toThrow(/--path/);
});
