# Problems and fixes

English | [繁體中文](problems.zh-TW.md)

Every problem hit so far: symptom, cause, fix, and how to verify it again. After an iOS, YouTube or Vinegar update, rerun the "Verify" column to see what still holds.

Last updated: 2026-12-18, script v3.16, iOS 27.2.1. The full experiments behind the interface problems are in [findings.md](findings.md).

## Running the checks

Connect the phone by cable, turn on Developer Mode and Safari Web Inspector, leave Safari on a YouTube video page, and run `ios_webkit_debug_proxy` on the Mac. The checks skip tracks, switch apps and reload the page.

```bash
node tools/device/accept.mjs          # full suite
node tools/device/accept.mjs 3,8      # groups 3 and 8 only (3b-3f are part of 3; other groups work the same way)
```

Status:

- **Verified**: run on the device, and an acceptance check guards against regressions.
- **Partly verified**: only some of it is confirmed; the gap is stated in the entry.
- **Open**: the cause or the fix is not known.

## Overview

| # | Problem | Fixed in | Verify | Status |
|---|---|---|---|---|
| 1 | Video pauses when switching to the home screen | v3.3, v3.6 | `accept.mjs 3` (3c) | Verified; one intermittent exception, see below |
| 2 | Sound stalls when returning to Safari | v3.9 | `accept.mjs 3` (3, 3b, 3d) | Verified |
| 3 | Paused on leaving, quick return: 3 extra seconds of silence | v3.16 | `accept.mjs 3` (3f) | Verified |
| 4 | Dragging the timeline does not move the sound | v3.11 | `accept.mjs 4` (4b, 4c) | Verified |
| 5 | Tapping the picture pauses the video | v3.13 | `accept.mjs 8` (8, 8b) | Verified |
| 6 | Reload, leave without tapping, return, press play: stuck for 14 s | v3.13 | `accept.mjs 7` (7b) | Verified |
| 7 | "Video paused. Continue watching?" after a long idle | v3.14 | `accept.mjs 9` | Verified |
| 8 | Overnight playback: iOS kills the page and it reloads muted | v3.15 | `accept.mjs 10` | Partly verified |
| 9 | Does not start playing after a reload | since v3.3 | `accept.mjs 1,7` | Verified; sound needs one tap |
| 10 | Search results spin forever | v2.1 | `tools/repro/search.mjs` | Verified |
| 11 | Shorts and sponsored cards | v2.x | Look at the home and search pages | Seen working on the phone; no automated check |
| 12 | "Open in the YouTube app" banner | Offload the app | Look at the top of the page | Verified; no script can do it |

## Playback

### 1. Video pauses when switching to the home screen

- **Cause**: when the app goes to the background, iOS pauses audible video and records an interruption. If an uncleared interruption already exists, iOS does not pause again. That is why pressing play once in Control Center makes every later switch seamless: it leaves such a record behind.
- **Fix**: plant one record at page load. Before the first `play()`, set `autoplay` on the video and hide it, so WebKit records an `InvisibleAutoplay` interruption. Then remove `autoplay`, show the video again, and play, in that order. The reverse order clears the record.
- **Fallback**: if iOS still pauses, the script restarts muted at once and turns the sound on after the page is hidden.
- **Log**: `免疫：已設（play 前）` means the record is planted; `續播（…）` means the fallback ran.
- **Open**: occasionally, after opening a new video, every switch away from that page gets paused by the system, losing about 0.17 s before playback resumes.

### 2. Sound stalls when returning to Safari

- **Cause**: if a `<video>` has a picture, WebKit holds its sound until the first frame is ready, from 0.1 s to several seconds.
- **Fix**: split it into two elements. The main element has sound only. The video data goes to a second, muted `<video data-mirror>` on top, which follows the main element.
- **Does not work**: turning the video track off on leave and on again on return (v3.5–v3.8). Dragging the timeline then gets stuck.
- **Cost**: about 50 MB more memory. It does not grow with track changes (see 8).
- **Measurement trap**: up to v3.15 the measurement also counted a blocked page as stalled sound. Check 3e makes sure the two are told apart. What is measured is whether playback time advances; speaker output was not recorded.

### 3. Paused on leaving, quick return: 3 extra seconds of silence

- **Cause**: the fallback's muted restart finished after the user was already back, and the script took the "never went to the background" path, which waits 3 s before turning the sound on.
- **Fix**: if the user is already back when the restart finishes, turn the sound on immediately.
- **Measured**: sound after 3212 ms in v3.15, 268 ms in v3.16.

### 4. Dragging the timeline does not move the sound

- **Cause**: the finger lands on the mirror's timeline, not the main element's.
- **Fix**: forward drag, pause and play from the mirror to the main element. Only actions within 1.5 s of a finger touch count, so pauses made by iOS are not forwarded.
- **Testing trap**: a test that only calls `movie_player.seekTo()` passes while real dragging is broken. Use `elementFromPoint` first to find the element under the finger.

