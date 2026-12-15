# 實驗紀錄（2026 年 12 月）

[English](findings.md)

環境：iPhone Safari 開 `m.youtube.com`，Userscripts App（iOS Safari 網頁擴充）、Vinegar / Vinegar Classic。Mac 重現用 Playwright 1.65 + WebKit，裝置模擬 `iPhone 15`。

## 1. 搜尋結果一直轉圈

**症狀。** 在 Safari 搜尋 YouTube，偶爾會一直載入、一直重新整理。

**原因（Mac 重現）。** 搜尋頁所有結果都在同一個 `ytm-item-section-renderer` 裡。v2.0 腳本只要整個區塊含有任何 `/shorts/` 連結，就把整塊隱藏。區塊被隱藏後頁面高度塌縮，「載入更多」的哨兵一直在畫面內，YouTube 就一直請求下一頁。

| 版本 | 18 秒內搜尋請求數 | 頁面高度 |
|---|---|---|
| v2.0 | 4 → 19，持續上升 | 659 px |
| v2.1 以上 | 2，不再增加 | 約 4843 px |

**修正（v2.1）。** 只隱藏 reel-shelf 容器和個別 Shorts 項目，不再隱藏整個區塊。

**狀態。** 修正後機主在手機確認。原本規劃的 3 個關鍵字 × 2 次重測，機主回報已驗證，沒有給數字。

## 2. 搜尋結果裡的 Shorts 沒被隱藏

搜尋結果的 Shorts 用另一種元素 `ytm-shorts-lockup-view-model`，結構是
`a < ytm-shorts-lockup-view-model < div < div < div < grid-shelf-view-model < lazy-list < ytm-item-section-renderer`。
原本的項目選擇器只有 `ytm-shorts-lockup-view-model-v2`，現在兩個都有。手機確認有效。

## 3. 首頁贊助商卡片

用手機探針找出元素鏈：
`div < badge-shape < yt-metadata-badge-renderer < ytm-badge-supported-renderer < div < a < div < div < div < ytm-media-item`。
badge 文字符合 `贊助商廣告 | 赞助商广告 | Sponsored | Ad | 廣告` 時，腳本隱藏外層的 `ytm-rich-item-renderer` / `ytm-media-item`。
Mac 上的模擬 DOM 測試有隱藏目標卡片，沒誤傷「Adventure Time」和「Live」。無頭 WebKit 看不到真實廣告，所以實際效果只有一次手機觀察。

## 4. 離開 Safari 後影片暫停

- 在 Safari **內部切分頁**不會暫停（關掉保持播放腳本也一樣）。
- 回到**主畫面**時，有畫面的影片會被暫停。iOS/WebKit 會在背景中斷這類播放，子母畫面和 AirPlay 例外。這是模型討論的說法，與觀察一致，這裡沒有一手來源。
- Userscripts 蓋不過 iOS 層的行為。在 Mac 上偽造 `hidden=true` 與 `visibilitychange` 的實驗，只證明 YouTube 自己的 JavaScript 在那種情況會停播。那一層不是真正的問題，保持播放腳本（`tools/repro/keep.js`）最後證明不需要。
- 解法：**Vinegar Classic** 有 **Audio Only**。新版「Vinegar」設定頁只有顯示工具列、自動播放下一部、影片畫質（自動、144p 到 4320p）、字幕，沒有 Audio Only。機主確認 Audio Only 可在背景繼續播放。

### 4b. 保留畫面的背景播放與專輯連播（v2.4，手機未驗證）

WebKit 原始碼（`HTMLMediaElement.h`、`MediaSessionManagerIOS.mm`，main 分支）的事實：

- 只有 `<video>` 會回報 `hasVideo()`；`<audio>` 就算播影片網址，類型仍是 Audio。
- iOS 對 Audio 類型不設背景與鎖屏限制；VideoAudio 有 `BackgroundProcessPlaybackRestricted`、`SuspendedUnderLockPlaybackRestricted`。子母畫面只解除前者，所以鎖屏仍會停。
- 有聲影片開始播放時，會暫停其他不能同時播的媒體（`ConcurrentPlaybackNotPermitted`）；靜音影片屬 Video 類型，不會擠掉 `<audio>`。
- 新版 WebKit 預設開啟 `RequiresUserGestureToStartAudiblePlaybackWhenHidden`：頁面隱藏時，暫停中的元素不准開始有聲播放。例外有兩個：上一首有手勢解鎖過、且 `ended` 後 1 秒內起播（`MediaFinishedGrace`）；或先靜音起播、播起來後再開聲音（限制只管「從暫停開始」）。v2.4 背景換曲兩條都用。

