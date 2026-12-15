# iOS Safari YouTube cleanup

English | [繁體中文](README.zh-TW.md)

A working setup for watching YouTube in **iPhone Safari** without Shorts, sponsored cards and the "Open in the YouTube app" banner, plus the experiment log that explains why each piece is the way it is.

## The setup (what actually works)

| Goal | Tool | Status |
|---|---|---|
| Hide Shorts (home, search, bottom tab) | [`userscripts/clean-youtube-v2.3.user.js`](userscripts/clean-youtube-v2.3.user.js) via the free **Userscripts** app | Verified on device |
| Hide the sponsored card on the home feed | same script | Verified on device (single observation) |
| Search results no longer spin forever | same script (fix is in v2.1+) | Reproduced on Mac, confirmed on device |
| Keep audio playing after leaving Safari | **Vinegar Classic** (paid, about US$1.99 as reported by the owner; check the App Store) → set video quality to **Audio Only** | Verified on device |
| Background playback that keeps the picture, plus album autoplay | `userscripts/clean-youtube-v2.4.user.js` + Vinegar Classic at normal quality (see [findings 4b](docs/findings.md)) | 24/24 in Mac simulation, not verified on device |
| Remove the "Open in the YouTube app" banner | **Uninstall (offload) the YouTube app.** No script can do it. | Verified on device |

### Install

1. Install **Userscripts** from the App Store, enable it in Settings → Apps → Safari → Extensions, allow `youtube.com`.
2. In the Userscripts app choose a directory under **On My iPhone** (not iCloud) and copy `clean-youtube-v2.3.user.js` into it (AirDrop or Files).
3. Open `m.youtube.com`. The bottom **Shorts** tab disappears when the script is active.
4. Install **Vinegar Classic**; in its settings pick **Audio Only** if you want background playback.
5. Optional: offload the YouTube app (Settings → General → iPhone Storage → YouTube → Offload App) to get rid of the banner.

## What does not work (so you do not retry it)

- Removing `<meta name="apple-itunes-app">` with a userscript, even injected at `document-start` before DOMContentLoaded.
- `?noapp=1`, "Request Desktop Website", Private Browsing.
- Keep-playing scripts that fake `visibilitychange`. Tab switching never paused the video, and leaving Safari is paused by iOS, not by the page.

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
