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
| 切桌面 1 秒暫停 | v2.12+ 系統一暫停立刻重播；Mac 模擬過，**實機未回報** |
| 重構（單一規則 check()、單實例 guard、健康日誌） | v2.13~v2.15 完成，t215 23/23 |
| 重新整理自動播放（規則 3） | **v2.15 實機失敗**：左下角顯示「⚠ 自動播放沒成功」 |
| 手機上的檔 | `~/Downloads/clean-youtube-v2.15.user.js`（v2.11 已叫使用者刪） |

## 下一步（使用者指定順序）
1. **叫 Devin Astra 6.3 修「⚠ 自動播放沒成功」**（使用者已授權付費）
   ```bash
   devin --model gpt-6-3-astra-high --permission-mode normal -p --prompt-file <prompt.md>
   ```
   - `-p` 模式 Devin 讀不了檔 → **code 要帶行號貼進 prompt**（範本：`docs/handoff/devin_prompt2.md`）
   - macOS 沒有 `timeout` 指令，別加
   - 用背景跑
2. 修法套進 `userscripts/clean-youtube-v2.16.user.js`（已建，目前＝v2.15 只改版號，未 commit）
3. 跑測試：`tools/repro/t215.mjs`（23 項）、`tools/repro/autoplay_probe.mjs`（env BLOCK=2500 TAP=1）、`tools/repro/ytbg.mjs`（真播放器背景）
4. **叫 agy neon 審查抓錯**（40 分鐘寬限，背景跑，結果原文貼）
   ```bash
   bash ~/.claude/skills/gemini-review/review.sh --base fc08cf0 --deep
   ```
5. 放 `~/Downloads/clean-youtube-v2.16.user.js`、提醒刪 v2.15、README 版本號改 v2.16、commit（**push 要先問**）

另：v2.15 的 Gemini 驗收審查已完成，結果在 `docs/handoff/gemini_v215_review.md`（needs-attention，2 項），**v2.16 一併修**：
- HIGH：autoMutedV 延到 3 秒後才設 → 起播後 3 秒內點擊開不了聲音且 touched 永久鎖死；playVideo 失敗時 mute() 沒還原
- MEDIUM：check() 的 .then 沒檢查 back() 是否已發生 → 快速切回時 resumed 被設 true，鎖死下次背景續播；check() 少 inflight.has(v) 守衛 → fails 重複計數（建議加 leaveId 世代計數器）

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
