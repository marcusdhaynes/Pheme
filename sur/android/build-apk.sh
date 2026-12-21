#!/usr/bin/env bash
set -uo pipefail
exec > >(tee /tmp/sur-android.log) 2>&1
set -ex
on_exit(){ c=$?; sleep 1; if [ $c -ne 0 ]; then python3 -c "import pathlib; t=pathlib.Path('/tmp/sur-android.log').read_text(errors='ignore'); i=t.find('* What went wrong:'); seg=t[i:i+1800] if i>=0 else t[-1800:]; print('::error::'+seg.replace('%','%25').replace(chr(13),'').replace(chr(10),'%0A'))"; fi; }
trap on_exit EXIT
cd "$(dirname "$0")/../.."
[ -n "${JAVA_HOME_17_X64:-}" ] && export JAVA_HOME="$JAVA_HOME_17_X64" && export PATH="$JAVA_HOME/bin:$PATH"
java -version
mkdir -p sur/dist/bundle && tar -xzf sur/dist/sur-bundle.tar.gz -C sur/dist/bundle
bash sur/tools/stage-interface.sh . sur/android/app/src/main/assets/www
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}" ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"
if [ ! -d "$ANDROID_HOME/platforms/android-35" ]; then
  yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses >/dev/null || true
  "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" "platform-tools" "platforms;android-35" "build-tools;35.0.0"
fi
if [ ! -x /tmp/gradle-8.9/bin/gradle ]; then
  curl -fsSL -o /tmp/gradle.zip https://services.gradle.org/distributions/gradle-8.9-bin.zip
  unzip -q /tmp/gradle.zip -d /tmp
fi
export PATH="/tmp/gradle-8.9/bin:$PATH"
gradle --version | head -8
ls "$ANDROID_HOME/platforms" || true
printf "sdk.dir=%s\n" "$ANDROID_HOME" > sur/android/local.properties
RID=$(python3 -c "import json;print(json.load(open('sur/dist/bundle/bundled-release.json'))['releaseId'])")
BLD=$(python3 -c "import json;print(json.load(open('sur/dist/bundle/bundled-release.json'))['buildNumber'])")
gradle -p sur/android assembleRelease --no-daemon -PsurVersionCode="${GITHUB_RUN_NUMBER:-1}" -PbundledReleaseId="$RID" -PbundledBuild="$BLD" > /tmp/gradle.log 2>&1 || { cat /tmp/gradle.log; python3 -c "import pathlib; t=pathlib.Path('/tmp/gradle.log').read_text(errors='ignore'); i=t.find('* What went wrong:'); seg=t[i:i+1800] if i>=0 else t[-1800:]; print('::error::'+seg.replace('%','%25').replace(chr(13),'').replace(chr(10),'%0A'))"; exit 1; }
cat /tmp/gradle.log
ls -l sur/android/app/build/outputs/apk/release/
# --- Artifact verification: green CI must mean the app is IN the APK. ---
APK=$(ls sur/android/app/build/outputs/apk/release/*.apk | head -1)
test -n "$APK"
python3 sur/tools/verify-artifact.py zip "$APK" \
  --require '^AndroidManifest\.xml$' \
  --require '^classes[0-9]*\.dex$' \
  --require '^assets/www/index\.html$' \
  --require '^assets/www/app\.js$' \
  --require '^assets/www/styles\.css$' \
  --require '^assets/www/news-engine\.js$' \
  --require '^assets/www/data/[^/]+\.json$' \
  --require '^assets/www/updates/updates\.js$' \
  --forbid 'stories\.json$' \
  --forbid '^assets/www/sw\.js$' \
  --forbid '^assets/www/news/'
# Identity: the APK must upgrade the existing install, so read it out of the
# built APK with aapt when the SDK provides one; only fall back to asserting
# the gradle config that produced it.
AAPT=$(ls "$ANDROID_HOME"/build-tools/*/aapt 2>/dev/null | sort | tail -1 || true)
if [ -n "$AAPT" ] && [ -x "$AAPT" ]; then
  BADGING=$("$AAPT" dump badging "$APK")
  sed -n '1,6p' <<<"$BADGING"
  grep -q "^package: name='com.somniel.pheme.android'" <<<"$BADGING" \
    || { echo "VERIFY FAILED: APK package is not com.somniel.pheme.android"; exit 1; }
else
  echo "aapt not found under $ANDROID_HOME/build-tools; asserting gradle config instead"
  grep -q "applicationId 'com.somniel.pheme.android'" sur/android/app/build.gradle \
    || { echo "VERIFY FAILED: applicationId is not com.somniel.pheme.android"; exit 1; }
fi
ls -l "$APK"
echo "VERIFY OK: $APK identity com.somniel.pheme.android"
# --- Signed container: existing permanent keystore, only if CI secrets mapped in workflow env ---
if [ -n "${KEYSTORE_PASSWORD:-}" ] && [ -n "${KEY_ALIAS:-}" ] && [ -f .github/signing/pheme-release.p12.enc.b64 ]; then
  TOOLS=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -1)
  base64 --decode ".github/signing/pheme-release.p12.enc.b64" | openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:KEYSTORE_PASSWORD > "$RUNNER_TEMP/release.p12"
  "$TOOLS/zipalign" -f -p 4 "$APK" "$RUNNER_TEMP/aligned.apk"
  OUT="sur/android/app/build/outputs/apk/release/Pheme-SUR-signed.apk"
  "$TOOLS/apksigner" sign --ks "$RUNNER_TEMP/release.p12" --ks-key-alias "$KEY_ALIAS" --ks-pass env:KEYSTORE_PASSWORD --key-pass env:KEY_PASSWORD --out "$OUT" "$RUNNER_TEMP/aligned.apk"
  "$TOOLS/apksigner" verify --verbose --print-certs "$OUT" | tee "$RUNNER_TEMP/certs.txt"
  [ -z "${CERT_SHA256:-}" ] || grep -qi "certificate SHA-256 digest: $CERT_SHA256" "$RUNNER_TEMP/certs.txt"
  sha256sum "$OUT"; ls -l "$OUT"; echo "SIGNED OK: $OUT"
else
  echo "UNSIGNED: signing secrets not mapped in workflow env (browser workflow edit needed)"
fi
