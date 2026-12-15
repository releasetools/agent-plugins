# upkeep

Newest release first. Each says what changed, and the choices behind it.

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
