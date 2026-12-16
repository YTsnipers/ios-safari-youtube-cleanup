# CLAUDE.md — ios-safari-youtube-cleanup

使用者只在 iPhone Safari 上用（m.youtube.com + Userscripts + Vinegar）。他不動手驗收：每個改動由 agent 接線實機測完才交付。

## 規則表（每條配上誰在擋）

| # | 規則 | 誰在擋 | 抓到過的錯 |
|---|---|---|---|
| 1 | 交付腳本只走 `tools/device/ship.sh <檔>`：版本同步 → 實機安裝 → 實機全套驗收 → 全過才複製到 ~/Downloads | ship.sh（版本不同步 exit 2；驗收沒過不複製） | 沒實機測就交付、版本號三處不一致 |
| 2 | 修 bug 不刪驗收項；新 bug 先加一項會在舊版失敗的驗收，再修 | accept.mjs（v3.8 第 4 項失敗、v3.10 第 4b/4c 失敗，已實證） | 一修就退化 |
| 3 | 驗收要走**使用者的路徑**，不是 API 捷徑：先用 `elementFromPoint` 確認手指會落在哪個元素，再對那個元素操作。只叫 `movie_player.seekTo()` 的驗收不算數 | accept.mjs 4b（手指落點＝看得到的進度條）、4c（對手指下的元素改時間，聲音要跟過去） | 第 4 項用 seekTo 全過，使用者手指拖兩次都壞（v3.10） |
| 4 | 驗收只在 Safari 的 m.youtube.com/watch 內操作，只點 `ytm-media-item a.media-item-thumbnail-container` | accept.mjs `GUARD`、`SAFE_LINK` | 點到「打開 App」跳 App Store |
| 5 | 不請使用者驗收。需要真手指的項目，先寫成規則 3 的落點＋模擬檢查；真的做不到才請他，而且只請一次、說清楚要做的單一動作 | 判斷題（無機械檢查） | 一再請他拖、他說「不要一直叫我驗收」 |
| 6 | 要讓使用者碰的實驗，用 `install.sh` 裝成腳本（重新整理還在）；`ev.mjs` 直接改頁面只給自己量測用 | 判斷題 | 臨時改的頁面被重新整理洗掉，使用者測到舊行為；臨時 MutationObserver 跟 Vinegar 互搶把頁面卡死 |
| 7 | 影像元素（`data-mirror`）上的使用者操作（拖進度、暫停、播放）轉給主元素；只認手指 1.5 秒內碰過的，系統背景暫停不轉 | accept.mjs 3c（離開不被暫停）、4c | — |

## 已知驗收項沒過

例外只寫在 `accept.mjs` 的 `KNOWN`（理由、核准日、到期日），過期自動恢復擋交付。沒有使用者核准不准加。

- 2（點新影片 ≤ 300ms）：已列 `KNOWN`（2026-12-16 使用者核准，2027-03-16 到期）。原因：YouTube 伺服器端廣告倒數＋首段下載，實測 0.4～1.6s，廣告時段 5s。照量照印，不擋交付。
- 3b 偶發：剛點完新影片後第一次切回停 0.1～0.2s，v3.10 同樣有（基準實測）。**沒核准，照樣擋。**
- 1 偶發：重新整理到開播，v3.11、v3.12 各量 6 次都落在 1.4～1.8s，全套跑時偶爾 2.0～2.8s 超線（網路尾巴）。accept.mjs `RETRY` 只重跑這一項一次，兩次都超才擋。
- 6：Mix 換曲中間插廣告時下一首晚 10 秒才開；已改成等到換曲就走、最多 25 秒，不再誤判。

## 驗收速度

全套約 2 分鐘（v3.12 前約 4 分鐘）。做法：固定等待改成 `until()`「等到條件成立就走」；偶發失敗只重跑那一項。
- 新驗收項一律用 `until()`，不寫固定 `sleep` 等結果。
- `RETRY` 不准放第 3 組（切換卡頓）：偶發卡頓正是使用者要抓的，重跑會藏起來。

## 實機工具

- `tools/device/ev.mjs '<JS>' [分頁關鍵字]`：在手機分頁執行 JS（需 ios_webkit_debug_proxy；連線逾時就重開 proxy）。
- `tools/device/install.sh <檔>`：裝到 Userscripts（按名字找後台頁，Safari 重開代號會換）。
- 截圖：`uvx --python 3.13 pymobiledevice3 developer dvt screenshot <png>`。
- 刪 cookie 會清掉 YouTube 推薦；不可逆操作的備份要等使用者確認才刪。
