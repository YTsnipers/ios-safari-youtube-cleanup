結論：需處理（needs-attention）
摘要：這份 v3.0 變更不可直接合併：拆檔重寫 gesture() 時漏回 v2.17 的 <video> 手勢解鎖導致退回路徑在重新整理後會被 iOS 暫停，新增的 byTap() 1 秒視窗未在離焦／開播時清除會讓點擊後立刻鎖屏中斷播放，另有前景耳機續播失效與 kicks 跨曲殘留兩個缺陷。

1. [HIGH] gesture() 漏掉對 <video> 呼叫 origPlay，重新整理後退回 <video> 出聲會被 iOS 暫停
   位置：userscripts/cyt-audio-v3.0.user.js:208-215　信心：0.95
   在 v2.17（commit 7149a4d，clean-youtube-v2.17.user.js 第 330 行）已修正的「首次點擊時順便在手勢內對 <video> 呼叫 origPlay.call(v)」在 v3.0 改寫 gesture() 時被漏掉。
   
   重新整理 /watch 後，<video> 以靜音自動播放啟動，從未在使用者手勢內執行過 play() 或原生 muted setter。使用者第一次點擊畫面開聲（例如 v3.0 新增 touchend 所針對的「點影片叫出控制列」，或點頁面空白處）時：
   1. cyt-play 的 firstTap() 呼叫 mp.unMute() 與 v.muted = false，但 cyt-audio 第 149 行的 muted setter 在 split(v) 為真時只改 vMuted 並呼叫 realMuted(au, false)，完全不碰 realMuted(v)。
   2. cyt-audio 第 211 行只呼叫 auPlay('點擊')（只對 <audio> 呼叫 origPlay），沒有對 <video> 呼叫 origPlay。
   
   結果 <video> 始終未解除 WebKit 的手勢限制（RequireUserGestureForAudioRateChange，專案內 docs/handoff/HANDOFF.md 第 42 行與 tools/repro/ios_gesture_sim.js 第 16–20 行皆有記載與模擬；此處依該規則推論，未於實機驗證）。之後只要在非手勢時機觸發任何退回路徑（包含 v3.0 新增的前景外部暫停 3 次、解碼錯誤、encrypted 或 3 秒看門狗），teeEnd() 第 73 行對播放中且未解鎖的 <video> 呼叫 realMuted(t.v, false)，iOS 會直接暫停 <video> 且前景不會續播，導致「退回 <video> 出聲」失敗並整首停播。sim217.mjs 未測出是因為第 41–42 行與第 58–62 行在 tap 後的短暫 userActivation 視窗內執行了 mp('playVideo') 而意外解鎖了 <video>。
   建議：在第 211 行補回 origPlay.call(v).catch(() => {})，在點擊手勢內同步解鎖 <video>（此時 realMuted(v) 為 true，不會重複出聲也不會中斷播放）：
   
   ```js
   if (v && split(v) && !v.paused) { auUnlocked = true; origPlay.call(v).catch(() => {}); return auPlay('點擊'); }
   ```

