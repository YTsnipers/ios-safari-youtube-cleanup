# Findings (December 2026)

[繁體中文](findings.zh-TW.md)

Environment: iPhone Safari on `m.youtube.com`, Userscripts app (iOS Safari web extension), Vinegar / Vinegar Classic. Mac-side reproduction used Playwright 1.65 with WebKit and the `iPhone 15` device profile.

## 1. Search results spin forever

**Symptom.** Intermittently, a YouTube search in Safari keeps loading and refreshing.

**Cause (reproduced on Mac).** On search pages every result lives in one `ytm-item-section-renderer`. Script v2.0 hid a whole section if it contained any `/shorts/` link. The hidden section collapsed the page height, the "load more" sentinel stayed in view, and YouTube kept requesting the next page.

| Variant | Search requests over 18 s | Page height |
|---|---|---|
| v2.0 | 4 → 19, still climbing | 659 px |
| v2.1+ | 2, flat | about 4843 px |

**Fix (v2.1).** Hide only reel-shelf containers and individual Shorts items, never the whole section.

**Status.** Confirmed by the owner on device after the fix. The planned 3 keywords × 2 repetitions retest: the owner reported it verified, without numbers.

## 2. Shorts in search results were not hidden

Shorts in search results use a different element: `ytm-shorts-lockup-view-model`, nested as
`a < ytm-shorts-lockup-view-model < div < div < div < grid-shelf-view-model < lazy-list < ytm-item-section-renderer`.
The original item selector only had `ytm-shorts-lockup-view-model-v2`. Both are in the selector now. Confirmed on device.

## 3. Sponsored card on the home feed

Located with an on-device probe. The badge chain was
`div < badge-shape < yt-metadata-badge-renderer < ytm-badge-supported-renderer < div < a < div < div < div < ytm-media-item`.
The script hides the enclosing `ytm-rich-item-renderer` / `ytm-media-item` when the badge text matches `贊助商廣告 | 赞助商广告 | Sponsored | Ad | 廣告`.
A mock-DOM test on Mac hid the intended cards and left "Adventure Time" and "Live" alone. Headless WebKit showed no real ads, so the real effect rests on one on-device observation.

## 4. Video pauses when leaving Safari

- Switching **tabs inside Safari** never paused playback (confirmed with the keep-playing script off).
- Going to the **home screen** pauses video that has a picture. iOS/WebKit interrupts such playback in the background; Picture-in-Picture and AirPlay are exceptions. This comes from model discussion and matches the observation. It is not documented here from a primary source.
- Userscripts cannot override that iOS-level behaviour. A script that faked `hidden=true` and `visibilitychange` on Mac proved only that YouTube's own JavaScript stops playback in that case. That layer was not the real problem, and the keep-playing script (`tools/repro/keep.js`) turned out to be unnecessary.
- Fix: **Vinegar Classic** exposes **Audio Only**. The new "Vinegar" settings screen has Show Toolbar, Autoplay Next Video, Video Quality (Automatic, 144p to 4320p) and Subtitles, with no Audio Only option. Owner-confirmed that Audio Only keeps playing in the background.

### 4b. Background playback that keeps the picture, and album autoplay (v2.4, not verified on device)

Facts from WebKit source (`HTMLMediaElement.h`, `MediaSessionManagerIOS.mm`, main branch):

- Only `<video>` reports `hasVideo()`, so an `<audio>` element is media type Audio even when it plays a video URL.
- iOS puts no background or lock restriction on Audio. VideoAudio gets `BackgroundProcessPlaybackRestricted` and `SuspendedUnderLockPlaybackRestricted`. Picture-in-picture lifts only the first, so locking still stops it.
- An unmuted video that starts playing pauses other media that cannot play concurrently. A muted video is type Video and does not pause `<audio>`.
- Newer WebKit enables `RequiresUserGestureToStartAudiblePlaybackWhenHidden` by default: while the page is hidden, a paused element may not start audible playback. There are two exceptions. One is starting within 1 second of `ended` on an element that was unlocked by a gesture (`MediaFinishedGrace`). The other is starting muted and unmuting once playing, because the rule only covers starting from paused. v2.4 uses both for background track changes.

