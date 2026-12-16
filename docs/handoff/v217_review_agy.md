結論：需處理（needs-attention）
摘要：這份變更在合併前必須修正：它在 iPhone Safari 上會因直接引用不存在的 window.MediaSource／SourceBuffer 而在啟動時崩潰並破壞 URL.createObjectURL，另有多個會破壞鎖屏暫停、誤關分流、非 1x 倍速失步與切背景斷音的缺陷。

1. [CRITICAL] 直接引用 MediaSource／SourceBuffer 會在 iPhone Safari 啟動即崩潰並破壞 URL.createObjectURL
   位置：userscripts/clean-youtube-v2.17.user.js:178-265　信心：0.95
   這份腳本的目標環境是 iPhone Safari（第 171、228 行註解也明確指出 iPhone 用的是 ManagedMediaSource），但 iPhone Safari（iOS 17.1+）不暴露傳統的 window.MediaSource（WebKit 僅開啟 ManagedMediaSourceEnabled，MediaSourceEnabled 為關閉），iOS 17.1 以前更兩者皆無；Mac Playwright WebKit（sim217.mjs）有暴露 MediaSource 才沒踩到。
   
   第 217 行直接存取 MediaSource.prototype.addSourceBuffer 且沒有存在性檢查或 try/catch，在 iPhone 上於 document-start 就會立刻丟出未捕獲的 ReferenceError，造成兩個嚴重後果：
   1. 整個背景續播 IIFE 在第 217 行中斷，第 218–395 行全部不會執行——不只音訊分流沒啟動，連原本 v2.16 的規則 2（背景自動下一首）、規則 3（重新整理自動播放與首點開聲音）、健康日誌與 window.__cyt 也全數失效。
   2. 更糟的是第 178 行在第 217 行拋錯前就已經覆寫了 URL.createObjectURL，覆寫函式內直接執行 o instanceof MediaSource，導致頁面上之後每一次 URL.createObjectURL 呼叫（包含 YouTube 自己的 ManagedMediaSource 與 Vinegar 的 blob URL）全都丟 ReferenceError，直接破壞播放。
   
   此外，第 252、254、261–262 行直接存取 SourceBuffer.prototype（在 WebKit SourceBuffer.idl 同樣受 MediaSourceEnabled 控制，iPhone 暴露的是 ManagedSourceBuffer），且即使改寫成 ManagedSourceBuffer.prototype，timestampOffset／appendWindowStart／appendWindowEnd 定義在其父原型而非自身 own property，直接用 Object.getOwnPropertyDescriptor(ManagedSourceBuffer.prototype, k) 會拿到 undefined 進而於 d.get 丟出 TypeError。第 264–265 行的 MediaSource.prototype.endOfStream 同理。
   建議：先偵測建構函式再安裝任何攔截（含 URL.createObjectURL）：
   1. 取 const MS = window.MediaSource || window.ManagedMediaSource; 與 const SBCls = window.SourceBuffer || window.ManagedSourceBuffer;，若任一不存在則整個跳過音訊分流初始化，保留 v2.16 規則 1–3 正常運作。
   2. URL.createObjectURL 內改為 (window.MediaSource && o instanceof window.MediaSource) || (window.ManagedMediaSource && o instanceof window.ManagedMediaSource)（或 o instanceof MS）。
   3. addSourceBuffer 與 endOfStream 改掛在 MS.prototype 上。
   4. 對 SourceBuffer 的方法與屬性（timestampOffset、appendWindowStart、appendWindowEnd），從 SBCls.prototype 沿 Object.getPrototypeOf 往上找到實際擁有該 descriptor 的原型物件，確認 descriptor 存在後再 Object.defineProperty。

