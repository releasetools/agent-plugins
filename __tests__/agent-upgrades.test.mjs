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

import {
  compareVersions,
  main,
  parseUpgradeFile,
  problemsIn,
} from "../plugins/release/bin/agent-upgrades.mjs";

const fixture = (name) =>
  fs.readFileSync(new URL(`./mind-the-diff/${name}`, import.meta.url), "utf8");

let dirs = [];
function scratch() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "up-")));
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

const ENTRY = (id) =>
  `## ${id}\n\nWhat changed.\n\n### Where\n\nx\n\n### Detect\n\nx\n\n### Change\n\nx\n\n### Verify\n\nx\n`;

describe("an upgrade file's shape", () => {
  it("reads both fixtures as sound", () => {
    for (const name of ["unreleased.md", "0.15.0.md"]) {
      expect(problemsIn(name, parseUpgradeFile(fixture(name)))).toEqual([]);
    }
  });

  it("reads an entry's id, first paragraph and sections", () => {
    const { title, entries } = parseUpgradeFile(fixture("0.15.0.md"));
    expect(title).toBe("0.15.0");
    expect(entries.map((entry) => entry.id)).toEqual(["vault-format-1"]);
    expect(entries[0].summary).toMatch(
      /^dotsecenv refuses a vault in format 1\./,
    );
    expect(entries[0].sections).toEqual([
      "Where",
      "Detect",
      "Ask first",
      "Change",
      "Verify",
    ]);
  });

  it("leaves headings inside a fenced block alone", () => {
    const text =
      "# 1.0.0\n\n## a-b\n\nWhat changed.\n\n### Where\n\nx\n\n### Detect\n\n````markdown\n### Change\n## not-an-entry\n````\n\n### Change\n\ny\n\n### Verify\n\nz\n";
    const { entries } = parseUpgradeFile(text);
    expect(entries).toHaveLength(1);
    expect(entries[0].sections).toEqual([
      "Where",
      "Detect",
      "Change",
      "Verify",
    ]);
  });

  it("keeps a fence open until one at least as long closes it", () => {
    const text =
      "# 1.0.0\n\n## a\n\nx\n\n### Where\n\n````text\n```\n## inside\n```\n````\n\n### Detect\n\n### Change\n\n### Verify\n";
    expect(parseUpgradeFile(text).entries.map((entry) => entry.id)).toEqual([
      "a",
    ]);
  });

  it.each([
    [
      "a title that is not the file's version",
      "1.0.0.md",
      "# 1.0.1\n",
      /title/,
    ],
    [
      "unreleased.md titled with a version",
      "unreleased.md",
      "# 1.0.0\n",
      /Unreleased/,
    ],
    ["a file with no title", "1.0.0.md", ENTRY("a"), /title/],
    [
      "a file named for no version",
      "notes.md",
      `# notes\n\n${ENTRY("a")}`,
      /named/,
    ],
    [
      "an id that is not lowercase and hyphenated",
      "1.0.0.md",
      "# 1.0.0\n\n## Bad_Id\n\nx\n",
      /Bad_Id/,
    ],
    [
      "an entry with no first paragraph",
      "1.0.0.md",
      "# 1.0.0\n\n## a\n\n### Where\n",
      /a: .*first paragraph/,
    ],
    [
      "a missing section",
      "1.0.0.md",
      "# 1.0.0\n\n## a\n\nx\n\n### Where\n\n### Detect\n\n### Change\n",
      /a: .*Verify/,
    ],
    [
      "sections out of order",
      "1.0.0.md",
      "# 1.0.0\n\n## a\n\nx\n\n### Detect\n\n### Where\n\n### Change\n\n### Verify\n",
      /a: .*order/,
    ],
    [
      "Ask first after Change",
      "1.0.0.md",
      "# 1.0.0\n\n## a\n\nx\n\n### Where\n\n### Detect\n\n### Change\n\n### Ask first\n\n### Verify\n",
      /a: .*Ask first/,
    ],
    [
      "an id used twice in one file",
      "1.0.0.md",
      `# 1.0.0\n\n${ENTRY("a")}\n${ENTRY("a")}`,
      /a: .*twice/,
    ],
    ["a file with no entry", "1.0.0.md", "# 1.0.0\n", /no entry/],
  ])("reports %s", (_, name, text, expected) => {
    expect(problemsIn(name, parseUpgradeFile(text)).join("\n")).toMatch(
      expected,
    );
  });

  it("allows a section the format does not name", () => {
    const text = `# 1.0.0\n\n${ENTRY("a")}\n### Background\n\nWhy.\n`;
    expect(problemsIn("1.0.0.md", parseUpgradeFile(text))).toEqual([]);
  });
});

