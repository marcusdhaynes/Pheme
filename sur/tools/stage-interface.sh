#!/usr/bin/env bash
# usage: stage-interface.sh <repo-root> <dest>  (never news/stories.json, never sw.js)
set -euo pipefail; SRC="$1"; DST="$2"; mkdir -p "$DST/data" "$DST/updates"
for f in index.html styles.css app.js news-engine.js icon.svg manifest.webmanifest; do cp "$SRC/$f" "$DST/$f"; done
cp "$SRC"/data/*.json "$DST/data/"; cp "$SRC/updates/updates.js" "$SRC/updates/updates.css" "$DST/updates/"
test ! -e "$DST/news/stories.json"; test ! -e "$DST/sw.js"
