---
name: pre-upgrade-check
description: >
  Check what a newer release of a tool would break for the user, before they
  take it. Finds the tool's project, reads the upgrade files it publishes,
  detects which breaking changes would reach this machine or this repository,
  and reports them with what healing each one would change. It changes
  nothing. NAME is a command, a repository, or a path to a directory or a
  binary. Use when the user is about to update a tool, CLI or plugin, or asks
  what an update would break. Triggers on: what breaks if I upgrade, is it
  safe to update, check before I upgrade, what changed that affects me.
argument-hint: "NAME [--to <version>]"
allowed-tools:
  - Bash(node ${CLAUDE_PLUGIN_ROOT}/bin/select.mjs:*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/select.mjs":*)
  - Read
  - Grep
---

# pre-upgrade-check: what a newer release would break

The user has one release of `NAME` and has not taken a newer one yet. This
skill reports which breaking changes between the two reach what the user owns,
and what healing each one would change. It changes nothing.

Follow [Reading a project's upgrade files](../../references/procedure.md),
steps 1 to 5. Stop after step 5: the plan is the answer.

## The versions

- The lower version is the version the user has now. Step 1 finds it. When
  you cannot establish it, go without one, and say that the check covers
  every upgrade file up to the upper version.
- The upper version is `--to`, when given. Otherwise it is the version of the
  newest full release that step 2 finds.
- When the two are the same, say that the user already has that release, and
  stop.

## What the plan says here

- A `Detect` that needs the newer release cannot run before the upgrade.
  Report it as not run. Do not install the release to run it.
- Ask nothing under `Ask first`. List what each entry asks, so the user can
  decide before they upgrade.
- End with the command that heals after the upgrade:
  `/mind-the-diff:post-upgrade-heal NAME --from <lower version>`. Where `NAME`
  is a path that holds one version's copy, say that the command takes the path
  of the new copy.

## What the check never does

- Run a `Change`, or edit anything.
- Install or update the tool.
- Say that an upgrade is safe. It reports what the project wrote down, and a
  project with no upgrade files wrote nothing.
