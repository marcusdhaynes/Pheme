#!/usr/bin/env bash
set -euo pipefail
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test "${GITHUB_REF:-}" = refs/heads/verify/pheme-official-native-held
PKG=com.somniel.pheme.android
out="$RUNNER_TEMP/pheme-official-held"
test -s "$out/original.apk";test -s "$out/candidate.apk"
adb wait-for-device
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
  label=' '.join((n.attrib.get('text',''),n.attrib.get('content-desc',''))).lower()
  if q not in label:continue
  b=list(map(int,re.findall(r'\d+',n.attrib['bounds'])))
  if len(b)==4 and b[2]>b[0] and b[3]>b[1]:print((b[0]+b[2])//2,(b[1]+b[3])//2);sys.exit(0)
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
 for attempt in $(seq 1 16);do if ui "Parchment" 1 >/dev/null;then return 0;fi
  adb shell input swipe "$x" "$((y+190))" "$x" "$((y-190))" 350;sleep .5
 done
 return 1
}
launch(){ adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null;sleep 5;ui "Open settings" >/dev/null; }
stop(){ adb shell am force-stop "$PKG";sleep 1; }
install_time(){ adb shell dumpsys package "$PKG" | grep -m1 "$1" | tr -d '\r'; }
shot(){ sleep 2;adb exec-out screencap -p > "$out/$1.png";test -s "$out/$1.png"; }
adb uninstall "$PKG" >/dev/null 2>&1 || true
adb install "$out/original.apk";launch;shot before
open_settings;tap "Parchment";if ui "Close settings" 1 >/dev/null;then tap "Close settings";fi;ui "Open settings" >/dev/null;shot parchment
stop;launch;shot persisted
first=$(install_time firstInstallTime)
test -n "$first";stop
adb install -r "$out/candidate.apk"
test "$first" = "$(install_time firstInstallTime)"
launch;shot upgraded
stop;launch;shot reopened
# Prove actual old/new screenshots retain the paper selection despite a normal
# release app having no debugging bridge and no run-as access.
OUT="$out" python3 - <<'PY'
from PIL import Image
import os,statistics
d=os.environ['OUT']
ims={n:Image.open(d+'/'+n+'.png').convert('RGB') for n in ['before','parchment','persisted','upgraded','reopened']}
assert all(i.size==(1280,800) for i in ims.values())
# Newspaper left and right edge strips avoid headlines and dynamic story body.
pts=[(x,y) for x in list(range(32,47))+list(range(1233,1248)) for y in range(240,680,4)]
def distance(a,b):
 return statistics.mean(sum(abs(i-j) for i,j in zip(ims[a].getpixel(p),ims[b].getpixel(p))) for p in pts)
delta=distance('before','parchment')
print('paper selection pixel difference',delta)
assert delta>3,'paper setting click did not visibly alter newspaper'
for n in ['persisted','upgraded','reopened']:
 same=distance('parchment',n);different=distance('before',n)
 print(n,'distance to parchment',same,'distance to baseline',different)
 assert same<delta*.5 and same<different,'actual saved paper appearance not retained'
PY
echo "PASS exact official APK upgrade retains firstInstallTime and actual paper appearance through restart; offline release app remains usable"
