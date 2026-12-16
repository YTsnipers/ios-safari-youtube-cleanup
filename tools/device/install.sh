#!/bin/bash
# 用法：install.sh <userscript file>  — 遠端安裝到手機 Userscripts，再重新整理 YouTube 分頁
F="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
cd "$(dirname "$0")"
# Userscripts 後台頁的代號 Safari 每次重開都會換，按名字找（後台頁閒置會關，重新整理 YouTube 分頁叫醒它）
P=$US_ID
for i in 1 2 3 4 5 6 7 8 9 10; do
  [ -n "$P" ] && curl -s localhost:9222/json | grep -q "$P" && break
  [ $((i % 4)) = 1 ] && node ev.mjs "location.reload(),1" watch >/dev/null
  sleep 1.5
  for id in $(curl -s localhost:9222/json | grep -o 'safari-web-extension://[A-F0-9-]*' | sort -u | sed 's|.*//||'); do
    [ "$(node ev.mjs 'browser.runtime.getManifest().name' "$id" 2>/dev/null)" = Userscripts ] && { P=$id; break; }
  done
done
[ -z "$P" ] && { echo "找不到 Userscripts 後台頁"; exit 1; }
E=$(node -e 'const c=require("fs").readFileSync(process.argv[1],"utf8");process.stdout.write("window.__c="+JSON.stringify(c)+"; browser.runtime.sendNativeMessage(\"app\",{name:\"POPUP_INSTALL_SCRIPT\",content:__c}).then(r=>window.__is=r,e=>window.__is={err:String(e)}), \"ok\"")' "$F")
node ev.mjs "$E" $P >/dev/null; sleep 2
node ev.mjs 'JSON.stringify({v:window.__is&&window.__is.content&&window.__is.content.match(/@version\s+(\S+)/)[1], err:window.__is&&window.__is.err})' $P
node ev.mjs 'sessionStorage.removeItem("cyt-log"); setTimeout(() => location.reload(), 100), "reload"' watch >/dev/null
sleep 8
node ev.mjs 'JSON.stringify({ver:window.__cytBg, p:document.querySelector("#movie_player video").paused, m:document.querySelector("#movie_player video").muted})' watch
