# iOS Safari YouTube cleanup

English | [繁體中文](README.zh-TW.md)

A working setup for watching YouTube in **iPhone Safari** without Shorts, sponsored cards and the "Open in the YouTube app" banner, plus the experiment log that explains why each piece is the way it is.

## The setup (what actually works)

| Goal | Tool | Status |
|---|---|---|
| Hide Shorts (home, search, bottom tab) | [`clean-youtube-v3.0.user.js`](userscripts/clean-youtube-v3.0.user.js) (`ui` module) via the free **Userscripts** app | Verified on device |
| Hide the sponsored card on the home feed | same script (`ui`) | Verified on device (single observation) |
| Search results no longer spin forever | same script (`ui`, fix is in v2.1+) | Reproduced on Mac, confirmed on device |
| Background playback that keeps the picture (switching apps, locking) | `play` module + **Vinegar** (the new one, not Classic; paid, about US$1.99, check the App Store) | v2.11 verified on device; one short hitch when leaving |
| Sound never stops on leaving or returning (zero hitch) | `audio` module (experimental: sound plays from an `<audio>` that is not in the page, see below) | Mac simulation: 6 switches, 0 pauses (with a fake Vinegar); **not verified on device** |
| Albums and Mixes advance to the next track (also in background) | Vinegar setting **Autoplay Next Video**; the `play` module only presses play when the next track loads but does not start in background | Verified on device |
| Starts playing after a reload | `play` module: starts muted, calls play() directly if YouTube did not start; first tap turns sound on. iOS does not allow audible playback on a fresh page before a tap; in Low Power Mode even muted playback needs a tap | v2.16 verified on device |
| Remove the "Open in the YouTube app" banner | **Uninstall (offload) the YouTube app.** No script can do it. | Verified on device |

### Install

1. Install **Userscripts** from the App Store, enable it in Settings → Apps → Safari → Extensions, allow `youtube.com`.
2. In the Userscripts app choose a directory under **On My iPhone** (not iCloud) and copy `clean-youtube-v3.0.user.js` into it (AirDrop or Files) and **delete older versions** (if two copies run, the second one's playback module disables itself).
3. Open `m.youtube.com`. The bottom **Shorts** tab disappears when the script is active.
4. Install **Vinegar**, enable only **Vinegar** in Safari extensions (turn off Vinegar Classic), and turn on **Autoplay Next Video** in its settings.
5. Optional: offload the YouTube app (Settings → General → iPhone Storage → YouTube → Offload App) to get rid of the banner.

## What each module does (v3.0)

The top of the script has one switch line; the three modules are independent:

```js
const CYT = { ui: true, play: true, audio: true };
```

| Module | Does | If set to false |
|---|---|---|
| `ui` | Shorts, sponsored cards, search spinner | UI goes back to stock; playback unaffected |
| `play` | background resume, background next track, autoplay after reload, log box | background playback gets paused; `audio` log lines are not shown |
| `audio` | audio split (zero hitch, experimental) | back to v2.16 behaviour: one hitch when leaving, everything else the same |

**Debugging:** when something breaks, open the script in the Userscripts app, change `audio: true` to `audio: false`, save and reload. If the problem goes away, the split caused it; if not, it is the `play` module or Vinegar.

## How the audio split works (audio module)

iOS classes a `<video>` that has both a picture and sound as "video+audio": it is paused in the background, and its sound breaks when the picture is rebuilt on return. A muted `<video>` and a plain `<audio>` are not restricted this way (the old Vinegar Classic "Audio Only" mode was gap-free because the element had no picture at all).

1. YouTube appends audio data to the MediaSource audio SourceBuffer.
2. The script intercepts those calls and copies the same data to an `<audio>`. This `<audio>` is **not inserted into the page**, so Vinegar and YouTube cannot see or pause it (v2.17 put it in the page; it was paused from outside, which caused "press play, it pauses again").
3. The `<video>` is really muted and shows only the picture; YouTube reads a script-managed `muted` value.
4. The `<audio>` follows play, pause, seek and rate; when the lock screen pauses the `<audio>`, the video follows.
5. If the `<audio>` is paused from outside while in the foreground, the video keeps playing and the sound is restarted; the 3rd time within 10 s turns the split off and sound goes back to the `<video>`.
6. If picture and sound drift more than 0.3 s, the picture jumps to the sound position (at most once every 3 s).

Log lines (bottom-left box; `audio` module lines start with 「［聲］」):

| Log | Meaning |
|---|---|
| `暫停（點擊）` | you tapped to pause |
| `暫停（系統）` | iOS or Vinegar paused (a pause the script cannot intercept) |
| `暫停（JS）` | page code paused (YouTube or a script) |
| `［聲］分流開 audio/...` | split on, sound plays from the `<audio>` |
| `［聲］聲音開始（…）` | the `<audio>` started; the reason is in parentheses |
| `［聲］聲音被外部暫停 → 補播` | the `<audio>` was paused from outside in the foreground; restarted, video untouched |
| `［聲］⚠ 分流關閉：…（改回 <video> 出聲）` | split failed, back to v2.16 behaviour; after two failures on one page it stops retrying |
| `［聲］⚠ 沒抓到音訊 SourceBuffer…` | YouTube changed or its MediaSource is not on the main page; no split |
| `［聲］畫面落後Xms，對齊聲音` (or 超前) | picture jumped to the sound position |
| `［聲］聲音被暫停（鎖屏／控制中心）→ 畫面跟著停` | lock screen pause; the video followed |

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
