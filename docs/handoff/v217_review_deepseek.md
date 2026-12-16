審查完畢。只挑 v2.16 → v2.17 音訊分流引入、具體可修的缺陷。

## 缺陷 1：stuck 看門狗把「資料饑餓」誤判成「分流壞掉」（高信心）

行 288–293，核心在 290–292：

- 行 288 的擋板只有 `v.paused / v.seeking / !visible()`。影片「停頓等資料」（MSE waiting，非 seeking、非 paused）時擋不住。
- 行 290 只看 `au`：`au.currentTime === lastAt` 就 +1。**影片和音訊同時凍結**（前景網路卡頓 ≥3 秒）→ au 凍結照算 → 6 個 tick 後 teeEnd。
- 行 293 的 `au.seeking` 擋板在 stuck 檢查**之後**：使用者 seek 到未緩衝區、tee 照抄落後一拍（append 要等自己的 updateend，本就慢於 YouTube 幾十～幾百 ms）時，au.seeking 卡住 3 秒 → 同樣誤觸。
- 後果：整首退回 v2.16（聲音沒斷，但零頓挫沒了），且行 220 `teeFails < 2` → 兩次誤傷後**整頁永久關分流**。看門狗的目的（偵測 tee 真的壞）沒達成：兩邊一起餓，tee 沒壞。
- 修法：同時記錄 `lastVAt`，`v.currentTime === lastVAt` 時 `stuck = 0`（資料問題不是 tee 問題）；並把 stuck 判斷移到 `au.seeking` 擋板之後，或 `au.readyState < HAVE_FUTURE_DATA` 時不計。

## 缺陷 2：背景中 fallback 的 unmute 會觸發 iOS 暫停 → 音樂全停（中高信心）

行 199（配合 194–201、213、238、281）：

- 觸發：頁面隱藏中任一 fail 路徑 teeEnd（照抄例外、音訊解碼錯誤、加密音訊），且 `vMuted === false` → `realMuted(t.v, false)` 把「隱藏中、正在播」的影片從靜音轉成有聲 → WebKit 對無手勢的隱藏有聲播放會暫停元素（`setMuted` → `updateShouldPlay` → pause；腳本自己在行 190–191 就寫了這條規則，但 teeEnd 沒遵守）。
- 後果：video 被系統暫停，行 144 因 `hiddenAt` 超過 2 秒視窗不救，行 198 已把 au 停掉 → **背景無聲直到使用者手動按播放**。這是「退回路徑不乾淨」的最壞一例。
- 修法：teeEnd 時若 `!visible() && !vMuted` → 影片**保持靜音**繼續播，設 flag；回前景（`back()`／focus）時才 `realMuted(v, vMuted)`。

## 缺陷 3：舊 tee 的 `error` 監聽器會殺掉新 tee（高信心，機率低中）

行 238：

- 觸發：換來源（行 227 先關舊 tee、行 229 建新 tee）後，舊 msb 在 detach 前後派發 `error` → 監聽器沒有像行 235 的 sourceopen 那樣檢查 `tee === t` → teeEnd 無條件作用在**新的**全局 tee。
- 後果：新分流被關、行 199 還原影片出聲、teeFails 誤計。聲音沒斷但分流偷偷死掉，且加速缺陷 1 的「兩次永久降級」。
- 修法：監聽器開頭加 `if (tee !== t) return;`。

## 缺陷 4：換來源的無聲窗（中信心）

行 227 → 233 → 244 → 247：

- 行 227 先停舊 au，行 233 立刻把影片真靜音，新 au 要等自己的 sourceopen + 首筆 append 才出聲。歌曲中段換來源（品質切換重建 MSE）時會有數百 ms 靜音 —— 正是驗收要消掉的那種「一頓」。
- 修法：`realMuted(v, true)`（行 233）移到新 tee 的 sourceopen 之後（行 247 前），讓舊 au 尾聲與新 au 重疊。

## 缺陷 5：teeFails 只增不減（高信心，設計事實）

行 200、220：任何兩次誤傷（含缺陷 1、3）後整頁永久退回 v2.16。修法：startTee 成功建立時 `teeFails = 0`（跨首恢復，只記連續失敗）。

另有一行帶過：真機上若 ManagedMediaSource 不允許 attach 到 `display:none` 的 `<audio>`（sourceopen 不來），不會壞 —— 走 stuck → teeEnd 退回，但會讓每首歌前 3 秒無聲、分流永遠開不起來；日誌會先出現「聲音：跟著畫面播 失敗」後出現「⚠ 音訊分流關閉：聲音 3 秒沒前進」。建議真機先看這兩行。雙聲路徑查過：teeEnd 先 `auPause()` 才 unmute（行 198→199）、startTee 先關舊 au 才建新（行 227→247），無同時出聲窗口；遞迴路徑（行 279↔273、行 280↔auOp 閘、pump→teeEnd）都有護欄。

需修（上線前至少修 1、2；3、4、5 建議一起）。

claudemd read

warning: rejected a tool call that requires confirmation. Running in non-interactive mode. Use --permission-mode dangerous to auto-approve all tools.


`claudemd read`
