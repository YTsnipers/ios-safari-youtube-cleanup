# iOS Safari YouTube 清理

[English](README.md) | 繁體中文

在 **iPhone Safari** 看 YouTube，去掉 Shorts、贊助商卡片和「Open in the YouTube app」橫幅的可用組合，加上一份實驗紀錄，說明每個做法為什麼是現在這樣。

## 可用的組合

| 目標 | 工具 | 狀態 |
|---|---|---|
| 隱藏 Shorts（首頁、搜尋、底部分頁） | 免費的 **Userscripts** App 跑 [`cyt-ui-v3.0.user.js`](userscripts/cyt-ui-v3.0.user.js) | 手機實測有效 |
| 隱藏首頁贊助商卡片 | `cyt-ui` | 手機實測有效（只看過一次） |
| 搜尋結果不再一直轉圈 | `cyt-ui`（v2.1 起修正） | Mac 重現、手機確認 |
| 保留畫面的背景播放（切 App、鎖屏不停） | [`cyt-play-v3.0.user.js`](userscripts/cyt-play-v3.0.user.js) ＋ **Vinegar**（新版，不是 Classic；付費約 US$1.99，請以 App Store 為準） | v2.11 手機實測有效；切走時有一次短暫頓挫 |
| 切走／切回聲音不停（零頓挫） | [`cyt-audio-v3.0.user.js`](userscripts/cyt-audio-v3.0.user.js)（實驗，聲音改走不在網頁裡的 `<audio>`，見下方） | Mac 模擬 6 次切換 0 次停頓（含假 Vinegar）；**手機未驗證** |
| 專輯／合輯自動下一首（含背景） | Vinegar 設定開 **Autoplay Next Video**；`cyt-play` 只在背景下一首沒開播時補按 | 手機實測有效 |
| 重新整理後自己開始播 | `cyt-play`：靜音起播，YouTube 沒開播時再直接播一次；第一次點畫面開聲音。iOS 不准新頁面沒點過就有聲播放；低耗電模式下連靜音起播都要先點 | v2.16 手機實測有效 |
| 去掉「Open in the YouTube app」橫幅 | **卸載（Offload）YouTube App**。腳本做不到 | 手機實測有效 |

### 安裝

1. 從 App Store 安裝 **Userscripts**，到 設定 → App → Safari → 延伸功能 啟用並允許 `youtube.com`。
2. 在 Userscripts App 選一個放在「**在我的 iPhone 上**」的資料夾（不要放 iCloud），把 `cyt-ui`、`cyt-play`、`cyt-audio` 三支放進去（AirDrop 或 Files），**刪掉舊的 `clean-youtube-v2.*.user.js`**（舊版和 `cyt-play` 重複，和 `cyt-audio` 會互相干擾）。三支各自獨立，可以在 Userscripts App 裡單獨關掉任何一支。
3. 開 `m.youtube.com`。腳本生效時，底部的 **Shorts** 分頁會消失。
4. 安裝 **Vinegar**，在 Safari 延伸功能只開 **Vinegar**（關掉 Vinegar Classic），設定開 **Autoplay Next Video**。
5. 選用：卸載 YouTube App（設定 → 一般 → iPhone 儲存空間 → YouTube → 卸載 App），橫幅就不會出現。

## 三支腳本各管什麼（v3.0）

| 腳本 | 管什麼 | 關掉它會怎樣 |
|---|---|---|
| `cyt-ui` | Shorts、贊助商卡片、搜尋轉圈 | 介面回到原樣，播放不受影響 |
| `cyt-play` | 背景續播、背景下一首、重新整理自動播放、日誌框 | 背景會被暫停；`cyt-audio` 的日誌也看不到 |
| `cyt-audio` | 聲音分流（零頓挫，實驗） | 回到 v2.16 行為：切走時頓挫一次，其他照常 |

**排查方式**：出問題先在 Userscripts App 關掉 `cyt-audio`。問題消失＝分流造成；還在＝`cyt-play` 或 Vinegar。

## 聲音分流（cyt-audio）怎麼運作

iOS 把有畫面又有聲音的 `<video>` 歸為「影音」類型：進背景就被暫停，回前景重建畫面時聲音也斷。靜音的 `<video>` 和純聲音的 `<audio>` 不受這條限制（舊 Vinegar Classic 的「只播音訊」不卡，就是因為整個元素沒有畫面）。

