// ==UserScript==
// @name         Clean YouTube (Shorts + App banner + background audio)
// @namespace    https://github.com/YTsnipers
// @version      2.14
// @description  Hide YouTube Shorts, Shorts tab, app banner; keep playing with picture when switching apps or locking; start playing on reload (m.youtube.com + Vinegar)
// @match        https://m.youtube.com/*
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
(function () {
  'use strict';
  const SHORTS_SHELF = 'ytm-reel-shelf-renderer,ytd-reel-shelf-renderer';
  const ITEM = 'ytm-video-with-context-renderer,ytm-compact-video-renderer,ytm-rich-item-renderer,ytm-shorts-lockup-view-model-v2,ytm-shorts-lockup-view-model';
  const PROMO = 'ytm-mealbar-promo-renderer,ytm-app-promo-renderer,ytm-app-promo-with-image-renderer,ytd-mealbar-promo-renderer';
  const AD_RE = /^(贊助商廣告|赞助商广告|Sponsored|Ad|廣告)(\s|$)/;
  const hide = (el) => { if (el && el.style.display !== 'none') el.style.display = 'none'; };

  function stripAppBannerMeta() {
    document.querySelectorAll('meta[name="apple-itunes-app"]').forEach((m) => m.remove());
  }

  function run() {
    document.querySelectorAll(SHORTS_SHELF).forEach(hide);
    document.querySelectorAll('a[href^="/shorts/"]').forEach((a) => hide(a.closest(ITEM)));
    document.querySelectorAll('ytm-pivot-bar-item-renderer').forEach((i) => {
      const label = (i.getAttribute('aria-label') || i.textContent || '').toLowerCase();
      if (label.includes('shorts')) hide(i);
    });
    document.querySelectorAll(PROMO).forEach(hide);
    document.querySelectorAll('ytm-badge-supported-renderer,yt-metadata-badge-renderer').forEach((b) => {
      if (AD_RE.test((b.textContent || '').trim())) hide(b.closest('ytm-rich-item-renderer') || b.closest('ytm-media-item'));
    });
  }

  // 2.3: 橫幅 meta 要在 Safari 解析完成前刪掉；即時（不 debounce）觀察，meta 一被插入就移除
  stripAppBannerMeta();
  new MutationObserver(stripAppBannerMeta).observe(document, { childList: true, subtree: true });
  let t = null;
  const schedule = () => { if (!t) t = setTimeout(() => { t = null; run(); }, 250); };
  const start = () => {
    run();
    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

// ===== 背景續播 =====
// 分工：畫面與「下一首」交給 Vinegar（YouTube 自己的播放器 + Autoplay Next Video）；本模組只補 iOS 的背景限制。
// 與 Vinegar 解耦：只用標準網頁介面（<video> 事件、document.visibilityState），不碰 Vinegar 的 DOM、class、設定。
// 依賴的前提（Vinegar 改版若打破，健康檢查那行會顯示）：① 頁面上有 <video>（不在 shadow DOM 裡）② 腳本跑在頁面環境。
//
// iOS 規則（WebKit MediaSessionManageriOS）：有畫面的 <video> 在 App 進背景那一刻被系統暫停一次，之後再 play() 不擋；
// 隱藏中的頁面不准把暫停的影片「有聲」起播，要靜音起播再取消靜音。
(function () {
  'use strict';
  if (location.hostname !== 'm.youtube.com') return;
  const VERSION = '2.14';
  const DEBUG = true; // 左下角顯示最近事件，手機測試用；確認正常後改 false
  // 冪等：同一頁只跑一份（例如舊版沒刪、或注入兩次）；第二份若再改寫 visibilityState 會讀到假值而失效
  if (window.__cytBg) return console.warn('[cyt] 已有 ' + window.__cytBg + ' 在跑，' + VERSION + ' 不啟動');
  window.__cytBg = VERSION;

  const LEAVE_WINDOW = 2000;  // 離開（離焦或變背景）前後這段內的系統暫停 → 視為切走造成，續播
  const JS_PAUSE_WINDOW = 1000; // pause() 呼叫後這段內的 pause 事件算 JS（YouTube／使用者按的）
  const NEXT_WINDOW = 20000;  // 背景曲終後這段內，下一首沒開播就幫忙開
  const MAX_KICKS = 3;        // 每次切走、每首結束，最多補按幾次（避免跟 iOS 或 Vinegar 互搶）
  const AUTOSTART = [3000, 12000]; // 新開／重新整理的觀看頁：這段時間內還沒在播就幫忙開

  // ---- 可觀測性：左下角日誌（毫秒），跨換頁保留在 sessionStorage ----
  let lines = [];
  try { lines = JSON.parse(sessionStorage.getItem('cyt-log') || '[]'); } catch (e) {}
  let badge = null;
  function log(msg) {
    if (!DEBUG) return;
    const d = new Date();
    lines.push(d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0') + ' ' + msg);
    if (lines.length > 12) lines.shift();
    try { sessionStorage.setItem('cyt-log', JSON.stringify(lines)); } catch (e) {}
    if (!document.body) return;
    if (!badge || !badge.isConnected) {
      badge = document.createElement('div');
      badge.style.cssText = 'position:fixed;left:2px;bottom:56px;z-index:2147483647;max-width:72vw;font:9px/1.3 -apple-system,monospace;color:#fff;background:rgba(0,0,0,.7);padding:2px 4px;border-radius:3px;pointer-events:none;white-space:pre-wrap';
      document.body.appendChild(badge);
    }
    badge.textContent = lines.join('\n');
  }

  const now = () => Date.now();
  const isVideo = (v) => v && v.tagName === 'VIDEO' && !!(v.currentSrc || v.src);

  // ---- 讓 YouTube 以為頁面一直在前景（它發現背景會把串流重設）；腳本自己用原本的 getter 判斷真實狀態 ----
  const visDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
  const visible = () => (visDesc ? visDesc.get.call(document) : document.visibilityState) === 'visible';
  try {
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => 'visible' });
    Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => false });
  } catch (e) {}

  // ---- 分辨誰暫停的：YouTube／使用者都經 video.pause()；iOS 系統暫停不經 JS ----
  const jsPauseAt = new WeakMap();
  const origPause = HTMLMediaElement.prototype.pause;
  HTMLMediaElement.prototype.pause = function () { jsPauseAt.set(this, now()); return origPause.apply(this, arguments); };
  const bySystem = (v) => now() - (jsPauseAt.get(v) || 0) > JS_PAUSE_WINDOW;

  // ---- 唯一的「補按播放」：前景直接播；背景（或被擋）改靜音起播 → 取消靜音。play() 對播放中的影片無作用，重複呼叫無害 ----
  function kick(v, why) {
    const t0 = now(), wasMuted = v.muted;
    const done = (how) => log(why + '：' + how + ' ' + (now() - t0) + 'ms');
    const mutedPlay = () => { v.muted = true; return v.play().then(() => { if (!wasMuted) v.muted = false; done('靜音起播'); }); };
    const p = visible() || wasMuted ? v.play().then(() => done('直接播'), () => (v.paused ? mutedPlay() : null)) : mutedPlay();
    p.catch((e) => { v.muted = wasMuted; log(why + '：被擋 ' + e.name); });
  }

  // ---- 規則 1：切走前後 LEAVE_WINDOW 內的系統暫停 → 立刻續播（不等 visibilitychange，那段等待就是卡一秒） ----
  // 三個事件（pause、blur、visibilitychange）誰先到都一樣，都只呼叫 check()。
  let leftAt = 0, lastPause = null, kicks = 0;
  function check(why) {
    const v = lastPause && lastPause.v;
    if (!v || !v.paused || v.ended || !bySystem(v)) return;
    if (!leftAt || Math.abs(lastPause.at - leftAt) > LEAVE_WINDOW) return;
    if (kicks >= MAX_KICKS) return log('續播放棄（已試 ' + MAX_KICKS + ' 次）');
    kicks++;
    kick(v, '續播（' + why + '）');
  }
  const leave = (why) => { if (!leftAt) leftAt = now(); log(why); check(why); };
  const back = (why) => { if (leftAt) log(why); leftAt = 0; kicks = 0; };
  document.addEventListener('pause', (e) => {
    if (!isVideo(e.target) || e.target.ended) return;
    lastPause = { v: e.target, at: now() };
    log('暫停（' + (bySystem(e.target) ? '系統' : 'JS') + '）');
    check('切走時被系統暫停');
  }, true);
  window.addEventListener('blur', () => leave('離開焦點'), true);
  window.addEventListener('focus', () => back('回到焦點'), true);
  window.addEventListener('visibilitychange', (e) => {
    e.stopImmediatePropagation(); // YouTube 收不到；配合上面改寫的 visibilityState
    if (visible()) back('回前景'); else leave('切到背景');
  }, true);

  // ---- 規則 2：背景曲終後，下一首已載入卻沒開播（iOS 擋掉 YouTube 在隱藏頁的有聲 play）→ 幫忙開 ----
  let endedAt = 0, playedSinceEnd = true, helps = 0;
  document.addEventListener('ended', (e) => {
    if (!isVideo(e.target)) return;
    log('本首結束' + (visible() ? '' : '（背景）') + '，交給 Vinegar 換下一首');
    endedAt = now(); playedSinceEnd = false; helps = 0;
  }, true);
  setInterval(() => {
    if (playedSinceEnd || visible() || now() - endedAt > NEXT_WINDOW || helps >= MAX_KICKS) return;
    const v = [...document.querySelectorAll('video')].find((x) => isVideo(x) && x.paused && !x.ended && x.readyState >= 2);
    if (v) { helps++; kick(v, '背景下一首'); }
  }, 1000);

  // ---- 規則 3：新開／重新整理的觀看頁自己開始播 ----
  // iOS 不准新頁面在使用者點過之前有聲播放（WebKit RequireUserGestureForAudioRateChange），網頁無法繞過；
  // 所以用 YouTube 播放器自己的 mute()+playVideo() 靜音起播，使用者第一次點畫面任何地方時 unMute()。
  // 只在本頁還沒被點過時做；換頁（點影片）前一定有點擊，所以只影響新開與重新整理。
  let touched = false, autoMuted = false;
  const firstTouch = () => {
    if (touched) return;
    touched = true;
    if (!autoMuted) return;
    const mp = document.getElementById('movie_player'), v = document.querySelector('video');
    if (mp && mp.unMute) mp.unMute();
    if (v) v.muted = false; // 只開聲音、不碰播放／暫停：第一下可能就是按暫停
    log('第一次點擊：開聲音');
  };
  window.addEventListener('touchend', firstTouch, { capture: true, passive: true }); // iOS 在 touchend／click 才算手勢
  window.addEventListener('click', firstTouch, true);
  if (/^\/watch/.test(location.pathname)) {
    const t0 = now();
    const tick = setInterval(() => {
      const v = document.querySelector('video'), mp = document.getElementById('movie_player');
      if (touched || now() - t0 > AUTOSTART[1]) return clearInterval(tick);
      if (v && !v.paused) { autoMuted = v.muted; clearInterval(tick); return log('已在播' + (v.muted ? '（靜音，點一下開聲音）' : '')); }
      if (now() - t0 < AUTOSTART[0] || !mp || typeof mp.playVideo !== 'function') return;
      clearInterval(tick);
      mp.mute(); mp.playVideo(); autoMuted = true;
      log('自動播放：靜音起播，點一下開聲音');
      setTimeout(() => { const x = document.querySelector('video'); if (!x || x.paused) log('⚠ 自動播放沒成功（' + (x ? (x.currentSrc ? 'paused' : 'none') : 'no video') + '）'); }, 3000);
    }, 500);
  }

  // ---- 健康檢查：Vinegar 改版若打破前提，這裡會顯示 ----
  log('v' + VERSION + ' 啟動 ' + location.pathname);
  document.addEventListener('DOMContentLoaded', () => {
    const nav = (performance.getEntriesByType('navigation')[0] || {}).type; // navigate／reload／back_forward
    log('進頁方式：' + nav + (window.ytcfg ? '' : '；⚠ 跑在隔離環境：騙不過 YouTube，切走會被重設'));
  });
  let healthy = false;
  document.addEventListener('playing', (e) => {
    if (!isVideo(e.target)) return;
    playedSinceEnd = true;
    if (healthy) return;
    healthy = true;
    const u = e.target.currentSrc || e.target.src;
    log('播放器：' + (u.startsWith('blob:') ? 'blob' : (u.match(/\/\/([^./]+)/) || [])[1]) + '@' + (e.target.parentElement || {}).localName);
  }, true);
  setTimeout(() => { if (/^\/watch/.test(location.pathname) && !document.querySelector('video')) log('⚠ 找不到 <video>（可能被 Vinegar 改版藏進 shadow DOM）'); }, 8000);
  window.addEventListener('pagehide', () => log('整頁卸載'));
  if (DEBUG) window.__cyt = { lines };
})();