describe("the check command", () => {
  it("passes sound files and lists their entries", () => {
    const dir = scratch();
    fs.writeFileSync(path.join(dir, "1.0.0.md"), `# 1.0.0\n\n${ENTRY("a")}`);
    fs.writeFileSync(
      path.join(dir, "unreleased.md"),
      `# Unreleased\n\n${ENTRY("b")}`,
    );

    const result = run(["check", "1.0.0.md", "unreleased.md"], dir);

    expect(result.code).toBe(0);
    expect(result.json).toEqual({
      files: [
        { file: "1.0.0.md", title: "1.0.0", entries: ["a"] },
        { file: "unreleased.md", title: "Unreleased", entries: ["b"] },
      ],
      problems: [],
    });
  });

  it("reports an id that two files share", () => {
    const dir = scratch();
    fs.writeFileSync(
      path.join(dir, "1.0.0.md"),
      `# 1.0.0\n\n${ENTRY("same-id")}`,
    );
    fs.writeFileSync(
      path.join(dir, "1.1.0.md"),
      `# 1.1.0\n\n${ENTRY("same-id")}`,
    );

    const result = run(["check", "1.0.0.md", "1.1.0.md"], dir);

    expect(result.code).toBe(1);
    expect(result.json.problems).toHaveLength(1);
    expect(result.json.problems[0]).toMatch(
      /1\.1\.0\.md: same-id: .*1\.0\.0\.md/,
    );
  });

  it("fails on a file that does not exist, and names it", () => {
    const result = run(["check", "1.0.0.md"]);

    expect(result.code).toBe(1);
    expect(result.err).toMatch(/1\.0\.0\.md/);
  });

  it("needs a file", () => {
    expect(run(["check"]).code).toBe(2);
  });

  it("refuses a command it does not have", () => {
    const result = run(["apply"]);

    expect(result.code).toBe(2);
    expect(result.err).toMatch(/apply/);
  });
});

