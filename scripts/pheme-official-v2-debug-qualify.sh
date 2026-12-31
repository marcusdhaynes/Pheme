#!/usr/bin/env bash
set -euo pipefail
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
PKG=com.somniel.pheme.android
fixture="$RUNNER_TEMP/pheme-v2-runtime-fixture"
apks="$RUNNER_TEMP/pheme-v2-runtime-apks"
test -s "$apks/legacy.apk";test -s "$apks/v2.apk"
node scripts/pheme-official-v2-debug-fixture.mjs serve "$fixture" > "$fixture/server.log" 2>&1 &
server_pid=$!
cleanup(){
 local rc=$?
 if [ "$rc" -ne 0 ];then
  echo "=== synthetic canonical and pin digests ==="
  ROOT="$fixture" node --input-type=module -e 'import fs from "node:fs";import {payload,sha256} from "./scripts/pheme-official-v2-debug-protocol.mjs";const p=process.env.ROOT;const x=JSON.parse(fs.readFileSync(p+"/releases.json"));console.log("first payload sha256="+sha256(payload(x.first.manifest))+" pin sha256="+sha256(Buffer.from(fs.readFileSync(p+"/pin.txt","utf8"),"base64")))' || true
  echo "=== synthetic fixture requests ==="; tail -n 40 "$fixture/requests.jsonl" || true
  adb shell uiautomator dump /sdcard/pheme-v2-failure.xml >/dev/null 2>&1 || true
  adb shell cat /sdcard/pheme-v2-failure.xml 2>/dev/null || true
  adb logcat -d -v brief -s PhemeFixture:I chromium:V AndroidRuntime:E System.err:W | tail -n 120 || true
  adb logcat -d -v brief -s PhemeFixture:I || true
  adb exec-out run-as "$PKG" cat shared_prefs/sur-v2.xml 2>/dev/null || true
 fi
 adb forward --remove tcp:18766 >/dev/null 2>&1 || true
 adb reverse --remove tcp:18765 >/dev/null 2>&1 || true
 kill "$server_pid" 2>/dev/null || true
 return "$rc"
}
trap cleanup EXIT
for i in $(seq 1 20);do test -f "$fixture/ready" && break;sleep 1;done
test -f "$fixture/ready"
adb wait-for-device
adb shell svc wifi disable
adb shell svc data disable
adb reverse tcp:18765 tcp:18765
adb shell settings put system accelerometer_rotation 0
adb shell settings put system user_rotation 1
adb shell wm size 1280x800
adb shell wm density 160
launch(){ adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null;sleep 3;adb shell pidof "$PKG"; }
stop(){ adb shell am force-stop "$PKG";sleep 1; }
ui(){
 local query="$1" check="${2:-any}" attempts="${3:-15}" i
 for i in $(seq 1 "$attempts");do
  rm -f "$fixture/ui.xml"
  adb shell uiautomator dump /sdcard/pheme-v2-ui.xml >/dev/null 2>&1 || true
  adb pull /sdcard/pheme-v2-ui.xml "$fixture/ui.xml" >/dev/null 2>&1 || true
  if QUERY="$query" CHECK="$check" XML="$fixture/ui.xml" python3 - <<'PY'
import re,sys,os,xml.etree.ElementTree as E
q=os.environ['QUERY'].lower(); c=os.environ['CHECK']
try:
 for n in E.parse(os.environ['XML']).iter('node'):
  label=' '.join((n.attrib.get('text',''),n.attrib.get('content-desc',''))).lower()
  if q not in label: continue
  if c!='any' and (n.attrib.get('checkable')!='true' or n.attrib.get('checked')!=c):continue
  b=list(map(int,re.findall(r'\d+',n.attrib['bounds'])))
  if len(b)==4 and b[2]>b[0] and b[3]>b[1]:print((b[0]+b[2])//2,(b[1]+b[3])//2);sys.exit(0)
except (OSError,E.ParseError):pass
sys.exit(1)
PY
  then return 0;fi
  sleep 1
 done
 echo "Missing UI label/checked state: $query / $check" >&2;return 1
}
tap(){ local x y;read -r x y <<< "$(ui "$1" "${2:-any}")";adb shell input tap "$x" "$y"; }
open_settings(){
 if ! ui "Close settings" any 1 >/dev/null;then tap "Open settings";fi
 ui "Close settings" >/dev/null
 local x y attempt
 read -r x y <<< "$(ui "Display settings")"
 for attempt in $(seq 1 16);do
   if ui "Parchment" any 1 >/dev/null;then return 0;fi
   adb shell input swipe "$x" "$((y+190))" "$x" "$((y-190))" 350;sleep 0.4
 done
 echo "Paper Type not reached while scrolling visible settings panel" >&2;return 1
}
paper(){
 local expected="$1" pid
 pid=$(adb shell pidof "$PKG" | tr -d '\r' | cut -d ' ' -f 1)
 adb forward tcp:18766 "localabstract:webview_devtools_remote_$pid" >/dev/null
 EXPECTED="$expected" node --input-type=module <<'JS'
import assert from 'node:assert/strict';
const expected=process.env.EXPECTED;
const pages=await (await fetch('http://127.0.0.1:18766/json')).json();
const target=pages.find(p=>p.url.startsWith('https://appassets.androidplatform.net/assets/index.html'));
assert(target,'isolated fixture WebView not found');
const ws=new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;setTimeout(()=>reject(Error('CDP open timeout')),5000).unref()});
const result=await new Promise((resolve,reject)=>{
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id===1)resolve(m)};
 ws.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression:"document.body.getAttribute('data-paper')",returnByValue:true}}));
 setTimeout(()=>reject(Error('CDP response timeout')),5000).unref();
});
ws.close();assert.equal(result.result.result.value,expected);
JS
 adb forward --remove tcp:18766 >/dev/null
}
pref(){
 local name="$1"
 adb exec-out run-as "$PKG" cat shared_prefs/sur-v2.xml > "$fixture/state.xml" 2>/dev/null || return 1
 python3 - "$fixture/state.xml" "$name" <<'PY'
import sys,xml.etree.ElementTree as E
try:
 n=next((x for x in E.parse(sys.argv[1]).getroot() if x.attrib.get('name')==sys.argv[2]),None)
 if n is None:print('');sys.exit(0)
 print(n.attrib.get('value',n.text or ''))
except (OSError,E.ParseError):sys.exit(1)
PY
}
wait_pref(){ local name="$1" expect="$2" i;for i in $(seq 1 45);do if [ "$(pref "$name" || true)" = "$expect" ];then return 0;fi;sleep 1;done;echo "Missing pref $name=$expect" >&2;return 1; }
wait_positive(){ local name="$1" v i;for i in $(seq 1 35);do v=$(pref "$name" || true);if [[ "$v" =~ ^[1-9][0-9]*$ ]];then return 0;fi;sleep 1;done;echo "No positive $name" >&2;return 1; }
release(){ python3 - "$fixture/releases.json" "$1" <<'PY'
import json,sys
print(json.load(open(sys.argv[1]))[sys.argv[2]]['manifest']['releaseId'])
PY
}
set_mode(){ printf '%s' "$1" > "$fixture/mode.new";mv "$fixture/mode.new" "$fixture/mode"; }
reset_clock(){
 # Simulate a later ordinary launch without editing content/health/floor,
 # ETag, quarantine or install identity. Runner-only synthetic app.
 stop
 adb exec-out run-as "$PKG" cat shared_prefs/sur-v2.xml > "$fixture/clock.xml"
 python3 - "$fixture/clock.xml" <<'PY'
import sys,xml.etree.ElementTree as E
p=sys.argv[1];tree=E.parse(p);root=tree.getroot()
for key in ('lastCheck','backoffUntil'):
 for n in list(root):
  if n.attrib.get('name')==key:root.remove(n)
 E.SubElement(root,'long',{'name':key,'value':'0'})
tree.write(p,encoding='utf-8',xml_declaration=True)
PY
 adb shell "run-as $PKG sh -c 'cat > shared_prefs/sur-v2.xml'" < "$fixture/clock.xml"
}
log_count(){ python3 - "$fixture/requests.jsonl" "$1" "$2" "$3" <<'PY'
import json,sys,pathlib
p=pathlib.Path(sys.argv[1])
rows=[json.loads(x) for x in p.read_text().splitlines()] if p.exists() else []
print(sum(x['mode']==sys.argv[2] and x['path'].startswith(sys.argv[3]) and (sys.argv[4]=='any' or str(x['status'])==sys.argv[4]) for x in rows))
PY
}
wait_count(){ local m="$1" p="$2" status="$3" expected="$4" i;for i in $(seq 1 35);do [ "$(log_count "$m" "$p" "$status")" -ge "$expected" ] && return 0;sleep 1;done;echo "Missing HTTP evidence $m $p $status" >&2;return 1; }
install_time(){ adb shell dumpsys package "$PKG" | grep -m1 "$1" | tr -d '\r'; }
# Exact real Android package/data path, disposable debug signer only.
adb uninstall "$PKG" >/dev/null 2>&1 || true
adb install "$apks/legacy.apk"
launch;open_settings;paper newsprint;tap "Parchment";sleep 1;paper parchment
stop;launch;open_settings;paper parchment
stop
legacy_time=$(install_time firstInstallTime)
! adb exec-out run-as "$PKG" cat shared_prefs/sur-v2.xml > /dev/null 2>&1
! adb exec-out run-as "$PKG" cat shared_prefs/sur.xml > /dev/null 2>&1
test "$(log_count first /sur-v2/ any)" -eq 0
adb install -r "$apks/v2.apk"
test "$(install_time firstInstallTime)" = "$legacy_time"
native_update_time=$(install_time lastUpdateTime)
test -n "$native_update_time"
one=$(release first);two=$(release delta)
launch
wait_pref provisional "$one"
test "$(pref current)" = factory
wait_count first /sur-v2/stable.json 200 1
test "$(log_count first /sur-v2/objects/ 200)" -eq 12
stop;launch
wait_pref current "$one";wait_pref provisional ""
ui "PHEME SUR fixture ONE" >/dev/null;open_settings;paper parchment
! adb exec-out run-as "$PKG" cat shared_prefs/sur.xml > /dev/null 2>&1
echo "PASS real same-package APK upgrade, original factory app data and real paper preference preserved; first signed v2 content activated by normal launch/health."
stop;launch;sleep 2
wait_pref current "$one"
test "$(log_count first /sur-v2/stable.json any)" -eq 1
test "$(log_count first /sur-v2/objects/ any)" -eq 12
echo "PASS immediate normal relaunch inside 60-second throttle makes zero additional updater requests."
# New signed interface changes only index.html; existing object cache reused.
set_mode delta;reset_clock;launch
wait_pref provisional "$two"
test "$(pref current)" = "$one"
test "$(log_count delta /sur-v2/objects/ 200)" -eq 1
stop;launch;wait_pref current "$two";wait_pref provisional ""
ui "PHEME SUR fixture TWO" >/dev/null;open_settings;paper parchment
reset_clock;launch;wait_count delta /sur-v2/stable.json 304 1
test "$(log_count delta /sur-v2/objects/ 200)" -eq 1
echo "PASS real native one-object delta and 304 with no extra blob, normal boot/health activation."
# Wrong signature must never request object bytes or activate a slot.
set_mode wrong;reset_clock;launch;wait_count wrong /sur-v2/stable.json 200 1
wait_positive failures;test "$(pref current)" = "$two";test -z "$(pref provisional)"
test "$(log_count wrong /sur-v2/objects/ any)" -eq 0
# Replay older genuinely signed manifest must not roll back floor or request bytes.
set_mode rollback;reset_clock;launch;wait_count rollback /sur-v2/stable.json 200 1
wait_positive lastCheck
test "$(pref current)" = "$two";test "$(pref buildNumber)" = 1000001;test -z "$(pref provisional)"
test "$(log_count rollback /sur-v2/objects/ any)" -eq 0
# Valid signed new manifest with altered object bytes must never activate.
set_mode corrupt;reset_clock;launch;wait_count corrupt /sur-v2/objects/ 200 1
sleep 2
test "$(pref current)" = "$two";test "$(pref buildNumber)" = 1000001;test -z "$(pref provisional)"
ui "PHEME SUR fixture TWO" >/dev/null;open_settings;paper parchment
test "$(install_time firstInstallTime)" = "$legacy_time";test "$(install_time lastUpdateTime)" = "$native_update_time"
! adb exec-out run-as "$PKG" cat shared_prefs/sur.xml > /dev/null 2>&1
test "$(log_count first /news/stories.json any)" -eq 0
test "$(log_count first /sur/stable.json any)" -eq 0
echo "PASS bad signature, signed rollback and corrupt object rejected; native APK install/update timestamps unchanged throughout signed-content updates; no legacy updater initialized, original paper preference retained; existing bundled runtime news not proxied."
