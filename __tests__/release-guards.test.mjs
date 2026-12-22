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
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "@jest/globals";

import {
  GUARDS,
  inspect,
} from "../plugins/release/skills/configure-repo/guards.mjs";

const TYPES =
  "types: [opened, synchronize, reopened, edited, labeled, unlabeled]";
const workflow = (guards, { types = TYPES, depth = "fetch-depth: 0" } = {}) =>
  [
    "on:",
    "  pull_request:",
    `    ${types}`,
    "jobs:",
    "  check:",
    "    steps:",
    "      - uses: actions/checkout@v6",
    "        with:",
    `          ${depth}`,
    ...guards.map((g) => `      - uses: releasetools/actions/${g}@v0`),
  ].join("\n");

describe("inspect", () => {
  test("a repository with no guard misses all three and every label", () => {
    const report = inspect([{ file: "ci.yml", text: "on: push\n" }], []);
    expect(report.missing).toEqual(Object.keys(GUARDS));
    expect(report.gaps).toEqual([]);
    expect(report.labels).toEqual(Object.values(GUARDS));
  });

  test("guards inside another workflow count, whatever the file is called", () => {
    const report = inspect(
      [{ file: "validate.yml", text: workflow(Object.keys(GUARDS)) }],
      Object.values(GUARDS),
    );
    expect(report).toEqual({ missing: [], gaps: [], labels: [] });
  });

  test("one guard of three leaves the other two missing", () => {
    const report = inspect(
      [{ file: "guard.yml", text: workflow(["mind-the-diff-guard"]) }],
      ["do-not-mind-the-diff"],
    );
    expect(report.missing).toEqual(["versions-guard", "changelog-guard"]);
    expect(report.labels).toEqual([
      "skip-versions-guard",
      "skip-changelog-guard",
    ]);
  });

  test("a guard pinned to a commit counts", () => {
    const text = workflow([]).concat(
      "\n      - uses: releasetools/actions/versions-guard@5674401a7c795c6fa7b1d75cb45a4a804db1b195  # v0.16.0",
    );
    expect(inspect([{ file: "a.yml", text }], []).missing).not.toContain(
      "versions-guard",
    );
  });

  test("a guard workflow that misses event types or history is a gap", () => {
    const report = inspect(
      [
        {
          file: "a.yml",
          text: workflow(["versions-guard"], {
            types: "types: [opened, edited, synchronize, reopened]",
            depth: "persist-credentials: false",
          }),
        },
        { file: "b.yml", text: workflow(["changelog-guard"], { types: "" }) },
        { file: "c.yml", text: workflow([], { types: "" }) },
      ],
      [],
    );
    expect(report.gaps).toEqual([
      { file: "a.yml", types: ["labeled", "unlabeled"], history: true },
      {
        file: "b.yml",
        types: ["edited", "labeled", "unlabeled"],
        history: false,
      },
    ]);
  });
});

describe("inspect reads more than one spelling", () => {
  test("a types list written one event a line, and a quoted depth, are no gap", () => {
    const text = workflow(["versions-guard"], {
      types:
        "types:\n      - opened\n      - edited # a changed title\n      - labeled\n      - unlabeled",
      depth: 'fetch-depth: "0"',
    });
    expect(inspect([{ file: "a.yml", text }], []).gaps).toEqual([]);
  });

  test("a guard in a comment does not count", () => {
    const text = workflow([]).concat(
      "\n      # - uses: releasetools/actions/versions-guard@v0",
    );
    expect(inspect([{ file: "a.yml", text }], []).missing).toContain(
      "versions-guard",
    );
  });
});

describe("conventions.except", () => {
  test("a guard whose convention is excepted is neither missing nor owed a label", () => {
    const report = inspect([], [], ["changelog-per-change", "mind-the-diff"]);
    expect(report.missing).toEqual(["versions-guard"]);
    expect(report.labels).toEqual(["skip-versions-guard"]);
  });

  test("versions-guard still runs when bump-from-type is excepted", () => {
    expect(inspect([], [], ["bump-from-type"]).missing).toEqual(
      Object.keys(GUARDS),
    );
  });
});

describe("the template", () => {
  test("has every guard and no gap", () => {
    const text = fs.readFileSync(
      fileURLToPath(
        new URL(
          "../plugins/release/skills/configure-repo/guards.yml",
          import.meta.url,
        ),
      ),
      "utf8",
    );
    const report = inspect([{ file: "guards.yml", text }], []);
    expect(report.missing).toEqual([]);
    expect(report.gaps).toEqual([]);
  });
});
