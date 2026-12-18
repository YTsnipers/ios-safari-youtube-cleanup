# iOS Safari YouTube cleanup

English | [繁體中文](README.zh-TW.md)

A working setup for watching YouTube in **iPhone Safari**: no Shorts, no sponsored cards, no "Open in the YouTube app" banner; sound keeps going when you leave and return, and the picture comes back on its own. The experiment log explains why each piece is the way it is.

## The setup (v3.16)

| Goal | Tool | On-device acceptance result |
|---|---|---|
| Hide Shorts (home, search, bottom tab), the home-feed sponsored card; search no longer spins forever | [`clean-youtube-v3.16.user.js`](userscripts/clean-youtube-v3.16.user.js) (`ui` module) via the free **Userscripts** app | Works |
| Keep playing when switching apps or locking (picture kept) | `play` module + **Vinegar** (the new one, not Classic; paid, check the App Store for the price) | 6 switches: 0 ms sound gap, 0 system pauses |
| No sound stall when returning to Safari | `play` module (sound and picture split into two elements, see below) | Sound stops 20–70 ms on return |
| Picture comes back after returning | same | Moving and in sync within 1.5 s |
| Albums and Mixes advance to the next track (also in background) | Vinegar setting **Autoplay Next Video**; the script only presses play when the next track loads but does not start in background; no "Video paused. Continue watching?" prompt after a long idle | Works |
| Plays all night without the page reloading | Each track frees the previous picture buffer (up to v3.14 one stayed per track, about 12 MB; after 6–7 hours iOS killed the page at 1.5 GB and it reloaded muted) | After 2 tracks, 0 old buffers left |
| Starts playing after a reload | Muted autoplay; the first tap turns sound on (iOS does not allow audible playback before a tap) | Starts in about 1.4–1.8 s |
| Tap the video, pause/play, drag the timeline | System media controls (enabled by Vinegar) | A tap does not pause; play is audible at once; a drag stays where released |
| Remove the "Open in the YouTube app" banner | **Uninstall (offload) the YouTube app.** No script can do it. | Works |

### Install

1. Install **Userscripts** from the App Store, enable it in Settings → Apps → Safari → Extensions, allow `youtube.com`.
2. In the Userscripts app choose a directory under **On My iPhone** (not iCloud), copy `clean-youtube-v3.16.user.js` into it (AirDrop or Files) and **delete older versions** (if two copies run, the second one's playback module disables itself).
3. Open `m.youtube.com`. The bottom **Shorts** tab disappears when the script is active.
4. Install **Vinegar**, enable only **Vinegar** in Safari extensions (turn off Vinegar Classic), and turn on **Autoplay Next Video** in its settings.
5. Optional: offload the YouTube app (Settings → General → iPhone Storage → YouTube → Offload App) to get rid of the banner.

## Two modules

The top of the script has one switch line:

```js
const CYT = { ui: true, play: true };
```

| Module | Does | If set to false |
|---|---|---|
| `ui` | Shorts, sponsored cards, search spinner | UI goes back to stock; playback unaffected |
| `play` | sound/picture split, background resume, background next track, autoplay after reload, log | back to stock behaviour: pauses when leaving, stalls on return |

## How playback avoids stalls

**Why:** when you return to Safari, iOS rebuilds the picture, and a `<video>` holds its sound until the first frame is ready, so every return stalls. An element with sound only does not wait.

**How:** each video is split into two elements.

1. When YouTube hands video data to MediaSource, the script redirects it to a second `<video data-mirror>` with its own MediaSource.
2. The original `<video>` (the main element) keeps only the sound. Leaving and returning never wait for a picture, so the sound does not break.
3. The mirror sits on top and follows the main element every 0.25 s (position, play/pause, rate). After a return the picture catches up on its own; the sound is not affected.
4. Finger actions land on the mirror (dragging the timeline, pause, play); the script forwards them to the main element. Only actions within 1.5 s of a finger touch count, so iOS background pauses are not forwarded.
5. Pointer, mouse and touch events on the mirror stop at the mirror and do not reach YouTube's player. Otherwise YouTube's double-tap-to-seek reads a single tap as pause (the v3.11–v3.12 bug).
6. The first switch to the home screen does not pause: before the main element first plays, the script makes WebKit record an "invisible autoplay" interruption. When iOS later sees that an interruption already exists, it does not pause on entering the background.
7. If the main element reports playing with enough data but its time does not move, an in-place seek restarts it (triggered by reload → leave without tapping → return → pause/play).

## Known limits

| Situation | Cause |
|---|---|
| A new video takes 0.4–1.6 s to start, about 5 s with an ad | YouTube's server-side ad countdown and first download; the script cannot change it |
| After a reload, leaving before any tap keeps the sound muted | iOS does not allow audible playback before a tap; unmuting in the background makes the system pause it at once. One tap after returning turns sound on |
| The first return right after opening a new video sometimes stalls 0.1–0.3 s | Present in older versions too; cause not found |
| Memory over a full night of playback is not yet measured | Only 40 track changes in a row were tested (642 MB; the iOS limit is about 1.5 GB) |

Cause, fix and how to re-verify each problem: [docs/problems.zh-TW.md](docs/problems.zh-TW.md) (Traditional Chinese).

## Log

The bottom-left box appears for 8 s only on errors (lines containing `⚠`, `出錯`, `失敗` or `放棄`). The full log is kept in the page's `sessionStorage` (`cyt-log`) and survives a reload.

| Log | Meaning |
|---|---|
| `暫停（點擊）` | a pause within 1 s of a tap on the page |
| `暫停（系統）` | iOS or Vinegar paused (not through page code) |
| `暫停（JS）` | page code paused (YouTube or a script) |
| `第一次點擊：開聲音` | first tap after a reload; sound turned on |
| `畫面上按暫停` / `畫面上按播放：有聲直接播` | system control button, forwarded to the main element |
| `拖畫面進度條 → seconds` | timeline dragged; the sound followed |
| `續播（…）` | paused by the system on leaving; the script resumed it |
| `回來量測：…` | sound gap and stall measured after a return |
| `⚠ 卡住（播放中但時間沒走）` | main element playing but time not moving |
| `卡住：資料在，原地跳一下` | stuck with data loaded; the script seeked in place |

## What does not work (so you do not retry it)

- Removing `<meta name="apple-itunes-app">` with a userscript, even injected at `document-start` before DOMContentLoaded.
- `?noapp=1`, "Request Desktop Website", Private Browsing.
- Unmuting in the background on a page that has never been tapped: iOS pauses it at once (verified on device).
- Advancing tracks from the script with Vinegar Classic: every navigation became a full reload on iPhone, and music videos have no HLS URL, so playback fell into Fallback mode (v2.5–v2.9).

Details, numbers and the reasoning are in [docs/findings.md](docs/findings.md).

## On-device acceptance

Every release runs the full acceptance suite on a cabled iPhone and ships only if everything passes.

```bash
tools/device/ship.sh userscripts/clean-youtube-v3.16.user.js
```

It needs `ios_webkit_debug_proxy` (Safari Web Inspector access) and `pymobiledevice3` (app switching, screenshots); the phone needs Developer Mode and Safari Web Inspector on. The checks live in [`tools/device/accept.mjs`](tools/device/accept.mjs): autoplay after reload, opening a new video, 6 rounds of leave/return stalls, timeline dragging, pause then switch, next track, leaving without a tap, tap does not pause, pause then play, next track after a long idle (foreground and background).

## Repository layout

```
userscripts/   the script to install
tools/device/  on-device acceptance and install (cabled iPhone)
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

## License

[MIT](LICENSE)
