# release

Newest release first. Each says what changed, and the choices behind it.

The standalone release-notes plugin's releases are in
[RELEASE-NOTES-CHANGELOG.md](RELEASE-NOTES-CHANGELOG.md).

## 0.26.0 - 2026-12-31

### Added

`/release:release` now checks the release, runs the project’s version bump and waits for GitHub Actions without requiring a separate `rt` installation. It verifies the requested version in every declared manifest.

## 0.25.0 - 2026-12-29

### Added

`/release:release` releases one project of a repository that declares several, with the tag prefix that `.releasetools.yaml` gives it, such as `app/v1.2.3`. It refused such a project before. A prefix needs `rt` 0.5.0 or newer.

`release-tag` accepts a tag with a prefix, such as `release-tag app/v1.2.3 --commit SHA`, where `release_tag_by` is unset and the commit declares a project with that prefix.

## 0.24.1 - 2026-12-29

No changes since release/v0.24.0.

## 0.24.0 - 2026-12-29

### Added

`/release:release` warns when nothing changed since the previous release, then goes on without asking. To refuse such a release, set `allow_no_changes: false` under `release:` in `.releasetools.yaml`.

`/release:write` works in a repository without `.releasetools.yaml`. It asks which changelog the note goes in, or whether it goes only in the pull request, and offers to save the answer in that file. Where nobody can answer, the note goes only in the pull request. It stopped before.

## 0.23.1 - 2026-12-29

### Fixed

`/release:release` works in a repository without `.releasetools.yaml`. It stopped with an error about a "multi-project repository". It now releases the repository as one project, tagged `v<version>`, and asks which files declare the version, whether there is a changelog, which workflow must be green and what publishes the release.

## 0.23.0 - 2026-12-26

### Added

`/release:release` without a version asks you to choose patch, minor or major, and shows the number each one gives. It recommends one from the commit types since the last release, and judges by title and size where a commit has no type. Where the changes already bumped the manifest, it recommends that version.

### Fixed

`/release:propose` counts a `BREAKING CHANGE` footer as a breaking change. It read only commit titles, so it proposed a `fix:` commit with that footer as a patch.

## 0.22.0 - 2026-12-24

### Added

`/release:release` and `/release:tag` wait out a shortage of GitHub runners. When GitHub cancels a job because no runner picked it up, they run `gw ci-retry`, from `git-worktrees` 0.21.0 or later, in the background and go on once the checks pass. Without that command they report the job and stop, as before. A failing test still stops the release.

## 0.21.0 - 2026-12-24

### Added

