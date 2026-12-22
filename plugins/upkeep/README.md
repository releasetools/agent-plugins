# upkeep, as an agent plugin

Merge the Renovate and Dependabot pull requests that need no person, across
every repository of the GitHub owners you name, and list the ones that do with
the reason each waits.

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

| Claude Code     | Codex           |                                                       |
| --------------- | --------------- | ----------------------------------------------------- |
| `/upkeep:sweep` | `$upkeep:sweep` | Merge the safe updates, list the rest and open alerts |

A pull request merges with nobody reading it when it moves a minor or patch
version, touches only manifests, lockfiles and workflows (and Go's `vendor/`
with `go.sum`), passed CI, is mergeable, and its repository's Renovate config
did not leave it to a person. The agent then reads the diff and holds back
any that adds a package, a source or an install script the update does not
explain.

It never merges a major update, and it fixes no alert on its own: it lists the
ones no pull request addresses, with the version that patches each.