2. [HIGH] teeEnd 呼叫 auPause() 後立刻 au.load() 會取消排隊的 pause 事件，導致 auPauses 洩漏並吞掉鎖屏暫停
   位置：userscripts/clean-youtube-v2.17.user.js:182-201　信心：0.95
   第 183 行的 auPause() 在 !au.paused 時遞增 auPauses 並呼叫 origPause.call(au)，由第 279 行的 pause 監聽器負責把 auPauses 扣回。但播放中換曲（使用者點別支影片、按下一首，或 loadstart／startTee 觸發換來源）會進到第 198 行：
   `auPause(); au.removeAttribute('src'); au.load();`
   （第 241、244 行若在 au 播放中執行 `auPause(); ... au.src = ...` 也有相同問題）。
   
   依 WHATWG HTML media element load algorithm（WebKit 實作為 cancelPendingEventsAndCallbacks／cancelAllEvents），origPause.call(au) 只會把 pause 事件排入非同步事件佇列，緊接著同步呼叫的 au.load()（或改寫 au.src）會立刻清除該元素所有尚未派發的排隊事件，導致這次 pause 事件永遠不會觸發，auPauses 也就不會被扣回。
   
   結果每在播放中換一首歌，auPauses 就永久多累積 1。之後使用者在鎖屏或控制中心按暫停（或系統音訊中斷暫停 au）時，第 279 行看到 auPauses > 0 就誤判為腳本自己暫停，直接扣掉計數並 return，沒有呼叫 v.pause()；<video> 繼續播放，在前景或回前景時第 289 行（if (au.paused && auUnlocked) auPlay('補播')）更會把 <audio> 自動補播回來，導致鎖屏／控制中心暫停失效。sim217.mjs 沒測到是因為 C4（第 60 行）跑在 N1 換曲（第 64 行）之前。
   建議：在 teeEnd（第 198 行）直接呼叫 origPause.call(au); au.removeAttribute('src'); au.load(); auPauses = 0;，並在 startTee 設完 au.src（第 244 行）後同樣歸零 auPauses = 0；或更穩健地把計數器 auPauses 改成時間戳（如 auPauseAt = now()，於第 279 行檢查 now() - auPauseAt < 500），避免任何被 load() 取消的 pause 事件永久偏移狀態。

3. [HIGH] 3 秒無前進偵測漏判 v.ended 與網路緩衝，會誤觸退回並在兩次後永久關閉分流
   位置：userscripts/clean-youtube-v2.17.user.js:285-293　信心：0.9
   第 288 行的守衛只檢查 `!v || !split(v) || v.paused || v.seeking || !visible()`，接著在第 290–292 行只要連續 6 次（3 秒）看到 `au.paused || au.currentTime === lastAt`，就呼叫 `teeEnd('聲音 3 秒沒前進', true)` 並累加 `teeFails++`；而第 220 行一旦 `teeFails >= 2` 就會在整個 SPA 工作階段永久關閉音訊分流（teeFails 從不重置）。
   
   這個判定在兩種日常情境下會誤判：
   1. 前景曲終（v.ended === true，例如 YouTube 顯示「即將播放」倒數 5 秒或關閉自動播放）：依 HTML 規格與 WebKit 行為，自然播完時 v.ended 為 true，但 v.paused 仍保持 false（第 143、151、316 行都有特別檢查 v.ended，唯獨第 288 行漏掉）。第 274 行已把 au 暫停，第 288 行卻不會提早返回，導致第 289 行每 500ms 對已播完的曲目重複呼叫 auPlay('補播')，且 au.currentTime 停在片尾不前進，3 秒後觸發 teeEnd(..., true)。
   2. 行動網路緩衝卡頓：緩衝等待資料時 v.paused 與 v.seeking 都是 false，畫面與聲音同時停住（v.readyState < 3、v.currentTime 也沒前進），只要緩衝超過 3 秒就會誤殺音訊分流。
   
   累積兩次前景曲終停留或 3 秒緩衝後，音訊分流就會在該次瀏覽期間永久停用。
   建議：在第 288 行的提早返回條件補上 `v.ended || v.readyState < 3`，並記錄上一次的 `v.currentTime`（如 `lastVt`）：只有當 `<video>` 本身確實在前進（`v.currentTime !== lastVt`）而 `<audio>` 沒前進時才遞增 `stuck`，否則將 `stuck` 歸零。

4. [MEDIUM] 換來源或開分流時未同步 playbackRate，非 1x 倍速下畫面與聲音速度脫節
   位置：userscripts/clean-youtube-v2.17.user.js:244-248　信心：0.95
   第 276 行只在 `split(v)` 成立時的 `ratechange` 事件同步 `au.playbackRate = v.playbackRate`。然而依 HTML media element load algorithm（與 WebKit HTMLMediaElement.cpp），每次換曲執行 `au.load()`（第 198 行）與重設 `au.src = origURL.call(URL, ms)`（第 244 行）都會把 `au.playbackRate` 重設回 `au.defaultPlaybackRate`（預設 1.0）。
   
   當使用者以非 1x 倍速觀看（例如 1.5x／2x，YouTube 會在換下一首或重新載入時沿用或於 startTee 前設定 v.playbackRate）時，startTee 與 auPlay 都沒有把 `v.playbackRate` 套用到 `au`，導致畫面以 2x 播放、聲音卻以 1x 播放，且每 3 秒觸發第 296 行對時把畫面反覆往回拉。
   建議：在 startTee 設定 `au.src` 後（第 245 行附近）以及 ratechange 監聽器（第 276 行）一併設定 `au.defaultPlaybackRate = au.playbackRate = v.playbackRate;`，並在 auPlay 內補上 `if (au.playbackRate !== v.playbackRate) au.playbackRate = v.playbackRate;`。

