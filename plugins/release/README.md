# release, as an agent plugin

Write a change's release note, prepare a release's changelog, or run a release
through publication. The projects and release settings come from
`.releasetools.yaml`.

## Installing

```console
claude plugin marketplace add MihaiBojin/agent-plugins
claude plugin marketplace add releasetools/agent-plugins
claude plugin install release@release-tools
```

In Claude Code, `release` declares technical-writer 0.7.1 or newer as a
dependency and installs it from the `mihaibojin` marketplace. Without that
marketplace, `release` installs and does not load.

```console
codex plugin marketplace add releasetools/agent-plugins
codex plugin add release@release-tools
```

Install it at user level. A project install keeps its own version and conflicts
with the one at user level.

Hermes and Antigravity install from GitHub:

```console
hermes plugins install releasetools/agent-plugins/plugins/release
agy plugin install https://github.com/releasetools/agent-plugins
```

Antigravity installs every plugin in this repository; Hermes installs `release`.

## Commands

Use `/release:<skill>` in Claude Code and `$release:<skill>` in Codex.

| Skill            | Arguments                                                       | What it does                                                                      |
| ---------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `write`          | `[--pr <number>] [--base <ref>] [--path <dir>] [--none]`        | Write this change's note into the pull request and changelog                      |
| `prepare`        | `<version> [--path <dir>] [--at <rev>]`                         | Collate a release's changelog entry                                               |
| `tag`            | `impact`, `plan`, `publish`, or `missing` with exact commit IDs | Plan and publish confirmed release tags or audit a history range                  |
| `release`        | `[<version>] [--path <dir>]`                                    | Run a release through publication                                                 |
| `propose`        |                                                                 | Ask before releasing what is due, where `[release] auto = true`                   |
| `configure-repo` | `[tag \| dispatch \| both] [--skip-guards]`                     | Configure the publish workflow and the pull request guards through a pull request |
| `preflight`      | `[user \| project]`                                             | Configure the selected client’s publishing permissions                            |
| `help`           |                                                                 | List the skills and their requirements                                            |

Asking for a release in plain words, such as "cut a release, version 1.2.3",
runs `release`. Without a version, `release` asks you to choose patch, minor or
major. It recommends one from the commit types since the last release, and
judges by title and size where a commit has no type.

`configure-repo` and `preflight` run only when called by name.
`write` and `prepare` can run independently; neither publishes a release.
Both read the [shared release-note rules](references/release-notes.md) before
drafting. The rules are an internal reference with no slash command.

## From release-notes

Install `release@release-tools` and remove the standalone
`release-notes@release-tools` installation using your client's plugin commands.
Repositories that declare the old plugin should declare `release` instead.
Update saved commands using this table; arguments stay the same.
For `release-notes:release-notes`, call `release:write` or `release:prepare`;
each reads the shared rules as part of its workflow.

| Previous command        | Command in release |
| ----------------------- | ------------------ |
| `release-notes:write`   | `release:write`    |
| `release-notes:prepare` | `release:prepare`  |
| `release-notes:help`    | `release:help`     |

## Pushing the tag in auto mode

The release skill's own pre-approval lasts the turn that started the release,
and a release spends several waiting on checks. Claude Code's auto mode then
refuses to push the tag, since the push publishes. `/release:preflight user`
adds [the rule that lets it through](skills/preflight/rules.json) to
`~/.claude/settings.json`, and `/release:preflight project` to the
repository's `.claude/settings.json`, which reaches every machine that clones
it once committed. It shows the missing line and asks first.

The rule allows `release-tag`, the plugin's own command, by name. It holds no
plugin version, so you run preflight once and not after each upgrade.

| Command                                             | Tags                                                |
| --------------------------------------------------- | --------------------------------------------------- |
| `release-tag <tag> --commit SHA`                    | one commit, where `release_tag_by` is unset         |
| `release-tag publish --commit SHA --repository URL` | each project's version, with `release_tag_by: user` |

Both sign the tag, refuse a commit that is not on the release branch and never
move a tag. `publish` also needs your approval in `release.json` and green checks.

### Codex

