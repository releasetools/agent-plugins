---
name: help
description: What the release plugin does, and what it will not
argument-hint: ""
---

Tell the user this, in your own words but no longer, and run nothing. Name
each entry the way their client invokes it: `/release:release` in Claude Code,
`$release:release` in Codex.

- `/release:release <version> [--path <dir>]` - run a release's steps in
  order: the prechecks, the changelog entry, the version bump, the pull
  request and its checks, the merge, the wait for the merged commit to go
  green, and publication. Asking for a release in plain words, such as "cut a
  release, version 1.2.3", runs the same steps. The version is bare, `1.2.3`;
  `v1.2.3` is its tag
- `/release:tag` checks a review's release impact, plans or publishes exact tags for confirmed release commits and audits a first-parent range.
- `/release:init-repo [tag | dispatch | both]` - declare what starts a release's
  publish workflow, pushing the tag or dispatching the workflow, and change
  that workflow to match, as a pull request. It runs only when called by name
- `/release:preflight [user | project]` - install the selected client’s release
  publication rules at user or project scope after showing them. It
  runs only when called by name
- `/release:write [--pr <number>]` - write this change's release note into
  the pull request's description and each affected project's changelog. A
  change marked breaking also gets its upgrade entry, in the project's
  `.releasetools/mind-the-diff/`
- `/release:propose` - decide whether this checkout can be released now:
  it stops unless the repository's toolfile sets `[release] auto = true`,
  then checks the changes since the last tag, the version they imply and CI,
  asks, and on a yes runs `/release:release` with that version
- `/release:prepare <version> [--path <dir>]` - collate a release's entry
  from the notes its changes declare, ruling on changes without a note,
  into `CHANGELOG.md` and the worktree's `RELEASE_EDITMSG` scratch file. It
  renames `unreleased.md` to the version's upgrade file and links that file
  from the entry
- `/release:upgrade <repository> [--from <version>] [--to <version>] [--path <dir>]` -
  apply a project's upgrade files to what the user owns: detect what each
  breaking change between the two versions touches, show it, ask what the
  entry says to ask, change it and verify. It also answers what a changed
  setting does, from the entries that name the key

`write` and `prepare` read the shared release-note rules before drafting.

What each step needs comes from `.releasetools.yaml`: which branch a release
is cut from, the workflow that has to be green, the workflow that publishes and
whether a tag push or a dispatch starts it, and the command that sets the
project's version.

It stops at the first refusal rather than working around it, and it never
moves a tag, forces anything, or releases a version nobody named.

The note skills need Node.js 24 or newer and `git`; pull request operations
also need `gh`. `write` and `prepare` word their entries with
technical-writer's `write-technical-prose` skill. Both stop after writing
their files or updating the requested pull request description. Neither
commits, tags, pushes, publishes, or picks a version.

`upgrade` needs Node.js 24 or newer and `git`. It reads upgrade files only
from a release of the project, never from a branch. It gives no credential,
and it downloads nothing except a release of the project itself.

`release` also needs [releasetools/cli](https://github.com/releasetools/cli)
v0.4.0 or newer for its checks and bump, and authenticated `gh` for the pull
request and workflows. It reads the bundled `prepare` skill for its entry.
Manual releases with the `tag` trigger also need `git-worktrees` 0.15.0 or
newer and Git 2.46 or newer. They publish with `gw push --tag` to the default
remote, which must match the selected release remote.
