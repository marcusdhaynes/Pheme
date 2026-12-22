#!/usr/bin/env bash
# usage: stage-interface.sh <repo-root> <dest>  (never news/stories.json, never sw.js)
# SUR-REPUBLISH-FIX: required sources fail with a root listing; optional
# allowlist files (icon/manifest/updates.css) skip with a warning.
set -euo pipefail; SRC="$1"; DST="$2"; mkdir -p "$DST/data" "$DST/updates"
for f in index.html styles.css app.js news-engine.js; do
  test -s "$SRC/$f" || { echo "::error::stage source $SRC/$f missing; root contents:"; ls -la "$SRC"; exit 1; }
  cp "$SRC/$f" "$DST/$f"
done
for f in icon.svg manifest.webmanifest; do
  if [ -f "$SRC/$f" ]; then cp "$SRC/$f" "$DST/$f"; else echo "WARNING: optional stage file $SRC/$f absent, skipping"; fi
done
ls "$SRC"/data/*.json >/dev/null || { echo "::error::no $SRC/data/*.json; root contents:"; ls -la "$SRC"; exit 1; }
cp "$SRC"/data/*.json "$DST/data/"
test -s "$SRC/updates/updates.js" || { echo "::error::stage source $SRC/updates/updates.js missing"; ls -la "$SRC/updates" || true; exit 1; }
cp "$SRC/updates/updates.js" "$DST/updates/"
if [ -f "$SRC/updates/updates.css" ]; then cp "$SRC/updates/updates.css" "$DST/updates/"; else echo "WARNING: optional updates.css absent, skipping"; fi
test ! -e "$DST/news/stories.json"; test ! -e "$DST/sw.js"
test -s "$DST/index.html"; test -s "$DST/app.js"
