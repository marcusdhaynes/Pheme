#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
node --version
node --test sur/tests/sur.test.mjs
rm -rf sur/dist/bundle && mkdir -p sur/dist/bundle
node sur/tools/build-bundle.mjs --src . --out sur/dist/bundle --version 1.0.0 --build "${GITHUB_RUN_NUMBER:-1}" --created "$(date -u +%FT%TZ)" --blob-base https://marcusdhaynes.github.io/Pheme/sur/objects/
test -z "$(find sur/dist/bundle -name stories.json)"
# --- Artifact verification: manifest files, objects hash-checked, no news. ---
python3 sur/tools/verify-artifact.py bundle sur/dist/bundle
tar -czf sur/dist/sur-bundle.tar.gz -C sur/dist/bundle .
echo "== sur/dist/sur-bundle.tar.gz contents =="
# Capture first: 'tar | grep -q' under pipefail dies of SIGPIPE (141).
LISTING=$(tar -tzf sur/dist/sur-bundle.tar.gz)
printf '%s\n' "$LISTING" | sort
test -z "$(grep -E 'stories\.json$|(^|/)sw\.js$' <<<"$LISTING" || true)"
grep -qE '^\./bundled-release\.json$' <<<"$LISTING"
grep -qE '^\./stable(\.unsigned)?\.json$' <<<"$LISTING"
grep -qE '^\./objects/[0-9a-f]{64}$' <<<"$LISTING"
ls -l sur/dist/sur-bundle.tar.gz && cat sur/dist/bundle/bundled-release.json
