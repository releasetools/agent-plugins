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
import path from "node:path";
import { createRequire } from "node:module";
import { parseArgs } from "node:util";

const config = createRequire(import.meta.url)("./releasetools-config.cjs");

/**
 * The deterministic half of the mind-the-diff convention.
 *
 * What an entry says is the author's. Three steps have one right answer, so
 * they are here: whether an upgrade file has the shape the format asks for,
 * the name the unreleased file takes at a release, and a new entry's id.
 *
 * https://github.com/releasetools/conventions/blob/main/FORMAT.md#upgrade-files
 */

/** Where a project keeps its upgrade files, relative to its own directory. */
export const UPGRADE_DIR = ".releasetools/mind-the-diff";

/** The upgrade file for breaks merged before their release has a version. */
export const UNRELEASED = "unreleased.md";

const EXIT_OK = 0;
const EXIT_ERROR = 1;
const EXIT_USAGE = 2;

const UNRELEASED_TITLE = "Unreleased";

/** The sections every entry carries, in the order the format gives them. */
const SECTIONS = ["Where", "Detect", "Change", "Verify"];
const ASK_FIRST = "Ask first";

/**
 * A notice is an entry for a break that no check can find again once it is
 * dealt with. `Review` marks one, and takes the place of `Change` and `Verify`.
 */
const REVIEW = "Review";
const NOTICE_SECTIONS = ["Where", "Detect", REVIEW];
const NOT_IN_A_NOTICE = ["Change", "Verify", ASK_FIRST];

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** A semantic version: the core, a pre-release, then ignored build metadata. */
const VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

class HelperError extends Error {
  constructor(message, code = EXIT_ERROR) {
    super(message);
    this.code = code;
  }
}

/**
 * Reads an upgrade file's title and entries.
 *
 * A heading inside a fenced block is part of an example, so the walk tracks
 * the open fence: one closes on a line of the same character at least as long.
 */
