# iOS Safari YouTube 清理

[English](README.md) | 繁體中文

在 **iPhone Safari** 看 YouTube 的可用組合：去掉 Shorts、贊助商卡片和「Open in the YouTube app」橫幅；切走、切回聲音不斷，畫面自己回來。另附一份實驗紀錄，說明每個做法為什麼是現在這樣。

## 可用的組合（v3.16）

| 目標 | 工具 | 實機驗收結果 |
|---|---|---|
| 隱藏 Shorts（首頁、搜尋、底部分頁）、首頁贊助商卡片、搜尋不再一直轉圈 | 免費的 **Userscripts** App 跑 [`clean-youtube-v3.16.user.js`](userscripts/clean-youtube-v3.16.user.js)（`ui` 模組） | 有效 |
| 切 App、鎖屏繼續播（保留畫面） | `play` 模組 ＋ **Vinegar**（新版，不是 Classic；付費，價格以 App Store 為準） | 6 輪切換，聲音缺口 0ms，0 次被系統暫停 |
| 切回 Safari 聲音不卡 | `play` 模組（聲音、畫面拆成兩個元素，見下方） | 切回時聲音停 20～70ms |
| 切回後畫面自己回來 | 同上 | 1.5 秒內畫面在動、跟聲音同步 |
| 專輯／合輯自動下一首（含背景） | Vinegar 設定開 **Autoplay Next Video**；腳本只在背景下一首沒開播時補按；很久沒碰手機也不會跳「影片已暫停，要繼續觀賞嗎？」 | 有效 |
| 整晚播下去頁面不會被重新整理 | 每換一首就釋放上一首的畫面緩衝（v3.14 以前每首留一份，約 12MB；播 6～7 小時到 1.5GB 被 iOS 殺掉，頁面重新整理變靜音） | 換 2 首後舊緩衝剩 0 份 |
| 重新整理後自己開始播 | 靜音自動播放；第一次點畫面開聲音（iOS 不准沒點過的頁面有聲播放） | 約 1.4～1.8 秒開播 |
| 點畫面、按暫停／播放、拖進度條 | 系統播放控制列（Vinegar 開的） | 點一下不會暫停；按播放立刻有聲；拖完停在放開處 |
| 去掉「Open in the YouTube app」橫幅 | **卸載（Offload）YouTube App**，腳本做不到 | 有效 |

### 安裝

1. 從 App Store 安裝 **Userscripts**，到 設定 → App → Safari → 延伸功能 啟用並允許 `youtube.com`。
2. 在 Userscripts App 選一個放在「**在我的 iPhone 上**」的資料夾（不要放 iCloud），把 `clean-youtube-v3.16.user.js` 放進去（AirDrop 或 Files），**刪掉舊版**（同時開兩份，第二份的播放模組會自己停用）。
3. 開 `m.youtube.com`。腳本生效時，底部的 **Shorts** 分頁會消失。
4. 安裝 **Vinegar**，在 Safari 延伸功能只開 **Vinegar**（關掉 Vinegar Classic），設定開 **Autoplay Next Video**。
5. 選用：卸載 YouTube App（設定 → 一般 → iPhone 儲存空間 → YouTube → 卸載 App），橫幅就不會出現。

## 兩個模組

腳本開頭有一行開關：

```js
const CYT = { ui: true, play: true };
```

| 模組 | 管什麼 | 改成 false 會怎樣 |
|---|---|---|
| `ui` | Shorts、贊助商卡片、搜尋轉圈 | 介面回到原樣，播放不受影響 |
| `play` | 聲音畫面拆開、背景續播、背景下一首、重新整理自動播放、日誌 | 回到沒裝腳本的行為：切走會暫停、切回會卡 |

## 播放怎麼做到不卡

**原因**：iOS 切回 Safari 時會重建畫面，同一個 `<video>` 的聲音要等第一格畫面出來才繼續，所以每次切回都卡一下。只有聲音的元素不用等。

**做法**：把一支影片拆成兩個元素。

