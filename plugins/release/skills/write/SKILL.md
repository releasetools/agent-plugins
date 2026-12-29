---
name: write
description: >
  Write the release note for the change on this branch, put it in the pull
  request's description, and add the entry to the changelog of every project
  the change lands in. Use before opening or merging a pull request, when
  asked for this change's release note or changelog entry, or when a change
  is about to be merged without one. Triggers on: release note for this PR,
  changelog entry for this change, note this change, write the release note.
argument-hint: "[--pr <number>] [--base <ref>] [--path <dir>] [--none]"
allowed-tools:
  - Bash(node ${CLAUDE_PLUGIN_ROOT}/bin/agent-notes.mjs:*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/agent-notes.mjs":*)
  - Bash(node ${CLAUDE_PLUGIN_ROOT}/bin/agent-upgrades.mjs:*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/agent-upgrades.mjs":*)
  - Bash(git diff:*)
  - Bash(git status:*)
  - Bash(git log:*)
  - Bash(git ls-files:*)
  - Read
  - Write
  - Edit
---

# write: one change's note

The note is written by the person who made the change, while they still know
why. Everything this does follows from that: it is run on a branch, before
the change is merged, and it writes what it drafts in the two places a note
survives.

Read the [release-note rules](../../references/release-notes.md) first. It carries
the one test, the block, the shape of an entry and what never goes in one.
Nothing below repeats it.

The helper is [`bin/agent-notes.mjs`](../../bin/agent-notes.mjs) at the root
of this plugin, two directories above this file. Run it by its absolute path,
written `<helper>` below. [`bin/agent-upgrades.mjs`](../../bin/agent-upgrades.mjs)
beside it is written `<upgrades>`.

`--pr`, `--base`, `--path` and `--none`, when the user gives them, are used
where the steps below name them, unchanged.

## 1. What this change is

```bash
node "<helper>" change
```

One call. It prints the fork point this branch is measured from, the projects
the change lands in with the version and changelog each declares, every commit
with what its subject declares, and the note the branch already carries.
`breaking` says whether any commit is marked breaking, and each project names
the `upgradeFile` that step 3 writes to.
It clears `NOTE_EDITMSG`, so a run that fails leaves nothing behind.

Which projects, which changelogs and which conventions all come from
`.releasetools.yaml` at the repository root. Do not decide any of it yourself:
a note that lands in the wrong package's changelog is worse than no note, and
the file is the only thing standing between those two outcomes.

`config.found` is false where the repository has no such file, or the file
names no project. Then [ask where the note goes](#when-the-repository-declares-nothing)
before step 2.

`--pr <number>` once the pull request exists: the branch is then measured
from the branch the pull request merges into, which for a stacked pull
request is the one below it. Before then, `--base <ref>` when the branch is
not against the default branch. `--base` wins where both are given. `--path
<dir>` to act on one project when the change touched several.

### When the repository declares nothing

List the changelogs, and find the file beside each one that declares the
project's version, such as `package.json` or `pyproject.toml`:

```bash
git ls-files '*CHANGELOG.md'
```

Ask both questions at once, with AskUserQuestion where the client has it:

1. **Which changelog does this note go in?** Offer each one the change could
   belong to, the likeliest first, and "only the pull request". With no
   changelog in the repository, skip this question: the answer is the pull
   request.
2. **Save the answer in `.releasetools.yaml`, so that nobody is asked again?**
   Say that every releasetools tool reads that file. Skip this question when no
   file declares the version, because the file has to name one.

Where nobody can answer, such as a run that another agent or a schedule
started, do not wait. Go on as for "only the pull request", without saving it. In
step 5, say that no changelog was written and show the YAML below, filled in, as
the way to choose one.

**To save it,** write this file at the repository root, or add `projects` to the
one that is there. `manifest` is the file that declares the version, or a list
of them. Leave out `changelog` when the answer is "only the pull request":

```yaml
# How this repository releases, read by every releasetools tool.
#
# Conventions: https://github.com/releasetools/conventions
# Tools:       https://github.com/releasetools
projects:
  - path: ./
    manifest: package.json
    changelog: CHANGELOG.md
```

For a project in a subdirectory, `path` is that directory and the other two are
names inside it. Then run `change` again, with neither option below, and go on
as for any other repository. The file is part of this change.

**Without saving it,** name the same files on `change`, which you run again now,
and on `note` in step 4. Add `--path <dir>` for a project in a subdirectory:

```bash
node "<helper>" change --changelog CHANGELOG.md --manifest package.json
```

For "only the pull request", leave both options out.

## 2. Rule on the change

Against the one test. Read the diff of the range it printed:

```bash
git diff <forkPoint>..HEAD
git status --short
```

Three outcomes, and say which one this is:

- **A note is already declared.** `note` in the output is it. Leave it alone
  unless the diff contradicts it, and say so if it does.
- **A reader can observe something.** Draft one note. Then invoke the
  `technical-writer:write-technical-prose` skill and word the draft with it,
  as [the wording](../../references/release-notes.md#the-wording) says. The
  result is the note exactly as it should be published, and step 4 takes it
  on standard input.
- **A reader can observe nothing.** Declare that, rather than leaving the
  question open: step 4 with `--none`.

Prose only, and no version number in the note. The type in the subject decides
the category, and the version is the manifest's business.

## 3. A breaking change writes its upgrade entry

Skip to step 4 if `breaking` is false, `config.found` is false or
`config.except` includes `mind-the-diff`.

The note says that something broke. The upgrade entry tells a reader, or the
agent working for them, which of their own files the break touches and what
to do to each. Read [upgrade files](../../references/upgrade-files.md), then
draft one entry for the break from the diff. Where the break changes what the
software gives back and a call to it is written as before, the entry is a
notice, as that page says.

Take the entry's id from the helper, with the part the break affects and the
break in a word or two, such as `config` and `key-removed`:

```bash
node "<upgrades>" id <part> <break> --path <project path>
```

Its output names the `id`. The author may change it later: it is a reference,
and nothing depends on its value.

Each project in step 1's output names its `upgradeFile`. Add the entry at the
end of that file with the Edit tool, or create the file with the Write tool.
A new file opens with `# <version>`, or with `# Unreleased` when it is
`unreleased.md`. A project whose users the break does not reach gets no
entry.

Read the file first when it exists. When it already holds an entry for this
break, from an earlier run of this skill, leave that entry and its id alone,
or correct its text where the diff has moved on. Never add a second entry for
the same break.

A null `upgradeFile` comes with the reason in `upgradeFileWhy`:

| why                   | what to do                                                                           |
| --------------------- | ------------------------------------------------------------------------------------ |
| `is already released` | the version has not moved yet. Bump it to what the line names, then run step 1 again |
| anything else         | say the reason, and write no entry for that project                                  |

Then check every upgrade file in that directory, so an id that another
release already used is caught:

```bash
node "<upgrades>" check <directory>/*.md
```

Fix each problem it prints and run it again. Check that `Detect` finds the
right places. Step 4 supplies the README automatically.

## 4. Put it where it survives

```bash
node "<helper>" note --stdin --pr <number> <<'EOF'
<the note>
EOF
```

`--stdin` writes the note to `NOTE_EDITMSG`, which is under `.git`, where
Claude Code refuses a write of its own. Never write that file directly. Then
the helper reads `NOTE_EDITMSG` and does two things with it. The block goes in the
pull request's description, replacing one already there rather than adding a
second. The entry goes in each changed project's changelog, under the section
for the version its manifest declares and the category its type asks for,
and an entry already there is left alone so a second run changes nothing.

`--none` writes the `NONE` block and no entry. Leave `--pr` off before the
pull request exists, and the note stays in `NOTE_EDITMSG`. Once the pull
request is open and whatever writes its description has written it, run this
step again with `--pr <number>`: it replaces the block in place and leaves the
changelog entries it already wrote alone. This measures the branch again, so
give it the `--base` that step 1 had.

The helper adds the project's first upgrade guide beside its first entry.
Include each path in `guides` with the change. The helper preserves existing
README text and adds the prompt only once.

Check `skipped` for any changelog entries that need attention.

| why                            | what to do                                                                                                                    |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `is already released`          | the version has not moved yet. Bump it to what the line names, then run this again                                            |
| `excepts changelog-per-change` | the repository collates at release, so the block is the whole job                                                             |
| `declares no changelog`        | the project keeps none, so the block is the whole job                                                                         |
| `no declared tag namespace`    | the tags carry a prefix. Leave the changelog alone, and say that `.releasetools.yaml` has to list each project with its `tag` |

This never writes a manifest. Which version a change earns is a different
question from what the change did, and the guards in
[releasetools/actions](https://github.com/releasetools/actions) answer it on
the pull request.

## 5. Say what happened

One line per file written, the upgrade file among them, and the note itself. The user is about to merge
this: if the note is wrong, now is when it costs nothing to fix.
