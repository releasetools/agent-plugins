# upkeep

Newest release first. Each says what changed, and the choices behind it.

## 0.3.4 - 2026-12-27

`/upkeep:sweep` prints a legend of the status symbols above each table.

## 0.3.3 - 2026-12-27

`/upkeep:sweep` upgrades the packages behind Dependabot alerts in one pull request for each lockfile, where it opened one for each package. It starts on them after the open pull requests are settled, so it does not repeat a fix that Dependabot already opened. An upgrade that fails CI is reverted, and the others still merge.

## 0.3.2 - 2026-12-27

`/upkeep:sweep` no longer counts a Dependabot alert as covered by a pull request for a package with a longer name. An update of `@cloudflare/vite-plugin` hid an alert for `vite`.

## 0.3.1 - 2026-12-26

`/upkeep:sweep` reads each version in a grouped Dependabot update, so it weighs the majors in one, and `--prevent-major-upgrades` asks about them. When Dependabot answers that a rebase would change nothing, the agent fixes the failure instead of waiting. It asks you for a secret that GitHub withholds from Dependabot's runs.

## 0.3.0 - 2026-12-26

`/upkeep:sweep` merges every Renovate and Dependabot update whose CI passed and whose diff reads clean, including majors and those that Renovate's config leaves to a person. For a major, the agent reads the release notes and searches the repository for what they break. Where a repository deploys through a label or a command before it merges, the agent asks once for that repository.

The agent reruns cancelled checks, asks the bot for one rebase when CI failed, and then fixes the cause. It opens an upgrade for each Dependabot alert that one clears. A table shows the status of each update as the work goes, and what the rest need from you.

`--dry-run` shows the table and changes nothing. `--prevent-major-upgrades` asks you before each major.

A check that a newer run replaced no longer counts as failed.

BREAKING CHANGE: majors, and updates that Renovate's config left to you, now merge without asking. Pass `--prevent-major-upgrades` to be asked about majors, as [the upgrade file](.releasetools/mind-the-diff/0.3.0.md) says.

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
