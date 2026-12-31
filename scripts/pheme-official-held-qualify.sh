#!/usr/bin/env bash
set -euo pipefail
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test "${GITHUB_REF:-}" = refs/heads/prepare/pheme-silent-updates-20261230
PKG=com.somniel.pheme.android
out="$RUNNER_TEMP/pheme-official-held"
test -s "$out/original.apk";test -s "$out/candidate.apk"
adb wait-for-device
echo "Exact test emulator API $(adb shell getprop ro.build.version.sdk | tr -d '\r')"
sha256sum "$out/original.apk" "$out/candidate.apk"
adb shell svc wifi disable
adb shell svc data disable
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 1
adb shell wm size 1280x800
adb shell wm density 160
cleanup(){ local rc=$?;if ((rc));then adb shell uiautomator dump /sdcard/pheme-held-failure.xml >/dev/null 2>&1 || true;adb shell cat /sdcard/pheme-held-failure.xml || true;adb logcat -d -s AndroidRuntime:E chromium:W | tail -n 80 || true;fi;return "$rc"; }
trap cleanup EXIT
ui(){
 local query="$1" attempts="${2:-12}" i
 for i in $(seq 1 "$attempts");do
  rm -f "$out/ui.xml"
  adb shell uiautomator dump /sdcard/pheme-held-ui.xml >/dev/null 2>&1 || true
  adb pull /sdcard/pheme-held-ui.xml "$out/ui.xml" >/dev/null 2>&1 || true
  if QUERY="$query" XML="$out/ui.xml" python3 - <<'PY'
import os,re,sys,xml.etree.ElementTree as E
q=os.environ['QUERY'].lower()
try:
 for n in E.parse(os.environ['XML']).iter('node'):
  label=' '.join((n.attrib.get('text',''),n.attrib.get('content-desc',''),n.attrib.get('resource-id',''))).lower()
  if q not in label:continue
  b=list(map(int,re.findall(r'\d+',n.attrib['bounds'])))
  if len(b)==4 and b[2]>b[0] and b[3]>b[1]:
   if q=='font-range' and n.attrib.get('class')!='android.widget.SeekBar': continue
   print(b[2]-5 if q=='font-range' else (b[0]+b[2])//2,(b[1]+b[3])//2);sys.exit(0)
except (OSError,E.ParseError):pass
sys.exit(1)
PY
  then return 0;fi
  sleep 1
 done
 echo "Missing UI label: $query" >&2;return 1
}
tap(){ local x y point;point=$(ui "$1") || return 1;read -r x y <<< "$point";test -n "$x" && test -n "$y";adb shell input tap "$x" "$y";sleep 1; }
open_settings(){ tap "Open settings";ui "Close settings" >/dev/null
 local x y attempt;read -r x y <<< "$(ui "Display settings")"
 for attempt in $(seq 1 16);do if ui "font-range" 1 >/dev/null;then return 0;fi
  adb shell input swipe "$x" "$((y+190))" "$x" "$((y-190))" 350;sleep .5
 done
 return 1
}
launch(){ adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null;sleep 5;ui "Open settings" >/dev/null; }
stop(){ adb shell am force-stop "$PKG";sleep 1; }
install_time(){ adb shell dumpsys package "$PKG" | grep -m1 "$1" | tr -d '\r'; }
close_settings(){ if ui "Close settings" 1 >/dev/null;then tap "Close settings";fi;ui "Open settings" >/dev/null; }
font_value(){ ui "125%" 5 >/dev/null; }
adb uninstall "$PKG" >/dev/null 2>&1 || true
adb install "$out/original.apk";launch
open_settings
# Exact range is identified by the real WebView resource ID and SeekBar class,
# not by screenshot or ambiguous paper-radio accessibility state.
tap "font-range"
if ! font_value;then
 # Android WebView input keyboard End selects the range's maximum if needed.
 adb shell input keyevent 123;sleep 1;font_value
fi
echo "Observed original .237 article text size 125% in visible app settings."
close_settings;stop;launch;open_settings;font_value;close_settings
first=$(install_time firstInstallTime)
test -n "$first";stop
adb install -r "$out/candidate.apk"
test "$first" = "$(install_time firstInstallTime)"
echo "Confirmed Android package update and unchanged firstInstallTime."
launch;open_settings;font_value;close_settings
stop;launch;open_settings;font_value;close_settings
echo "Confirmed exact visible 125% article text preference retained after APK update and restart."
echo "PASS exact official APK upgrade retains firstInstallTime and actual visible article text preference through restart; offline release app remains usable"
