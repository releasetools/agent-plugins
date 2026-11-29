---
name: tag
description: Plan and publish signed project tags for confirmed release commits, or audit untagged versions in release history.
argument-hint: "impact --base TARGET_SHA --commit REVIEW_SHA | plan|publish --commit SHA ... | missing --since SHA --until SHA"
---

Resolve `../../bin/agent-tags.mjs` relative to this file. From the repository
checkout run `node <absolute-helper> <command> <arguments>`.

Use `impact --base TARGET_SHA --commit REVIEW_SHA` before merge, with both
full commits available locally. It reads the policy of the prospective merge
tree. For `after-merge`, `changesVersion` tells whether that tree adds a
project version or increases one relative to the target. For manual and workflow
ownership it is null. A conflict or invalid input exits nonzero. Only a review
landing on the declared release branch can require publication.

Use `plan` to inspect confirmed release commits. Use `publish` only for
the full merge SHAs confirmed by this shipping invocation or explicitly
authorized for publication. Repeat `--commit` for each SHA. A held or queued
review supplies no SHA.

Use `missing --since SHA --until SHA` for an audit. The range excludes its
start and includes its end. Publishing an audit result requires a separate
request identifying its commits.

Report the helper's per-tag state and publication result. Keep the confirmed
merge recorded when publication fails. A pending workflow can be checked by
rerunning the same publication command.
