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
import { parseArgs } from "node:util";

/**
 * The deterministic half of the mind-the-diff convention.
 *
 * What an entry says is the author's, and applying one is an agent's. Three
 * steps have one right answer, so they are here: whether an upgrade file has
 * the shape the format asks for, the name the unreleased file takes at a
 * release, and which files take somebody from one version to another.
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

    const at = SECTIONS.map((section) => sections.indexOf(section));
    const missing = SECTIONS.filter((_, index) => at[index] === -1);
    if (missing.length > 0) {
      say(`lacks the section ${missing.join(", ")}`);
    } else if (at.some((index, place) => place > 0 && index < at[place - 1])) {
      say(`the sections ${SECTIONS.join(", ")} are out of order`);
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

/**
 * Gives the unreleased file the version its release declares.
 *
 * The release owns the version, so the file waits under a fixed name until
 * then. Only the title changes: every entry keeps its id and its text.
 */
function commandRename(version, { cwd, project, stdout }) {
  versionParts(version);
  const directory = path.join(project, UPGRADE_DIR);
  const from = path.join(directory, UNRELEASED);
  const to = path.join(directory, `${version}.md`);
  let renamed = null;
  if (fs.existsSync(from)) {
    const [title, ...rest] = fs.readFileSync(from, "utf8").split("\n");
    if (!title.startsWith("# ")) {
      throw new HelperError(
        `${UNRELEASED} does not open with a title, so nothing was renamed`,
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
        `${version}.md already exists beside ${UNRELEASED}, so nothing was renamed. Move the entries by hand`,
      );
    }
    fs.rmSync(from);
    renamed = path.relative(cwd, to).split(path.sep).join("/");
  }
  write(stdout, JSON.stringify({ renamed }, null, 2));
  return EXIT_OK;
}

/** Reads a version, or refuses the text as a usage error. */
function versionParts(text) {
  const match = VERSION.exec(text);
  if (!match) {
    throw new HelperError(
      `'${text}' is not a version: write it as 1.2.3, with no leading v`,
      EXIT_USAGE,
    );
  }
  return {
    core: match.slice(1, 4).map(BigInt),
    pre: match[4]?.split(".") ?? null,
  };
}

const order = (one, other) => (one < other ? -1 : one > other ? 1 : 0);

/**
 * Orders two versions by Semantic Versioning precedence: -1, 0 or 1.
 *
 * A pre-release comes before its release. Its identifiers compare one by one,
 * numbers as numbers and below any word, and the longer list wins a tie. Build
 * metadata takes no part.
 */
export function compareVersions(a, b) {
  const [one, other] = [versionParts(a), versionParts(b)];
  for (let index = 0; index < 3; index += 1) {
    const by = order(one.core[index], other.core[index]);
    if (by !== 0) return by;
  }
  if (one.pre === null || other.pre === null) {
    return order(one.pre === null ? 1 : 0, other.pre === null ? 1 : 0);
  }
  for (
    let index = 0;
    index < one.pre.length && index < other.pre.length;
    index += 1
  ) {
    const [left, right] = [one.pre[index], other.pre[index]];
    const numbers = [/^\d+$/.test(left), /^\d+$/.test(right)];
    const by =
      numbers[0] && numbers[1]
        ? order(BigInt(left), BigInt(right))
        : numbers[0] !== numbers[1]
          ? order(numbers[1] ? 1 : 0, numbers[0] ? 1 : 0)
          : order(left, right);
    if (by !== 0) return by;
  }
  return order(one.pre.length, other.pre.length);
}

/**
 * The upgrade files that take somebody from one version to another: every
 * file after `from`, up to and including `to`, oldest first.
 *
 * A file whose shape is wrong stops the run, so nobody applies half an entry.
 * A project with no directory publishes no upgrade files, which is not the
 * same as a project with no breaking change, and the answer says which.
 */
function commandSelect({ cwd, from, to, dir, stdout }) {
  for (const [flag, value] of [
    ["--from", from],
    ["--to", to],
    ["--dir", dir],
  ]) {
    if (value === undefined) {
      throw new HelperError(`'select' needs ${flag}`, EXIT_USAGE);
    }
  }
  if (compareVersions(from, to) > 0) {
    throw new HelperError(
      `${from} is newer than ${to}: --from is the version in use, --to the one to move to`,
      EXIT_USAGE,
    );
  }

  const directory = path.resolve(cwd, dir);
  const published = fs.existsSync(directory);
  const versions = [];
  const ignored = [];
  for (const name of published ? fs.readdirSync(directory).sort() : []) {
    const version = versionNamedBy(name);
    if (version !== null) {
      versions.push(version);
    } else if (name !== UNRELEASED) {
      ignored.push(name);
    }
  }

  const files = versions
    .filter(
      (version) =>
        compareVersions(version, from) > 0 && compareVersions(version, to) <= 0,
    )
    .sort(compareVersions)
    .map((version) => {
      const file = path.join(dir, `${version}.md`);
      const { entries, problems } = checked(cwd, file);
      return { version, file, entries, problems };
    });

  const problems = files.flatMap(({ file, problems: own }) =>
    own.map((problem) => `${file}: ${problem}`),
  );
  if (problems.length > 0) {
    throw new HelperError(
      `an upgrade file in the range is malformed, so nothing was selected:\n${problems.join("\n")}`,
    );
  }
  write(
    stdout,
    JSON.stringify(
      {
        published,
        files: files.map(({ version, file, entries }) => ({
          version,
          file,
          entries,
        })),
        ignored,
      },
      null,
      2,
    ),
  );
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

  select            List the upgrade files after --from, up to and including
                    --to, oldest first, with each entry's id, first paragraph
                    and sections. "published": false means the directory does
                    not exist, so the project publishes no upgrade files.

  --path <dir>      The project's directory, for 'rename'. Default: this one.
  --from <version>  The version in use, for 'select'.
  --to <version>    The version to move to, for 'select'.
  --dir <directory> The ${UPGRADE_DIR}/ directory to read, for 'select'.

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
        from: { type: "string" },
        to: { type: "string" },
        dir: { type: "string" },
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
    from: parsed.values.from?.trim() || undefined,
    to: parsed.values.to?.trim() || undefined,
    dir: parsed.values.dir?.trim() || undefined,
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
      case "select":
        return commandSelect(shared);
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
