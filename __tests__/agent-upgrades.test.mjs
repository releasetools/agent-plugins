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
