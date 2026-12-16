檔案與貼文一致（v2.17，行號對得上）。以下審查只基於讀碼與 v2.16 對照，未執行任何測試。warning: rejected a tool call that requires confirmation. Running in non-interactive mode. Use --permission-mode dangerous to auto-approve all tools.


## 審查結論：v2.17 音訊分流

檔案 [clean-youtube-v2.17.user.js](../../userscripts/clean-youtube-v2.17.user.js) 與貼文一致，行號以下照該檔。只列這次改動引入、可修的缺陷。

### 缺陷 1（高）：安全網在背景整個停用 — L288
- **觸發**：`!visible()` 在 L288 讓 interval 提前 return 且 `stuck` 歸零。任何讓 `<audio>` 在背景停住的情況——MMS 在記憶體壓力下逐出 tee 緩衝（MMS 存在的目的正是這個）、append 懸掛（不發 updateend/error）、背景下一首的靜音起播被擋——都不會觸發 L292 的退回，L289 `auPlay('補播')` 也不會跑。
- **後果**：「聲音 3 秒沒前進就退回 v2.16」這條安全網在背景（本功能的主要場景）完全不作用：`<video>` 被 rule-1 續播成靜音播放、進度照走，使用者聽到無聲，回前景才恢復。模擬只測了 au 健康的路徑，蓋不到這條。
- **修法**：L288 拿掉 `|| !visible()`；前景限制只留給對時 seek（L293 改 `if (au.paused || au.seeking || !visible()) return;`）。au 是 Audio 類型、時間軸在背景可靠——這是整個設計的前提，stuck/補播沒理由跟 `visible()` 一起被關。
- **信心**：高（程式行為確定、後果嚴重）。

### 缺陷 2（高）：`au.playbackRate` 從未初始化 — L223-248
- **觸發**：YouTube 在 tee 建立前就把 `v.playbackRate` 設成非 1（還原記住的倍速）。之後只有 L276 的 ratechange 事件會同步，au 停在 1x。
- **後果**：聲音 1x、畫面 2x → `d` 每 0.3 秒實時間多 0.3 秒 → 每次冷卻到期就把畫面往回 seek（L296）→ 無限循環：播放器反覆轉圈、進度條跳動、使用者聽到慢速音；seek 修不了速率，只有使用者再動一次倍速才會。
- **修法**：startTee L233 後補 `au.playbackRate = v.playbackRate;`。
- **信心**：缺口高；YouTube 是否在 tee 前設速率：中。

### 缺陷 3（中高）：`au` 的 `error` 事件沒處理 — L281 只掛了 `encrypted`
- **觸發**：iPhone 真機上 ManagedMediaSource 拒絕接上 `<audio>`（Mac Playwright WebKit 走一般 MediaSource，`new src.constructor()` 的 MMS 分支在模擬中沒跑過），或任何 au 載入失敗。
- **後果**：au 永遠不起播；唯一退回是 stuck 偵測，還要等第一次點擊讓 `auUnlocked` 為 true 才開始計數（L290）——點擊前全程無聲、看來像正常靜音自動播放，點擊後還要再 3 秒；背景（缺陷 1）永不退回。
- **修法**：L281 旁補 `au.addEventListener('error', () => teeEnd('audio 元件錯誤', true));`。連兩次後 `teeFails` 封頂自動停用分流，之後穩定走 v2.16——正好把最大的未實測假設包進退回機制。
- **信心**：handler 缺失高；真機是否發生中。

### 缺陷 4（中）：對時 seek 不檢查畫面緩衝範圍 — L296
- **觸發**：慢網路——video SourceBuffer 先耗盡（音訊位元率低、撐得久），v 停在邊緣、au 續走 → `d < -0.3` → 把 v seek 到 `au.currentTime + lead`（未緩衝區）→ 再停 → 每 3 秒一輪。
- **後果**：YouTube 每輪 flush＋重抓（流量浪費、轉圈），au 也可能撞到被 remove 的範圍邊緣短暫斷音。
- **修法**：assign 前確認目標落在 `v.buffered` 的某個 range 內，不在就本輪跳過（冷卻已限頻）。
- **信心**：中。

### 缺陷 5（低中）：合成 volumechange 不冒泡、`volume` 沒虛擬化 — L269
- **觸發**：原生 volumechange 會冒泡，`new Event('volumechange')` 不會；若 YouTube 在祖先節點用 bubble phase 聽，靜音圖示不同步。YouTube 設 `v.volume` 也不影響 au。
- **修法**：`new Event('volumechange', { bubbles: true })`；volume 虛擬化在手機影響極小，可不修。
- **信心**：低中。

### 次要（一行帶過）
- AirPlay：video 實際靜音＋au `disableRemotePlayback`（L171）→ 送出的畫面無聲、聲音留在手機；可在 `webkitcurrentplaybacktargetiswirelesschanged` 為 true 時 `teeEnd('AirPlay', false)`。
- tee 的 ms `duration` 沒照抄 → au.duration 為 NaN/Infinity，Now Playing 沒期間、鎖屏無法拖曳。
- `DEBUG = true`、`window.__cyt`、sessionStorage 日誌（L62/L394）上線前記得關。

### 特別檢查
- **雙聲**：沒找到路徑。teeEnd 先啞掉 au（pause→removeAttribute→load，L198）才還原 video 靜音（L199）；startTee 先 `realMuted(v, true)` 才讓 au 出聲（L233→L247）；廣告換 muxed 來源走 loadstart→teeEnd→video 自己出聲。信心：高。
- **事件重入／遞迴**：沒找到。已驗：tee 的 ms 用 `origAdd`（L236）、tee 自己的 SB 不在 teeOf、endOfStream 用 `tee.src === this` 擋自餵（L265）、pump 內 changeType/SBP 都繞過 hook 或不在 teeOf、enqueue→pump 無共享可變狀態、au pause→v.pause→auPause(no-op) 有終點。唯一同步重入是 muted setter 內 dispatch volumechange，YouTube 無回應式改 muted 的邏輯。信心：高。
- **退回路徑**：乾淨——tee=null 先行、`tee === t` 擋舊佇列、muted hook 在 !split 直通 realMuted、`teeFails < 2` 封頂、「換來源」不計失敗。唯二的洞就是缺陷 1（背景不退）與缺陷 3（au error 不觸發退）。

`claudemd read`

需修（1/2/3 皆為 1-3 行修法，修完可上線）
