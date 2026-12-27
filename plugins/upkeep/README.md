# upkeep, as an agent plugin

Merge every Renovate and Dependabot pull request that can merge, across every
repository of the GitHub owners you name. The agent fixes the ones that fail,
and shows what is left with what each needs.

## Install

Claude Code:

```shell
claude plugin marketplace add releasetools/agent-plugins
claude plugin install upkeep@release-tools
```

Codex:

```shell
codex plugin marketplace add releasetools/agent-plugins
codex plugin add upkeep@release-tools
```

## What it needs

`gh`, signed in to an account that can merge in those repositories, and `gw`
from `uv tool install git-worktrees`, which merges. Name the owners in your own
`~/.claude/upkeep.json`:

```json
{ "owners": ["octo-org", "octocat"] }
```

In Codex the file is `upkeep.json` in `$CODEX_HOME` or `~/.codex`. The plugin
reads both and joins them. Claude Code asks before an edit under `~/.claude` in
its default and acceptEdits modes. A repository's files change
with any pull request that lands there, so they cannot widen what gets merged.

## Commands

| Claude Code     | Codex           |                                                            |
| --------------- | --------------- | ---------------------------------------------------------- |
| `/upkeep:sweep` | `$upkeep:sweep` | Merge every update that can merge, and fix those that fail |

| Argument                   | Does                                                |
| -------------------------- | --------------------------------------------------- |
| `--dry-run`                | Shows the table of open updates and changes nothing |
| `--prevent-major-upgrades` | Asks you before each major. Without it, they merge  |

## What you see

One row for each open pull request, first when the sweep starts, then as the work
goes, and last for what is left. A legend of these symbols is printed above each
table:

|     | Means                                                              |
| --- | ------------------------------------------------------------------ |
| 🚧  | Merges in this run, once its diff reads clean                      |
| 🔧  | CI failed or was cancelled, or it conflicts. The agent tries a fix |
| ⏳  | CI is still running, or GitHub has not answered yet                |
| 🙋  | Needs an answer from you, and the row asks the question            |
| ❌  | Cannot move: its release is too new, or the fix did not work       |
| ✅  | Merged in this run                                                 |

Archived repositories are left out.

## What it does without asking

- **Merges** each update whose CI passed, majors included, and those that
  Renovate's config leaves for you to merge. The agent reads each diff first. For
  a major it also reads the release notes and searches the repository for what
  they break. It asks you when the diff shows a package, a source or an install
  script the update does not explain, or when a break applies that it cannot fix
  or that CI does not cover.
- **Reruns** cancelled checks, and asks the bot for one rebase when CI failed: a
  `@dependabot rebase` comment, or the checkbox in Renovate's description.
- **Fixes** what still fails, such as a lockfile or a renamed option, in a new
  commit on the update's branch. After two attempts it gives the branch back.
- **Upgrades** the packages behind Dependabot alerts that no pull request covers,
  in one pull request for each lockfile, where an upgrade clears them.

Where a repository ships through something other than a plain merge, such as a
label that deploys first, it asks you once for that repository.

Otherwise it merges only with `gw merge`, which checks the head commit and CI again. It
never weakens a check to pass it, and never runs an updated package on your
machine: CI does that.
