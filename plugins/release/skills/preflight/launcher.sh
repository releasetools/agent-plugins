#!/usr/bin/env bash
# release-tag launcher: runs release-tag from the newest installed release plugin.
# release:preflight installs it once, so a permission rule for its path outlives
# plugin upgrades.
set -euo pipefail

newest="" script=""
for candidate in \
  "${CODEX_HOME:-$HOME/.codex}"/plugins/cache/release-tools/release/[0-9]*/bin/release-tag \
  "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/release-tools/release/[0-9]*/bin/release-tag; do
  [ -x "$candidate" ] || continue
  version="${candidate%/bin/release-tag}"
  version="${version##*/}"
  if [ -z "$newest" ] || [ "$(printf '%s\n' "$newest" "$version" | sort -V | tail -1)" != "$newest" ]; then
    newest="$version" script="$candidate"
  fi
done
if [ -z "$script" ]; then
  echo "ERROR: no installed release plugin has release-tag; install release@release-tools 0.21.0 or newer" >&2
  exit 1
fi
exec "$script" "$@"
