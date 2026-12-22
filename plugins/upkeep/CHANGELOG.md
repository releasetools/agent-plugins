# upkeep

Newest release first. Each says what changed, and the choices behind it.

## 0.2.0 - 2026-12-22

`/upkeep:sweep` reads the GitHub owners from `owners` in `~/.claude/upkeep.json`, and in `upkeep.json` in `$CODEX_HOME` or `~/.codex`. An agent guards writes to its own directory, so the owners stay the user's choice.

BREAKING CHANGE: `~/.toolfile` is no longer read. Move `[upkeep] owners` to `~/.claude/upkeep.json`, as [the upgrade file](.releasetools/mind-the-diff/0.2.0.md) says.

## 0.1.0 - 2026-12-14

`/upkeep:sweep` finds the open Renovate and Dependabot pull requests across the
GitHub owners named by `[upkeep] owners` in `~/.toolfile`, merges the safe ones
with `gw merge`, and lists the rest with the reason each waits for a person,
along with open Dependabot alerts.

A pull request merges when it moves a minor or patch version, touches only
manifests, lockfiles and workflows, passed CI, is mergeable, and its
repository's Renovate config did not hold it back. The agent reads each diff
first and holds back one that adds a package, a source or an install script
the bump does not explain.

The owners come from the user's own toolfile and never from a repository's,
because anyone who lands a pull request in a repository can change its
`.toolfile`.
