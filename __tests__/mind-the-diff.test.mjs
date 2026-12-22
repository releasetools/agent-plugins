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

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { compareVersions, main } from "../plugins/mind-the-diff/bin/select.mjs";

let dirs = [];
function scratch() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mtd-")));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function run(argv, cwd = scratch()) {
  let out = "";
  let err = "";
  const code = main(argv, {
    cwd,
    stdout: { write: (text) => (out += text) },
    stderr: { write: (text) => (err += text) },
  });
  return { code, err, out, json: out ? JSON.parse(out) : null };
}

function published(names) {
  const dir = path.join(scratch(), ".releasetools/mind-the-diff");
  fs.mkdirSync(dir, { recursive: true });
  for (const name of names) {
    fs.writeFileSync(path.join(dir, name), `# ${name}\n`);
  }
  return dir;
}

const ALL = [
  "0.13.0.md",
  "0.15.0.md",
  "1.0.0-rc.1.md",
  "1.0.0.md",
  "1.1.0.md",
  "unreleased.md",
  "README.md",
];

const versions = (result) => result.json.files.map((file) => file.version);

describe("the order of two versions", () => {
  it.each([
    ["1.0.0", "1.0.1", -1],
    ["1.10.0", "1.9.0", 1],
    ["2.0.0", "10.0.0", -1],
    ["1.0.0", "1.0.0", 0],
    ["1.0.0-rc.1", "1.0.0", -1],
    ["1.0.0-rc.10", "1.0.0-rc.2", 1],
    ["1.0.0-rc10", "1.0.0-rc2", -1],
    ["1.0.0-rc.1", "1.0.0-rc.1.1", -1],
    ["1.0.0-1", "1.0.0-alpha", -1],
    ["1.0.0+a", "1.0.0+b", 0],
  ])("orders %s and %s", (a, b, expected) => {
    expect(compareVersions(a, b)).toBe(expected);
    expect(compareVersions(b, a)).toBe(-expected || 0);
  });
});

describe("selecting upgrade files", () => {
  it("takes the files after --from, up to and including --to, oldest first", () => {
    const dir = published(ALL);

    const result = run(["--dir", dir, "--from", "0.13.0", "--to", "1.0.0"]);

    expect(result.code).toBe(0);
    expect(result.json).toEqual({
      published: true,
      oldest: "0.13.0",
      files: [
        { version: "0.15.0", file: path.join(dir, "0.15.0.md") },
        { version: "1.0.0-rc.1", file: path.join(dir, "1.0.0-rc.1.md") },
        { version: "1.0.0", file: path.join(dir, "1.0.0.md") },
      ],
      ignored: ["README.md"],
    });
  });

  it("takes every file up to --to when there is no --from", () => {
    const result = run(["--dir", published(ALL), "--to", "0.15.0"]);

    expect(result.code).toBe(0);
    expect(versions(result)).toEqual(["0.13.0", "0.15.0"]);
  });

  it("never selects unreleased.md, and does not call it ignored", () => {
    const result = run(["--dir", published(ALL), "--to", "9.0.0"]);

    expect(versions(result)).toEqual([
      "0.13.0",
      "0.15.0",
      "1.0.0-rc.1",
      "1.0.0",
      "1.1.0",
    ]);
    expect(result.json.ignored).toEqual(["README.md"]);
  });

  it("selects nothing when the two versions are the same", () => {
    const result = run([
      "--dir",
      published(ALL),
      "--from",
      "1.0.0",
      "--to",
      "1.0.0",
    ]);

    expect(result.code).toBe(0);
    expect(result.json.files).toEqual([]);
    expect(result.json.oldest).toBe("0.13.0");
  });

  it("says a project with no directory publishes nothing", () => {
    const dir = path.join(scratch(), ".releasetools/mind-the-diff");

    const result = run(["--dir", dir, "--to", "1.0.0"]);

    expect(result.code).toBe(0);
    expect(result.json).toEqual({
      published: false,
      oldest: null,
      files: [],
      ignored: [],
    });
  });

  it("resolves --dir against the working directory", () => {
    const dir = published(["1.0.0.md"]);
    const cwd = path.dirname(path.dirname(dir));

    const result = run(
      ["--dir", ".releasetools/mind-the-diff", "--to", "1.0.0"],
      cwd,
    );

    expect(result.json.files).toEqual([
      {
        version: "1.0.0",
        file: path.join(".releasetools/mind-the-diff", "1.0.0.md"),
      },
    ]);
  });

  it.each([
    [["--to", "1.0.0"], /needs --dir/],
    [["--dir", "x"], /needs --to/],
    [["--dir", "x", "--to", "v1.0.0"], /'v1\.0\.0' is not a version/],
    [["--dir", "x", "--to", "1.0.0", "--from", "latest"], /'latest' is not/],
    [["--dir", "x", "--from", "2.0.0", "--to", "1.0.0"], /2\.0\.0 is newer/],
    [["--dir", "x", "--to", "1.0.0", "--nope"], /nope/],
  ])("refuses %j as a usage error", (argv, message) => {
    const result = run(argv);

    expect(result.code).toBe(2);
    expect(result.err).toMatch(message);
    expect(result.out).toBe("");
  });
});

