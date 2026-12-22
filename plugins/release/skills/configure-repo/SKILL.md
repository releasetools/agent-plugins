---
name: configure-repo
description: Declare how this repository publishes a release, by tag or by dispatch, make its publish workflow match, and set up the guards that check each pull request
disable-model-invocation: true
argument-hint: "[tag | dispatch | both] [--skip-guards]"
allowed-tools:
  - Bash(git:*)
  - Bash(gh:*)
  - Bash(npx:*)
  - Bash(node:*)
  - Read
  - Write
  - Edit
---

Set up how this repository publishes a release, and the guards that check each
pull request. The argument, when the user gives one, is the trigger: `tag`,
`dispatch` or `both`. With none, ask. `--skip-guards` leaves the guards out.

Read "What the repository declares" in the
[release skill](../release/SKILL.md#what-the-repository-declares) first, and
[FORMAT](https://github.com/releasetools/conventions/blob/main/FORMAT.md#configuration)
rules 18 to 29. They are what the result is checked against, and nothing below
repeats them.

1. Work in a linked worktree, on a new branch from the fetched default branch.
   The main checkout stays as it is.
2. Read `.releasetools.yaml`. Where there is none, run
   `npx @releasetools/config adopt` and show what it wrote.
3. Read every workflow in `.github/workflows/` and show what starts each: a tag
   push, a dispatch and its inputs, or something else. Name the one that
   publishes. Where two could, ask which.
4. Ask which trigger, unless the argument said:
   - `tag`: whoever cuts the release pushes the signed tag on the release
     commit, and the push starts the workflow.
   - `dispatch`: whoever cuts the release runs the workflow with the version,
     and the workflow creates the tag. It is the only one that works where the
     tag names a built tree, such as a GitHub Action whose `dist/` is not
     committed.
   - both: either starts it. Only where a dispatch tags the release commit
     itself; a workflow that tags a built tree takes `dispatch` alone.
5. Write `release.publish` and `release.trigger`. For both, write a list with
   the one the user cuts releases with first.
6. Change the publish workflow until it meets the rules for its trigger,
   changing the least that does. Under `tag`, it starts on
   `push: tags: ['v*.*.*']` and creates or moves no exact tag. Under
   `dispatch`:
   - `workflow_dispatch` takes `version`, bare and required, and `commit`,
     defaulting to `HEAD`;
   - `run-name: Release v${{ inputs.version }}`, so the run says what it
     published;
   - before anything is published, it refuses when `commit` is not `HEAD` and
     `github.sha` differs from it, when a manifest declares another version,
     and when `v<version>` already exists;
   - it creates `v<version>` on the release commit, or on a built commit whose
     body carries `Source-Commit: <repository URL>/commit/<sha>`; with
     `releasetools/actions/signed-push`, that line goes in `body`;
   - it runs what a tag push would have started after publication itself,
     since a tag created with `GITHUB_TOKEN` starts no workflow, and where both
     triggers are listed it creates the tag with that token, so the tag does not
     start this workflow a second time.
7. Unless the user passed `--skip-guards`, set up [the guards](#the-guards) on
   the same branch.
8. Show the diff, commit it, push the branch and open a pull request. Do not
   merge it. Write the title and the body with technical-writer's
   `write-pr-description` skill. Then read the bundled
   [write skill](../write/SKILL.md) and run it as
   `/release:write --none --pr <number>`. A person running the software
   cannot observe a change to a workflow or to `.releasetools.yaml`, so the
   block says `NONE`.

An agent does this rather than a GitHub Action because a workflow's own token
cannot write `.github/workflows/`, and which trigger fits is the maintainer's
decision.

## The guards

Three GitHub Actions check a pull request against `.releasetools.yaml`:

| guard                 | fails a pull request that                          | label that lets one through |
| --------------------- | -------------------------------------------------- | --------------------------- |
| `versions-guard`      | changes a project and leaves its version as it was | `skip-versions-guard`       |
| `changelog-guard`     | raises a version with no changelog section for it  | `skip-changelog-guard`      |
| `mind-the-diff-guard` | is marked breaking and adds no upgrade entry       | `do-not-mind-the-diff`      |

Run `node 'SCRIPT'` in the worktree, with the absolute path of
[guards.mjs](guards.mjs) beside this file. It reads every workflow and the
repository's labels, and prints:

- `missing`: the guards no workflow uses, under any file name. It leaves out
  `changelog-guard` where `conventions.except` in `.releasetools.yaml` names
  `changelog-per-change`, and `mind-the-diff-guard` where it names
  `mind-the-diff`, since excepting the convention turns the guard off;
- `gaps`: each workflow that uses a guard and lacks the event types `edited`,
  `labeled` or `unlabeled` (`types`), or a checkout with `fetch-depth: 0`
  (`history`);
- `labels`: the labels from the table that the repository does not have, for
  the guards that are not turned off.

With all three lists empty, say that the guards are set up and change nothing.

1. Where `missing` is not empty, copy [guards.yml](guards.yml) to
   `.github/workflows/guards.yml`, then adapt the copy:
   - delete the step of each guard that is not in `missing`;
   - pin `actions/checkout` and the guards the way the repository's other
     workflows pin actions, to a commit with the version in a comment where
     they do, and use the runner they use;
   - where a workflow waits for a list of others before a merge, add this one.
2. For each entry in `gaps`, add what it names to that workflow and change
   nothing else in it. A guard reads the title, the description and the labels
   from the event that started the run, so a workflow that does not start on
   `labeled` never sees a label added later.
3. Where `labels` is not empty, show the list and say that creating a label
   changes the repository on GitHub at once, outside the pull request. Then run
   `node 'SCRIPT' --create-labels` and show the report it prints.