5. [MEDIUM] 切走時系統 pause 若先於 blur／visibilitychange 抵達，會把 <audio> 誤暫停造成斷音
   位置：userscripts/clean-youtube-v2.17.user.js:271-273　信心：0.9
   規則 1（第 136、144 行）與既有回歸測試 t215.mjs（B2、F2）都明確處理了 iOS 切走時「<video> 的系統 pause 比 window blur／visibilitychange 先到」的事件順序（使用 Math.abs(p.at - t) <= LEAVE_WINDOW）。
   
   但第 271 行的 `leaving()` 只往過去看（`!visible() || now() - Math.max(blurAt, hiddenAt) < LEAVE_WINDOW`）。當系統 pause 先於 blur／visibilitychange 抵達時，當下 visible() 仍為 true 且 blurAt／hiddenAt 在上次 back() 時已歸零，leaving() 回傳 false，第 273 行（`if (split(v) && !(bySystem(v) && leaving())) auPause();`）會立刻把 `<audio>` 暫停。
   
   這會讓 `<audio>` 在切走當下中斷（得等後續 blur／visibilitychange 觸發規則 1 補播 `<video>` 後才透過 playing 再起播 `<audio>`，若鎖屏下 `<video>` 補播失敗則會直接靜音），違背 v2.17 消除切換頓挫的核心目標。sim217.mjs 第 18 行只模擬了 blur 先於 pause 的順序，因此未覆蓋此路徑。
   建議：第 273 行改為只在非系統暫停（或原生全螢幕下的暫停）時暫停 `<audio>`，例如 `if (split(v) && (!bySystem(v) || v.webkitDisplayingFullscreen)) auPause();`（YouTube／Vinegar 介面暫停皆經 JS pause() 使 bySystem(v) 為 false；鎖屏／控制中心暫停與拔耳機／來電等系統音訊中斷會直接作用在出聲的 `<audio>` 上，並由第 279 行同步暫停 `<video>`）。

6. [MEDIUM] 分流失敗退回 <video> 時於非手勢取消實際靜音，在未解鎖的 <video> 上會觸發 iOS 暫停
   位置：userscripts/clean-youtube-v2.17.user.js:194-201　信心：0.85
   重新整理 `/watch` 後，`startTee` 先將 `<video>` 設為實際靜音（`realMuted(v, true)`），`<video>` 便在沒有使用者手勢的情況下開播（由 YouTube 自動起播或規則 3 靜音起播）。之後使用者第一次點擊頁面（若點在頁面空白處或未讓 YouTube 自己呼叫 `v.play()`）時：
   - 第 304 行只呼叫 `auPlay('點擊')` 解鎖 `<audio>`；
   - 第 354 行呼叫 `v.muted = false` 時被第 269 行的虛擬 setter 攔截，只呼叫 `realMuted(au, false)` 解鎖 `<audio>`，始終沒有在手勢內對 `<video>` 執行過 `play()` 或 `realMuted(v, false)`。
   
   依 WebKit 的 `RequireUserGestureForAudioRateChange` 規則（專案內 `docs/handoff/HANDOFF.md` 第 54 行與 `tools/repro/ios_gesture_sim.js` 第 16–20 行皆有記載與模擬；此推論基於該 WebKit 規則，未於實機驗證），之後只要因解碼錯誤、加密音訊或逾時在非手勢時機觸發 `teeEnd(why, true)`，第 199 行對播放中且未解鎖的 `<video>` 呼叫 `realMuted(t.v, false)` 會被 iOS 立刻暫停，導致「退回 `<video>` 出聲」失敗並中斷播放。
   建議：在首次可信點擊的監聽器（第 301–308 行）中，若 `v && split(v) && !v.paused`，除了 `auPlay('點擊')` 外也同步呼叫一次 `origPlay.call(v).catch(() => {})`（維持 `realMuted(v)` 為 true，不會重複出聲也不會暫停，但可在手勢內解除 WebKit 對 `<video>` 的手勢限制）；若 `teeEnd` 發生在首次點擊之前且 `realMuted(t.v, false)` 造成 `v` 轉為暫停，應改維持靜音並設 `autoMuted = true` 或提示點擊開聲，避免無聲中斷。