Run `$release:preflight user` to configure the projects that share your
Codex home. Run `$release:preflight project` for one trusted checkout.

| Scope     | Rules file                                        |
| --------- | ------------------------------------------------- |
| `user`    | `${CODEX_HOME:-$HOME/.codex}/rules/release.rules` |
| `project` | `.codex/rules/release.rules` at the checkout root |

Codex puts no plugin command on `PATH`. Preflight therefore also installs
[a launcher](skills/preflight/launcher.sh) at `~/.local/bin/release-tag`, which
runs the newest installed version. The rules allow that file and no other of the
same name. Preflight shows both changes and asks first.

Codex checks permission to write the file separately. If that check blocks
the write or times out, run the command preflight prints in your terminal.
Use the same checkout and Codex home. The command checks the reviewed
changes again before it writes. If the file changed, rerun preflight.

Restart Codex to load the [rules](https://developers.openai.com/codex/rules).
Stricter rules still apply.

## What it needs

The note skills need Node.js 24 or newer and `git`. `gh` is needed when
`write --pr` updates a pull request or `prepare` fetches pull request evidence.
The config reader ships with the plugin; it needs no `npm install`.
`write` and `prepare` word the entries they draft with the
`write-technical-prose` skill of
[technical-writer](https://github.com/MihaiBojin/agent-plugins/tree/main/plugins/technical-writer)
0.7.1 or newer, which installs as `technical-writer@mihaibojin`. Claude Code
installs it with `release`; in Codex, install it yourself.

`release` also needs [releasetools/cli](https://github.com/releasetools/cli)
v0.4.0 or newer for the checks and bump
(`brew install releasetools/tap/releasetools-cli`), and authenticated `gh`
for the pull request and workflows. The signed tag is published with
`release-tag` to `checkout.defaultRemote`, or the sole remote when that setting is
absent. That remote must match the release remote. A refusal stops the release.

## What it reads

```yaml
projects:
  - path: ./
    manifest: pyproject.toml
    changelog: CHANGELOG.md
    bump: uv version {version}

release:
  branch: main
  merge: squash
  checks: tests.yml
  publish: publish.yml
  trigger: tag
  registry: https://pypi.org/pypi/my-package/{version}/json
```

| key                | what it is                                                  | default                        |
| ------------------ | ----------------------------------------------------------- | ------------------------------ |
| `branch`           | what a release is cut from                                  | the remote's default branch    |
| `merge`            | how the pull request lands: squash, rebase or merge         | `squash`                       |
| `checks`           | the workflow that must be green on the release commit       | none, and the wait is skipped  |
| `publish`          | the workflow that publishes, watched to the end             | none, and it stops at the push |
| `trigger`          | what starts `publish`: `tag`, `dispatch`, or a list of both | `tag`                          |
| `registry`         | a URL that must 404 before releasing                        | none                           |
| `allow_no_changes` | whether a release may hold no change since the previous one | `true`, with a warning         |

Under `tag` the plugin pushes the signed tag and the push starts `publish`.
Under `dispatch` it runs `publish` with the version and the release commit, and
the workflow creates the tag. `/release:configure-repo` declares which, and changes the
publish workflow to match. It also adds the workflow that runs `versions-guard`,
`changelog-guard` and `mind-the-diff-guard` on each pull request, and creates their
skip labels, unless it is given `--skip-guards`.

Projects declare tag templates in `.releasetools.yaml`. The full `release`
procedure releases a single project tagged `v{version}`, and one project of
several tagged with its own prefix, such as `app/v{version}`. A prefix needs
`rt` v0.5.0 or newer. Full release dispatch requires a single declared project because the workflow
inputs identify only the version and commit. The
`tag` skill publishes the tags of confirmed commits under
`release_tag_by: user`. When a GitHub workflow publishes on tag push, one atomic push
can create at most three new tags. Existing remote tags do not count.
[GitHub Actions push events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#push)

A release that holds no change since the previous one goes on, with a warning.
To refuse one, set `allow_no_changes`:

```yaml
release:
  allow_no_changes: false
```

Neither value makes `release` ask or wait, so an agent can run it unattended. A
first release is never refused for this.

A repository without the file can still be released. It counts as one project at
its root, tagged `v{version}`, and the defaults above hold. `release` asks which
files carry the version, whether there is a changelog, which workflow must be
green and what publishes the release. It suggests what it finds in the
repository. The answers hold for that release; `/release:configure-repo` writes
them down.

`bump` is the command the project declares for setting its version, which every
ecosystem ships: `uv version {version}`, `npm version {version}
--no-git-tag-version`, `cargo set-version {version}`. Nothing here parses or
rewrites a manifest.

## The steps

Release preparation runs in a linked worktree and branch owned by this
release. The main checkout stays clean on the remote's default branch. One
operator owns its updates through publication; other agents work in their
own linked checkouts. A release from another branch uses a separate
publication worktree too, and its preparation branch starts at that release
branch's fetched tip.

|     |                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------- |
| 1   | reserve the main checkout, synchronize it, then run `rt release::prechecks` in the publication checkout |
| 2   | create a linked release worktree, prepare the notes and version, review the files, commit and push      |
| 3   | the pull request, with the changelog entry as its body, and its checks watched                          |
| 4   | merge the recorded PR, synchronize main and verify the exact merged commit                              |
| 5   | under `tag`, sign and push a tag naming that commit; under `dispatch`, run the workflow that tags it    |

The release tag leads back to the PR's merged commit even if the default
branch advances during verification. Under `dispatch` it names that commit, or
a built commit whose `Source-Commit` trailer does. The version and required checks are verified
at that SHA. Local builds and tests use a linked checkout at the verified
release commit, and artifacts are built from that checkout.

## One change at a time

`/release:write` is run on a branch, before the change is merged, which
is while the person who made it still knows why. It rules the change against
the one test, writes the note to `$GIT_DIR/NOTE_EDITMSG`, puts the block in
the pull request's description and the entry in the changelog of every project
the change lands in.

With `--pr <number>`, it measures the change from the branch that pull request
merges into. On a stacked pull request, that keeps the parent branch's changes
out of the note. Before the pull request exists, give `--base <ref>` for a
branch whose base differs from the default branch. An explicit `--base` wins
over `--pr`.

Which projects those are, where each keeps its version and its changelog, and
whether the repository writes entries per change at all are read from
`.releasetools.yaml` at the repository root, the file every releasetools tool
reads. A note that lands in the wrong package's changelog is worse than no
note, and that file is what stands between the two.

In a repository without the file, `write` asks which changelog the note goes
in, or whether it goes only in the pull request. It offers to save the answer
in `.releasetools.yaml`, so that it asks once. Where nobody can answer, the note
goes only in the pull request. `npx @releasetools/config adopt` writes a starter
file with every setting listed.

It never writes a manifest version. Where a project's version is one that was
already released, it says so and names what the change asks for instead, and
the note stays in `NOTE_EDITMSG` until the bump lands.

## A note the author wrote

A change can carry its own release note, in a fenced block in its commit
message or pull request description:

````markdown
```release-note
Batch mode processes up to 10,000 records per request. Enable it with the
batch=true query parameter.
```
````

That note is what gets published, taken as written, because the person who
wrote it was there. `NONE` in the block says a reader can observe nothing, and
the commit is ruled that way without its patch being read. A change with no
block is drafted from its diff at release, and `/release:prepare`'s
ruling table says which of the two each row came from.

The block has to reach the commit that lands on the default branch, because
that is the copy a release reads months later. A merge that writes its own
commit body copies the block into it verbatim.

The [releasetools conventions](https://github.com/releasetools/conventions)
define the block, and the subject's
[Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) type
supplies the category: a `feat` lands under `Added`, a `fix` under `Fixed`,
and a `!` or a `BREAKING CHANGE:` footer makes it breaking. None of that is
guessed from the prose.

## One subtree, or the whole repository

`--path <dir>` releases a subtree: a plugin in a monorepo, a package in a
workspace. The range covers only the commits that touched it, the entry lands
in `<dir>/CHANGELOG.md`, and the scratch file is that subtree's own, so a
subtree draft and a repository draft can be in flight at once. The reader uses the project's declared tag namespace. Pass `--since` to select an explicit baseline.

```shell
/release:prepare 0.3.0 --path plugins/release
```

## A release written up after the fact

An entry is dated today, which is right for a release being cut now. `--at
<rev>` dates it from that commit instead, so a version released in August and
written up in September is dated August. It is the way to give a subtree that
was versioned before it kept a changelog one section per version, each dated
from the commit that released it.

```shell
/release:prepare 0.1.0 --path plugins/mutex --since v0.0.9 --at eb4814e
```

A date read off a commit cannot be mistyped, and cannot contradict the history
the entry describes.

A repository can keep both kinds: one changelog per released thing, and one
for itself. They are drafted separately and nothing reconciles them, so the
repository's entry can summarise what the subtree entries said or say
something none of them did.

## A breaking change ships an upgrade file

The plugin follows the
[mind-the-diff](https://github.com/releasetools/conventions/blob/main/conventions/mind-the-diff.md)
convention. A release that breaks something carries
`.releasetools/mind-the-diff/<version>.md` inside the project's directory.
Each entry of that file covers one break: where it can reach, how to detect
it, what to change and how to verify the change. A break that changes only
what the software gives back is a notice: where to look, how to list the
callers and what to review in each.
[Upgrade files](references/upgrade-files.md) shows both shapes.

| When        | Who                | What happens                                                                      |
| ----------- | ------------------ | --------------------------------------------------------------------------------- |
| the change  | `/release:write`   | Adds the entry for a change marked breaking, then checks every upgrade file       |
| the release | `/release:prepare` | Renames the file that waits to `<version>.md`, and links it from the release body |

The entry goes in `<version>.md` when the project's manifest declares a
version that is not released yet. Where the manifest still declares a released
version and the repository collates its changelog at release, the entry waits
in `unreleased.md`. Where the repository writes a changelog entry per change,
the version is bumped first.

Projects declared in `.releasetools.yaml` follow `mind-the-diff` unless
`conventions.except` lists it. With the first upgrade entry, `/release:write`
adds the [prompt](.releasetools/mind-the-diff/README.md) to
`.releasetools/mind-the-diff/README.md`. It keeps your project notes and
leaves an existing prompt alone. Both `check` and `id` skip the README.

On GitHub, point your error at the [upgrade directory](.releasetools/mind-the-diff/).
GitHub displays the README below the version files. For a closed-source tool,
publish the Markdown files on your documentation site.

`bin/agent-upgrades.mjs` does the three steps that have one right answer:

```shell
node bin/agent-upgrades.mjs check .releasetools/mind-the-diff/*.md
node bin/agent-upgrades.mjs rename 1.3.0 --after 1.2.0 --path plugins/docket
node bin/agent-upgrades.mjs id config key-removed --path plugins/docket
```

| Command  | What it prints                                                                                  | Exit                                                     |
| -------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `check`  | Each file's entries, and every rule of the format a file breaks, an id two files share included | 1 when there is a problem                                |
| `rename` | The new path of the file that waited, or null where none did                                    | 1 when two files wait, or the version already has a file |

`rename` moves `unreleased.md`. With `--after`, it also moves the file of a
version between `--after` and the release, which a change claimed and no
release carried.

## The files it writes

`CHANGELOG.md` gets a `## <version> - <ISO date>` section above every older
release and below the file's preamble, in
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) categories. The file is
created with a preamble when the repository has none.

`RELEASE_EDITMSG` gets the same body with no version heading, for whatever
publishes the release. `NOTE_EDITMSG` beside it holds one change's note while
it is being written. It lives in `$GIT_DIR` next to git's own
`COMMIT_EDITMSG` and `TAG_EDITMSG`, which puts it outside the work tree, where
nothing can commit it by accident. Resolve it the way the plugin does, never by
joining `.git/`:

```shell
git rev-parse --path-format=absolute --git-path RELEASE_EDITMSG
```

Both halves of that matter. Without `--path-format=absolute` the answer is
relative in a main worktree and absolute in a linked one. With `--git-path` a
linked worktree resolves to its own file, so two worktrees preparing releases
cannot overwrite each other.

A release procedure that reads that file needs to know nothing else about how
the entry was produced:

```shell
gh release create "v${VERSION}" --notes-file "$(git rev-parse --path-format=absolute --git-path RELEASE_EDITMSG)"
```

The file is truncated when a draft starts, so a run that dies halfway leaves an
empty file rather than the previous release's body. If it and `CHANGELOG.md`
ever disagree, `CHANGELOG.md` is the one that went through review.

## What it will not do

Move a tag, force anything, stash your work, delete an unmerged branch, retry a
failed check in the hope that it passes, or release a version nobody chose.

Where a publish workflow fails after it has already uploaded, the answer is to
re-run that workflow, not to re-tag.

## License

Apache-2.0. See [LICENSE](./LICENSE).

## Release tagging

Before merge, `/release:tag impact --base TARGET_SHA --commit REVIEW_SHA`
reads the prospective merge tree. `release_tag_by`, under `release:`
in `.releasetools.yaml` there, says who creates the tag: `user`, `github`,
`ci`, or nobody in particular when unset. A `.releasetools.yaml` declaring
`release.tagging` is refused, and so is a root `.toolfile` with a
`[releasetools]` table.

`release_tag_by: user` states who creates the tag. Your approval to sign one
is separate, because anyone who lands a change can edit the repository's file.
The plugin reads approvals from `~/.claude/release.json` and from
`release.json` in `$CODEX_HOME` or `~/.codex`, and never writes them:

```json
{ "/Users/me/git/owner/repo": { "tag": true, "propose": true } }
```

| Key       | What you approve for that checkout                                 |
| --------- | ------------------------------------------------------------------ |
| `tag`     | `/release:tag` and `ship-it` sign and push tags once a bump merges |
| `propose` | `/release:propose` offers a release; it still asks before cutting  |

The table name is the main checkout's absolute path; linked worktrees share
it. An entry in either file is enough. Claude Code
[asks before an edit](https://code.claude.com/docs/en/permission-modes.md#protected-paths)
under `~/.claude` in its default and acceptEdits modes. In auto mode its
classifier decides, and `bypassPermissions` does not ask.

For `user`, it compares the declared
versions with the target commit. A caller can ship a change with unchanged
versions without publisher permission. The check requires Git 2.38 or newer
and leaves the checkout and refs untouched.

| Case                                                           | Required result                                                                         |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| A `user` review changes several plugin versions                | One tag per changed project, all at that merge SHA                                      |
| Two merged reviews change different plugins                    | Each group uses its own merge SHA                                                       |
| A version is unchanged                                         | No tag candidate                                                                        |
| A generated manifest is absent but both client manifests agree | Use the present manifests and identify them in the evidence                             |
| A feature branch bumps a version twice before squash           | Only the version in the release-branch commit is a candidate                            |
| A valid tag exists remotely                                    | Skip the tag write. Check any configured publication workflow before reporting success. |
| A local signed tag remains after a rejected push               | Retry the exact tag without recreating it                                               |
| A tag has a different target or no valid required signature    | Refuse without replacing it                                                             |
| The remote changes during publication                          | Atomic push rejects conflicting refs; report the readback                               |
| Signing, checks, or a pre-push hook fails                      | No successful publication claim; keep the confirmed merge result                        |
| A workflow owns the tag                                        | No direct tag creation or automatic dispatch by the merge tool                          |
| `user` history contains several untagged versions              | Return every provable release commit, not only the latest version                       |
| History or the remote is unavailable                           | Refuse; do not report that nothing is missing                                           |
| A version bump merges with `release_tag_by` unset              | Wait for an explicit release request                                                    |
| A tag starts a publication workflow                            | Report publication pending until the workflow succeeds                                  |
| A batch merges only some reviews                               | Tag only the confirmed merges                                                           |
| A merge is queued, pending, or held                            | Create no release tag for that review                                                   |
| An audit finds older untagged versions with the key unset      | Report unreleased candidates without publishing them                                    |
| A template or `release_tag_by` is unsupported or ambiguous     | Refuse before writing tags                                                              |