`release-tag` signs and pushes release tags under one command name. `release-tag v<version> --commit SHA` tags one commit on the release branch. `release-tag publish` runs the tag helper for repositories that set `release_tag_by: user`. The remote and tag checks come from [releasetools/cli](https://github.com/releasetools/cli). A release no longer needs `gw`.

### Changed

`/release:preflight` allows `release-tag` by name, so the permission outlives plugin upgrades. In Codex it also installs a launcher at `~/.local/bin/release-tag`, and its rules allow only that file.

BREAKING CHANGE: the rules that earlier versions installed do not cover `release-tag`. Run `/release:preflight` once, as [the upgrade file](.releasetools/mind-the-diff/0.21.0.md) says.

## 0.20.1 - 2026-12-22

### Fixed

`/release:configure-repo` reads a `types:` list written one event a line and a quoted `fetch-depth: "0"`, and passes over a guard that sits in a comment. In 0.20.0 it reported the first two as gaps in a workflow that had none. It also asks for no workflow step and no label for `changelog-guard` or `mind-the-diff-guard` where `conventions.except` names the guard's convention.

## 0.20.0 - 2026-12-22

### Changed

`/release:configure-repo` is the name of the skill that sets up a repository. It also sets up the guards that check each pull request: it copies a workflow that runs `versions-guard`, `changelog-guard` and `mind-the-diff-guard` into `.github/workflows/`, adds the event types and the full checkout a workflow that already runs a guard lacks, and creates the labels `skip-versions-guard`, `skip-changelog-guard` and `do-not-mind-the-diff`. It leaves alone what is already set up. `--skip-guards` leaves the guards out.

BREAKING CHANGE: `/release:init-repo` is gone. Type `/release:configure-repo`, which takes the same trigger argument.

## 0.19.1 - 2026-12-22

### Fixed

`impact`, `plan` and `publish` accept the commit that removes `[releasetools]` from `.toolfile`. In 0.19.0 they refused it, because the commit before it still held the table.

## 0.19.0 - 2026-12-22

### Changed

`release_tag_by` is read from `release:` in `.releasetools.yaml`, at the commit the plugin pins. The tag helper refuses a commit whose root `.toolfile` still has a `[releasetools]` table.

`publish` signs and pushes tags only for a checkout that the user approved with `tag` in `release.json`, under `~/.claude` or the Codex home. `impact` reports the approval as `approved`. `/release:propose` needs `propose` there. A repository's own files can no longer turn either one on.

BREAKING CHANGE: `.toolfile` is no longer read. Move `release_tag_by` to `release:` in `.releasetools.yaml`, and approve each checkout in `release.json`, as [the upgrade file](.releasetools/mind-the-diff/0.19.0.md) says.

## 0.18.0 - 2026-12-22

### Changed

The marketplace no longer offers the mind-the-diff plugin. Remove its install step and paste the tool’s upgrade prompt into your coding agent.

`/release:write` adds `.releasetools/mind-the-diff/README.md` with the first upgrade entry in each project. It preserves project notes and adds the prompt only once. To opt out, list `mind-the-diff` under `conventions.except` in `.releasetools.yaml`.

To upgrade, follow [the upgrade file](https://github.com/releasetools/agent-plugins/blob/main/plugins/release/.releasetools/mind-the-diff/0.18.0.md).

## 0.17.2 - 2026-12-22

### Fixed

If Codex blocks the rules file write or approval times out, `$release:preflight` gives you a command to run in your terminal. The command checks the file against the changes you reviewed and verifies both rules after installation.

## 0.17.1 - 2026-12-22

### Changed

`bin/agent-upgrades.mjs` reads upgrade files with `bin/upgrade-file.cjs`, the upgrade-file module of `@releasetools/config` 0.11.0, copied byte for byte. The `mind-the-diff-guard` action reads them with the same module, so the plugin and the guard report the same problems for a file. A heading line of any length is read in linear time.

A change to an upgrade file alone does not count as a change to its project, so `/release:write` asks for no note and no version for it.

## 0.17.0 - 2026-12-22

### Added

`bin/agent-upgrades.mjs id <part> <break>` prints the id for a new upgrade entry, `<project>-<part>-<break>-<n>`: the project's directory name, the part the break affects, the break in a word or two, and a number one above the highest that ends an id in the project's upgrade files. `/release:write` takes each new entry's id from it.

### Changed

An entry's id is a reference and may change, as the format now says. [Upgrade files](references/upgrade-files.md) no longer tells software to name the id when it refuses old input: a refusal names the upgrade file. The plugin's own entry `release-tag-by` is now `release-toolfile-tag-by-1`.

## 0.16.0 - 2026-12-22

### Added

An upgrade file can hold a notice, an entry for a break that changes what the software gives back while a call to it is written as before. `bin/agent-upgrades.mjs check` accepts an entry with `Where`, `Detect` and `Review`, and reports a notice that also carries `Change`, `Verify` or `Ask first`. [Upgrade files](references/upgrade-files.md) shows the shape, and `/release:write` writes a notice where no `Detect` can go quiet after the change.

## 0.15.0 - 2026-12-20

### Added

A change marked breaking ships an upgrade file, as the [mind-the-diff](https://github.com/releasetools/conventions/blob/main/conventions/mind-the-diff.md) convention defines. `/release:write` adds the change's entry to `.releasetools/mind-the-diff/` in the project: where the break can reach, how to detect it, what to change and how to verify the change. `/release:prepare` renames `unreleased.md`, or the file of a version that was claimed and never released, to the version being released, and links the file on the release branch from the release body. `bin/agent-upgrades.mjs` checks an upgrade file's shape and renames the file that waits for a release. `agent-notes.mjs change` prints `breaking` and each project's `upgradeFile`.

## 0.14.1 - 2026-12-20

### Fixed

`/release:preflight` wrote deny rules for `git push` and `git tag` with `--force` or `-f` into the settings file, and Claude Code then refused those commands in every session that file covers. It now adds only the allow rules a release needs. Deny rules from an earlier run stay in the file: delete them from `permissions.deny` to lift them.

## 0.14.0 - 2026-12-15

### Changed

In Claude Code, `release` declares technical-writer 0.7.1 or newer from the `mihaibojin` marketplace as a dependency, since `write` and `prepare` word every note with its `write-technical-prose` skill. Installing `release` installs technical-writer. Without the `mihaibojin` marketplace added, `release` installs and does not load, and `claude plugin list` names the missing dependency. The release-tools marketplace allows dependencies on `mihaibojin`.

## 0.13.0 - 2026-12-15

### Changed

The release plugin reads who creates a release tag from `release_tag_by` in the `[releasetools]` table of the repository's root `.toolfile`, at the commit it pins: `user`, `github` or `ci`. Under `user`, `/release:tag` publishes the exact signed tags once a version bump merges, as `after-merge` did. Under `github` or `ci`, no local tool creates the tag. Unset, a version bump waits for an explicit `/release:release`. The helper's `policy` field carries that value, or null when unset, and its `owner` field is gone. A `.toolfile` outside the repository does not set it.

BREAKING CHANGE: a `.releasetools.yaml` declaring `release.tagging` is refused. Move it to `.toolfile`: `manual` and `after-merge` become `release_tag_by = "user"`, `workflow` becomes `"github"` or `"ci"`. Audits over history from before the move refuse too, since those commits still declare `release.tagging`.

## 0.12.0 - 2026-12-15

### Added

`/release:propose` decides whether a checkout can be released now. It stops before any other check unless the repository's `.toolfile` sets `[release] auto = true`. Otherwise it needs the checkout at the tip of the remote's default branch, a change since the last release tag whose type calls for a release, and passing CI on that tip. It asks the user, listing what the release holds and what was checked, and runs `/release:release` with the version on a yes. A breaking change at 1.0 or above, and a first release, are left to a person.

## 0.11.0 - 2026-12-06

### Added

`/release:tag` can publish historical releases after a successful validation dispatch from the release branch when no validation run exists for the release commit. The configured checks workflow must use the exact title `Validate at FULL_SHA` and check out that commit in every validation job.

## 0.10.2 - 2026-12-05

### Fixed

Manual tag releases publish verified signed tags with `gw push --tag`. This path requires git-worktrees 0.15.0 or newer and Git 2.46 or newer, and refuses a default remote that differs from the release remote. `/release:preflight` prepares the tag-push permission for Claude Code and Codex.

## 0.10.1 - 2026-11-29

### Fixed

`/release:write` leaves an existing changelog note unchanged when ordinary
paragraphs differ only in line wrapping. Distinct paragraphs and Markdown
blocks remain separate entries.

## 0.10.0 - 2026-11-29

### Added

`/release:tag impact` checks whether merging a review would change a declared project version under after-merge tagging.

### Fixed

Tag publication checks the receipt repository and locks the signed refs through the push. Release preparation and publication check the project at their respective commits. Workflow audits identify dispatches by the released version and source SHA.

## 0.9.0 - 2026-11-29

### Added

`/release:tag` publishes signed project tags at their confirmed merge commits when `release.tagging` is `after-merge`. It can also audit untagged versions over an explicit release history range.

## 0.8.1 - 2026-11-23

### Fixed

`/release:write` and `/release:prepare` pass the note and the release body
to the helper on standard input, with `note --stdin` and
`section <version> --stdin`. The helper writes `NOTE_EDITMSG` and
`RELEASE_EDITMSG` itself, so Claude Code no longer refuses the write as a
sensitive file under `.git`, and both skills reach the changelog without a
prompt.

## 0.8.0 - 2026-11-23

### Added

`/release:write` and `/release:prepare` word the entries they draft with
technical-writer's `write-technical-prose` skill, installed as
`technical-writer@mihaibojin`. A note an author declared in a `release-note`
block keeps its author's words.

## 0.7.0 - 2026-11-22

### Changed

`/release:setup` is now `/release:init-repo`, and `$release:setup` in Codex is
`$release:init-repo`. It takes the same arguments. Update saved commands and
scripts that call `setup`. The pull request it opens gets its title and body
from technical-writer's `write-pr-description`, and a `release-note` block
that says `NONE`.

## 0.6.1 - 2026-11-22

`/release:release` keeps the release pull request's title and body as the
changelog entry. A skill that writes pull request descriptions, such as
technical-writer's `write-pr-description` or worktrees' `describe-pr`, leaves
them as they are. `/release:write`, run before the pull request exists, says
to run its last step again with `--pr` once the description is written, which
puts the `release-note` block in it.

## 0.6.0 - 2026-11-13

### Changed

Release notes are included in `release@release-tools`. Install `release` and
remove the standalone `release-notes` plugin. Use `/release:write` for a
change's note and `/release:prepare` for a release's changelog, with the same
arguments; Codex uses `$release:write` and `$release:prepare`. Both read the
shared rules internally; the rules have no slash command. Help is available
as `release:help`. `/release:release` prepares its changelog with the bundled
skill.

## 0.5.0 - 2026-11-09

`/release:preflight user` or `/release:preflight project` adds the Claude
Code permission rules that let a release sign and push its tag after the
turn that started it, to `~/.claude/settings.json` or the repository's
`.claude/settings.json`. It shows every missing line and asks first, runs
only when called by name, and configures Claude Code alone.

Where auto mode refuses the tag push, which it does without those rules
since the push publishes, `/release:release` says so and names
`/release:preflight`.

## 0.4.0 - 2026-11-08

### Removed

`/release:cut` is gone. Run `/release:release 1.2.3` in Claude Code or
`$release:release 1.2.3` in Codex, or ask for the release in plain words, which
reaches the same skill in both. It takes the same `<version> [--path <dir>]`.
The version is bare: given `v1.2.3`, it says that is the tag and asks for
`1.2.3`.

### Changed

`/release:setup` runs only when called by name, as `/release:setup` in Claude
Code or `$release:setup` in Codex. Neither client starts it from a
description, since it opens a pull request that changes the publish workflow.

A release asked for in plain words pre-approves `git`, `gh`, `glab` and `rt`
commands for that turn, as `/release:cut` did for `git`, `gh` and `rt`.

A release of one project in a repository that declares several writes its
entry to that project's `CHANGELOG.md`, from that project's commits only. It
used to write a `CHANGELOG.md` at the repository root and take every
project's commits.

### Added

Codex runs `$release:setup` and `$release:help`. It offered
`$release:release` alone before, because it reads no `commands/` from a
plugin that ships an Agent Plugins manifest, and those two were commands.

### Choices

Each entry is one skill in `skills/`, with no command beside it. Claude Code
runs a skill the same way it runs a command, and Codex runs only the skill,
so a command beside it would be a second copy that one client never reads.

## 0.3.0 - 2026-11-04

### Added

A repository that publishes by dispatch is released the way it publishes.
Under `release.trigger: dispatch`, step 5 runs the `publish` workflow with the
bare version and the release commit instead of pushing a tag, then checks that
the tag the workflow created names that commit or carries a `Source-Commit`
trailer naming it. Where the branch moved on after the merge, it dispatches on
a `publish/v<version>` branch at the release commit, so later commits never
ship under the version. Under `tag`, the default, nothing changes.

`/release:setup` declares which trigger a repository uses and changes its
publish workflow to meet the rules for it, as a pull request. It is a command
rather than a GitHub Action because a workflow's own token cannot write
`.github/workflows/`.

### Choices

One key, `release.trigger`, rather than a convention per mechanism: conventions
apply unless excepted, so two rival ones would put every repository in breach
of one, and a repository allowing both would still need a key to say which this
plugin runs.

## 0.2.1 - 2026-09-28

### Fixed

Release preparation runs in a linked worktree while the main checkout stays
clean on the default branch. Publication tags the verified PR merge commit
explicitly, even when the default branch advances during checks. Releases
from another branch use a separate publication checkout, and the publish
workflow is selected by the release commit and tag.

## 0.2.0 - 2026-09-21

A release's pull request lands the way `.releasetools.yaml` says, in the
`merge` key: `squash`, `rebase` or `merge`. It was `--rebase` for everybody
before this, and `squash` where the file leaves it out.

A branch requiring signed commits refuses a rebase merge, because GitHub
replays the author's commits unsigned, and a branch requiring linear history
refuses a merge commit. Squash is the only one both take, and
[`signed-git`](https://github.com/releasetools/conventions/blob/main/conventions/signed-git.md)
had already said so, so a repository declaring nothing was being cut against
its own convention.

The `rt` this needs is named: v0.4.0, where `version::bump` arrived. Step 2
called it from the day this shipped, and an older `rt` answers
`Invalid function name` there.

The declaration example names `my-package` rather than a real distribution.
`registry` is the name the registry knows, which is not always the
repository's, and one copied from an example is checked against somebody
else's package.

The `tag` key is gone from the documentation. There was never one to set:
the format does not define it, `@releasetools/config` does not read it, and
the conventions settle the tag's shape. A repository that declared it got a
key nothing read.

### Choices

The default changed rather than staying where it was. A key with a
backwards-compatible default would have left every repository that declares
nothing on the strategy its own conventions refuse, which is the reading
nobody would choose if they were asked.

## 0.1.0 - 2026-09-20

`/release:cut <version>` runs a release's steps in order: the prechecks, the
changelog entry, the version bump, the pull request and its checks, the merge,
the wait for the merged commit to go green, and the tag that publishes. It
stops at the first refusal and says what refused.

What each step needs is read from `.releasetools.yaml`: the branch a release is
cut from, the workflow that has to be green, the workflow the tag starts, the
URL that must not already carry the version, and the command the project
declares for setting its version. Those keys are the
[releasetools conventions](https://github.com/releasetools/conventions/blob/main/FORMAT.md)
rather than this plugin's own, so a second tool reading the file reads the same
thing.

### Choices

The steps are commands, not a script. An agent that runs them reads what each
one printed and can say what went wrong; a script that wraps them turns a
failure into an exit code and a person into a reader of logs. That is the whole
reason this is a plugin rather than another subcommand.

Nothing here parses a manifest. Every ecosystem ships the command that sets a
version, so the project declares which one it is and
[releasetools/cli](https://github.com/releasetools/cli) runs it.

The tag's shape is not declared: the conventions settle it, and a key here
would let a repository contradict a rule that is already made.

The tag lands only on a commit that has passed on its own, after the merge,
rather than on the pull request's last green check. A rebase onto a branch that
moved is a tree neither side has tested.