What v2.4 does: after the first tap, a hidden `<audio>` plays the same URL as Vinegar's `<video>` and carries the sound. The `<video>` is muted, shows the picture, and stays synced to the audio. Going to the background or locking pauses only the picture. Playlist order comes from `/youtubei/v1/next`, and `<audio>` advances when a track ends. In the background the page navigates ahead so Vinegar produces the next URL.

Rejected route: fetching audio URLs ourselves from `/youtubei/v1/player` (IOS client). Music content returns 403 after about 1 MB because a PO token is required. Neither IOS nor MWEB returns an HLS URL, and ANDROID_VR and TVHTML5 return LOGIN_REQUIRED.

Verification: `tools/repro/bg24.mjs` runs Playwright WebKit on the real m.youtube.com with a fake Vinegar (`fake_vinegar.js`) and local test media. All 24 checks passed in three consecutive runs, after two rounds of Gemini review fixes. Real iOS background and lock behaviour, and whether Vinegar loads the next track while in the background, still need a device test. Cost: the same video is downloaded twice, so bandwidth roughly doubles.

## 5. The "Open in the YouTube app" banner

**Result: caused by the YouTube app being installed. Uninstalling (offloading) the app removed it.**

What was tested, in order:

| # | Test | Result |
|---|---|---|
| 1 | Search the whole DOM for the banner text at `document-end` | Not found. No in-page "Open App" button either |
| 2 | Server HTML | Contains `<meta name="apple-itunes-app" content="app-id=544007664, ...">` for mobile and desktop user agents |
| 3 | Userscript removes that meta at `document-start` | Banner stays |
| 4 | Measure Userscripts injection time | Injected at 409 ms and 542 ms; `responseEnd` 1128 / 825 ms; DOMContentLoaded 1164 / 839 ms; `readyState` was `loading`, `<head>` existed. The meta was present at injection in one load and absent in the other |
| 5 | v2.3: immediate, un-debounced `MutationObserver` removing the meta | Banner stays. On Mac the meta count at DOMContentLoaded went from 1 to 0 with the script |
| 6 | "Request Desktop Website" | Banner stays |
| 7 | `?noapp=1` (YouTube's `apple-app-site-association` excludes URLs with a `noapp` query) | Banner stays |
| 8 | Safari **Private Browsing** | Banner stays |
| 9 | **Offload the YouTube app** | **Banner gone** |

Interpretation: the banner is drawn by Safari itself, outside the page, and is tied to an installed app that is associated with the domain. That matches two of three model opinions (GLM-5.3, Gemini 4 Neon: the Universal-Links banner, no close button, present in Private Browsing). DeepSeek V4 Pro argued for the meta-driven Smart App Banner; tests 3, 5 and 8 contradict it. Which exact Safari component draws it was **not** verified.

Options that remain if you want the app *and* no banner (all unverified, from model discussion): block the `apple-itunes-app` meta with a MITM proxy before reinstalling, or open YouTube from a Home Screen shortcut (loses Vinegar and Userscripts).

## 6. Things that were not resolved

- The exact iOS version, and whether behaviour differs on other versions.
- The price and exact naming of Vinegar vs Vinegar Classic. The owner reported about US$1.99. The App Store changelog read "Vinegar is now Vinegar Classic" and "Extract is now Vinegar".

## 7. Method notes

- Language-model discussions (headless Claude Opus 5.5, Antigravity `agy`, and Devin CLI with DeepSeek V4 Pro, Gemini 4 Neon, GLM-5.3) were used to generate hypotheses. Their claims about WebKit internals and App Store details were treated as unverified until a device test confirmed or contradicted them.
- Two different models contradicted each other on the banner type. The deciding evidence came from device tests, not from the models.
