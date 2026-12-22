#!/usr/bin/env node
// Reports which releasetools guards a repository's workflows run, what those
// workflows lack, and which skip labels the repository has no label for.
// With --create-labels it creates the missing labels and reports again.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { parseYaml, CONFIG_FILE } = createRequire(import.meta.url)(
  "../../bin/releasetools-config.cjs",
);

/** Each guard, and the label that lets one pull request past it. */
export const GUARDS = {
  "versions-guard": "skip-versions-guard",
  "changelog-guard": "skip-changelog-guard",
  "mind-the-diff-guard": "do-not-mind-the-diff",
};

// The convention that turns a guard off when `conventions.except` names it.
// versions-guard has none: without `bump-from-type` it applies an older rule.
const CONVENTIONS = {
  "changelog-guard": "changelog-per-change",
  "mind-the-diff-guard": "mind-the-diff",
};

// A guard reads the title, the description and the labels from the event.
const TYPES = ["edited", "labeled", "unlabeled"];

const uses = (text, guard) =>
  new RegExp(`uses:\\s*releasetools/actions/${guard}@`).test(text);

/**
 * `workflows` is `[{ file, text }]`, `labels` the repository's label names and
 * `except` the conventions `.releasetools.yaml` excepts. Returns the guards no
 * workflow uses, the gaps in each workflow that uses one, and the skip labels
 * that do not exist. A guard that `except` turns off is owed nothing.
 */
export function inspect(workflows, labels, except = []) {
  const wanted = Object.keys(GUARDS).filter(
    (guard) => !except.includes(CONVENTIONS[guard]),
  );
  const guarded = workflows
    .map(({ file, text }) => ({ file, text: text.replace(/#.*$/gm, "") }))
    .filter(({ text }) =>
      Object.keys(GUARDS).some((guard) => uses(text, guard)),
    );
  const gaps = guarded
    .map(({ file, text }) => {
      // shortcut: reads the first `types:` list as the pull request's, and any
      // full checkout as the guard job's. The bundled YAML reader has no block
      // text, so it cannot read a workflow; bundle a full one if a workflow
      // with two typed events or two checkouts is reported wrong.
      const list =
        /^\s*types:[ \t]*(\[[^\]]*\]|(?:[ \t]*\n[ \t]*-[ \t]*\S+)+)/m.exec(
          text,
        )?.[1] ?? "";
      const listed = list.match(/[a-z_]+/g) ?? [];
      return {
        file,
        types: TYPES.filter((type) => !listed.includes(type)),
        history: !/fetch-depth:\s*["']?0["']?\s*$/m.test(text),
      };
    })
    .filter(({ types, history }) => types.length > 0 || history);
  return {
    missing: wanted.filter(
      (guard) => !guarded.some(({ text }) => uses(text, guard)),
    ),
    gaps,
    labels: wanted
      .map((guard) => GUARDS[guard])
      .filter((label) => !labels.includes(label)),
  };
}

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8" });

function report() {
  const dir = path.join(".github", "workflows");
  const workflows = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((file) => /\.ya?ml$/.test(file))
        .map((file) => ({
          file: path.join(dir, file),
          text: fs.readFileSync(path.join(dir, file), "utf8"),
        }))
    : [];
  const labels = JSON.parse(
    gh("label", "list", "--limit", "1000", "--json", "name"),
  ).map(({ name }) => name);
  const config = fs.existsSync(CONFIG_FILE)
    ? parseYaml(fs.readFileSync(CONFIG_FILE, "utf8"))
    : {};
  return inspect(workflows, labels, config?.conventions?.except ?? []);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--create-labels")) {
    console.error("usage: guards.mjs [--create-labels]");
    process.exit(2);
  }
  let result = report();
  if (args.length > 0) {
    for (const label of result.labels) {
      const guard = Object.keys(GUARDS).find((key) => GUARDS[key] === label);
      gh(
        "label",
        "create",
        label,
        "--description",
        `Lets a pull request past the ${guard.replace(/-guard$/, "")} guard`,
      );
    }
    result = report();
  }
  console.log(JSON.stringify(result, null, 2));
}
