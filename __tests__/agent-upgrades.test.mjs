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

const NOTICE = (id) =>
  `## ${id}\n\nWhat changed.\n\n### Where\n\nx\n\n### Detect\n\nx\n\n### Review\n\nx\n`;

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

  it("reads a notice as sound", () => {
    const text = `# 1.0.0\n\n${NOTICE("a")}\n${ENTRY("b")}`;
    expect(problemsIn("1.0.0.md", parseUpgradeFile(text))).toEqual([]);
  });

  it.each([
    [
      "a notice that carries Change",
      `${NOTICE("a")}\n### Change\n\nx\n`,
      /a: a notice carries Where, Detect and Review.*Change/,
    ],
    [
      "a notice that carries Ask first",
      "## a\n\nx\n\n### Where\n\n### Detect\n\n### Ask first\n\n### Review\n",
      /a: a notice carries Where, Detect and Review.*Ask first/,
    ],
    [
      "a notice with no Detect",
      "## a\n\nx\n\n### Where\n\n### Review\n",
      /a: lacks the section Detect/,
    ],
    [
      "a notice with its sections out of order",
      "## a\n\nx\n\n### Where\n\n### Review\n\n### Detect\n",
      /a: the sections Where, Detect, Review are out of order/,
    ],
  ])("reports %s", (_, entry, expected) => {
    const problems = problemsIn(
      "1.0.0.md",
      parseUpgradeFile(`# 1.0.0\n\n${entry}`),
    );
    expect(problems.join("\n")).toMatch(expected);
  });

  it("allows a section the format does not name", () => {
    const text = `# 1.0.0\n\n${ENTRY("a")}\n### Background\n\nWhy.\n`;
    expect(problemsIn("1.0.0.md", parseUpgradeFile(text))).toEqual([]);
  });
});

