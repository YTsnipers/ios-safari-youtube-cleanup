// ==UserScript==
// @name         Clean YouTube (Shorts + App banner + background audio)
// @namespace    https://github.com/YTsnipers
// @version      2.10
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
    lines.push(new Date().toTimeString().slice(0, 8) + ' ' + msg);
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
  const visible = () => document.visibilityState === 'visible';
  const hasSrc = (v) => !!(v.currentSrc || v.src);
  const player = () => { const vs = [...document.querySelectorAll('video')].filter(hasSrc); return vs.find((v) => !v.paused) || vs[vs.length - 1] || null; };

  let hiddenAt = 0, hideV = null, lastPause = null, resumes = 0; // hideV：切走當下正在播的影片，只救它
  function resume(v, why) {
    if (resumes >= 3) return log('背景續播放棄（已試 3 次）');
    resumes++;
    const wasMuted = v.muted;
    v.muted = true;
    v.play().then(() => { if (!wasMuted) v.muted = false; log('背景續播成功（' + why + '）'); },
      (e) => { v.muted = wasMuted; log('背景續播被擋 ' + e.name); });
  }
  document.addEventListener('pause', (e) => {
    const v = e.target;
    if (v.tagName !== 'VIDEO' || v.ended || !hasSrc(v)) return;
    lastPause = { v, at: now() };
    if (!visible() && v === hideV && now() - hiddenAt < 3000) resume(v, '切走時被暫停');
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (visible()) { log('回前景'); return; }
    hiddenAt = now(); resumes = 0;
    const pv = player(); hideV = pv && !pv.paused ? pv : null;
    log('切到背景');
    // 順序相反的情況：先被暫停、才變 hidden
    if (lastPause && now() - lastPause.at < 1000 && lastPause.v.paused && !lastPause.v.ended) resume(lastPause.v, '切走前被暫停');
  });
  document.addEventListener('ended', (e) => { if (e.target.tagName === 'VIDEO') log('本首結束（交給 Vinegar 換下一首）' + (visible() ? '' : '，背景')); }, true);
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
  log('v2.10 啟動 ' + location.pathname + '（' + (pn ? ['連結進入', '重新載入', '上一頁'][pn.type] || '其他' : '?') + '）');
  if (DEBUG) window.__cyt = { lines };
})();
