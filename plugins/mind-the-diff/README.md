# mind-the-diff, as an agent plugin

Check what a new release of a tool breaks for you before you take it, and heal
what one broke, from the upgrade files that the tool's project publishes.

A project that follows the
[mind-the-diff](https://github.com/releasetools/conventions/blob/main/conventions/mind-the-diff.md)
convention ships `.releasetools/mind-the-diff/<version>.md` with each release
that breaks something. Each entry of that file covers one break: where it can
reach, how to detect it, what to change and how to verify the change. A break
that changes only what the tool gives back, such as its output or an exit
code, is a notice: the callers to review, and what to look at in each. This
plugin reads those files for the person who uses the project. The
[`release`](../release/README.md) plugin writes them.

## Install

Claude Code:

```shell
claude plugin marketplace add releasetools/agent-plugins
claude plugin install mind-the-diff@release-tools
```

Codex:

```shell
codex plugin marketplace add releasetools/agent-plugins
codex plugin add mind-the-diff@release-tools
```

## What it needs

Node.js 24 or newer and `git`. The tool you name has to come from a project
that publishes upgrade files. For any other tool the plugin says that the
project wrote nothing down, and stops.

## Commands

| Claude Code                                                | Codex                              |                                                                                   |
| ---------------------------------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------- |
| `/mind-the-diff:pre-upgrade-check NAME [--to <version>]`   | `$mind-the-diff:pre-upgrade-check` | Before an upgrade: report what a newer release would break, and change nothing    |
| `/mind-the-diff:post-upgrade-heal NAME [--from <version>]` | `$mind-the-diff:post-upgrade-heal` | After an upgrade: detect what the release broke, and make each entry's change     |
| `/mind-the-diff:doctor [what went wrong]`                  | `$mind-the-diff:doctor`            | From a failure in the session: find the tool and the break behind it, and heal it |

`NAME` is a command such as `acme`, a repository, or a path to a directory or
a binary.

## After an upgrade

You update a tool through its package manager, and a setting or a command you
rely on stops working. Run `post-upgrade-heal` with the tool's name, or
`doctor` in the session where it failed.

1. The skill finds the project's repository from a record on your machine,
   such as the manifest of the installed package. It asks you when no record
   names one.
2. It reads the project's upgrade files at a release tag, never at a branch.
3. It runs each entry's `Detect`, which only reads, and shows you what it
   found and what each `Change` does.
4. It asks what an entry lists under `Ask first`, makes each change, and runs
   the entry's `Verify`. It stops at a `Verify` that fails.
5. It lists the places each notice found as places to review, and alters one
   only when you ask. The same places are listed on the next run.

`--from` is the version you had before. Without it the skill looks for a
record of that version, and when it finds none it reads every upgrade file up
to the version you have now. It then waits for you to confirm the plan before
it changes anything, because an old entry can find a place that a later
release introduced.

`doctor` takes no name. It reads the failure in the session, or asks you to
describe one, finds the tool from it, and says which entry explains the
failure before it shows the plan. It always waits for you to confirm the plan.

## Before an upgrade

`pre-upgrade-check` runs the same `Detect` steps for the releases between the
version you have and `--to`, which is the project's newest full release when
you name none. It reports what would break and what healing would change. A
`Detect` that needs the newer release cannot run yet, and the report says
which ones did not run.

## What it will not do

- Read upgrade files from a repository that neither you nor a record on your
  machine named.
- Give or ask for a credential, whatever an entry says.
- Download or install anything except a release of the project, and that only
  where an entry's `Change` names the release.
- Change a place that an entry's `Where` does not name, or one that `Detect`
  did not find.
- Tell you that nothing breaks. A project with no upgrade files has said
  nothing either way.
- Debug a failure that no upgrade entry covers.

The skills pre-approve their helper and reading, and nothing else. Your client
asks you before each git command, and before each command or edit that an
entry makes.

## The helper

`bin/select.mjs` does the one step that has one right answer: which upgrade
files cover a range of versions, in semantic version order.

```shell
node bin/select.mjs --dir .releasetools/mind-the-diff --from 1.1.0 --to 1.3.0
```

It prints the files after `--from`, up to and including `--to`, oldest first,
and every file up to `--to` when `--from` is left out. `"published": false`
means that the directory does not exist. `oldest` is the first version that
has a file, and `ignored` lists what the directory holds that is not named for
a version.
