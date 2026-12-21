#!/usr/bin/env bash
set -uo pipefail
exec > >(tee /tmp/sur-android.log) 2>&1
trap 'c=$?; if [ $c -ne 0 ]; then m=$(grep -A6 -m1 "What went wrong" /tmp/sur-android.log; grep -m12 -E "error:|Could not|FAILED|Caused by" /tmp/sur-android.log); m=${m//"%"/%25}; m=${m//$'\n'/%0A}; echo "::error::$m"; fi' EXIT
set -e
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
RID=$(python3 -c "import json;print(json.load(open('sur/dist/bundle/bundled-release.json'))['releaseId'])")
BLD=$(python3 -c "import json;print(json.load(open('sur/dist/bundle/bundled-release.json'))['buildNumber'])")
gradle -p sur/android assembleRelease --no-daemon -PsurVersionCode="${GITHUB_RUN_NUMBER:-1}" -PbundledReleaseId="$RID" -PbundledBuild="$BLD"
ls -l sur/android/app/build/outputs/apk/release/
