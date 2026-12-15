// ==UserScript==
// @name         Clean YouTube (Shorts + App banner + background audio)
// @namespace    https://github.com/YTsnipers
// @version      2.12
// @description  Hide YouTube Shorts, Shorts tab, app banner; keep audio playing in background with picture, and auto-advance playlists (m.youtube.com + Vinegar)
// @match        https://m.youtube.com/*
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
(function () {
  'use strict';
  const SHELF = 'ytm-reel-shelf-renderer,ytm-rich-section-renderer,ytm-item-section-renderer,ytm-shelf-renderer,ytd-reel-shelf-renderer,ytd-rich-section-renderer';
  const ITEM = 'ytm-video-with-context-renderer,ytm-compact-video-renderer,ytm-rich-item-renderer,ytm-shorts-lockup-view-model-v2,ytm-shorts-lockup-view-model';
  const PROMO = 'ytm-mealbar-promo-renderer,ytm-app-promo-renderer,ytm-app-promo-with-image-renderer,ytd-mealbar-promo-renderer';
  const AD_RE = /^(贊助商廣告|赞助商广告|Sponsored|Ad|廣告)(\s|$)/;
  const hide = (el) => { if (el && el.style.display !== 'none') el.style.display = 'none'; };

  function stripAppBannerMeta() {
    document.querySelectorAll('meta[name="apple-itunes-app"]').forEach((m) => m.remove());
  }

  function run() {
    stripAppBannerMeta();
    document.querySelectorAll(SHELF).forEach((s) => {
      if (s.tagName.toLowerCase().includes('reel-shelf')) hide(s);
    });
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

// ===== 2.10 背景續播 =====
// 下一首交給 Vinegar 自己的「Autoplay Next Video」（使用者手機實測正常）；本模組不再碰曲終與換頁。
// 只做一件事：切走或關螢幕時影片被 iOS 暫停 → 自動補按播放（保留畫面）。
// WebKit（MediaSessionManagerInterface::applicationDidEnterBackground）只在「App 進背景那一刻」暫停有畫面的影片一次；
// 之後在背景再按播放，iOS 不擋——這就是控制中心按播放能續播的原因。腳本代替使用者補按：靜音起播 → 開播後取消靜音。
// 只處理「切走前後 3 秒內」的暫停；之後的暫停視為使用者從鎖屏／控制中心按的，不碰。
(function () {
  'use strict';
  if (location.hostname !== 'm.youtube.com') return;
  const DEBUG = true; // 左下角顯示最近事件，手機測試用；確認正常後改 false

  let lines = [];
  try { lines = JSON.parse(sessionStorage.getItem('cyt-log') || '[]'); } catch (e) {}
  let badge = null;
  function log(msg) {
    if (!DEBUG) return;
    const d = new Date(); lines.push(d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0') + ' ' + msg);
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
  // 讓 YouTube 以為頁面一直在前景：改寫 document.visibilityState / hidden（腳本跑在頁面環境時才對 YouTube 有效；
  // Userscripts 預設 @inject-into auto 會先試頁面環境）。腳本自己用原本的 getter 判斷真正的前景／背景。
  const visDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
  const visible = () => (visDesc ? visDesc.get.call(document) : document.visibilityState) === 'visible';
  try {
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => 'visible' });
    Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => false });
  } catch (e) {}
  const hasSrc = (v) => !!(v.currentSrc || v.src);
  const player = () => { const vs = [...document.querySelectorAll('video')].filter(hasSrc); return vs.find((v) => !v.paused) || vs[vs.length - 1] || null; };

  // 分辨「誰暫停的」：YouTube／使用者按暫停都會呼叫 video.pause()（JS）；iOS 切走時的系統暫停不經 JS。
  const jsPauseAt = new WeakMap();
  const origPause = HTMLMediaElement.prototype.pause;
  HTMLMediaElement.prototype.pause = function () { jsPauseAt.set(this, now()); return origPause.apply(this, arguments); };
  const sysPaused = (v) => now() - (jsPauseAt.get(v) || 0) > 1000;

  let hiddenAt = 0, blurAt = 0, hideV = null, lastPause = null, resumes = 0; // hideV：切走當下正在播的影片，只救它
  function resume(v, why) {
    if (resumes >= 3) return log('背景續播放棄（已試 3 次）');
    resumes++;
    const t0 = now(), wasMuted = v.muted;
    const ok = (how) => log('續播成功（' + why + '，' + how + '，' + (now() - t0) + 'ms）');
    const mutedPlay = () => { v.muted = true; return v.play().then(() => { if (!wasMuted) v.muted = false; ok('靜音起播'); }); };
    // 頁面還沒真的變背景時，直接有聲播放最快；被擋（已變背景）才走靜音起播 → 取消靜音
    const p = visible() || wasMuted ? v.play().then(() => ok('直接播'), () => (v.paused ? mutedPlay() : null)) : mutedPlay();
    p.catch((e) => { v.muted = wasMuted; log('續播被擋 ' + e.name); });
  }
  // 切走那一刻（離開焦點前後 1.5 秒內）被系統暫停 → 立刻續播，不等 visibilitychange（這段等待就是卡一秒的來源）。
  // 打開控制中心也會離開焦點；使用者在控制中心按暫停通常超過 1.5 秒，不會被誤救。
  const quick = (v, why) => { if (v.paused && !v.ended && sysPaused(v)) resume(v, why); };
  window.addEventListener('blur', () => {
    blurAt = now();
    log('離開焦點');
    if (lastPause && now() - lastPause.at < 1500) quick(lastPause.v, '先暫停後離焦');
  }, true);
  window.addEventListener('focus', () => { blurAt = 0; resumes = 0; }, true); // 回來才重置次數：每次切走最多補按 3 次
  document.addEventListener('pause', (e) => {
    const v = e.target;
    if (v.tagName !== 'VIDEO' || v.ended || !hasSrc(v)) return;
    lastPause = { v, at: now() };
    log('暫停（' + (sysPaused(v) ? '系統' : 'JS') + '）');
    if (blurAt && now() - blurAt < 1500) return quick(v, '離焦時被系統暫停');
    if (!visible() && v === hideV && now() - hiddenAt < 3000) resume(v, '切走時被暫停');
  }, true);
  // 新版 Vinegar 用 YouTube 自己的播放器（blob）。YouTube 發現切到背景就把串流重設（Mac 實測：不發 pause 事件、時間歸 0），
  // 上面的續播抓不到。對策：在 window 的捕獲階段先處理，再擋下事件（事件跨環境共用），加上前面改寫的 visibilityState。
  window.addEventListener('visibilitychange', (e) => {
    e.stopImmediatePropagation();
    if (visible()) { resumes = 0; log('回前景'); return; }
    hiddenAt = now();
    const pv = player(); hideV = pv && !pv.paused ? pv : null;
    log('切到背景');
    // 沒被上面的快速續播救到（例如沒有離焦事件）：先被暫停、才變 hidden
    if (lastPause && now() - lastPause.at < 1000 && lastPause.v.paused && !lastPause.v.ended && sysPaused(lastPause.v)) resume(lastPause.v, '切走前被暫停');
  }, true);
  // 下一首交給 Vinegar／YouTube 換；但 iOS 不准隱藏頁面把暫停中的影片有聲起播，YouTube 在背景叫 play() 可能被擋。
  // 保險：背景曲終後 20 秒內，若下一首已載入卻一直沒開播（中間沒出現過 playing），就靜音起播 → 取消靜音。
  let endedAt = 0, playedSinceEnd = true, helps = 0;
  document.addEventListener('ended', (e) => {
    if (e.target.tagName !== 'VIDEO') return;
    log('本首結束（交給 Vinegar 換下一首）' + (visible() ? '' : '，背景'));
    endedAt = now(); playedSinceEnd = false; helps = 0;
  }, true);
  document.addEventListener('playing', (e) => { if (e.target.tagName === 'VIDEO') playedSinceEnd = true; }, true);
  setInterval(() => {
    if (playedSinceEnd || visible() || now() - endedAt > 20000 || helps >= 3) return;
    const v = [...document.querySelectorAll('video')].find((x) => hasSrc(x) && x.paused && !x.ended && x.readyState >= 2);
    if (!v) return;
    helps++;
    const wasMuted = v.muted;
    v.muted = true;
    v.play().then(() => { if (!wasMuted) v.muted = false; log('背景下一首：靜音起播→已取消靜音'); },
      (e) => { v.muted = wasMuted; log('背景下一首開播被擋 ' + e.name); });
  }, 1000);
  window.addEventListener('pagehide', () => log('整頁卸載 ' + (new URLSearchParams(location.search).get('v') || location.pathname)));

  // 探針：列出頁面上所有影音元素（含 shadow DOM），有變化才記
  let lastProbe = '';
  function probe() {
    const found = [];
    const walk = (root, sh) => {
      root.querySelectorAll('video,audio').forEach((e) => found.push([e, sh]));
      root.querySelectorAll('*').forEach((e) => { if (e.shadowRoot) walk(e.shadowRoot, true); });
    };
    walk(document, false);
    const kind = (e) => { const u = e.currentSrc || e.src || ''; if (!u) return e.srcObject ? 'stream' : 'none'; if (u.startsWith('blob:')) return 'blob'; try { return new URL(u).hostname.split('.')[0]; } catch (x) { return 'other'; } };
    const par = (e) => { const x = e.parentElement || (e.getRootNode() && e.getRootNode().host); return x ? x.localName : '-'; };
    const media = found.map(([e, sh]) => (e.tagName === 'VIDEO' ? 'V' : 'A') + (sh ? '(shadow)' : '') + ':' + kind(e) + (e.paused ? '' : '▶') + '@' + par(e)).join(' ') || '無';
    const p = '探針 ' + location.pathname + ' 影音=' + media;
    if (p !== lastProbe) { lastProbe = p; log(p); }
  }
  if (DEBUG) setInterval(() => { if (visible()) probe(); }, 1000);
  const pn = performance.navigation;
  document.addEventListener('DOMContentLoaded', () => log('執行環境：' + (window.ytcfg ? '頁面（可騙過 YouTube）' : '隔離（騙不過 YouTube）')));
  log('v2.12 啟動 ' + location.pathname + '（' + (pn ? ['連結進入', '重新載入', '上一頁'][pn.type] || '其他' : '?') + '）');
  if (DEBUG) window.__cyt = { lines };
})();