### 5. Tapping the picture pauses the video

- **Cause**: the tap reaches YouTube's player, whose double-tap-to-seek reads a single tap as pause and calls `pauseVideo()` 0.25 s later.
- **Fix**: stop pointer, mouse, click and touch events at the mirror.
- **Testing trap**: send pointer events. Touch events alone do not reproduce it.

### 6. Reload, leave without tapping, return, press play: stuck for 14 s

- **Cause**: WebKit reports "playing" with enough data, but time does not advance. The deeper cause was not investigated.
- **Fix**: seek in place (`v.currentTime = v.currentTime`). Pressing play on the picture seeks first, then plays; in other cases stall detection does it after 0.4 s.

### 7. "Video paused. Continue watching?" after a long idle

- **Cause**: on a track change, YouTube sends the server the time since the last finger activity (`window._lact`). Past about 17 minutes, the next track comes with this prompt and pauses.
- **Fix**: set `_lact` to now at the moment a track ends. Do not change it all the time, because it also decides whether quality drops in the background.

### 8. Overnight playback: iOS kills the page and it reloads muted

- **Cause**: the tab exceeds the memory limit. The soft limit for a web page on iPhone is about 1.5 GB; above it, the page can be killed when the system runs low on memory. Up to v3.14, each track change left an old picture buffer behind, about 12 MB.
- **Fix**: revoke the old mirror's blob URL (`URL.revokeObjectURL`) when discarding it.

Controlled experiments on 2026-12-18, with a forced garbage collection before each reading:

| Experiment | With script v3.16 | Empty script (no features) |
|---|---|---|
| 40 track changes, mean of first 3 readings → mean of last 5 | 402 → 644 MB | 382 → 594 MB |
| Average growth per track | 5.9 MB | 6.1 MB |
| 8 full reloads, growth per reload | 44 MB | 34 MB |

- **Confirmed**: the two video elements cost a fixed 50 MB or so and do not accumulate. The remaining growth of about 6 MB per track happens without the script too.
- **Confirmed**: full reloads grow memory the most. With the debugging connection closed and the page reloading itself 10 times, it still went from 294 to 830 MB, so the measuring tools are not the cause. The two kills during testing (at about 1.6 GB) most likely came from repeated reloads piling up.
- **Not verified**: whether a real full night in the background stays under 1.5 GB. The runs above played each track for only a dozen seconds or so, in the foreground.
- **Open**: whether YouTube, Safari or an extension keeps the old pages alive.

To rerun:

```bash
mkdir -p /tmp/mem
node tools/repro/mem.mjs /tmp/mem/night.jsonl 120 240            # overnight: one reading every 2 min for about 8 h; read-only, does not interrupt playback
node tools/repro/mem_exp.mjs songs 40 /tmp/mem/exp.jsonl v3.16   # 40 track changes; interrupts playback
node tools/repro/mem_exp.mjs reload 8 /tmp/mem/exp.jsonl v3.16   # 8 reloads; interrupts playback
```

- Watch two things: whether the tab size (`分頁 …MB`) keeps climbing, and whether `pid` changes. A new pid means the page was killed and reopened.
- Start each run from a fresh web process, or it includes what the previous run left behind.
- [`auto_reload.user.js`](../tools/repro/auto_reload.user.js) is the experiment script for running without a debugging connection. Once installed it reloads the page 10 times by itself; reinstall the release script afterwards.

References: [WebKit 277848 (soft limit of about 1.5 GB)](https://bugs.webkit.org/show_bug.cgi?id=277848), [webkit-help (a kill at 1536 MB)](https://lists.webkit.org/pipermail/webkit-help/2021-September/004195.html), [WebKit 274637 (the limit cannot be raised)](https://bugs.webkit.org/show_bug.cgi?id=274637)

### 9. Does not start playing after a reload

- **Cause**: iOS does not allow audible playback on a page that has not been tapped.
- **Fix**: start muted and turn the sound on at the first tap.
- **Does not work**: forcing the sound on in the background. The system pauses the video at once.

## Interface

### 10. Search results spin forever

- **Cause**: an old version hid the whole search section if it contained any Shorts. The page became short, so YouTube kept loading the next page.
- **Fix**: hide only the Shorts items.

### 11. Shorts and sponsored cards

- **Fix**: hide them by YouTube's element names and the ad label text. A YouTube redesign can break this; update the selectors then.

### 12. "Open in the YouTube app" banner

- **Cause**: the YouTube app is installed. Safari draws the banner outside the page, where a script cannot reach it.
- **Fix**: offload the YouTube app.

## Still open

| Symptom | What is known |
|---|---|
| A new video takes 0.4–1.6 s to start, about 5 s with an ad | YouTube's ad countdown and first download; the script cannot change it |
| About 5 s of silence during a background track change | Measured on 2026-12-18; cause not investigated |
| Memory over a full night | See 8; not yet measured |
