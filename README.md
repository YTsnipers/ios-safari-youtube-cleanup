# iOS Safari YouTube cleanup

English | [繁體中文](README.zh-TW.md)

A working setup for watching YouTube in **iPhone Safari** without Shorts, sponsored cards and the "Open in the YouTube app" banner, plus the experiment log that explains why each piece is the way it is.

## The setup (what actually works)

| Goal | Tool | Status |
|---|---|---|
| Hide Shorts (home, search, bottom tab) | [`userscripts/clean-youtube-v2.17.user.js`](userscripts/clean-youtube-v2.17.user.js) via the free **Userscripts** app | Verified on device |
| Hide the sponsored card on the home feed | same script | Verified on device (single observation) |
| Search results no longer spin forever | same script (fix is in v2.1+) | Reproduced on Mac, confirmed on device |
| Background playback that keeps the picture (switching apps, locking) | same script + **Vinegar** (the new one, not Classic; paid, about US$1.99, check the App Store) | v2.11 verified on device. From v2.17 sound plays from a hidden `<audio>` (audio split, see below), so it does not stop on leaving or returning (Mac simulation: 5 switches, 0 pauses; not verified on device) |
| Albums and Mixes advance to the next track (also in background) | Vinegar setting **Autoplay Next Video**; the script only presses play when the next track loads but does not start in background | Verified on device |
| Starts playing after a reload | same script (v2.16+): starts muted, calls play() directly if YouTube did not start; first tap anywhere turns sound on. iOS does not allow audible playback on a fresh page before a tap; in Low Power Mode even muted playback needs a tap | Mac simulation passes, not verified on device |
| Remove the "Open in the YouTube app" banner | **Uninstall (offload) the YouTube app.** No script can do it. | Verified on device |

### Install

1. Install **Userscripts** from the App Store, enable it in Settings → Apps → Safari → Extensions, allow `youtube.com`.
2. In the Userscripts app choose a directory under **On My iPhone** (not iCloud) and copy `clean-youtube-v2.17.user.js` into it (AirDrop or Files) and delete older versions (if two copies run, the second disables itself).
3. Open `m.youtube.com`. The bottom **Shorts** tab disappears when the script is active.
4. Install **Vinegar**, enable only **Vinegar** in Safari extensions (turn off Vinegar Classic), and turn on **Autoplay Next Video** in its settings.
5. Optional: offload the YouTube app (Settings → General → iPhone Storage → YouTube → Offload App) to get rid of the banner.

## How the audio split works (v2.17)

iOS treats a `<video>` with a picture as a video element: it is paused in the background, and when the picture is rebuilt on return its sound stops too. A plain `<audio>` has no such restriction (the old Vinegar Classic "Audio Only" mode was gap-free for the same reason).

1. YouTube feeds audio data into a MediaSource audio SourceBuffer.
2. The script intercepts those calls and copies the same data into a hidden `<audio>`.
3. The `<video>` is really muted and only shows the picture; the `muted` value YouTube reads is managed by the script.
4. The `<audio>` follows the video's play, pause, seek and rate; a lock-screen pause of the `<audio>` pauses the video.
5. When picture and sound drift more than 0.3 s apart, the picture jumps to the sound's position (at most once every 3 s).

Log lines:

| Log | Meaning |
|---|---|
| `音訊分流：開 audio/...` | split started; sound now comes from `<audio>` |
| `⚠ 音訊分流關閉：…（退回 <video> 出聲）` | split failed and fell back to v2.16 behaviour (hitches return); after two failures on a page it stops trying |
| `⚠ 沒抓到音訊 SourceBuffer…` | YouTube's MediaSource is not on the main page; no split |
| `畫面落後Xms，對齊聲音` (or 超前) | picture jumped to the sound's position |
| `聲音：… 失敗 NotAllowedError（等第一次點擊）` | iOS blocked `<audio>` playback; tap the page once |

## What does not work (so you do not retry it)

- Removing `<meta name="apple-itunes-app">` with a userscript, even injected at `document-start` before DOMContentLoaded.
- `?noapp=1`, "Request Desktop Website", Private Browsing.
- Blocking only the `visibilitychange` event. The new Vinegar uses YouTube's own player, which reads `document.visibilityState` and resets the stream when hidden; the getter itself has to be overridden (v2.11+).
- Advancing tracks from the script with Vinegar Classic: every navigation became a full reload on iPhone, and music videos have no HLS URL, so playback fell into Fallback mode (v2.5–v2.9).

Details, numbers and the reasoning are in [docs/findings.md](docs/findings.md).

## Repository layout

```
userscripts/   the script to install
tools/probes/  on-device probe scripts (show an alert with measurements)
tools/repro/   Playwright (WebKit, iPhone 15 profile) scripts that reproduce the DOM and search-loop behaviour on a Mac
docs/          findings in English and Traditional Chinese
```

Reproduce the search-loop bug on a Mac:

```bash
cd tools/repro && npm install && npx playwright install webkit
node search.mjs v20   # old behaviour: request count keeps climbing
node search.mjs v21   # fixed behaviour: request count stays flat
```

## Caveats

- Selectors depend on YouTube's current mobile DOM (December 2026). They will break when YouTube changes its markup.
- Several claims in the findings come from language-model discussions (DeepSeek, GLM, Gemini, Opus). They are marked **unverified** wherever they were not tested on the device.
- The Mac reproduction cannot show Safari's native banner, iOS background-playback rules or home-feed ads.

## License

[MIT](LICENSE)
