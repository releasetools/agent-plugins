'use strict';

// Reads the .toolfile settings that apply to a directory, as SPEC.md in
// https://github.com/toolfile/toolfile defines them. No dependencies, so a
// plugin can carry this file verbatim.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FILE = '.toolfile';

// The settings for `dir`: every .toolfile from `dir` up to the home directory
// (or the root), over ~/.toolfile, merged so that the nearest file wins.
function load(dir = process.cwd()) {
  const home = realpathOrNull(os.homedir());
  const dirs = [];
  for (let current = fs.realpathSync(dir); current !== home; ) {
    dirs.push(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  const files = home === null ? [] : [path.join(home, FILE)];
  files.push(...dirs.reverse().map((each) => path.join(each, FILE)));

  let merged = {};
  for (const file of files) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const settings = parse(text, file);
    // SPEC.md rule 17: issue_tracker belongs to a repository, not to the user file.
    if (home !== null && file === files[0]) delete settings.issue_tracker;
    merged = merge(merged, settings);
  }
  return merged;
}

function realpathOrNull(dir) {
  try {
    return fs.realpathSync(dir);
  } catch {
    return null;
  }
}

function merge(base, over) {
  const out = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const below = Object.hasOwn(out, key) ? out[key] : undefined;
    set(out, key, isTable(below) && isTable(value) ? merge(below, value) : value);
  }
  return out;
}

function isTable(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// defineProperty, so that a key named __proto__ is a key and not a prototype.
function set(table, key, value) {
  Object.defineProperty(table, key, { value, enumerable: true, writable: true, configurable: true });
}

const BARE_KEY = /[A-Za-z0-9_-]+/y;
const INTEGER = /[+-]?(0|[1-9](_?[0-9])*)/y;
const ESCAPES = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };

// The TOML subset of SPEC.md rule 3. Anything else is refused with its line.
function parse(text, where = FILE) {
  const root = {};
  const headed = new Set(); // tables opened by a [header]
  const dotted = new Set(); // tables made by dotted keys
  let current = root;
  let at = text.startsWith('﻿') ? 1 : 0;
  let line = 1;

  const fail = (message) => {
    throw new Error(`${where}:${line}: ${message}`);
  };

  const skipSpace = () => {
    while (text[at] === ' ' || text[at] === '\t') at++;
    if (text[at] === '#') {
      while (at < text.length && text[at] !== '\n') {
        if (text[at] < ' ' && text[at] !== '\t' && !(text[at] === '\r' && text[at + 1] === '\n')) {
          fail('control character in a comment');
        }
        at++;
      }
    }
  };
  const newline = () => {
    if (text[at] === '\r' && text[at + 1] === '\n') at++;
    if (text[at] !== '\n') return false;
    at++;
    line++;
    return true;
  };
  const skipBlank = () => {
    do skipSpace();
    while (newline());
  };
  const endOfLine = () => {
    skipSpace();
    if (at < text.length && !newline()) fail(`unexpected ${JSON.stringify(text[at])}`);
  };

  const child = (table, name) => {
    if (!Object.hasOwn(table, name)) set(table, name, {});
    else if (!isTable(table[name])) fail(`${name} is already a value`);
    return table[name];
  };

  const key = () => {
    const parts = [];
    for (;;) {
      skipSpace();
      if (text[at] === '"') parts.push(basicString());
      else if (text[at] === "'") parts.push(literalString());
      else {
        BARE_KEY.lastIndex = at;
        const bare = BARE_KEY.exec(text);
        if (!bare) fail('expected a key');
        parts.push(bare[0]);
        at += bare[0].length;
      }
      skipSpace();
      if (text[at] !== '.') return parts;
      at++;
    }
  };

  const basicString = () => {
    if (text.startsWith('"""', at)) fail('multi-line strings are not supported');
    at++;
    let out = '';
    for (;;) {
      const char = text[at++];
      if (char === '"') return out;
      if (char === undefined || char === '\n') fail('unterminated string');
      if (char === '\\') {
        const escape = text[at++];
        if (Object.hasOwn(ESCAPES, escape)) out += ESCAPES[escape];
        else if (escape === 'u' || escape === 'U') {
          const digits = escape === 'u' ? 4 : 8;
          const hex = text.slice(at, at + digits);
          const point = parseInt(hex, 16);
          if (!new RegExp(`^[0-9A-Fa-f]{${digits}}$`).test(hex) || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) {
            fail('invalid unicode escape');
          }
          out += String.fromCodePoint(point);
          at += hex.length;
        } else fail(`invalid escape \\${escape}`);
      } else if ((char < ' ' && char !== '\t') || char === '\x7f') fail('control character in a string');
      else out += char;
    }
  };

  const literalString = () => {
    if (text.startsWith("'''", at)) fail('multi-line strings are not supported');
    const end = text.indexOf("'", at + 1);
    const lineEnd = text.indexOf('\n', at + 1);
    if (end < 0 || (lineEnd >= 0 && lineEnd < end)) fail('unterminated string');
    const out = text.slice(at + 1, end);
    if (/[\x00-\x08\x0a-\x1f\x7f]/.test(out)) fail('control character in a string');
    at = end + 1;
    return out;
  };

  const array = () => {
    at++;
    const out = [];
    for (;;) {
      skipBlank();
      if (text[at] === ']') break;
      out.push(value());
      skipBlank();
      if (text[at] === ',') at++;
      else if (text[at] === ']') break;
      else fail('expected , or ] in an array');
    }
    at++;
    return out;
  };

  const value = () => {
    const char = text[at];
    if (char === '"') return basicString();
    if (char === "'") return literalString();
    if (char === '[') return array();
    if (char === '{') fail('inline tables are not supported');
    for (const [word, result] of [['true', true], ['false', false]]) {
      if (text.startsWith(word, at)) {
        at += word.length;
        return result;
      }
    }
    INTEGER.lastIndex = at;
    const integer = INTEGER.exec(text);
    if (integer && !/[0-9A-Za-z_.:+-]/.test(text[at + integer[0].length] ?? '')) {
      const number = Number(integer[0].replaceAll('_', ''));
      if (!Number.isSafeInteger(number)) fail('integer outside ±9007199254740991');
      at += integer[0].length;
      return number;
    }
    fail('unsupported value: use a string, an integer, a boolean or an array');
  };

  const header = () => {
    at++;
    if (text[at] === '[') fail('arrays of tables are not supported');
    const parts = key();
    if (text[at] !== ']') fail('expected ]');
    at++;
    let table = root;
    for (const part of parts) table = child(table, part);
    if (headed.has(table) || dotted.has(table)) fail(`table ${parts.join('.')} is already defined`);
    headed.add(table);
    current = table;
    endOfLine();
  };

  const keyValue = () => {
    const parts = key();
    if (text[at] !== '=') fail('expected =');
    at++;
    skipSpace();
    const result = value();
    let table = current;
    for (const part of parts.slice(0, -1)) {
      const existed = Object.hasOwn(table, part);
      table = child(table, part);
      if (existed && !dotted.has(table)) fail(`${part} is already defined`);
      dotted.add(table);
    }
    const last = parts[parts.length - 1];
    if (Object.hasOwn(table, last)) fail(`${parts.join('.')} is already defined`);
    set(table, last, result);
    endOfLine();
  };

  for (;;) {
    skipBlank();
    if (at >= text.length) return root;
    if (text[at] === '[') header();
    else keyValue();
  }
}

module.exports = { FILE, load, parse };
