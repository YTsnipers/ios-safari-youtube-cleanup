# Handoff：clean-youtube userscript（2026-12-16）

## 目標（使用者原話整理）
iPhone Safari m.youtube.com + Userscripts App + **新版 Vinegar**（非 Classic，開「Autoplay Next Video」）：
1. 切桌面／鎖屏照樣播、保留畫面，**不要有 1 秒暫停**
2. 專輯／Mix 自動下一首
3. 模擬原生 YouTube，使用者不用多操作
4. **重新整理後要自己開始播**

## 現況
| 項目 | 狀態 |
|---|---|
| 背景播放、背景下一首 | v2.11 實機 OK |
| 重新整理自動播放（規則 3） | v2.16 實機 OK（使用者回報） |
| v2.17 音訊分流 | **實機失敗**：按播放又自己停（乒乓）、重新整理自動播放壞、暫停後切走自己播。推定原因：`<audio>` 在 DOM 裡，被 Vinegar（隔離環境，腳本攔不到）暫停 → 腳本的 au-pause 連動 `v.pause()` |
| v3.0 結構 | 單一檔 `clean-youtube-v3.0.user.js`，三個模組 `ui`／`play`（v2.16 播放邏輯＋點擊判斷暫停）／`audio`（分流，實驗），開頭 `const CYT = {…}` 開關。`audio: false`＝v2.16 行為 |
| v3.0 分流改動 | `<audio>` 不進 DOM；前景被外部暫停只補播、不碰影片，10 秒 3 次退回；使用者暫停用點擊判斷（修「暫停後切走自己播」）；原地點一下的 touchend 也算手勢（點 `<video>` 叫控制列時 YouTube 吃掉 click） |
| 測試 | sim217（含假 Vinegar）17/17、`IPHONE=1` 17/17、t215 23/23（E2 偶發失敗 1/4，依賴真實播放清單換頁時機）、sim216 6/6；`audio: false` 時 t215 23/23、sim216 6/6；舊 v2.17 在假 Vinegar 下 4/15（重現實機乒乓）；T1／H1 在 Neon 修正前版本失敗（確認測試抓得到） |
| 審查 | Neon（agy deep）v3.0：4 項全修（點擊手勢補解鎖 `<video>`、點擊視窗離焦／開播清除、前景耳機播放畫面跟上、退回時清外部暫停計數）。原文 `docs/handoff/v30_review_agy.md` |
| 手機上的檔 | `~/Downloads/clean-youtube-v3.0.user.js` |

## 下一步
1. 等使用者實機回報 v3.0：
   - 乒乓還在 → 把 `audio` 改 false 看是否消失；看日誌「暫停（系統／JS／點擊）」
   - 「［聲］⚠ 沒抓到音訊 SourceBuffer」→ YouTube 的 MSE 不在主頁面
   - 「［聲］⚠ 分流關閉：<audio> 錯誤」→ ManagedMediaSource 不給接沒進 DOM 的 `<audio>`：改用隱藏 `<video>` 當載體
   - 「［聲］聲音被外部暫停」頻繁 → 有人連沒進 DOM 的元素都能停（可能是 iOS Now Playing 搶焦點）
2. 實機若仍卡：分清卡的是聲音還是畫面（畫面卡＝iOS 重建圖層，預期內）

## 自動播放失敗：已知事實與假設
- 規則 3 程式碼（v2.15 約 206–218 行）：/watch 頁 3 秒後若沒在播 → `mp.mute(); mp.playVideo()`，再 3 秒檢查，仍 paused／沒 video → 印「⚠ 自動播放沒成功（paused|no video）」
- 先前探針：重新整理後 `影音＝V:none@div` → 播放器沒載入來源
- **Mac 模擬（ios_gesture_sim.js + `__blockAutoplayMs`）通過，實機失敗 → 模擬沒抓到真因**
- 待驗證假設：
  - YouTube 在 iOS 上 `playVideo()` 被忽略／沒載入串流（V:none）
  - Vinegar 攔截
  - `mainVideo()` 抓到沒 src 的 `<video>`
  - 可試：直接對 `<video>` 做 `v.muted=true; v.play()` 並在視窗內重試；記錄 play() 的 reject 名稱到日誌
- **建議先跟使用者要完整左下角日誌截圖**（看括號是 paused 還是 no video、播放器那行）

## WebKit iOS 規則（從原始碼讀的）
- Video／VideoAudio 有 BackgroundProcessPlaybackRestricted；Audio 無限制
- 進背景 `beginInterruption(EnteringBackground)` 一次，inline 影片的系統暫停躲不掉，只能立刻重播
- 新頁面沒手勢不准有聲播放（RequireUserGestureForAudioRateChange）；靜音可以
- 沒手勢 `setMuted(false)` 會讓播放中元素暫停 → 只在真 click 時 unMute
- m.youtube.com 不註冊 mediaSession action handlers

## 協作規則（使用者）
- 繁體中文回答，最後一行 `claudemd read`
- 測完才交付；Gemini 審查固定 `--deep`（40 分鐘）
- 一次一件事；卡住先上網查
- 交到手機的檔檔名帶版本，每版改名並提醒刪舊檔
- commit 免問；push／merge 先問
- 未追蹤的 `tools/repro/dbg.mjs` 不要動

## 參考檔
- `docs/handoff/devin_prompt2.md`：上次給 Devin 的 prompt（v2.14 帶行號）
- `docs/handoff/devin_review.md`：Devin 對 v2.14 的審查（v2.15 已修大部分；P1-5 與拿掉 stopImmediatePropagation 刻意不採用）
- `docs/handoff/t215.out`：v2.15 測試輸出
- `docs/handoff/gemini_v215_review.md`：agy neon 對 v2.15 的驗收審查原文
- WebKit 原始碼原本在舊 session scratchpad（可能已清）
