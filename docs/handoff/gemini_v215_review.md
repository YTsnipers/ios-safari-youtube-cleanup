結論：需處理（needs-attention）
摘要：這份變更在 v2.15 引入了兩處會影響使用者的回歸缺陷：自動靜音起播後前 3 秒內點擊畫面無法開聲音且會永久失效，以及快速返回前景時飛行中的續播請求完成會導致下一次切走完全無法背景續播。

1. [HIGH] 自動靜音起播後 3 秒內點擊畫面無法開聲音且會永久失效
   位置：userscripts/clean-youtube-v2.15.user.js:214-216　信心：0.98
   新開或重新整理 `/watch` 頁約 3 秒後，腳本在第 214 行呼叫 `mp.mute(); mp.playVideo();` 讓影片立刻靜音起播，但 `autoMutedV` 卻延遲到第 216 行的 3000ms `setTimeout` 才寫入（v2.14 是在 `mp.playVideo()` 後同步設定 `autoMuted = true`）。在這 3 秒空窗內（剛好是使用者看到影片開始無聲播放、最常點擊畫面開聲音的時機），點擊畫面會觸發第 195–205 行的 `click` 監聽器：它先將 `touched = true`（第 197 行），接著讀到 `autoMutedV` 仍為 `null`，於第 200 行直接 `return` 而沒有呼叫 `mp.unMute()` 或 `v.muted = false`。由於 `touched` 已被永久設為 `true`，後續點擊會在第 196 行被略過，3 秒後的 `setTimeout` 也會因 `!touched` 為假而不設定 `autoMutedV`，導致影片維持靜音、點一下開聲音功能徹底失效。此外，若 `mp.playVideo()` 失敗未起播，第 214 行呼叫的 `mp.mute()` 仍已讓 YouTube 播放器保持靜音，使用者手動按播放時也不會恢復聲音。
   建議：在呼叫 `mp.mute(); mp.playVideo();` 時就先記下自動靜音狀態（例如立即執行 `autoMutedV = v || mainVideo()`，若當下尚未掛載 `<video>` 可另記布林旗標讓 `click` 處理器在 `autoMutedV` 為空時退回查詢 `mainVideo()` 並呼叫 `mp.unMute()`）；第 216 行的 3 秒 `setTimeout` 僅做起播成功檢查，若起播失敗且 `!touched`，清除自動靜音狀態並在原未靜音時呼叫 `mp.unMute()` 還原播放器靜音設定。

2. [MEDIUM] 快速返回前景時飛行中的續播完成會把 resumed 設為 true，鎖死下一次背景續播
   位置：userscripts/clean-youtube-v2.15.user.js:136-145　信心：0.9
   v2.15 在第 136–145 行引入每次離開只救一次的 `resumed` 旗標，但在 `check()` 的非同步 `.then` 回調（第 143 行）沒有檢查期間是否已觸發 `back()`。若使用者剛開始切走（例如滑進 App Switcher 觸發 `blur` 與系統暫停，或誤按電源鍵後馬上解鎖），`check()` 啟動 `requestPlay(v)`，在 `v.play()` 尚未 settle 前使用者返回前景，`back()` 先將 `resumed = false, fails = 0, blurAt = hiddenAt = 0`；隨後該筆飛行中的 `requestPlay(v)` 解析為 `true`（回到前景反而更容易成功），第 143 行會把前景狀態下的 `resumed` 設為 `true`。因為除了 `back()` 外沒有任何事件會重設 `resumed`，直到下一次真正切走或鎖屏（即使已過數分鐘），`check()` 都會在第 139 行因 `resumed === true` 直接返回而完全不續播；同理，舊請求若在 `back()` 後失敗也會把 `fails` 算到下一次離開。另外，第 141 行少了像 `checkNext()`（第 168 行）那樣的 `inflight.has(v)` 檢查，若在 `requestPlay(v)` 飛行中且 `v.paused` 仍為 `true` 時（如前景 `play()` 剛被拒準備走 `mutedPlay()`）又收到 `visibilitychange`，會對同一個 `inflight` Promise 重複掛載 `.then`，使單次失敗將 `fails` 加兩次。實際發生頻率取決於 iOS 上 `v.play()` 非同步延遲與使用者快速切回的時機（此點為推論），但狀態機路徑本身必然成立。
   建議：新增離開世代計數器（例如 `let leaveId = 0;`），在 `back()` 中遞增 `leaveId++`。在 `check()` 第 141 行補上 `inflight.has(v)` 守衛（`if (!v.paused || v.ended || !v.isConnected || inflight.has(v)) return;`），呼叫 `requestPlay` 前先擷取 `const id = leaveId;`，並在 `.then` 回調開頭加上 `if (id !== leaveId) return;` 再更新 `resumed` 或 `fails`。

[exited with code 0]