2. [HIGH] byTap() 未在 blur／hidden／playing 時清除，點擊後 1 秒內鎖屏或切走會誤停背景播放
   位置：userscripts/cyt-play-v3.0.user.js:80-86　信心：0.95
   v3.0 新增的 tapAt／byTap()（1 秒視窗）在畫面開播（playing）以及離開頁面（blur／hidden）時都沒有清除，且 cyt-audio 第 158 行在判斷 byTap() 時也沒確認頁面仍在前景（front()）。
   
   這會導致數個常見操作失敗：
   1. 重新整理後點一下開聲音（或點畫面看進度條／點喜歡），接著 1 秒內按電源鍵鎖屏或切去其他 App：依 iOS 常見離開順序（blur → 系統 pause → visibilitychange，同 sim216.mjs 第 63 行與 sim217.mjs 的 __leave），blur 先到、系統 pause 在數十毫秒後才到。此時頁面雖已失焦，但距離剛剛的點擊仍小於 1000ms，byTap() 為 true：
      - cyt-play 第 86 行 bySystem(v) 回傳 false，把系統暫停誤判成「暫停（點擊）」而放棄續播 <video>；
      - cyt-audio 第 158 行（userscripts/cyt-audio-v3.0.user.js:158）不看 front() 直接執行 auPause()，立刻停掉背景 <audio>。
   2. 點播放鍵或清單下一首讓影片開始播，接著 1 秒內鎖屏或切走：cyt-play 第 164 行在 playing 事件特意用 jsPauseAt.delete(v) 避免「JS 暫停→又播→1 秒內系統暫停」誤判，卻漏清 tapAt（cyt-audio 第 154 行亦同）。即使系統 pause 比 blur 早到（__leave2），兩支腳本仍會把切走時的系統暫停當成點擊暫停而中斷播放。
   
   結果在「點完就鎖屏／切走」這類高頻情境下，背景播放與聲音分流會同時失效。
   建議：同時在兩支腳本清除失效的 tapAt 並對前景設防（不影響 P1：使用者按 Vinegar 暫停時，pause 發生在前景且早於 blur，lastPause.sys 在 pause 當下已固定為 false）：
   1. userscripts/cyt-play-v3.0.user.js：在 playing 監聽器（第 164 行 jsPauseAt.delete(v) 旁）、blur 監聽器（第 131 行）與 hidden 的 visibilitychange 監聽器（第 136 行）將 tapAt 歸零（`tapAt = 0;`）。
   2. userscripts/cyt-audio-v3.0.user.js：在 blur 監聽器（第 27 行）與 playing 監聽器（第 154 行）將 tapAt 歸零，並將第 158 行改為 `if ((front() && byTap()) || v.webkitDisplayingFullscreen) return auPause();`。

3. [MEDIUM] au 的 play 監聽器限制 !front()，前景用 AirPods／藍牙按播放會只出聲不播畫面直到斷音
   位置：userscripts/cyt-audio-v3.0.user.js:180　信心：0.9
   v3.0 在 <audio> 的 play 監聽器新加了 `&& !front()`（v2.17 第 300 行沒有此條件）。當 Safari 停在前景且影片處於暫停狀態（front() 為 true、v.paused 為 true），使用者透過 AirPods、藍牙耳機、CarPlay 或外接鍵盤媒體鍵按播放時，iOS Now Playing 會直接啟動出聲用的 <audio>。
   
   因第 180 行被 `!front()` 擋掉，腳本不會呼叫 `v.play()`，造成 <audio> 開始出聲但 <video> 維持暫停：畫面凍結、YouTube 介面停在暫停狀態且停止拉取新的 MSE 音訊片段，聲音播完現有緩衝就會無聲卡死；而第 194 行看門狗遇到 `v.paused` 會提早返回，也不會自動恢復。由於 `now() - auOp > 500` 已擋掉腳本自己觸發的播放，且 <audio> 不在 DOM 裡（Vinegar 與 YouTube 都碰不到它），前景下不會造成互搶。
   建議：移除第 180 行的 `&& !front()`，讓前景透過耳機／媒體鍵啟動 <audio> 時也能同步播放 <video>：
   
   ```js
   au.addEventListener('play', () => { const v = tee && tee.v; if (now() - auOp > 500 && v && split(v) && v.paused) { log('聲音被開始（外部）→ 畫面跟著播'); v.play().catch(() => {}); } });
   ```

4. [LOW] teeEnd() 未清空 kicks，10 秒內換曲後一次外部暫停就會直接關閉並永久停用分流
   位置：userscripts/cyt-audio-v3.0.user.js:175-179　信心：0.95
   kicks 陣列（第 51 行）用來記錄 10 秒內前景外部暫停次數，達 3 次時第 176 行呼叫 teeEnd(..., true) 退回 <video> 並讓 fails + 1，但 teeEnd() 與 startTee() 都沒有清空 kicks。
   
   若一首歌因外部暫停 3 次觸發退回（fails = 1）後，使用者在 10 秒內換下一首，startTee() 會重新開啟分流（fails < 2），但 kicks 仍保留上一首的 3 筆時間戳；新曲只要遇到第 1 次外部暫停，kicks.length 立刻變成 4 >= 3 而直接關閉分流並讓 fails 達上限 2，在該次 SPA 工作階段永久停用聲音分流，未給新曲應有的 3 次重試機會。
   建議：在 teeEnd()（第 71 行 `auPauses = 0;` 旁）加上 `kicks = [];`，確保每次結束分流時清空上一輪的外部暫停計數。
exit=0
