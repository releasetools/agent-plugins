---
name: help
description: What the release plugin does, and what it will not
argument-hint: ""
---

Tell the user this, in your own words but no longer, and run nothing. Name
each entry the way their client invokes it: `/release:release` in Claude Code,
`$release:release` in Codex.

- `/release:release [<version>] [--path <dir>]` - run a release's steps in
  order: the prechecks, the changelog entry, the version bump, the pull
  request and its checks, the merge, the wait for the merged commit to go
  green, and publication. Asking for a release in plain words, such as "cut a
  release, version 1.2.3", runs the same steps. The version is bare, `1.2.3`;
  `v1.2.3` is its tag. Without a version, it asks you to choose patch, minor or
  major, and recommends one from the commits since the last release
- `/release:tag` checks a review's release impact, plans or publishes exact tags for confirmed release commits and audits a first-parent range.
- `/release:configure-repo [tag | dispatch | both] [--skip-guards]` - declare what
  starts a release's publish workflow, pushing the tag or dispatching the
  workflow, change that workflow to match, and set up the pull request guards
  and their skip labels, as a pull request. It runs only when called by name
- `/release:preflight [user | project]` - install the selected client’s release
  publication rules at user or project scope after showing them. It
  runs only when called by name
- `/release:write [--pr <number>]` - write this change's release note into
  the pull request's description and each affected project's changelog. A
  project that follows `mind-the-diff` gets an upgrade entry for each
  breaking change. The first entry adds a README in the same directory.
- `/release:propose` - decide whether this checkout can be released now:
  it stops unless you approved `propose` for it in `release.json`,
  then checks the changes since the last tag, the version they imply and CI,
  asks, and on a yes runs `/release:release` with that version
- `/release:prepare <version> [--path <dir>]` - collate a release's entry
  from the notes its changes declare, ruling on changes without a note,
  into `CHANGELOG.md` and the worktree's `RELEASE_EDITMSG` scratch file. It
  gives the upgrade file that waits for the release its version and links
  that file from the entry

`write` and `prepare` read the shared release-note rules before drafting.

What each step needs comes from `.releasetools.yaml`: which branch a release
is cut from, the workflow that has to be green, the workflow that publishes and
whether a tag push or a dispatch starts it, and the command that sets the
project's version. Without that file, `release` asks for what it cannot find,
and `write` asks which changelog the note goes in and offers to save the
answer there.

A release that changes nothing since the previous one goes on with a warning.
`allow_no_changes: false` under `release:` refuses it.

It stops at the first refusal rather than working around it, and it never
moves a tag, forces anything, or releases a version nobody chose.

The note skills need Node.js 24 or newer and `git`; pull request operations
also need `gh`. `write` and `prepare` word their entries with
technical-writer's `write-technical-prose` skill. Both stop after writing
their files or updating the requested pull request description. Neither
commits, tags, pushes, publishes, or picks a version.

`release` also needs [releasetools/cli](https://github.com/releasetools/cli)
v0.4.0 or newer for its checks and bump, and authenticated `gh` for the pull
request and workflows. It reads the bundled `prepare` skill for its entry.
Releases with the `tag` trigger publish with the bundled `release-tag` command to
the default remote, which must match the selected release remote.
