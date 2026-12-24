#!/usr/bin/env bash
set -euo pipefail
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test "${GITHUB_REF:-}" = refs/heads/verify/pheme-official-v2-debug-runtime
base="$RUNNER_TEMP/pheme-v2-runtime-source"
fixture="$RUNNER_TEMP/pheme-v2-runtime-fixture"
out="$RUNNER_TEMP/pheme-v2-runtime-apks"
test ! -e "$base";test ! -e "$fixture";test ! -e "$out"
mkdir -p "$base" "$out"
git archive HEAD | tar -xf - -C "$base"
# Only disposable debug copy: loopback transport, cleartext and read-only CDP
# verification. No permanent signer or release credentials in any step.
python3 - "$base" <<'PY'
import pathlib,sys
root=pathlib.Path(sys.argv[1]);base=root/'android-preview/app/src/main'
channel=base/'java/com/somniel/pheme/preview/SurChannel.java'
s=channel.read_text();a='https://marcusdhaynes.github.io/Pheme/sur-v2/stable.json';b='http://127.0.0.1:18765/sur-v2/stable.json'
assert s.count(a)==2;channel.write_text(s.replace(a,b))
activity=base/'java/com/somniel/pheme/preview/MainActivity.java'
s=activity.read_text();a='content=new WebView(this);';assert s.count(a)==1;activity.write_text(s.replace(a,a+' WebView.setWebContentsDebuggingEnabled(true);'))
manifest=base/'AndroidManifest.xml';s=manifest.read_text();a='android:usesCleartextTraffic="false"';assert s.count(a)==1;manifest.write_text(s.replace(a,'android:usesCleartextTraffic="true"'))
PY
assets="$base/android-preview/app/src/main/assets"
mkdir -p "$assets"
cp "$base"/{index.html,styles.css,app.js,news-engine.js,icon.svg,manifest.webmanifest,sw.js} "$assets/"
cp -r "$base"/{news,data,updates} "$assets/"
node scripts/pheme-official-v2-debug-fixture.mjs prepare "$fixture" "$assets"
pin=$(cat "$fixture/pin.txt")
test -n "$pin"
gradle -p "$base/android-preview" :app:assembleDebug --no-daemon -PsomnielCandidateId=com.somniel.pheme.android -PsomnielCandidateVersion=100 -PsurV2Enabled=false
cp "$base/android-preview/app/build/outputs/apk/debug/app-debug.apk" "$out/legacy.apk"
gradle -p "$base/android-preview" :app:assembleDebug --no-daemon -PsomnielCandidateId=com.somniel.pheme.android -PsomnielCandidateVersion=101 -PsurV2Enabled=true "-PsurV2PublicKeyB64=$pin"
cp "$base/android-preview/app/build/outputs/apk/debug/app-debug.apk" "$out/v2.apk"
sdk="${ANDROID_SDK_ROOT:-${ANDROID_HOME:?}}";tools="$sdk/build-tools/35.0.0"
for name in legacy v2;do
 apk="$out/$name.apk"
 "$tools/apksigner" verify --verbose --print-certs "$apk" > "$out/$name.cert"
 "$tools/aapt" dump badging "$apk" > "$out/$name.badging"
 grep "^package: name='com.somniel.pheme.android'" "$out/$name.badging"
 grep -q 'application-debuggable' "$out/$name.badging"
 grep -q 'Verified using v2 scheme.*: true' "$out/$name.cert"
 unzip -l "$apk" | grep 'assets/index.html'
 sha256sum "$apk"
done
grep -q "versionCode='100'" "$out/legacy.badging"
grep -q "versionCode='101'" "$out/v2.badging"
test "$(grep -m1 'certificate SHA-256 digest:' "$out/legacy.cert")" = "$(grep -m1 'certificate SHA-256 digest:' "$out/v2.cert")"
echo "PASS actual official Android source built twice with same disposable debug signer; never official signed."
git diff --exit-code -- android-preview/app