describe("the check command", () => {
  it("skips the project README but checks other Markdown files", () => {
    const dir = scratch();
    fs.writeFileSync(path.join(dir, "README.md"), "# Fix an upgrade failure\n");
    fs.writeFileSync(path.join(dir, "notes.md"), "# Notes\n");

    const result = run(["check", "./README.md", "notes.md"], dir);

    expect(result.code).toBe(1);
    expect(result.json.files.map(({ file }) => file)).toEqual(["notes.md"]);
  });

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

describe("the id command", () => {
  const project = (name) => {
    const dir = path.join(scratch(), name);
    fs.mkdirSync(path.join(dir, ".releasetools/mind-the-diff"), {
      recursive: true,
    });
    return dir;
  };

  it("starts a project with no upgrade files at 1", () => {
    const dir = path.join(scratch(), "acme");
    fs.mkdirSync(dir);

    const result = run(["id", "store", "format-refused"], dir);

    expect(result.code).toBe(0);
    expect(result.json).toEqual({ id: "acme-store-format-refused-1" });
  });

  it("counts ids in upgrade files and ignores examples in the README", () => {
    const dir = project("acme");
    const files = path.join(dir, ".releasetools/mind-the-diff");
    fs.writeFileSync(
      path.join(files, "README.md"),
      "# Guide\n\n## example-99\n",
    );
    fs.writeFileSync(
      path.join(files, "1.0.0.md"),
      `# 1.0.0\n\n${ENTRY("acme-cli-flag-gone-12")}\n${ENTRY("old-style")}`,
    );
    fs.writeFileSync(
      path.join(files, "unreleased.md"),
      `# Unreleased\n\n${ENTRY("acme-store-v2-3")}`,
    );

    expect(run(["id", "config", "key-removed"], dir).json.id).toBe(
      "acme-config-key-removed-13",
    );
  });

  it("takes the project's name from --path", () => {
    const root = scratch();
    fs.mkdirSync(path.join(root, "plugins/release"), { recursive: true });

    const result = run(
      ["id", "toolfile", "tag-by", "--path", "plugins/release"],
      root,
    );

    expect(result.json.id).toBe("release-toolfile-tag-by-1");
  });

  it("writes words in lowercase with hyphens", () => {
    const dir = path.join(scratch(), "My_Tool");
    fs.mkdirSync(dir);

    expect(run(["id", "Vault Format", "v1  refused!"], dir).json.id).toBe(
      "my-tool-vault-format-v1-refused-1",
    );
  });

  it("needs a part and a break", () => {
    expect(run(["id", "store"]).code).toBe(2);
    expect(run(["id", "store", "!!"]).code).toBe(2);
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

  describe("with --after, for a version a change claimed and no release carried", () => {
    function claimed(names) {
      const root = scratch();
      const dir = project(root);
      for (const name of names) {
        const title =
          name === "unreleased.md" ? "Unreleased" : name.slice(0, -3);
        fs.writeFileSync(
          path.join(dir, name),
          `# ${title}\n\n${ENTRY(`in-${name.replace(/[^a-z0-9]+/g, "-")}`)}`,
        );
      }
      return { root, dir };
    }

    it("renames the claimed file and sets its title", () => {
      const { root, dir } = claimed(["1.2.0.md", "1.3.0.md"]);

      const result = run(["rename", "2.0.0", "--after", "1.2.0"], root);

      expect(result.code).toBe(0);
      expect(result.json.renamed).toBe(".releasetools/mind-the-diff/2.0.0.md");
      expect(fs.readdirSync(dir).sort()).toEqual(["1.2.0.md", "2.0.0.md"]);
      expect(fs.readFileSync(path.join(dir, "2.0.0.md"), "utf8")).toMatch(
        /^# 2\.0\.0\n\n## in-1-3-0-md\n/,
      );
      expect(fs.readFileSync(path.join(dir, "1.2.0.md"), "utf8")).toMatch(
        /^# 1\.2\.0\n/,
      );
    });

    it("leaves the released file and the release's own file alone", () => {
      const { root, dir } = claimed(["1.2.0.md", "2.0.0.md"]);

      const result = run(["rename", "2.0.0", "--after", "1.2.0"], root);

      expect(result.code).toBe(0);
      expect(result.json.renamed).toBeNull();
      expect(fs.readdirSync(dir).sort()).toEqual(["1.2.0.md", "2.0.0.md"]);
    });

    it("leaves a claimed file alone without --after", () => {
      const { root, dir } = claimed(["1.3.0.md"]);

      const result = run(["rename", "2.0.0"], root);

      expect(result.json.renamed).toBeNull();
      expect(fs.readdirSync(dir)).toEqual(["1.3.0.md"]);
    });

    it("refuses two files that wait for the release, and changes nothing", () => {
      const { root, dir } = claimed(["1.3.0.md", "unreleased.md"]);

      const result = run(["rename", "2.0.0", "--after", "1.2.0"], root);

      expect(result.code).toBe(1);
      expect(result.err).toMatch(/1\.3\.0\.md/);
      expect(result.err).toMatch(/unreleased\.md/);
      expect(fs.readdirSync(dir).sort()).toEqual(["1.3.0.md", "unreleased.md"]);
    });

    it.each([
      [["rename", "2.0.0", "--after", "v1.2.0"], /'v1\.2\.0' is not a version/],
      [["rename", "2.0.0", "--after", "2.0.0"], /--after/],
    ])("refuses %j as a usage error", (argv, message) => {
      const result = run(argv);

      expect(result.code).toBe(2);
      expect(result.err).toMatch(message);
    });
  });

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

describe("the release plugin's own upgrade files", () => {
  it("ships one for its 0.13.0 break, and it is sound", () => {
    const file = new URL(
      "../plugins/release/.releasetools/mind-the-diff/0.13.0.md",
      import.meta.url,
    );
    const parsed = parseUpgradeFile(fs.readFileSync(file, "utf8"));
    expect(problemsIn("0.13.0.md", parsed)).toEqual([]);
    expect(parsed.entries.map((entry) => entry.id)).toEqual([
      "release-toolfile-tag-by-1",
    ]);
  });
});

describe("what the skills tell an agent", () => {
  const skill = (name) =>
    fs.readFileSync(
      new URL(`../plugins/release/skills/${name}/SKILL.md`, import.meta.url),
      "utf8",
    );
  const frontMatter = (text) => text.split(/^---$/m)[1];

  it("release stages the renamed upgrade file with the release", () => {
    expect(skill("release")).toMatch(
      /<release-files>[^.]*<path>\/\.releasetools\/mind-the-diff/,
    );
  });

  it("prepare links the upgrade file on the release branch", () => {
    expect(skill("prepare")).toMatch(
      /blob\/<release branch>\/<path of the file>/,
    );
  });

  it("prepare passes the previous version to rename", () => {
    expect(skill("prepare")).toMatch(
      /rename <version> --after <previous version>/,
    );
  });

  it("prepare adds the link line where entries are written per change", () => {
    const perChange = skill("prepare").split(
      "## A repository that writes its entries per change",
    )[1];

    expect(perChange).toMatch(/add (that|the) line/);
  });

  it("write takes each new entry's id from the helper", () => {
    expect(skill("write")).toMatch(/node "<upgrades>" id <part> <break>/);
  });

  it("the author's guide shows the shape of a notice", () => {
    const guide = fs.readFileSync(
      new URL(
        "../plugins/release/references/upgrade-files.md",
        import.meta.url,
      ),
      "utf8",
    );

    expect(guide).toMatch(/### Review/);
    expect(guide).toMatch(/no `Change`, `Verify` or `Ask first`/);
  });

  it("write leaves an upgrade entry that is already there alone", () => {
    const step = skill("write").split(
      "## 3. A breaking change writes its upgrade entry",
    )[1];

    expect(step.split("## 4.")[0]).toMatch(/already (holds|has)/);
  });
});
