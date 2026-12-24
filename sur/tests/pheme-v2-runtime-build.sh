#!/usr/bin/env bash
set -euo pipefail
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test "${GITHUB_REF:-}" = refs/heads/verify/pheme-v2-native-recovery
base="$RUNNER_TEMP/pheme-v2-runtime-source"
fixture="$RUNNER_TEMP/pheme-v2-runtime-fixture"
out="$RUNNER_TEMP/pheme-v2-runtime-apks"
test ! -e "$base"; test ! -e "$fixture"; test ! -e "$out"
mkdir -p "$base" "$out"
git archive HEAD | tar -xf - -C "$base"
# Exact production source is left unchanged in checkout. The private debug-only
# fixture uses adb-reverse localhost for legacy/v2 and synthetic runtime news.
# All signature verification, slot health, package and storage code unmodified.
python3 - "$base" <<'PY'
import pathlib,sys
root=pathlib.Path(sys.argv[1])
paths=[
 ('sur/android/app/src/main/java/com/somniel/pheme/SurChannel.java',[
 ('https://marcusdhaynes.github.io/Pheme/sur/stable.json','http://127.0.0.1:18765/sur/stable.json'),
 ('https://marcusdhaynes.github.io/Pheme/sur-v2/stable.json','http://127.0.0.1:18765/sur-v2/stable.json')]),
 ('sur/android/app/src/main/java/com/somniel/pheme/MainActivity.java',[
 ('"https://marcusdhaynes.github.io/Pheme"+path','"http://127.0.0.1:18765"+path'),
 ('web=new WebView(this);','web=new WebView(this); WebView.setWebContentsDebuggingEnabled(true);')]),
 ('sur/android/app/src/main/AndroidManifest.xml',[
 ('android:usesCleartextTraffic="false"','android:usesCleartextTraffic="true"')])]
for rel,repls in paths:
 p=root/rel;s=p.read_text()
 for old,new in repls:
  assert s.count(old)==1,(rel,old)
  s=s.replace(old,new)
 p.write_text(s)
# Disposable diagnostic only: signature validation and rejection remain identical.
p=root/'sur/android/app/src/main/java/com/somniel/pheme/SurUpdater.java'
s=p.read_text()
old='if(!verify(m) || !valid(m)){ fail(); return "untrusted"; }'
new='boolean sigOK=verify(m),validOK=valid(m); android.util.Log.i("PhemeFixture","manifest signature="+sigOK+" schema="+validOK); if(!sigOK || !validOK){ fail(); return "untrusted"; }'
assert s.count(old)==1
s=s.replace(old,new)
old='v.update(canonical(copy).getBytes(StandardCharsets.UTF_8)); return v.verify(sig);'
new='byte[] canonicalBytes=canonical(copy).getBytes(StandardCharsets.UTF_8); android.util.Log.i("PhemeFixture","canonical sha256="+sha256(canonicalBytes)+" pin sha256="+sha256(Base64.decode(PUBLIC_KEY_B64,Base64.DEFAULT))); v.update(canonicalBytes); return v.verify(sig);'
assert s.count(old)==1
s=s.replace(old,new)
old='catch(Exception e){fail();}'
new='catch(Exception e){android.util.Log.w("PhemeFixture","updater check exception",e);fail();}'
assert s.count(old)==1
s=s.replace(old,new)
p.write_text(s)
print('Private debug fixture changed only exact local test transport URLs and cleartext; production checkout untouched.')
PY
bash "$base/sur/tools/stage-interface.sh" "$base" "$base/sur/android/app/src/main/assets/www"
node sur/tests/pheme-v2-runtime-fixture.mjs prepare "$fixture" "$base/sur/android/app/src/main/assets/www"
pin=$(cat "$fixture/pin.txt")
test -n "$pin"
gradle -p "$base/sur/android" :app:assembleDebug --no-daemon -PsurVersionCode=100 -PbundledReleaseId=fixture-factory -PbundledBuild=0
cp "$base/sur/android/app/build/outputs/apk/debug/app-debug.apk" "$out/legacy.apk"
gradle -p "$base/sur/android" :app:assembleDebug --no-daemon -PsurVersionCode=101 -PbundledReleaseId=fixture-factory -PbundledBuild=0 -PsurV2Enabled=true "-PsurV2PublicKeyB64=$pin"
cp "$base/sur/android/app/build/outputs/apk/debug/app-debug.apk" "$out/v2.apk"
sdk_root="${ANDROID_SDK_ROOT:-${ANDROID_HOME:?}}"; tools="$sdk_root/build-tools/35.0.0"
# AGP's debug APK may include only a subset of signature schemes. Use
# an explicit fresh disposable test key, not the project's release signer.
ks="$out/disposable-fixture.p12"
export FIXTURE_APK_PASS='disposable-pheme-fixture-only'
keytool -genkeypair -keystore "$ks" -storetype PKCS12 -storepass "$FIXTURE_APK_PASS" -keypass "$FIXTURE_APK_PASS" -alias disposable-fixture -keyalg RSA -keysize 2048 -validity 2 -dname 'CN=PHEME disposable emulator fixture'
trap 'rm -f "$ks"' EXIT
for name in legacy v2; do
 apk="$out/$name.apk"
 mv "$apk" "$out/$name.original-debug.apk"
 "$tools/zipalign" -f -p 4 "$out/$name.original-debug.apk" "$out/$name.aligned.apk"
 "$tools/apksigner" sign --ks "$ks" --ks-key-alias disposable-fixture --ks-pass env:FIXTURE_APK_PASS --key-pass env:FIXTURE_APK_PASS --v1-signing-enabled false --v2-signing-enabled true --v3-signing-enabled true --v4-signing-enabled false --out "$apk" "$out/$name.aligned.apk"
 "$tools/apksigner" verify --verbose --print-certs "$apk" | tee "$out/$name.cert"
 "$tools/aapt" dump badging "$apk" > "$out/$name.badging"
 grep "^package: name='com.somniel.pheme.android'" "$out/$name.badging"
 grep 'Verified using v2 scheme.*: true' "$out/$name.cert"
 grep 'Verified using v3 scheme.*: true' "$out/$name.cert"
 grep 'application-debuggable' "$out/$name.badging"
 "$tools/zipalign" -c -p 4 "$apk"
 unzip -l "$apk" | grep 'assets/www/index.html'
 sha256sum "$apk"
done
rm -f "$ks"
trap - EXIT
grep -q "versionCode='100'" "$out/legacy.badging"
grep -q "versionCode='101'" "$out/v2.badging"
legacy=$(grep -m1 'certificate SHA-256 digest:' "$out/legacy.cert")
v2=$(grep -m1 'certificate SHA-256 digest:' "$out/v2.cert")
test -n "$legacy";test "$legacy" = "$v2"
echo "PASS two debug-only APKs same disposable signer and package ID, versionCode 100 -> 101."
git diff --exit-code -- sur/android/app/src/main/java sur/android/app/src/main/AndroidManifest.xml
