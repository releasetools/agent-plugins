---
name: prepare
description: >
  Draft a release's changelog entry from the changes since the last tag:
  take the note each change declared, rule on the ones that declared none,
  and collate them into the section for the version being released. Use
  before tagging a release, when asked what changed since the last release,
  or as a step in a repository's own release procedure. Triggers on:
  prepare the release, release notes for x.y.z, changelog entry for the
  release, what changed since the last release.
argument-hint: "<version> [--path <dir>] [--at <rev>]"
allowed-tools:
  - Bash(node ${CLAUDE_PLUGIN_ROOT}/bin/agent-notes.mjs:*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/agent-notes.mjs":*)
  - Bash(node ${CLAUDE_PLUGIN_ROOT}/bin/agent-upgrades.mjs:*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/agent-upgrades.mjs":*)
  - Read
  - Write
---

# prepare: the release's entry

A release is the notes its changes declared, in one section, in the order a
reader scans. What is not declared is ruled from the diff, which is the
fallback rather than the method.

Read the [release-note rules](../../references/release-notes.md) first. It carries
the one test, the block, the shape of an entry and what never goes in one.
Nothing below repeats it.

The helper is [`bin/agent-notes.mjs`](../../bin/agent-notes.mjs) at the root
of this plugin, two directories above this file. Run it by its absolute path,
written `<helper>` below. [`bin/agent-upgrades.mjs`](../../bin/agent-upgrades.mjs)
beside it is written `<upgrades>`.

The version is the one the user named, about to be released. If they named
none, ask for one. Never guess it from the commits. `--path <dir>` and
`--at <rev>`, when given, are used where the passes below name them.

## The three passes

**Pass 1, scope.** One call, which also clears the scratch file:

```bash
node "<helper>" commits
```

It prints the previous tag, the range, and a row per commit. When
`firstRelease` is true nothing has been released yet, the range is the whole
history, and the entry describes what the software does rather than what
changed in it.

The previous tag is the newest `vX.Y.Z` whose release commit this branch
contains, as
[`traceable-tag`](https://github.com/releasetools/conventions/blob/main/conventions/traceable-tag.md)
defines it: the tagged commit itself, or for a tag on a built tree, the commit
its `Source-Commit` trailer names. A floating `v1` is never it. Newer version
tags that lead back to nothing here, a backport on another line among them,
are listed in `skippedTags`. Where version tags exist and none leads back
here, the command stops and asks for `--since`, because taking the whole
history would be a guess.

When `commits` is empty and `firstRelease` is false, skip pass 2. The body is
one line, `No changes since <previous tag>.`, and pass 3 writes it.

Add `--path <dir>` when the thing being released is a subtree rather than the
repository: a plugin in a monorepo, a package in a workspace. The range then
covers only the commits that touched it, the entry lands in
`<dir>/CHANGELOG.md`, and the scratch file is its own. The reader takes the previous release from the project's declared tag namespace.
Use `--since` when an explicit baseline is needed.

A repository can keep both: one changelog per released thing and another for
itself. They are drafted separately and nothing reconciles them. The
repository's entry can summarise what four subtree entries said, or say
something none of them did.

**Pass 2, rule on each commit.** One call per commit, and on a long range one
subagent per commit: each needs only that commit's evidence and the one test,
and none depends on another.

```bash
node "<helper>" evidence <sha>
```

Then one row per commit, and show the table:

| Field         | What goes in it                                                 |
| ------------- | --------------------------------------------------------------- |
| `sha`         | as printed                                                      |
| `source`      | `note`, `NONE` or `diff`, from what the change declared         |
| `observable`  | yes or no, against the one test                                 |
| `category`    | the section its type asks for, or one of the six                |
| `breaking`    | yes or no                                                       |
| `entry`       | one sentence: what a person running it sees differently         |
| `evidence`    | the paths in the diff that show it                              |
| `discrepancy` | where the message and the diff disagree, empty when they do not |

A commit whose `note` is declared needs no ruling: the row is the note, and
`source` is `note`. One declaring `NONE` is a ruled row with no entry. Only
the rest cost a reading of the patch, and for those `discrepancy` is the row
that earns the diff: a commit saying "fix typo" that also moves a default is
caught here or nowhere.

`patch` comes back null on a large commit, with `patchOmitted` giving its
length. Rule from the stat and the file list; a diff that long is a rewrite,
a generated file or a first commit, and reading it line by line changes
nothing.

Add `--pulls` to fetch the pull requests a commit landed through, each with
its own block. Try it on one commit first: under squash merges the commit
body already is the pull request body, and then it costs an API call per
commit and adds nothing.

**Under a merge workflow**, a merge commit and the commits it brought in are
one change, and the merge commit's body is where the block is. Rule the merge
commit and skip what is under it, or the same note is counted twice.

**Pass 3, write.** Only from the rows where `observable` is yes, and from
`entry` as the table holds it.

Collapse a class only when a member of it is observable. Nine dependency
bumps that change no behaviour are not one shorter entry, they are no entry.
Several commits producing one observable change are one entry.

Before writing the body, invoke the `technical-writer:write-technical-prose`
skill and word each entry drafted from a `diff` row with it, as
[the wording](../../references/release-notes.md#the-wording) says. Rows from
a declared note stay as written.

Skip the upgrade file steps if `.releasetools.yaml` lists `mind-the-diff`
under `conventions.except`. Otherwise, a release with a breaking change has an
[upgrade file](../../references/upgrade-files.md). Give the file that waits for
this release its version before the body is final:

```bash
node "<upgrades>" rename <version> --after <previous version>
```

`<previous version>` is the version of the previous tag that pass 1 printed.
Leave `--after` out on a first release. The helper renames `unreleased.md`,
or the file of a version between the two, which a change claimed and no
release carried: `1.3.0.md` becomes `2.0.0.md` when 1.3.0 was never released.

Pass the same `--path` you passed to `commits`. `renamed` is the file's new
path, or null where no file waited. A refusal means that two files wait, or
that the version already has a file beside the one that waits: stop and say
so, because somebody has to move the entries by hand.

The release has an upgrade file when `renamed` is not null, or when
`.releasetools/mind-the-diff/<version>.md` is already in the project. Then end
the body with one line that links the file on the release branch, where every
upgrade file stays and a later correction reaches it. The release branch is
`release.branch` in `.releasetools.yaml`, or the default branch where that is
unset:

```markdown
To upgrade, follow [the upgrade file](<repository URL>/blob/<release branch>/<path of the file>).
```

Show the body to the user, then pass it on standard input:

```bash
node "<helper>" section <version> --stdin <<'EOF'
<the body>
EOF
```

`--stdin` writes the body to the `scratchFile` path from pass 1, which is
under `.git`, where Claude Code refuses a write of its own. Never write that
file directly.

That puts it in `CHANGELOG.md` under `## <version> - <date>`, above every
older release and below the preamble, and leaves the same bytes in the
scratch file for whatever publishes the release. It refuses a version the
changelog already carries. Pass the same `--path` you passed to `commits`, or
the entry lands in the wrong file. `--at <rev>` dates the entry from that
commit rather than today, for a release written up after the fact.

Then say where it landed, in one line. The entry is on the screen already.
This skill ends there: it never tags, commits, pushes or opens a pull
request, and whatever releases the version is the user's, or another
skill's, to run.

## A repository that writes its entries per change

Where `.releasetools.yaml` does not except `changelog-per-change`, every
change wrote its own entry as it merged and the section is already there.
Then this pass is an audit: read the section against the range and say what
is missing, rather than writing it again. Apply the same `mind-the-diff`
exception as in pass 3 before renaming or linking an upgrade file.
Where the version has an upgrade file and its section has no line linking the
file, add that line at the end of the section in `CHANGELOG.md`, as pass 3
words it, and say that you did.
