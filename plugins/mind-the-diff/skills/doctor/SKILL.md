---
name: doctor
description: >
  Work out what a new release of a tool broke, from a failure in this session,
  and heal it. Reads the command that failed and what it printed, finds the
  tool and the upgrade files its project publishes, names the breaking change
  that explains the failure, and makes that entry's change once the user
  confirms. Asks the user to describe the problem when the session shows
  none. Use when a command, a config or a plugin stopped working and an update
  may be the cause. Triggers on: this stopped working, why does it fail now,
  something broke after an update, what does this setting do now.
argument-hint: "[what went wrong]"
allowed-tools:
  - Bash(node ${CLAUDE_PLUGIN_ROOT}/bin/select.mjs:*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/bin/select.mjs":*)
  - Read
  - Grep
---

# doctor: find what a new release broke, and heal it

Something of the user's stopped working, and a new release of a tool may be
the cause. `post-upgrade-heal` starts from the tool's name. This skill starts
from the failure, and finds the tool from it.

Do the two steps below, then follow
[Reading a project's upgrade files](../../references/procedure.md), all eight
steps.

## A. The failure

Text after the skill's name is the user's own description of the problem.
Otherwise take the failure from the session: the command that failed, what it
printed, and the file or the setting that the message names.

When the session shows no failure and the user described none, ask them to
describe the problem, and wait for the answer:

- what they ran, and what it printed;
- what they updated before it stopped working.

A command that this plugin's own steps ran is not the failure. Do not go
looking for a problem to heal.

## B. The tool

The failure names the tool: the command that failed, or the tool that reads
the file in the message. That tool is `NAME` in step 1. Ask when the failure
names no tool, or more than one.

## The versions

- The upper version is the version the user has now. Step 1 finds it. Ask
  when you cannot establish it.
- The lower version is the version the user had before, and only when a
  record states it, such as the package manager's own history. Otherwise go
  without one: do not guess one, and do not ask for one.

## The diagnosis

After step 4, and before the plan, say what is wrong: the release, the entry
and the place that explain the failure, found as the procedure says under "A
failure the user saw".

| What step 4 found                                         | What to do                                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| An entry explains the failure                             | Lead the plan with that entry, and go on                                                         |
| A notice explains the failure                             | Say what its `Review` says about the place that failed, and ask whether to correct that place    |
| No entry explains it, and `Detect` found other places     | Say that no entry explains the failure, show the plan for those places, and ask whether to go on |
| No entry explains it, and `Detect` found nothing          | Say that the project's upgrade files do not cover the failure, and stop                          |
| The project publishes no upgrade files, as step 3 reports | Say so, and stop                                                                                 |

This skill heals what a project wrote down. A failure that no entry covers is
ordinary debugging, which the user can ask for on its own.

## Before the first change

This skill chose the tool itself, so always wait for the user to confirm the
plan before the first `Change`.

## A question about a setting

The user may ask what a setting does now, such as a key that a diff of a
settings file adds or removes. Answer as the procedure says under "A changed
setting", and change nothing.
