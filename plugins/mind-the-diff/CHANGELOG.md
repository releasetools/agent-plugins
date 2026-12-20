# mind-the-diff

Newest release first. Each says what changed, and the choices behind it.

## 0.1.0 - 2026-12-20

### Added

Three skills read the upgrade files that a project publishes under the [mind-the-diff](https://github.com/releasetools/conventions/blob/main/conventions/mind-the-diff.md) convention, for the person who uses the project. `/mind-the-diff:pre-upgrade-check NAME [--to <version>]` reports what a newer release would break, and changes nothing. `/mind-the-diff:post-upgrade-heal NAME [--from <version>]` runs after an upgrade: it detects what the release broke, shows the plan, then makes and verifies each entry's change. `/mind-the-diff:doctor` starts from a failure in the session, names the breaking change that explains it, and heals it once the user confirms. `NAME` is a command, a repository, or a path to a directory or a binary.