describe("the rename command", () => {
  function project(root, at = "") {
    const dir = path.join(root, at, ".releasetools/mind-the-diff");
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  it("renames unreleased.md and sets its title", () => {
    const root = scratch();
    const dir = project(root);
    fs.writeFileSync(path.join(dir, "unreleased.md"), fixture("unreleased.md"));

    const result = run(["rename", "0.16.0"], root);

    expect(result.code).toBe(0);
    expect(result.json).toEqual({
      renamed: ".releasetools/mind-the-diff/0.16.0.md",
    });
    expect(fs.existsSync(path.join(dir, "unreleased.md"))).toBe(false);
    const renamed = fs.readFileSync(path.join(dir, "0.16.0.md"), "utf8");
    expect(renamed).toMatch(/^# 0\.16\.0\n\n## policy-behavior-floor\n/);
    expect(renamed.split("\n").slice(1)).toEqual(
      fixture("unreleased.md").split("\n").slice(1),
    );
    expect(problemsIn("0.16.0.md", parseUpgradeFile(renamed))).toEqual([]);
  });

  it("does nothing where there is no unreleased.md", () => {
    const root = scratch();
    project(root);

    const result = run(["rename", "0.16.0"], root);

    expect(result.code).toBe(0);
    expect(result.json.renamed).toBeNull();
  });

  it("does nothing where the project has no upgrade files at all", () => {
    const result = run(["rename", "0.16.0"]);

    expect(result.code).toBe(0);
    expect(result.json.renamed).toBeNull();
  });

  it("refuses when the version already has a file, and changes nothing", () => {
    const root = scratch();
    const dir = project(root);
    fs.writeFileSync(path.join(dir, "unreleased.md"), fixture("unreleased.md"));
    fs.writeFileSync(path.join(dir, "0.16.0.md"), "# 0.16.0\n");

    const result = run(["rename", "0.16.0"], root);

    expect(result.code).toBe(1);
    expect(result.err).toMatch(/0\.16\.0\.md already exists/);
    expect(fs.readFileSync(path.join(dir, "unreleased.md"), "utf8")).toBe(
      fixture("unreleased.md"),
    );
    expect(fs.readFileSync(path.join(dir, "0.16.0.md"), "utf8")).toBe(
      "# 0.16.0\n",
    );
  });

  it("refuses an unreleased.md that does not open with a title, and changes nothing", () => {
    const root = scratch();
    const dir = project(root);
    fs.writeFileSync(path.join(dir, "unreleased.md"), "## an-entry\n\nx\n");

    const result = run(["rename", "0.16.0"], root);

    expect(result.code).toBe(1);
    expect(result.err).toMatch(/title/);
    expect(fs.existsSync(path.join(dir, "0.16.0.md"))).toBe(false);
  });

  it.each(["v0.16.0", "0.16", "unreleased"])(
    "refuses %s as a version",
    (version) => {
      const result = run(["rename", version]);

      expect(result.code).toBe(2);
      expect(result.err).toMatch(/not a version/);
    },
  );

  it("needs a version", () => {
    const result = run(["rename"]);

    expect(result.code).toBe(2);
    expect(result.err).toMatch(/needs a version/);
  });

  it("renames inside the project that --path names", () => {
    const root = scratch();
    const dir = project(root, "plugins/a");
    fs.writeFileSync(path.join(dir, "unreleased.md"), fixture("unreleased.md"));

    const result = run(["rename", "0.16.0", "--path", "plugins/a"], root);

    expect(result.code).toBe(0);
    expect(result.json.renamed).toBe(
      "plugins/a/.releasetools/mind-the-diff/0.16.0.md",
    );
    expect(fs.existsSync(path.join(dir, "0.16.0.md"))).toBe(true);
  });
});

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

describe("the select command", () => {
  function published(names) {
    const dir = path.join(scratch(), ".releasetools/mind-the-diff");
    fs.mkdirSync(dir, { recursive: true });
    for (const name of names) {
      const stem = name.replace(/\.md$/, "");
      const title = name === "unreleased.md" ? "Unreleased" : stem;
      fs.writeFileSync(
        path.join(dir, name),
        `# ${title}\n\n${ENTRY(`break-in-${stem.replace(/[^a-z0-9]+/g, "-")}`)}`,
      );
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

  it("takes the files after --from, up to and including --to, oldest first", () => {
    const dir = published(ALL);

    const result = run([
      "select",
      "--from",
      "0.13.0",
      "--to",
      "1.0.0",
      "--dir",
      dir,
    ]);

    expect(result.code).toBe(0);
    expect(result.json.published).toBe(true);
    expect(result.json.files.map((file) => file.version)).toEqual([
      "0.15.0",
      "1.0.0-rc.1",
      "1.0.0",
    ]);
    expect(result.json.files[0]).toEqual({
      version: "0.15.0",
      file: path.join(dir, "0.15.0.md"),
      entries: [
        {
          id: "break-in-0-15-0",
          summary: "What changed.",
          sections: ["Where", "Detect", "Change", "Verify"],
        },
      ],
    });
    expect(result.json.ignored).toEqual(["README.md"]);
  });

  it("never selects unreleased.md", () => {
    const dir = published(ALL);

    const result = run([
      "select",
      "--from",
      "0.1.0",
      "--to",
      "99.0.0",
      "--dir",
      dir,
    ]);

    expect(result.json.files.map((file) => file.version)).toEqual([
      "0.13.0",
      "0.15.0",
      "1.0.0-rc.1",
      "1.0.0",
      "1.1.0",
    ]);
  });

  it("selects nothing when the two versions are the same", () => {
    const dir = published(ALL);

    const result = run([
      "select",
      "--from",
      "1.0.0",
      "--to",
      "1.0.0",
      "--dir",
      dir,
    ]);

    expect(result.code).toBe(0);
    expect(result.json.published).toBe(true);
    expect(result.json.files).toEqual([]);
  });

  it("refuses a --from newer than --to", () => {
    const dir = published(ALL);

    const result = run([
      "select",
      "--from",
      "2.0.0",
      "--to",
      "1.0.0",
      "--dir",
      dir,
    ]);

    expect(result.code).toBe(2);
    expect(result.err).toMatch(/2\.0\.0 is newer than 1\.0\.0/);
  });

  it.each([
    ["no --from", ["--to", "1.0.0", "--dir", "."], /--from/],
    ["no --to", ["--from", "1.0.0", "--dir", "."], /--to/],
    ["no --dir", ["--from", "1.0.0", "--to", "2.0.0"], /--dir/],
    [
      "a version written with a v",
      ["--from", "v1.0.0", "--to", "2.0.0", "--dir", "."],
      /not a version/,
    ],
  ])("refuses %s", (_, argv, expected) => {
    const result = run(["select", ...argv]);

    expect(result.code).toBe(2);
    expect(result.err).toMatch(expected);
  });

  it("says a project with no directory publishes nothing, and selects no file", () => {
    const missing = path.join(scratch(), ".releasetools/mind-the-diff");

    const result = run([
      "select",
      "--from",
      "1.0.0",
      "--to",
      "2.0.0",
      "--dir",
      missing,
    ]);

    expect(result.code).toBe(0);
    expect(result.json).toEqual({ published: false, files: [], ignored: [] });
  });

  it("refuses a selected file that check would fail", () => {
    const dir = published(ALL);
    fs.writeFileSync(
      path.join(dir, "0.15.0.md"),
      "# 0.15.0\n\n## a\n\nx\n\n### Where\n\n### Detect\n\n### Change\n",
    );

    const result = run([
      "select",
      "--from",
      "0.13.0",
      "--to",
      "1.0.0",
      "--dir",
      dir,
    ]);

    expect(result.code).toBe(1);
    expect(result.out).toBe("");
    expect(result.err).toMatch(/0\.15\.0\.md: a: lacks the section Verify/);
  });

  it("leaves a malformed file outside the range alone", () => {
    const dir = published(ALL);
    fs.writeFileSync(path.join(dir, "1.1.0.md"), "nothing\n");

    const result = run([
      "select",
      "--from",
      "0.13.0",
      "--to",
      "1.0.0",
      "--dir",
      dir,
    ]);

    expect(result.code).toBe(0);
  });
});

describe("the release plugin's own upgrade files", () => {
  it("ships one for its 0.13.0 break, and it is sound", () => {
    const file = new URL(
      "../plugins/release/.releasetools/mind-the-diff/0.13.0.md",
      import.meta.url,
    );
    const parsed = parseUpgradeFile(fs.readFileSync(file, "utf8"));
    expect(problemsIn("0.13.0.md", parsed)).toEqual([]);
    expect(parsed.entries.map((entry) => entry.id)).toEqual(["release-tag-by"]);
  });
});

describe("the upgrade skill", () => {
  const read = (file) =>
    fs.readFileSync(
      new URL(`../plugins/release/${file}`, import.meta.url),
      "utf8",
    );

  it("is listed in help with the arguments the skill declares", () => {
    const skill = read("skills/upgrade/SKILL.md");

    expect(skill).toMatch(/^name: upgrade$/m);
    const hint = /^argument-hint: "(.+)"$/m.exec(skill)[1];
    expect(hint).toBe(
      "<repository> [--from <version>] [--to <version>] [--path <dir>]",
    );
    expect(read("skills/help/SKILL.md")).toContain(`/release:upgrade ${hint}`);
    expect(read("README.md")).toContain(`\`${hint}\``);
  });

  it("may run the helper its steps name", () => {
    const skill = read("skills/upgrade/SKILL.md");

    expect(skill).toContain(
      "Bash(node ${CLAUDE_PLUGIN_ROOT}/bin/agent-upgrades.mjs:*)",
    );
    expect(skill).toMatch(/node "<upgrades>" select --from/);
  });
});

describe("what the skills tell an agent", () => {
  const skill = (name) =>
    fs.readFileSync(
      new URL(`../plugins/release/skills/${name}/SKILL.md`, import.meta.url),
      "utf8",
    );
  const frontMatter = (text) => text.split(/^---$/m)[1];

  it("upgrade pre-approves no git command, so the client asks before each one", () => {
    expect(frontMatter(skill("upgrade"))).not.toMatch(/Bash\(git/);
  });

  it("release stages the renamed upgrade file with the release", () => {
    expect(skill("release")).toMatch(
      /<release-files>[^.]*<path>\/\.releasetools\/mind-the-diff/,
    );
  });

  it("upgrade reads the target's own tag when it is newer than the newest full release", () => {
    const text = skill("upgrade");

    expect(text).toMatch(/newer than that\s+release/);
    expect(text).toMatch(/no tag names (it|that version)/);
  });

  it("the README names the same release to read as the upgrade skill", () => {
    const readme = fs.readFileSync(
      new URL("../plugins/release/README.md", import.meta.url),
      "utf8",
    );

    expect(readme).toMatch(
      /newest full release,\s+or at the tag of the version/,
    );
  });

  it("upgrade reports the files select did not read", () => {
    expect(skill("upgrade")).toMatch(/`ignored`/);
  });

  it("upgrade stops after the plan when the user asked only what breaks", () => {
    expect(skill("upgrade")).toMatch(/asked only what breaks[^.]*stop/);
  });

  it("prepare adds the link line where entries are written per change", () => {
    const perChange = skill("prepare").split(
      "## A repository that writes its entries per change",
    )[1];

    expect(perChange).toMatch(/add (that|the) line/);
  });

  it("write leaves an upgrade entry that is already there alone", () => {
    const step = skill("write").split(
      "## 3. A breaking change writes its upgrade entry",
    )[1];

    expect(step.split("## 4.")[0]).toMatch(/already (holds|has)/);
  });
});