export function parseUpgradeFile(text) {
  let title = null;
  const entries = [];
  let entry = null;
  let fence = null;
  let summarising = false;

  for (const line of text.split(/\r?\n/)) {
    const marker = FENCE.exec(line)?.[1] ?? null;
    if (fence !== null) {
      if (
        marker !== null &&
        marker[0] === fence[0] &&
        marker.length >= fence.length &&
        line.trim() === marker
      ) {
        fence = null;
      }
      continue;
    }
    if (marker !== null) {
      fence = marker;
      summarising = false;
      continue;
    }

    const heading = /^(#{1,3}) +(.+?)\s*$/.exec(line);
    if (heading) {
      summarising = false;
      const [, level, name] = heading;
      if (level === "#" && title === null && entry === null) {
        title = name;
      } else if (level === "##") {
        entry = { id: name, summary: "", sections: [] };
        entries.push(entry);
        summarising = true;
      } else if (level === "###" && entry !== null) {
        entry.sections.push(name);
      }
      continue;
    }

    if (!summarising) {
      continue;
    }
    if (line.trim() === "") {
      summarising = entry.summary === "";
    } else {
      entry.summary += (entry.summary ? " " : "") + line.trim();
    }
  }
  return { title, entries };
}

/** The version a file name gives, `null` for the unreleased file's or a name that is neither. */
function versionNamedBy(name) {
  const base = path.basename(name);
  if (!base.endsWith(".md")) {
    return null;
  }
  const version = base.slice(0, -".md".length);
  return VERSION.test(version) ? version : null;
}

/** Each rule of the format that a parsed upgrade file breaks, one sentence a rule. */
export function problemsIn(name, { title, entries }) {
  const problems = [];
  const base = path.basename(name);
  const expected =
    base === UNRELEASED ? UNRELEASED_TITLE : versionNamedBy(base);

  if (expected === null) {
    problems.push(
      `is named for no version: an upgrade file is <version>.md or ${UNRELEASED}`,
    );
  } else if (title === null) {
    problems.push(`has no title: it must open with '# ${expected}'`);
  } else if (title !== expected) {
    problems.push(`the title is '# ${title}', and must be '# ${expected}'`);
  }
  if (entries.length === 0) {
    problems.push(
      "has no entry: each breaking change opens one with '## <id>'",
    );
  }

  const seen = new Set();
  for (const { id, summary, sections } of entries) {
    const say = (problem) => problems.push(`${id}: ${problem}`);
    if (!ID.test(id)) {
      say("the id must be lowercase letters and digits, joined by hyphens");
    }
    if (seen.has(id)) {
      say("is used twice in this file");
    }
    seen.add(id);
    if (summary === "") {
      say("has no first paragraph that says what changed");
    }

    const notice = sections.includes(REVIEW);
    const required = notice ? NOTICE_SECTIONS : SECTIONS;
    const at = required.map((section) => sections.indexOf(section));
    const missing = required.filter((_, index) => at[index] === -1);
    if (missing.length > 0) {
      say(`lacks the section ${missing.join(", ")}`);
    } else if (at.some((index, place) => place > 0 && index < at[place - 1])) {
      say(`the sections ${required.join(", ")} are out of order`);
    }
    if (notice) {
      const extra = NOT_IN_A_NOTICE.filter((name) => sections.includes(name));
      if (extra.length > 0) {
        say(
          `a notice carries Where, Detect and Review, and has ${extra.join(", ")}`,
        );
      }
      continue;
    }
    const ask = sections.indexOf(ASK_FIRST);
    const [, detect, change] = at;
    if (
      ask !== -1 &&
      ((detect !== -1 && ask < detect) || (change !== -1 && ask > change))
    ) {
      say(`${ASK_FIRST} must sit between Detect and Change`);
    }
  }
  return problems;
}

/** Reads and checks one upgrade file. */
function checked(cwd, file) {
  let text;
  try {
    text = fs.readFileSync(path.resolve(cwd, file), "utf8");
  } catch (error) {
    throw new HelperError(`cannot read ${file}: ${error.message}`);
  }
  const parsed = parseUpgradeFile(text);
  return { file, ...parsed, problems: problemsIn(file, parsed) };
}

function commandCheck(files, { cwd, stdout }) {
  const problems = [];
  const first = new Map();
  const read = files.map((file) => checked(cwd, file));
  for (const { file, entries, problems: own } of read) {
    problems.push(...own.map((problem) => `${file}: ${problem}`));
    // An id is unique among the project's files, not only inside one.
    for (const id of new Set(entries.map((entry) => entry.id))) {
      if (first.has(id)) {
        problems.push(`${file}: ${id}: is already used in ${first.get(id)}`);
      } else {
        first.set(id, file);
      }
    }
  }
  write(
    stdout,
    JSON.stringify(
      {
        files: read.map(({ file, title, entries }) => ({
          file,
          title,
          entries: entries.map((entry) => entry.id),
        })),
        problems,
      },
      null,
      2,
    ),
  );
  return problems.length === 0 ? EXIT_OK : EXIT_ERROR;
}

/** Lowercase letters and digits, hyphens between them. */
const slug = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/**
 * A new entry's id, `<project>-<part>-<break>-<n>`. The number is one above
 * the highest that ends an id in the project's upgrade files.
 */
function commandId(part, change, { project, stdout }) {
  const words = [path.basename(project), part, change].map(slug);
  if (words.includes("")) {
    throw new HelperError(
      "'id' needs a part and a break, in letters or digits",
      EXIT_USAGE,
    );
  }
  const dir = path.join(project, UPGRADE_DIR);
  const files = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((name) => name.endsWith(".md"))
    : [];
  const numbers = files.flatMap((name) =>
    parseUpgradeFile(fs.readFileSync(path.join(dir, name), "utf8")).entries.map(
      (entry) => Number(/-(\d+)$/.exec(entry.id)?.[1] ?? 0),
    ),
  );
  write(
    stdout,
    JSON.stringify({ id: `${words.join("-")}-${Math.max(0, ...numbers) + 1}` }),
  );
  return EXIT_OK;
}

/** Orders two versions as Semantic Versioning does: below zero, zero or above. */
const order = (one, other) =>
  config.compareVersions(config.parseVersion(one), config.parseVersion(other));

/**
 * Gives the file that waits for a release the version the release declares.
 *
 * The release owns the version, so an entry waits in unreleased.md, or in the
 * file of a version that a change claimed and no release carried. Only the
 * name and the title change: every entry keeps its id and its text.
 */

function commandRename(version, { cwd, project, after, stdout }) {
  if (!VERSION.test(version)) {
    throw new HelperError(
      `'${version}' is not a version: write it as 1.2.3, with no leading v`,
      EXIT_USAGE,
    );
  }
  for (const given of after === undefined ? [] : [after]) {
    if (!VERSION.test(given)) {
      throw new HelperError(
        `'${given}' is not a version: write it as 1.2.3, with no leading v`,
        EXIT_USAGE,
      );
    }
    if (order(given, version) >= 0) {
      throw new HelperError(
        `--after is the release before ${version}, and ${given} is not older`,
        EXIT_USAGE,
      );
    }
  }
  const directory = path.join(project, UPGRADE_DIR);
  const names = fs.existsSync(directory)
    ? fs.readdirSync(directory).sort()
    : [];
  // A version between the last release and this one was claimed by a change
  // and carried by no release, so its file waits for this release too.
  const waiting = names.filter((name) => {
    const claimed = versionNamedBy(name);
    return claimed === null
      ? name === UNRELEASED
      : after !== undefined &&
          order(claimed, after) > 0 &&
          order(claimed, version) < 0;
  });
  if (waiting.length > 1) {
    throw new HelperError(
      `${waiting.join(" and ")} all wait for ${version}, so nothing was renamed. Move the entries into one file by hand`,
    );
  }
  const to = path.join(directory, `${version}.md`);
  let renamed = null;
  if (waiting.length === 1) {
    const from = path.join(directory, waiting[0]);
    const [title, ...rest] = fs.readFileSync(from, "utf8").split("\n");
    if (!title.startsWith("# ")) {
      throw new HelperError(
        `${waiting[0]} does not open with a title, so nothing was renamed`,
      );
    }
    try {
      // "wx" refuses a file that is already there, in the same step as the write.
      fs.writeFileSync(to, [`# ${version}`, ...rest].join("\n"), {
        flag: "wx",
      });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      throw new HelperError(
        `${version}.md already exists beside ${waiting[0]}, so nothing was renamed. Move the entries by hand`,
      );
    }
    fs.rmSync(from);
    renamed = path.relative(cwd, to).split(path.sep).join("/");
  }
  write(stdout, JSON.stringify({ renamed }, null, 2));
  return EXIT_OK;
}

function write(stream, text) {
  stream.write(`${text}\n`);
}

export function usage(invocation = "agent-upgrades.mjs") {
  return `Usage: node ${invocation} <command>

  check <file>...   Check the shape of upgrade files, and that no id repeats
                    across them. Prints their entries and every problem.
  rename <version>  At a release, rename ${UNRELEASED} to <version>.md and set
                    its title. Does nothing where there is no ${UNRELEASED}.

  id <part> <break> Print the id for a new entry: the project's name, the part
                    the break affects, the break in a word or two, and the
                    next number in the project's upgrade files.

  --path <dir>      The project's directory, for 'rename' and 'id'. Default:
                    this one.
  --after <version> The release before this one, for 'rename'. A file named for
                    a version between the two is renamed as well.

Upgrade files live in ${UPGRADE_DIR}/ inside a project's own directory:
<version>.md for a release, ${UNRELEASED} before one has a version.`;
}

export function main(argv, options = {}) {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const invocation = options.invocation ?? "agent-upgrades.mjs";

  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        path: { type: "string" },
        after: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    write(stderr, `agent-upgrades: ${error.message}`);
    return EXIT_USAGE;
  }

  const [command = "help", ...rest] = parsed.positionals;
  if (parsed.values.help || command === "help") {
    write(stdout, usage(invocation));
    return EXIT_OK;
  }

  const cwd = options.cwd ?? process.cwd();
  const shared = {
    cwd,
    project: path.resolve(cwd, parsed.values.path?.trim() || "."),
    after: parsed.values.after?.trim() || undefined,
    stdout,
    stderr,
  };
  try {
    switch (command) {
      case "check":
        if (rest.length === 0) {
          throw new HelperError("'check' needs a file", EXIT_USAGE);
        }
        return commandCheck(rest, shared);
      case "rename":
        if (rest.length !== 1) {
          throw new HelperError("'rename' needs a version", EXIT_USAGE);
        }
        return commandRename(rest[0], shared);
      case "id":
        if (rest.length !== 2) {
          throw new HelperError("'id' needs a part and a break", EXIT_USAGE);
        }
        return commandId(rest[0], rest[1], shared);
      default:
        throw new HelperError(`unknown command '${command}'`, EXIT_USAGE);
    }
  } catch (error) {
    if (error instanceof HelperError) {
      write(stderr, `agent-upgrades: ${error.message}`);
      return error.code;
    }
    throw error;
  }
}

// Run directly, rather than imported by a test or by agent-notes.mjs.
if (
  process.argv[1] &&
  import.meta.url.endsWith(path.basename(process.argv[1]))
) {
  process.exit(
    main(process.argv.slice(2), { invocation: process.argv[1] ?? undefined }),
  );
}