1. YouTube 把影像資料交給 MediaSource 時，腳本攔下來，轉給另一個 `<video data-mirror>`（它有自己的 MediaSource）。
2. 原本的 `<video>`（主元素）只剩聲音。切走、切回都不用等畫面，所以聲音不斷。
3. 影像元素疊在上層，每 0.25 秒對齊主元素的位置、播放／暫停、速度。切回後畫面自己追上，聲音不受影響。
4. 手指操作落在影像元素上（拖進度條、按暫停、按播放），腳本轉給主元素。只認手指 1.5 秒內碰過的，iOS 背景自己做的暫停不轉。
5. 點影像元素的事件停在影像元素本身，不往上傳給 YouTube。不擋的話，YouTube 的「點兩下快轉」會把單擊判成暫停（v3.11–v3.12 的 bug）。
6. 第一次切到桌面也不暫停：主元素第一次播放前，先讓 WebKit 記下一筆「不可見的自動播放」中斷。之後進背景時 iOS 看到已經有中斷，就不再暫停。
7. 主元素顯示「在播」、資料也夠，時間卻不走時，原地跳一下就恢復（重新整理後沒點就切走、回來再暫停／播放會觸發）。

## 已知限制

| 情況 | 原因 |
|---|---|
| 點新影片要 0.4～1.6 秒才開播，有廣告時約 5 秒 | YouTube 伺服器端的廣告倒數和首段下載，腳本改不了 |
| 重新整理後還沒點畫面，切走時聲音維持靜音 | iOS 不准沒點過的頁面有聲播放；在背景硬開聲音會被系統當場暫停。回來點一下就有聲 |
| 剛點完新影片後的第一次切回，偶爾停 0.1～0.3 秒 | 舊版就有，原因未查出 |
| 整晚連續播的記憶體還沒實測 | 只測過連換 40 首（642MB，iOS 上限約 1.5GB） |

每個問題的原因、解法和重新驗證方式，見 [docs/problems.zh-TW.md](docs/problems.zh-TW.md)。

## 日誌

左下角的框只在出錯時出現 8 秒（含 `⚠`、`出錯`、`失敗`、`放棄` 的行）。完整日誌存在頁面的 `sessionStorage`（`cyt-log`），重新整理後還在。

| 日誌 | 意思 |
|---|---|
| `暫停（點擊）` | 你點畫面 1 秒內發生的暫停 |
| `暫停（系統）` | iOS 或 Vinegar 暫停（不經網頁程式碼） |
| `暫停（JS）` | 網頁程式碼暫停（YouTube 或腳本） |
| `第一次點擊：開聲音` | 重新整理後第一次點畫面，聲音打開 |
| `畫面上按暫停`／`畫面上按播放：有聲直接播` | 系統控制列的按鍵，已轉給主元素 |
| `拖畫面進度條 → 秒數` | 拖進度條，聲音已跟過去 |
| `續播（…）` | 切走時被系統暫停，腳本已續播 |
| `回來量測：…` | 切回後量到的聲音缺口和停頓 |
| `⚠ 卡住（播放中但時間沒走）` | 主元素在播但時間不動 |
| `卡住：資料在，原地跳一下` | 資料已下載卻卡住，腳本原地跳一下救回 |

## 試過沒用的做法（不用再試）

- 用腳本刪 `<meta name="apple-itunes-app">`，即使在 `document-start`、DOMContentLoaded 之前注入也沒用。
- `?noapp=1`、「請求桌面版網站」、無痕分頁。
- 重新整理後沒點過就在背景開聲音：iOS 當場暫停（實機驗過）。
- 搭 Vinegar Classic 用腳本換下一首：任何換頁在 iPhone 上都變成整頁重新載入，音樂影片拿不到 HLS 網址而掉進 Fallback 模式（v2.5–v2.9）。

細節、數字和推論見 [docs/findings.zh-TW.md](docs/findings.zh-TW.md)。

## 實機驗收

每次改版都用接線的 iPhone 自動跑全套驗收，全部通過才交付。

```bash
tools/device/ship.sh userscripts/clean-youtube-v3.16.user.js
```

需要 `ios_webkit_debug_proxy`（連 Safari 網頁檢閱器）和 `pymobiledevice3`（切 App、截圖），手機要開開發者模式和 Safari 網頁檢閱器。驗收項目在 [`tools/device/accept.mjs`](tools/device/accept.mjs)：重新整理開播、點新影片、6 輪切換卡頓、拖進度條、暫停後切換、自動下一首、沒點就切走、點畫面不暫停、按暫停再播放。

## 目錄結構

```
userscripts/   要安裝的腳本
tools/device/  實機驗收與安裝（接線的 iPhone）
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

## 授權

[MIT](LICENSE)
