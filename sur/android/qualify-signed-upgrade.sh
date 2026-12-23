#!/usr/bin/env bash
set -euo pipefail
PKG=com.somniel.pheme.android
APK=sur/dist/android/Pheme-sur-v0.1.0-android.apk
OLD=/tmp/pheme-previous.apk
test -s "$APK"; test -s "$OLD"
# On failure, record the emulator's synthetic UI tree and relevant WebView errors.
diag(){ local code=$?; if [ "$code" -ne 0 ]; then
 adb shell uiautomator dump /sdcard/sur-failure.xml >/dev/null 2>&1 || true
 adb shell cat /sdcard/sur-failure.xml 2>/dev/null || true
 adb logcat -d -v brief -s chromium:V AndroidRuntime:E System.err:W | tail -n 160 || true
 fi; return "$code"; }
trap diag EXIT
adb wait-for-device
adb shell svc wifi disable
adb shell svc data disable
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 1
adb shell wm size 1280x800
adb shell wm density 160
launch(){ adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null; sleep 3; adb shell pidof "$PKG"; }
ui(){
 local query="$1" check="${2:-any}" i attempts="${3:-15}"
 for i in $(seq 1 "$attempts"); do
  rm -f /tmp/pheme-ui.xml
  adb shell uiautomator dump /sdcard/pheme-ui.xml >/dev/null 2>&1 || true
  adb pull /sdcard/pheme-ui.xml /tmp/pheme-ui.xml >/dev/null 2>&1 || true
  if QUERY="$query" CHECK="$check" python3 - <<'PY'
import re,sys,os,xml.etree.ElementTree as E
q=os.environ['QUERY'].lower(); c=os.environ['CHECK']
try:
 for n in E.parse('/tmp/pheme-ui.xml').iter('node'):
  label=' '.join((n.attrib.get('text',''),n.attrib.get('content-desc',''))).lower()
  if q not in label: continue
  if c != 'any' and (n.attrib.get('checkable')!='true' or n.attrib.get('checked')!=c): continue
  b=list(map(int,re.findall(r'\d+',n.attrib['bounds'])))
  if len(b)==4 and b[2]>b[0] and b[3]>b[1]:
   print((b[0]+b[2])//2,(b[1]+b[3])//2);sys.exit(0)
except (OSError,E.ParseError): pass
sys.exit(1)
PY
  then return 0; fi
  sleep 1
 done
 echo "Missing UI label/checked state: $query / $check" >&2; return 1
}
tap(){ local x y; read -r x y <<< "$(ui "$1" "${2:-any}")"; adb shell input tap "$x" "$y"; }
open_settings(){ 
 # Exact failure hierarchy confirmed panel was open, but Paper Type was
 # below the long country/section choices (all its bounds were zero).
 if ! ui "Close settings" any 1 >/dev/null; then tap "Open settings"; fi
 ui "Close settings" >/dev/null
 local x y attempt
 read -r x y <<< "$(ui "Display settings")"
 for attempt in $(seq 1 16); do
   if ui "Parchment" any 1 >/dev/null; then return 0; fi
   adb shell input swipe "$x" "$((y+190))" "$x" "$((y-190))" 350
   sleep 0.4
 done
 echo "Paper Type not reached while scrolling visible settings panel" >&2; return 1
}

adb uninstall "$PKG" >/dev/null 2>&1 || true
adb install "$APK"
launch
open_settings
adb uninstall "$PKG"
adb install "$OLD"
launch
open_settings
ui "Parchment" false >/dev/null
tap "Parchment" false
ui "Parchment" true >/dev/null
adb shell am force-stop "$PKG"
launch
open_settings
ui "Parchment" true >/dev/null
old_install=$(adb shell dumpsys package "$PKG" | grep -m1 firstInstallTime | tr -d '\r')
adb install -r "$APK"
new_install=$(adb shell dumpsys package "$PKG" | grep -m1 firstInstallTime | tr -d '\r')
test -n "$old_install"; test "$new_install" = "$old_install"
launch
open_settings
ui "Parchment" true >/dev/null
echo "PASS: offline fresh Pheme launch, exact signed legacy upgrade, persistent selected paper stock, unchanged install timestamp."
# No account data, live news, or native content update activation claimed here.
