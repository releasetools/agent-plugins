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
 * Which of a project's upgrade files cover a range of versions.
 *
 * Reading an entry and acting on it is an agent's work. Ordering versions has
 * one right answer, and an agent that sorts 1.10.0 before 1.9.0 heals the
 * wrong release, so that step is here.
 *
 * https://github.com/releasetools/conventions/blob/main/FORMAT.md#upgrade-files
 */

const EXIT_OK = 0;
const EXIT_USAGE = 2;

/** Where an entry waits before its release has a version. Never selected. */
const UNRELEASED = "unreleased.md";

/** A semantic version: the core, a pre-release, then ignored build metadata. */
const VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

class UsageError extends Error {}

function versionParts(text) {
  const match = VERSION.exec(text);
  if (!match) {
    throw new UsageError(
      `'${text}' is not a version: write it as 1.2.3, with no leading v`,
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
 * The upgrade files after `from`, up to and including `to`, oldest first.
 * With no `from`, every file up to `to`.
 *
 * A project with no directory publishes no upgrade files, which is not the
 * same as a project with no breaking change, and `published` says which.
 * `oldest` is the first release the project wrote a file for: it says nothing
 * about a break before that one.
 */
function select({ cwd, dir, from, to }) {
  if (dir === undefined) throw new UsageError("select needs --dir");
  if (to === undefined) throw new UsageError("select needs --to");
  versionParts(to);
  if (from !== undefined && compareVersions(from, to) > 0) {
    throw new UsageError(
      `${from} is newer than ${to}: --from is the older version, --to the newer one`,
    );
  }

  const directory = path.resolve(cwd, dir);
  const published = fs.existsSync(directory);
  const versions = [];
  const ignored = [];
  for (const name of published ? fs.readdirSync(directory).sort() : []) {
    const version = name.endsWith(".md") ? name.slice(0, -".md".length) : "";
    if (VERSION.test(version)) {
      versions.push(version);
    } else if (name !== UNRELEASED) {
      ignored.push(name);
    }
  }
  versions.sort(compareVersions);

  return {
    published,
    oldest: versions[0] ?? null,
    files: versions
      .filter(
        (version) =>
          (from === undefined || compareVersions(version, from) > 0) &&
          compareVersions(version, to) <= 0,
      )
      .map((version) => ({ version, file: path.join(dir, `${version}.md`) })),
    ignored,
  };
}

export function usage(invocation = "select.mjs") {
  return `Usage: node ${invocation} --dir <directory> --to <version> [--from <version>]

Lists a project's upgrade files after --from, up to and including --to, oldest
first. With no --from, every file up to --to.

  --dir <directory>  The .releasetools/mind-the-diff/ directory to read.
  --to <version>     The newest version to read a file for.
  --from <version>   The version to start after.

"published": false means the directory does not exist, so the project
publishes no upgrade files. "oldest" is the first version that has a file.
"ignored" lists what the directory holds that is not named for a version.`;
}

export function main(argv, options = {}) {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        dir: { type: "string" },
        from: { type: "string" },
        to: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
    });
    if (values.help) {
      stdout.write(`${usage(options.invocation)}\n`);
      return EXIT_OK;
    }
    const result = select({
      cwd: options.cwd ?? process.cwd(),
      dir: values.dir?.trim() || undefined,
      from: values.from?.trim() || undefined,
      to: values.to?.trim() || undefined,
    });
    stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return EXIT_OK;
  } catch (error) {
    // parseArgs reports an unknown flag as a TypeError with a code.
    if (
      error instanceof UsageError ||
      error.code?.startsWith("ERR_PARSE_ARGS")
    ) {
      stderr.write(`select: ${error.message}\n`);
      return EXIT_USAGE;
    }
    throw error;
  }
}

// Run directly, rather than imported by a test.
if (
  process.argv[1] &&
  import.meta.url.endsWith(path.basename(process.argv[1]))
) {
  process.exit(
    main(process.argv.slice(2), { invocation: process.argv[1] ?? undefined }),
  );
}