describe("what the skills may do without asking", () => {
  const root = new URL("../plugins/mind-the-diff/", import.meta.url);
  const read = (file) => fs.readFileSync(new URL(file, root), "utf8");
  const SKILLS = [
    ["doctor", "[what went wrong]"],
    ["post-upgrade-heal", "NAME [--from <version>]"],
    ["pre-upgrade-check", "NAME [--to <version>]"],
  ];

  it.each(SKILLS)(
    "%s pre-approves the helper and reading, and nothing else",
    (name) => {
      const front = read(`skills/${name}/SKILL.md`).split(/^---$/m)[1];
      const allowed = front
        .split("allowed-tools:")[1]
        .split("\n")
        .map((line) => /^\s+-\s+(.+)$/.exec(line)?.[1])
        .filter(Boolean);

      expect(allowed).toEqual([
        "Bash(node ${CLAUDE_PLUGIN_ROOT}/bin/select.mjs:*)",
        'Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/select.mjs":*)',
        "Read",
        "Grep",
      ]);
    },
  );

  it.each(SKILLS)(
    "%s takes the arguments that the README shows",
    (name, hint) => {
      const skill = read(`skills/${name}/SKILL.md`);

      expect(/^argument-hint: "(.+)"$/m.exec(skill)[1]).toBe(hint);
      expect(read("README.md")).toContain(`/mind-the-diff:${name} ${hint}`);
    },
  );

  it.each(SKILLS)("%s follows the shared procedure", (name) => {
    expect(read(`skills/${name}/SKILL.md`)).toContain(
      "(../../references/procedure.md)",
    );
    expect(fs.existsSync(new URL("references/procedure.md", root))).toBe(true);
  });

  it("the procedure reads the project list before it lists tags", () => {
    const text = read("references/procedure.md");

    expect(text.indexOf("show HEAD:.releasetools.yaml")).toBeLessThan(
      text.indexOf("tag --list"),
    );
    expect(text).toMatch(/no `\.releasetools\.yaml`/);
  });

  it("the procedure puts the plan's confirmation before Ask first", () => {
    const step = read("references/procedure.md").split("## 6. ")[1];

    expect(step.split("## 7. ")[0]).toMatch(
      /confirm the plan[^.]*before\s+the first item/,
    );
  });

  it("post-upgrade-heal stops when NAME still holds the version before", () => {
    expect(read("skills/post-upgrade-heal/SKILL.md")).toMatch(
      /`--from` (is|equals) the upper version/,
    );
  });

  it("doctor does not take its own steps' failures as the failure", () => {
    expect(read("skills/doctor/SKILL.md")).toMatch(/this plugin's own steps/);
  });

  it("the procedure does not call a notice malformed", () => {
    const step = read("references/procedure.md").split("## 4. ")[1];

    expect(step.split("## 5. ")[0]).toMatch(
      /A notice has `Where`, `Detect` and\s+`Review`/,
    );
  });

  it("the procedure alters a place a notice found only when the user asks", () => {
    const step = read("references/procedure.md").split("## 7. ")[1];

    expect(step.split("## 8. ")[0]).toMatch(
      /notice has no `Change`[^.]*\.\s+Alter a place[^.]*only after the user/,
    );
  });

  it("the report says that a notice's places are listed again next time", () => {
    const step = read("references/procedure.md").split("## 8. ")[1];

    expect(step.split("## A failure")[0]).toMatch(/notice[^.]*listed again/);
  });

  it("pre-upgrade-check stops before any change", () => {
    const skill = read("skills/pre-upgrade-check/SKILL.md");

    expect(skill).toMatch(/Stop after step 5/);
    expect(skill).not.toMatch(/steps? 6|step 7/);
  });
});
