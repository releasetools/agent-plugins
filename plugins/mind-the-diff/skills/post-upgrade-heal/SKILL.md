---
name: post-upgrade-heal
description: >
  Heal what a new release of a tool broke, once the upgrade has happened. Finds
  the tool's project, reads the upgrade files it publishes, detects which
  breaking changes reach this machine or this repository, shows them, then
  makes and verifies each entry's change. NAME is a command, a repository, or
  a path to a directory or a binary. Use when a tool, CLI or plugin was
  updated, by a package manager or by hand, and a setting, a file or a command
  stopped working. Triggers on: it broke after I updated it, fix my config for
  the new version, heal after the upgrade, move my files to the new format.
argument-hint: "NAME [--from <version>]"
allowed-tools:
  - Bash(node ${CLAUDE_PLUGIN_ROOT}/bin/select.mjs:*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/select.mjs":*)
  - Read
  - Grep
---

# post-upgrade-heal: heal what a new release broke

The user already has the new release of `NAME`, and something of theirs
stopped working with it: a settings file, a data file, a command in a script.
This skill finds which of the project's breaking changes reach what the user
owns, and makes the change that each one's upgrade entry gives.

Follow [Reading a project's upgrade files](../../references/procedure.md), all
eight steps. This page says what those steps take here.

## The versions

- The upper version is the version the user has now. Step 1 finds it. Ask
  when you cannot establish it.
- The lower version is `--from`, when given: the version the user had before.
- With no `--from`, look for a record of the version before, such as the
  package manager's own history or an older copy that it kept. Use a version
  only when a record states it. Otherwise go without a lower version: do not
  guess one, and do not ask for one.

When `--from` equals the upper version, `NAME` points at a copy that still
holds the version before. Say so, ask which copy is the new release, and stop.

A lower version describes the tool on this machine. The files of a repository
can be older than that, when nobody healed them after an earlier release. Say
in the plan that entries before the lower version were not read.

## The failure, when the session shows one

Where the session shows `NAME` failing, find the entry that explains the
failure, as the procedure says under "A failure the user saw", and lead the
plan with it. Healing needs no failure: with none in the session, go on.

## Before the first change

With no lower version, the plan covers every upgrade file up to the upper
version, and an old entry can find a place that a later release introduced.
Say so in the plan, and wait for the user to confirm the plan before the first
`Change`.
