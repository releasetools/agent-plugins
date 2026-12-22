# Upgrade files: what a breaking change ships

A release note tells a reader that something broke. An upgrade entry tells them, or the agent working for them, which
of their own files the break touches and what to do to each one. A person follows it as a runbook. An agent
reads it before they take the release, to say what breaks, or after the release broke something, to heal it.

This page holds what the author of an entry needs. The format is the
[mind-the-diff](https://github.com/releasetools/conventions/blob/main/conventions/mind-the-diff.md) convention, and every
rule is in [FORMAT.md](https://github.com/releasetools/conventions/blob/main/FORMAT.md#upgrade-files).

## Where the entry goes

Each project in `.releasetools.yaml` keeps upgrade files in its own
`.releasetools/mind-the-diff/` directory. Skip this step if
`conventions.except` lists `mind-the-diff`.

When `agent-notes.mjs note` saves the first upgrade entry's note, it adds
the [prompt](../.releasetools/mind-the-diff/README.md) to the project's
`README.md` in that directory. The check and ID commands skip this file.

| File            | Holds                                                                         |
| --------------- | ----------------------------------------------------------------------------- |
| `<version>.md`  | The entries of one release, with no leading `v`. It opens with `# <version>`. |
| `unreleased.md` | Entries merged while the manifest still declares a released version.          |

`unreleased.md` opens with `# Unreleased`, and the release renames it. The release also renames the file of a version that a change claimed and no release carried, such as `1.3.0.md` at the release of 2.0.0. A release with no breaking change has no file.
Prose that applies to the whole upgrade, such as the order of the work, goes under the title.

The file of a release is never deleted. It can be corrected, ids included.

## The shape of an entry

```markdown
## <id>

<What changed, for somebody who runs the software.>

### Where

<The places the break can touch, and which of them somebody else also reads.>

### Detect

<Commands or checks that tell whether one place is affected. They change nothing.>

### Ask first

<What a person decides or confirms before Change runs.>

### Change

<What to do to an affected place. A step with one right result is a command.>

### Verify

<A check that passes only when the change to a place is complete.>
```

A place is one thing the entry can touch: a file on a machine, a file in a repository, a CI configuration, a key in a
settings file.

The id is `<project>-<part>-<break>-<n>`, in lowercase letters, digits and hyphens: the project, the part the break
affects, the break in a word or two, and the next number in the project's upgrade files. `agent-upgrades.mjs id <part>
<break>` prints it. No other upgrade file of the project uses it. It is a reference for pointing at the entry and can
change, so software that refuses what the break replaced names the upgrade file and not the id.

After `Change` has run on a place, `Detect` finds nothing there. An upgrade file applied twice changes nothing the
second time.

## A notice, for a break that no check can find again

Some breaks change what the software gives back, such as its output or an exit code, while a call to it is written as
before. A caller that was corrected then reads like one that was not, so no `Detect` can find nothing afterwards.
Write such a break as a notice:

```markdown
## <id>

<What changed, for somebody who runs the software.>

### Where

<The places that call the software, and which of them somebody else also reads.>

### Detect

<A search that lists the callers. It changes nothing, and it lists a caller before and after the caller is corrected.>

### Review

<What to look at in each caller, and what a correct one does. Quote what the software gave back before and gives back now.>
```

A notice has no `Change`, `Verify` or `Ask first`. A reader shows each caller as a place to review, alters one only
when the person asks, and lists the same callers on its next run. Wherever a `Detect` that goes quiet can be written,
write an entry with `Change` and `Verify` instead.

## When `Ask first` is required

The section sits between `Detect` and `Change`. An entry carries it in three cases:

- `Change` cannot be undone.
- `Change` alters a place that somebody else also reads. The section then names the version those readers need.
- `Change` offers a choice.

An entry outside those cases has no such section.

## A key in a settings file

Name the key, and say what each affected value does from this release on. An agent asked "this value changed, what
happens" answers from that sentence, so write one for every value the break touches.

## Commands

- A command names the release that runs it, when that release is not the one the file belongs to.
- A change to data nobody can edit safely by hand, such as a signed or an encrypted file, is a command. It names one
  exact release of the project that provides the command.
- An entry never asks for a credential.
- A command downloads or installs nothing except a release of the project.

## Check the shape

```bash
node "<plugin>/bin/agent-upgrades.mjs" check <directory>/*.md
```

It prints each file's entries and every rule a file breaks, and it catches an id that two files share. It cannot tell
whether `Detect` finds the right places.