1. YouTube 把音訊資料塞進 MediaSource 的音訊 SourceBuffer。
2. 腳本攔截這些呼叫，同一份資料照抄一份給 `<audio>`。這個 `<audio>` **不放進網頁**，Vinegar 和 YouTube 都看不到它、不會去暫停它（v2.17 放在網頁裡，被外部暫停，造成「按播放又自己停」）。
3. `<video>` 實際靜音只出畫面；YouTube 讀到的 `muted` 是腳本代管的值。
4. `<audio>` 跟著影片播放、暫停、跳轉、倍速；鎖屏按鍵暫停 `<audio>` 時影片跟著停。
5. 前景時 `<audio>` 被外部暫停：影片不停，聲音補播；10 秒內第 3 次就關掉分流、改回 `<video>` 出聲。
6. 畫面和聲音差超過 0.3 秒，就把畫面跳到聲音的位置（3 秒最多一次）。

日誌對照（左下角框；`cyt-audio` 的行開頭是「［聲］」）：

| 日誌 | 意思 |
|---|---|
| `暫停（點擊）` | 你點畫面暫停 |
| `暫停（系統）` | iOS 或 Vinegar 暫停（腳本攔不到的暫停） |
| `暫停（JS）` | 網頁程式碼暫停（YouTube 或腳本） |
| `［聲］分流開 audio/...` | 分流啟動，聲音改走 `<audio>` |
| `［聲］聲音開始（…）` | `<audio>` 開始出聲，括號是觸發原因 |
| `［聲］聲音被外部暫停 → 補播` | 前景時 `<audio>` 被別人暫停，已補播，影片沒停 |
| `［聲］⚠ 分流關閉：…（改回 <video> 出聲）` | 分流失敗，退回 v2.16 行為；同一頁失敗兩次就不再試 |
| `［聲］⚠ 沒抓到音訊 SourceBuffer…` | YouTube 改版或 MediaSource 不在主頁面，分流沒開 |
| `［聲］畫面落後Xms，對齊聲音`（或超前） | 畫面跳到聲音的位置 |
| `［聲］聲音被暫停（鎖屏／控制中心）→ 畫面跟著停` | 鎖屏按暫停，影片跟著停 |

## 試過沒用的做法（不用再試）

- 用腳本刪 `<meta name="apple-itunes-app">`，即使在 `document-start`、DOMContentLoaded 之前注入也沒用。
- `?noapp=1`、「請求桌面版網站」、無痕分頁。
- 只擋 `visibilitychange` 事件。新版 Vinegar 用 YouTube 自己的播放器，它直接讀 `document.visibilityState`，發現背景就重設串流；要改寫 `visibilityState` getter 才有效（v2.11 起）。
- 搭 Vinegar Classic 用腳本換下一首：任何換頁在 iPhone 上都變成整頁重新載入，音樂影片拿不到 HLS 網址而掉進 Fallback 模式（v2.5–v2.9）。

細節、數字和推論見 [docs/findings.zh-TW.md](docs/findings.zh-TW.md)。

## 目錄結構

```
userscripts/   要安裝的腳本
tools/probes/  手機上跑的探針腳本（跳出 alert 顯示量測值）
tools/repro/   Playwright（WebKit、iPhone 15 模擬）腳本，在 Mac 重現 DOM 與搜尋轉圈行為
docs/          英文與繁體中文的實驗紀錄
```

在 Mac 重現搜尋轉圈：

```bash
cd tools/repro && npm install && npx playwright install webkit
node search.mjs v20   # 舊行為：請求數持續上升
node search.mjs v21   # 修正後：請求數不再增加
```

## 注意事項

- 選擇器依賴 YouTube 目前的行動版 DOM（2026 年 12 月），YouTube 改版就會失效。
- 實驗紀錄裡有些論點來自語言模型討論（DeepSeek、GLM、Gemini、Opus），沒有在手機上測過的都標示「未驗證」。
- Mac 重現環境看不到 Safari 原生橫幅、iOS 背景播放規則和首頁廣告。

## 授權

[MIT](LICENSE)
