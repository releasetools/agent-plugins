---
name: preflight
description: >
  Install the selected client’s release publication permissions at user or
  project scope after showing the missing rules and asking.
  Runs only when the user calls it by name.
disable-model-invocation: true
argument-hint: "[user | project]"
allowed-tools:
  - Bash(git rev-parse --show-toplevel)
  - Bash(jq:*)
  - Bash(mktemp)
  - Bash(diff -u:*)
  - Read
  - AskUserQuestion
---

# Install the release publication rules

[rules.json](rules.json) holds the rule a release needs once the turn that
started it has ended. The release skill's own `allowed-tools` lasts that one
turn, and a release spends several waiting on checks. Auto mode then refuses
to push the tag, since the push publishes, unless an allow rule covers it.

The rule allows one command, `release-tag`, and names no plugin version, so it
still applies after an upgrade. The command signs and pushes version tags for
commits already on the release branch. It grants no branch push and no direct
`git push`.

Resolve `../../bin/agent-tags.mjs` relative to this file as `HELPER`. It
prints the rules for each client. If a client or repository prohibits tag
publication, stop and report that restriction.

In Codex, follow the next section only. In Claude Code, skip to [Claude Code](#claude-code).

## Codex

Ask for the scope if the user omitted it. Use `user` for every project that
uses this Codex home or `project` for this checkout. Only trusted projects
load project rules. Reject other arguments.

Run `node 'SCRIPT' SCOPE` with the absolute path of [codex.mjs](codex.mjs)
beside this file. For `project`, run it in the chosen checkout. The script
gets the rules from `node HELPER permissions codex` and checks the proposed
file with `codex execpolicy check`. Stop on any error.

Codex puts no plugin command on `PATH`, so the script also installs
[a launcher](launcher.sh) at `~/.local/bin/release-tag`, which runs the newest
installed plugin's `release-tag`. The rules allow that file and no other of the
same name.

Show `target` and every line in `missing` as additions, and `launcher`, the file
to write, unless it is null. If the list is empty and `launcher` is null, report
that both are in place. Remind the user to restart
Codex if they just installed them, then stop. Otherwise
explain that matching commands can run outside the sandbox without a prompt
in this scope. Stricter rules still apply. Ask whether to install the
displayed changes. Never install without approval.

After approval, run the exact `install` command once. Request the client's
permission for a protected path. Never request a standing allowance for the
installer. If the client blocks the write or approval times out, run the
preview again to check whether the write completed. If it returns the same
`install` command, report the reason and give the user that command to run
in their terminal from the same checkout with the same Codex home. Stop
there. Do not retry the write or change scope. If the changes differ, start
a new review. Respect client and repository prohibitions.

After either installation, rerun the preview. Report success only when it
checks the selected file and returns an empty `missing` list and a null
`launcher`. Tell the user to restart Codex to load the rules, and to delete any
older line in the file that names `agent-tags.mjs`. Leave project rules uncommitted.

## Claude Code

An allow rule lets every Claude Code session the file covers run that
command without asking, not just a release. Write only the lines the user
approves in this run, and only after they approve them.

### 1. Which file

The argument is the scope. With none, ask which one, with this table:

| scope     | file                                                          | reaches                                                                                                     |
| --------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `user`    | `~/.claude/settings.json`                                     | every project on this machine                                                                               |
| `project` | `.claude/settings.json` under `git rev-parse --show-toplevel` | every machine that clones the repository once the file is committed, after each person trusts the workspace |

Any other argument: say that it takes `user` or `project`, and stop.

Run `node HELPER permissions claude > RULES` with the installed helper and a
temporary rules file.

Below, `RULES` is this temporary candidate and
`TARGET` the chosen file's absolute path. Write both out in every command,
since nothing carries from one command to the next.

### 2. What is missing

Where `TARGET` does not exist, every rule is missing. Otherwise:

```sh
jq --slurpfile want RULES '$want[0].permissions.allow - (.permissions.allow // [])' TARGET
```

When jq cannot read the file, stop: name the file and what jq said, and
change nothing. When the list is empty, say the file already carries
every rule, and stop.

### 3. Ask

Write the file and every missing line in your reply, then ask: add them, or stop. Say that the allow lines let any session that
file covers sign and publish a version tag with `release-tag` without asking.
Where the repository sets `release_tag_by: user`, the command also needs `tag`
in `release.json`.
A tag push starts whatever the repository publishes on that tag.

### 4. Write

Merge into a temporary file, show the change, then copy it over the target:

```sh
mktemp
jq --slurpfile want RULES '.permissions.allow = (.permissions.allow // []) + ($want[0].permissions.allow - (.permissions.allow // []))' TARGET > TEMP
diff -u TARGET TEMP
cp TEMP TARGET
```

`TEMP` is the path `mktemp` printed. For a `TARGET` that does not exist,
run the same program after `{} |` with `jq -n`, and `mkdir -p` the
directory before the copy.

Every other key keeps its value and its place, the rules already there keep
theirs, and each missing rule is appended once. jq rewrites the layout, with
two-space indentation. `cp` onto an existing file keeps that file's
permissions, which matters for a `~/.claude/settings.json` that holds
secrets in `env`.

Nothing here pre-approves the copy, so the client asks before it. Where it
refuses, print the `cp` command for the user to run with `!`, and stop.

### 5. Check and report

Run step 2 again: the list is empty. Report the file and the lines it
gained. Name any older rule in the file for `agent-tags.mjs` or `gw push --tag`
that the user may now delete. For `project`, the file is not committed: say that it reaches other
machines once it is merged through a pull request. Never commit it here.
