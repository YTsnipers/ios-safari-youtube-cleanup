#!/bin/bash
# 交付手機腳本的唯一路徑：裝到手機 → 跑全套驗收 → 全過才複製到 ~/Downloads。
# 不要手動 cp 到 ~/Downloads：沒過驗收的版本交出去，就是「修一個壞一個」的來源。
# 用法：ship.sh userscripts/clean-youtube-vX.Y.user.js
set -e
F="$1"; [ -f "$F" ] || { echo "找不到 $F"; exit 2; }
D="$(cd "$(dirname "$0")" && pwd)"
# 版本號三處要一致：檔名、@version、VERSION 常數（曾經只改了其中一處）
FV=$(basename "$F" | sed -n 's/.*-v\([0-9.]*\)\.user\.js/\1/p')
HV=$(sed -n 's|^// @version *||p' "$F"); CV=$(sed -n "s/.*const VERSION = '\([^']*\)'.*/\1/p" "$F")
[ "$FV" = "$HV" ] && [ "$FV" = "$CV" ] || { echo "版本號不一致：檔名 ${FV}、@version ${HV}、VERSION ${CV}"; exit 2; }
# 驗收不准比上一版多固定 sleep（新驗收項一律用 until()）
node "$D/gate.mjs" lint || exit 2
# 新加的驗收項要先在上一版（git HEAD 裡最新的腳本）失敗：抓不到舊 bug 的驗收只會假過（規則 2）
NEW=$(node "$D/gate.mjs" new)
if [ -n "$NEW" ]; then
  OLDF=$(git -C "$D" ls-tree --full-name --name-only HEAD :/userscripts/ | grep "user.js$" | sort -V | tail -1)
  T=$(mktemp -d); git -C "$D" show "HEAD:$OLDF" > "$T/$(basename "$OLDF")"
  echo "新驗收項 $(echo "$NEW" | sed -n 2p)：先在上一版 $(basename "$OLDF") 跑，要失敗"
  "$D/install.sh" "$T/$(basename "$OLDF")"
  node "$D/accept.mjs" "$(echo "$NEW" | sed -n 1p)" | tee "$T/old.txt" || true
  node "$D/gate.mjs" old "$T/old.txt" "$(echo "$NEW" | sed -n 2p)" || exit 3
fi
"$D/install.sh" "$F"
if node "$D/accept.mjs"; then
  cp "$F" ~/Downloads/ && echo "已複製到 ~/Downloads/$(basename "$F")"
else
  echo "驗收沒過：不複製到 ~/Downloads"; exit 1
fi
