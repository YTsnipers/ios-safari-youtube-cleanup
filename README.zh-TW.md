# iOS Safari YouTube 清理

[English](README.md) | 繁體中文

在 **iPhone Safari** 看 YouTube，去掉 Shorts、贊助商卡片和「Open in the YouTube app」橫幅的可用組合，加上一份實驗紀錄，說明每個做法為什麼是現在這樣。

## 可用的組合

| 目標 | 工具 | 狀態 |
|---|---|---|
| 隱藏 Shorts（首頁、搜尋、底部分頁） | 免費的 **Userscripts** App 跑 [`userscripts/clean-youtube-v2.3.user.js`](userscripts/clean-youtube-v2.3.user.js) | 手機實測有效 |
| 隱藏首頁贊助商卡片 | 同一支腳本 | 手機實測有效（只看過一次） |
| 搜尋結果不再一直轉圈 | 同一支腳本（v2.1 起修正） | Mac 重現、手機確認 |
| 離開 Safari 後繼續播放聲音 | **Vinegar Classic**（付費，機主回報約 US$1.99，請以 App Store 為準）→ 畫質選 **Audio Only** | 手機實測有效 |
| 保留畫面的背景播放、專輯自動下一首 | `userscripts/clean-youtube-v2.4.user.js` ＋ Vinegar Classic 一般畫質（見 [findings 4b](docs/findings.zh-TW.md)） | Mac 模擬 24/24 通過，手機未驗證 |
| 去掉「Open in the YouTube app」橫幅 | **卸載（Offload）YouTube App**。腳本做不到 | 手機實測有效 |

### 安裝

1. 從 App Store 安裝 **Userscripts**，到 設定 → App → Safari → 延伸功能 啟用並允許 `youtube.com`。
2. 在 Userscripts App 選一個放在「**在我的 iPhone 上**」的資料夾（不要放 iCloud），把 `clean-youtube-v2.3.user.js` 放進去（AirDrop 或 Files）。
3. 開 `m.youtube.com`。腳本生效時，底部的 **Shorts** 分頁會消失。
4. 安裝 **Vinegar Classic**；要背景播放就在設定選 **Audio Only**。
5. 選用：卸載 YouTube App（設定 → 一般 → iPhone 儲存空間 → YouTube → 卸載 App），橫幅就不會出現。

## 試過沒用的做法（不用再試）

- 用腳本刪 `<meta name="apple-itunes-app">`，即使在 `document-start`、DOMContentLoaded 之前注入也沒用。
- `?noapp=1`、「請求桌面版網站」、無痕分頁。
- 偽造 `visibilitychange` 的「保持播放」腳本。切分頁本來就不會暫停，離開 Safari 是 iOS 暫停的，不是網頁。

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