v2.4 的做法：第一次觸控後，隱藏的 `<audio>` 播 Vinegar `<video>` 的同一個網址，負責出聲；`<video>` 靜音，只負責畫面並跟著聲音對時。切背景、鎖屏時系統只暫停畫面。清單順序從 `/youtubei/v1/next` 取得；一首播完由 `<audio>` 換下一首。在背景時先切頁，讓 Vinegar 先產生下一首的網址。

排除的路線：自己向 `/youtubei/v1/player`（IOS client）要音訊網址。音樂類影片下載約 1 MB 後回 403（要 PO token）。IOS 與 MWEB 都沒有 HLS 網址，ANDROID_VR、TVHTML5 回 LOGIN_REQUIRED。

驗證：`tools/repro/bg24.mjs` 用 Playwright WebKit、真的 m.youtube.com、`fake_vinegar.js` 假 Vinegar 與本機測試影片，24 項全過（連三輪），並經兩輪 Gemini 審查修正。iOS 真正的背景與鎖屏行為，以及 Vinegar 是否在背景載入下一首，都要手機實測。代價是同一支影片下載兩份，流量約加倍。

## 5. 「Open in the YouTube app」橫幅

**結論：原因是手機裡裝了 YouTube App。卸載（Offload）App 後橫幅消失。**

測試依序如下：

| # | 測試 | 結果 |
|---|---|---|
| 1 | 在 `document-end` 搜尋整個 DOM 找橫幅文字 | 找不到，頁面裡也沒有「Open App」按鈕 |
| 2 | 伺服器 HTML | 手機與桌面 UA 都含 `<meta name="apple-itunes-app" content="app-id=544007664, ...">` |
| 3 | 腳本在 `document-start` 刪這個 meta | 橫幅還在 |
| 4 | 量 Userscripts 注入時間 | 注入於 409 ms 與 542 ms；`responseEnd` 1128 / 825 ms；DOMContentLoaded 1164 / 839 ms；`readyState` 為 `loading`、`<head>` 已存在。其中一次注入時 meta 已存在，另一次還沒出現 |
| 5 | v2.3：即時、不 debounce 的 `MutationObserver` 刪 meta | 橫幅還在。Mac 上有腳本時 DOMContentLoaded 的 meta 數從 1 變 0 |
| 6 | 「請求桌面版網站」 | 橫幅還在 |
| 7 | `?noapp=1`（YouTube 的 `apple-app-site-association` 排除帶 `noapp` 查詢的網址） | 橫幅還在 |
| 8 | Safari **無痕分頁** | 橫幅還在 |
| 9 | **卸載 YouTube App** | **橫幅消失** |

解讀：橫幅由 Safari 自己畫在頁面之外，並與「已安裝、且與網域關聯的 App」綁定。這與三個模型中的兩個一致（GLM-5.3、Gemini 4 Neon：Universal Links 橫幅，沒有關閉鈕，無痕分頁也會出現）。DeepSeek V4 Pro 主張是 meta 觸發的 Smart App Banner，測試 3、5、8 與它矛盾。Safari 具體由哪個元件畫出橫幅，**沒有**驗證。

想保留 App 又去掉橫幅的剩餘做法（都未驗證，來自模型討論）：重裝前用 MITM 代理擋掉 `apple-itunes-app` meta，或從主畫面捷徑開 YouTube（會失去 Vinegar 與 Userscripts）。

## 6. 尚未解決的事

- iOS 確切版本，以及其他版本是否行為不同。
- Vinegar 與 Vinegar Classic 的價格與確切命名。機主回報約 US$1.99；App Store 更新說明寫「Vinegar is now Vinegar Classic」和「Extract is now Vinegar」。

## 7. 方法備註

- 用語言模型討論（無頭 Claude Opus 5.5、Antigravity `agy`、Devin CLI 上的 DeepSeek V4 Pro、Gemini 4 Neon、GLM-5.3）產生假設。它們對 WebKit 內部與 App Store 細節的說法，在手機實測前一律視為未驗證。
- 兩個模型對橫幅類型的判斷互相矛盾。決定性證據來自手機測試，不是模型。
