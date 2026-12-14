# autorelease

Newest release first. Each says what changed, and the choices behind it.

## 0.1.0 - 2026-12-14

`/autorelease:propose` decides whether a checkout can be released now. It
stops before any other check unless the repository's toolfile sets
`[autorelease] enabled = true`. Otherwise it looks for changes on the default
branch since the last release tag that call for a release, works out the
version their types imply, and confirms CI passed on that commit. It then asks
the user, listing what the release holds and what was checked, and a yes goes
to `/release:release` with that version.

A breaking change at 1.0 or above is never proposed, since choosing a major is
a person's call, and neither is a repository's first release. The version
comes from the release plugin's own reading of tags and commit types, carried
here by `npm run sync`, so the two cannot propose different versions.
