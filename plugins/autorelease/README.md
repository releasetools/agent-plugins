# autorelease, as an agent plugin

Decide whether a repository can be released now, and ask before releasing it.
A yes hands the version to the [release plugin](../release/README.md), which
does the release.

## Install

Claude Code:

```shell
claude plugin marketplace add releasetools/agent-plugins
claude plugin install autorelease@release-tools release@release-tools
```

Codex:

```shell
codex plugin marketplace add releasetools/agent-plugins
codex plugin add autorelease@release-tools
codex plugin add release@release-tools
```

## What it needs

`git` and `gh`, a main checkout of the repository on its default branch, and
this in the repository's `.toolfile`:

```toml
# Settings for developer tools: https://github.com/toolfile/toolfile
[autorelease]
enabled = true
```

Unset, or `false`, means no: the plugin stops before reading anything else.

## Commands

| Claude Code            | Codex                  |                                                       |
| ---------------------- | ---------------------- | ----------------------------------------------------- |
| `/autorelease:propose` | `$autorelease:propose` | Is this releasable now; if so, ask, then hand it over |

A checkout is releasable when its toolfile allows it, it is at the tip of the
remote's default branch, a commit since the last release tag calls for a
release by its type (a `feat`, a `fix` and the rest that `bump-from-type`
counts), and CI passed on that tip. The version is the next one that part
implies. A breaking change at 1.0 or above, and a first release, are left to a
person.
