/*
 * Reading an upgrade file: what one release of a project breaks, and how to
 * heal it.
 *
 * A project keeps one file a version under `.releasetools/mind-the-diff`. What
 * an entry says is its author's. Whether the file has the shape the format
 * asks for has one right answer, and it is here, for every tool that checks
 * one. The format is written down in
 * https://github.com/releasetools/conventions/blob/main/FORMAT.md#upgrade-files
 *
 * Plain CommonJS with no dependencies, and it requires none of its siblings:
 * a plugin carries its copies under names of its own.
 */

const path = require('node:path');

/** Where a project keeps its upgrade files, relative to its own directory. */
const UPGRADE_DIR = '.releasetools/mind-the-diff';

/** The upgrade file for breaks merged before their release has a version. */
const UNRELEASED = 'unreleased.md';

const UNRELEASED_TITLE = 'Unreleased';

/** The sections every entry carries, in the order the format gives them. */
const SECTIONS = ['Where', 'Detect', 'Change', 'Verify'];
const ASK_FIRST = 'Ask first';

/**
 * A notice is an entry for a break that no check can find again once it is
 * dealt with. `Review` marks one, and takes the place of `Change` and `Verify`.
 */
const REVIEW = 'Review';
const NOTICE_SECTIONS = ['Where', 'Detect', REVIEW];
const NOT_IN_A_NOTICE = ['Change', 'Verify', ASK_FIRST];

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** A semantic version: the core, a pre-release, then ignored build metadata. */
const VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * Reads an upgrade file's title and entries.
 *
 * A heading inside a fenced block is part of an example, so the walk tracks
 * the open fence: one closes on a line of the same character at least as long.
 */
function parseUpgradeFile(text) {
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

    // No pattern with two runs of spaces around the name: a pull request
    // writes this line, and such a pattern backtracks on a long run of them.
    const level = /^#{1,3}(?= )/.exec(line)?.[0] ?? null;
    const name = level === null ? '' : line.slice(level.length).trim();
    if (name !== '') {
      summarising = false;
      if (level === '#' && title === null && entry === null) {
        title = name;
      } else if (level === '##') {
        entry = { id: name, summary: '', sections: [] };
        entries.push(entry);
        summarising = true;
      } else if (level === '###' && entry !== null) {
        entry.sections.push(name);
      }
      continue;
    }

    if (!summarising) {
      continue;
    }
    if (line.trim() === '') {
      summarising = entry.summary === '';
    } else {
      entry.summary += (entry.summary ? ' ' : '') + line.trim();
    }
  }
  return { title, entries };
}

/** The version a file name gives, null for the unreleased file's or a name that is neither. */
function versionNamedBy(name) {
  const base = path.basename(name);
  if (!base.endsWith('.md')) {
    return null;
  }
  const version = base.slice(0, -'.md'.length);
  return VERSION.test(version) ? version : null;
}

/** Each rule of the format that a parsed upgrade file breaks, one sentence a rule. */
function problemsIn(name, { title, entries }) {
  const problems = [];
  const base = path.basename(name);
  const expected = base === UNRELEASED ? UNRELEASED_TITLE : versionNamedBy(base);

  if (expected === null) {
    problems.push(`is named for no version: an upgrade file is <version>.md or ${UNRELEASED}`);
  } else if (title === null) {
    problems.push(`has no title: it must open with '# ${expected}'`);
  } else if (title !== expected) {
    problems.push(`the title is '# ${title}', and must be '# ${expected}'`);
  }
  if (entries.length === 0) {
    problems.push("has no entry: each breaking change opens one with '## <id>'");
  }

  const seen = new Set();
  for (const { id, summary, sections } of entries) {
    const say = (problem) => problems.push(`${id}: ${problem}`);
    if (!ID.test(id)) {
      say('the id must be lowercase letters and digits, joined by hyphens');
    }
    if (seen.has(id)) {
      say('is used twice in this file');
    }
    seen.add(id);
    if (summary === '') {
      say('has no first paragraph that says what changed');
    }

    const notice = sections.includes(REVIEW);
    const required = notice ? NOTICE_SECTIONS : SECTIONS;
    const at = required.map((section) => sections.indexOf(section));
    const missing = required.filter((_, index) => at[index] === -1);
    if (missing.length > 0) {
      say(`lacks the section ${missing.join(', ')}`);
    } else if (at.some((index, place) => place > 0 && index < at[place - 1])) {
      say(`the sections ${required.join(', ')} are out of order`);
    }
    if (notice) {
      const extra = NOT_IN_A_NOTICE.filter((section) => sections.includes(section));
      if (extra.length > 0) {
        say(`a notice carries Where, Detect and Review, and has ${extra.join(', ')}`);
      }
      continue;
    }
    const ask = sections.indexOf(ASK_FIRST);
    const [, detect, change] = at;
    if (ask !== -1 && ((detect !== -1 && ask < detect) || (change !== -1 && ask > change))) {
      say(`${ASK_FIRST} must sit between Detect and Change`);
    }
  }
  return problems;
}

/**
 * Each id that a later file repeats from an earlier one, in the order given.
 *
 * An id is unique among a project's upgrade files, not only inside one. A
 * repeat inside one file is that file's problem, which `problemsIn` reports.
 */
function repeatedIds(files) {
  const first = new Map();
  const repeated = [];
  for (const { file, entries } of files) {
    for (const id of new Set(entries.map((entry) => entry.id))) {
      if (first.has(id)) {
        repeated.push({ file, id, first: first.get(id) });
      } else {
        first.set(id, file);
      }
    }
  }
  return repeated;
}

module.exports = { UPGRADE_DIR, UNRELEASED, parseUpgradeFile, problemsIn, repeatedIds };
