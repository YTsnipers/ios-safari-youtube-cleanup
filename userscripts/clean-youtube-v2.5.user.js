// ==UserScript==
// @name         Clean YouTube (Shorts + App banner + background audio)
// @namespace    https://github.com/YTsnipers
// @version      2.5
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

// ===== 2.4 背景音訊＋專輯連播 =====
// 畫面：Vinegar 的 <video>，接手後一律靜音。聲音：一個隱藏的 <audio>，播 Vinegar 同一個串流網址。
// 為什麼有效（WebKit 原始碼）：<audio> 的 hasVideo() 恆為 false，所以算「純音訊」；
// iOS 只對有畫面的媒體套用「進背景／鎖屏暫停」，純音訊不受限。回前景再把畫面對齊聲音。
// 專輯：<audio> 播完換下一首。背景時先讓頁面跳到下一首，讓 Vinegar 備好網址，曲終時不必等網路。
(function () {
  'use strict';
  if (location.hostname !== 'm.youtube.com') return;
  const DEBUG = true; // 左下角顯示最近事件，手機測試用；確認正常後改 false
  const API = location.origin + '/youtubei/v1/';

  const lines = [];
  let badge = null;
  function log(msg) {
    if (!DEBUG) return;
    lines.push(new Date().toTimeString().slice(0, 8) + ' ' + msg);
    if (lines.length > 9) lines.shift();
    if (!document.body) return;
    if (!badge || !badge.isConnected) {
      badge = document.createElement('div');
      badge.style.cssText = 'position:fixed;left:2px;bottom:56px;z-index:2147483647;max-width:72vw;font:9px/1.3 -apple-system,monospace;color:#fff;background:rgba(0,0,0,.7);padding:2px 4px;border-radius:3px;pointer-events:none;white-space:pre-wrap';
      document.body.appendChild(badge);
    }
    badge.textContent = lines.join('\n');
  }

  const A = document.createElement('audio');
  A.setAttribute('playsinline', '');
  A.style.display = 'none';
  let aVid = null, aList = null, aReady = false; // <audio> 這首、所屬清單、src 是否已是這首
  let owned = false;  // <audio> 已接手聲音，<video> 靜音
  let want = false;   // 使用者要播放
  let unlocked = false, taking = false, selfSeekTo = -1, navTo = null, navUntil = 0;
  let lastPage, autoplayVid = null, autoplayUntil = 0;
  let lastNavAt = 0, lastVPlayAt = 0, lastVPauseAt = 0, lastHiddenAt = 0, selfSeekAt = 0, selfPauseAt = 0, mirrorPauseAt = 0, noVideoSince = 0;
  const srcFor = new Map(); // 影片 id -> Vinegar 的串流網址
  const failed = new Set();  // <audio> 播不了的網址，不再拿來接手
  let order = { list: null, ids: [] };

  const now = () => Date.now();
  const qs = () => new URLSearchParams(location.search);
  const pageVid = () => (location.pathname === '/watch' ? qs().get('v') : null);
  const isVideo = (el) => el && el.tagName === 'VIDEO';
  const isVin = (el) => isVideo(el) && !!urlOf(el); // Vinegar 的原生 <video>（YouTube 自己的是 blob:）
  const visible = () => document.visibilityState === 'visible';
  const urlOf = (v) => { const u = v.currentSrc || v.src || ''; return u && !u.startsWith('blob:') ? u : ''; };
  const V = () => { const vs = [...document.querySelectorAll('video')].filter(urlOf); return vs[vs.length - 1] || null; };
  const short = (u) => u.replace(/^https?:\/\//, '').slice(0, 28);

  async function playlist(list, vid) {
    if (order.list === list && order.ids.includes(vid)) return order.ids;
    const ver = (window.ytcfg && ytcfg.get && ytcfg.get('INNERTUBE_CLIENT_VERSION')) || '2.20261214.00.00';
    const res = await fetch(API + 'next?prettyPrint=false', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ videoId: vid, playlistId: list, context: { client: { clientName: 'MWEB', clientVersion: ver, hl: 'en', gl: 'US' } } }),
    });
    const ids = [];
    JSON.stringify(await res.json(), (k, v) => {
      const r = v && v.playlistPanelVideoRenderer;
      if (r && r.videoId && !ids.includes(r.videoId)) ids.push(r.videoId);
      return v;
    });
    order = { list, ids };
    log('清單 ' + ids.length + ' 首');
    return ids;
  }

  function setA(u) {
    if (!A.isConnected) document.documentElement.appendChild(A);
    if (A.src !== u) A.src = u;
    aReady = true;
  }
  function pauseA() { selfPauseAt = now(); A.pause(); }
  // 起播 <audio>。背景時 WebKit 不准「從暫停開始有聲播放」（曲終後 1 秒內除外），
  // 但准靜音起播、播起來後再開聲音：背景一律走這條
  function startA(tag) {
    const hidden = !visible();
    if (hidden) A.muted = true;
    return A.play().then(() => { if (hidden) A.muted = false; log(tag); },
      (e) => { if (hidden) A.muted = false; log(tag + '被擋 ' + e.name); });
  }
  // 腳本自己換頁的 5 秒內，頁面停在其他影片是換頁過程，不當成使用者換片
  const navGuard = (pv) => { if (pv === navTo) navUntil = 0; return now() < navUntil; };

  // <audio> 改成跟著這支影片（還沒開播）
  function adopt(vid) {
    aVid = vid; aList = qs().get('list'); aReady = false;
    const u = srcFor.get(vid);
    if (u && !failed.has(u)) setA(u);
    if (aList) playlist(aList, vid).catch((e) => log('清單讀取失敗 ' + e.message));
  }

  // 記下「這支影片 = 這個網址」。同一網址已屬於別支影片時不記（避免換頁瞬間把舊網址記到新影片）
  function noteSrc(v) {
    const pv = pageVid(), u = urlOf(v);
    if (!pv || !u || failed.has(u) || srcFor.get(pv) === u) return;
    for (const [k, x] of srcFor) if (x === u && k !== pv) return;
    srcFor.set(pv, u); lastNavAt = now();
    log('取得網址 ' + pv + ' ' + short(u));
    if (owned) v.muted = true;
    if (pv === aVid && !aReady) { // 正在等這首（換曲中）
      setA(u);
      if (owned && want) startA('開始 ' + pv);
      if (!visible()) setTimeout(preNav, 1500); // 接著預載再下一首
    }
  }

  // 從 <video> 接手聲音：<audio> 先靜音起播、對齊時間，再交換聲音（失敗就維持影片原本的聲音）
  function takeOver(v) {
    if (taking || !unlocked || !aReady || aVid !== pageVid()) return;
    taking = true;
    const first = !owned, vid = aVid;
    if (first) A.muted = true;
    if (Math.abs(A.currentTime - v.currentTime) > 0.3) A.currentTime = v.currentTime;
    if (DEBUG) log('接手中 a=' + A.currentTime.toFixed(1) + ' v=' + v.currentTime.toFixed(1));
    A.play().then(() => {
      taking = false;
      // 等待期間使用者暫停或換了影片：放棄接手
      if (aVid !== vid || pageVid() !== vid || !want || v.paused || !v.isConnected) {
        if (aVid === vid) pauseA();
        if (first) A.muted = false;
        return;
      }
      if (Math.abs(A.currentTime - v.currentTime) > 0.3) A.currentTime = v.currentTime;
      A.muted = false;
      if (A.paused) { unlocked = false; log('開聲音被擋，下次觸控再試'); return; } // 其實沒解鎖
      v.muted = true; owned = true;
      if (first) { log('接手聲音'); setSessionHandlers(); }
    }, (e) => {
      taking = false; A.muted = false; log('音訊播放被擋 ' + e.name);
      if (e.name === 'NotAllowedError') unlocked = false; // 下次觸控再解鎖
    });
  }

  function release() {
    const v = V();
    if (owned && v) v.muted = false;
    owned = false; want = false; pauseA();
  }

  // 用合成連結觸發 YouTube 站內換頁（不整頁重載，<audio> 不會斷）
  function go(vid, list) {
    if (pageVid() === vid || !document.body) return;
    const idx = list && order.list === list ? order.ids.indexOf(vid) + 1 : 0;
    const a = document.createElement('a');
    a.href = '/watch?v=' + vid + (list ? '&list=' + list + (idx ? '&index=' + idx : '') : '');
    a.style.display = 'none';
    lastNavAt = now(); navTo = vid; navUntil = now() + 5000;
    document.body.appendChild(a); a.click(); a.remove();
    log('頁面換到 ' + vid);
  }

  // 背景時讓頁面先跳到下一首，Vinegar 會載入它的 <video>，我們就拿到下一首的網址
  function preNav() {
    if (visible() || !owned || !want || !aList || order.list !== aList) return;
    const i = order.ids.indexOf(aVid), n = aReady ? order.ids[i + 1] : aVid; // 這首還沒網址就先跳這首
    if (i < 0 || !n || srcFor.has(n) || pageVid() === n) return;
    log('背景預載下一首');
    go(n, aList);
  }

  // fromEnd：本首播完觸發；否則是使用者按上／下一首
  function advance(dir, fromEnd) {
    const stop = (msg) => { if (fromEnd) { want = false; log(msg); } else if (dir < 0) A.currentTime = 0; };
    if (!aList || !aVid) return stop('非清單，停止');
    if (order.list !== aList || !order.ids.includes(aVid)) {
      playlist(aList, aVid).then(() => { if (order.ids.includes(aVid)) advance(dir, fromEnd); }).catch(() => {});
      return;
    }
    const n = order.ids[order.ids.indexOf(aVid) + dir];
    if (!n) return stop('清單結束');
    aVid = n; want = true; aReady = false;
    const u = srcFor.get(n);
    if (u && !failed.has(u)) { // 網址已備好：同步切換、不等網路（曲終後 1 秒內起播，背景也准）
      setA(u);
      A.play().then(() => log('下一首 ' + n), (e) => { log('下一首被擋 ' + e.name); if (!visible()) startA('改靜音起播 ' + n); });
    } else { pauseA(); log('等下一首網址 ' + n); }
    if (visible()) go(n, aList);
    else setTimeout(preNav, aReady ? 1500 : 0);
  }

  function setSessionHandlers() {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler('nexttrack', () => advance(1));
      navigator.mediaSession.setActionHandler('previoustrack', () => { if (A.currentTime > 3) A.currentTime = 0; else advance(-1); });
    } catch (e) {}
  }

  // 頁面換到別支影片（使用者自己點的）：聲音先還給影片，等它開播再接手
  function onPage(pv) {
    if (!pv || pv === aVid) return;
    if (owned) release();
    adopt(pv);
  }

  // ---- <video> 事件（capture：涵蓋 Vinegar 重建的每一個 <video>） ----
  document.addEventListener('loadstart', (e) => { if (isVideo(e.target)) noteSrc(e.target); }, true);
  document.addEventListener('loadedmetadata', (e) => { if (isVideo(e.target)) noteSrc(e.target); }, true);

  document.addEventListener('play', (e) => {
    const v = e.target;
    if (!isVin(v)) return;
    lastVPlayAt = now();
    const pv = pageVid();
    if (!visible() || navGuard(pv)) { if (owned) v.muted = true; return; }
    if (pv && pv !== aVid) { lastPage = pv; onPage(pv); } // 使用者換了片：先還聲音再接手新片
    if (owned) v.muted = true;
    noteSrc(v);
    want = true;
    if (!owned || A.paused) takeOver(v);
  }, true);

  document.addEventListener('pause', (e) => {
    const v = e.target;
    if (!isVin(v) || !owned) return;
    lastVPauseAt = now();
    if (v.ended || !v.isConnected || pageVid() !== aVid || now() - selfPauseAt < 300) return;
    const u = urlOf(v);
    setTimeout(() => {
      // 切背景／鎖屏時系統會暫停有畫面的影片：不跟著停聲音
      if (!visible() || now() - lastHiddenAt < 1500) { log('系統暫停畫面，聲音續播'); return; }
      // 換頁／換網址造成的暫停不算使用者暫停
      if (!v.paused || !v.isConnected || urlOf(v) !== u || now() - lastNavAt < 2500 || pageVid() !== aVid) return;
      want = false; mirrorPauseAt = now(); pauseA(); log('暫停');
    }, 700);
  }, true);

  document.addEventListener('seeked', (e) => {
    const v = e.target;
    if (!isVin(v) || !owned || !visible() || pageVid() !== aVid) return;
    // 腳本自己的對齊跳轉（緩衝慢、seeked 晚到）不反過來拉聲音
    if (selfSeekTo >= 0 && Math.abs(v.currentTime - selfSeekTo) < 0.5) { selfSeekTo = -1; return; }
    if (Math.abs(v.currentTime - A.currentTime) > 1) { A.currentTime = v.currentTime; log('跳到 ' + v.currentTime.toFixed(0) + 's'); }
  }, true);

  document.addEventListener('volumechange', (e) => {
    if (isVin(e.target) && owned && !e.target.muted) e.target.muted = true;
  }, true);

  // 還沒接手時（例如沒解鎖），專輯播完仍自動換下一首
  document.addEventListener('ended', (e) => {
    if (!isVin(e.target) || owned) return;
    const pv = pageVid(), list = qs().get('list');
    if (!pv || !list) return;
    playlist(list, pv).then((ids) => {
      const n = ids[ids.indexOf(pv) + 1];
      if (ids.indexOf(pv) < 0 || !n) return;
      autoplayVid = n; autoplayUntil = now() + 15000;
      go(n, list);
    }).catch(() => {});
  }, true);

  // ---- <audio> 事件 ----
  A.addEventListener('ended', () => { if (!aReady) return; log('本首結束'); advance(1, true); });
  A.addEventListener('play', () => { if (!taking && now() - selfPauseAt > 300) want = true; });
  A.addEventListener('pause', () => {
    if (A.ended || taking || now() - selfPauseAt < 300) return;
    setTimeout(() => {
      if (!A.paused || A.ended || now() - selfPauseAt < 600) return;
      if (now() - lastVPlayAt < 1000) { if (want) startA('被影片擠停，補播'); return; }
      want = false; log('聲音被暫停');
      const v = V();
      if (v && visible() && !v.paused) { selfPauseAt = now(); v.pause(); }
    }, 300);
  });
  A.addEventListener('error', () => {
    log('音訊錯誤 ' + (A.error && A.error.code) + '，交還影片');
    const bad = A.currentSrc || A.src, known = srcFor.get(aVid);
    if (bad) failed.add(bad);
    if (known) failed.add(known); // 這支影片交給 <video> 自己出聲，不再接手
    srcFor.delete(aVid); aReady = false;
    const v = V();
    if (owned && v) v.muted = false;
    owned = false; pauseA();
  });

  document.addEventListener('visibilitychange', () => {
    if (!visible()) {
      lastHiddenAt = now();
      // 系統暫停被誤判成使用者暫停時，補回聲音
      if (owned && now() - mirrorPauseAt < 2500) { want = true; startA('補播'); }
      setTimeout(preNav, 1500);
      return;
    }
    log('回前景');
    if (owned && aVid && pageVid() && pageVid() !== aVid) { lastPage = pageVid(); go(aVid, aList); }
    tick();
  });

  // 第一次觸控時解鎖 <audio>（iOS 要使用者手勢才准有聲播放；解鎖一次，之後換曲都不用再按）
  const unlock = (e) => {
    if (unlocked || !e.isTrusted) return;
    unlocked = true;
    if (!A.paused) return; // 正在播就是已解鎖
    if (!A.isConnected) document.documentElement.appendChild(A);
    // 不靜音：靜音起播不需要手勢，就測不出這次觸控算不算數。起播後立刻暫停，不會出聲
    A.muted = false;
    const p = A.play();
    // 這次觸控不算手勢（例如捲動結束）會立刻回 NotAllowedError：下次觸控再試
    if (p) p.catch((err) => { if (err.name === 'NotAllowedError') { unlocked = false; log('解鎖被拒，下次觸控再試'); } });
    pauseA();
    log('音訊已解鎖');
    setTimeout(() => { const v = V(); if (want && v && !v.paused && visible()) takeOver(v); }, 0);
  };
  document.addEventListener('touchend', unlock, true);
  document.addEventListener('click', unlock, true);

  // 探針：列出頁面上所有影音元素（含 shadow DOM）與非 YouTube 的自訂元素，有變化才記
  let lastProbe = '';
  function probe() {
    const found = [];
    const walk = (root, sh) => {
      root.querySelectorAll('video,audio').forEach((e) => { if (e !== A) found.push([e, sh]); });
      root.querySelectorAll('*').forEach((e) => { if (e.shadowRoot) walk(e.shadowRoot, true); });
    };
    walk(document, false);
    const kind = (e) => { const u = e.currentSrc || e.src || ''; if (!u) return e.srcObject ? 'stream' : 'none'; if (u.startsWith('blob:')) return 'blob'; try { return new URL(u).hostname.split('.')[0]; } catch (x) { return 'other'; } };
    const par = (e) => { const x = e.parentElement || (e.getRootNode() && e.getRootNode().host); return x ? x.localName : '-'; };
    const media = found.map(([e, sh]) => (e.tagName === 'VIDEO' ? 'V' : 'A') + (sh ? '(shadow)' : '') + ':' + kind(e) + (e.paused ? '' : '▶') + '@' + par(e)).join(' ') || '無';
    const p = '探針 ' + location.pathname + ' 影音=' + media;
    if (p !== lastProbe) { lastProbe = p; log(p); }
  }

  function tick() {
    if (DEBUG && visible()) probe();
    const pv = pageVid();
    if (pv !== lastPage && !navGuard(pv)) { lastPage = pv; lastNavAt = now(); if (visible()) onPage(pv); }
    if (!visible()) return;
    const v = V();
    if (v) noteSrc(v);
    if (autoplayVid && pv === autoplayVid && v) {
      if (v.paused) v.play().catch(() => {}); else autoplayVid = null;
      if (now() > autoplayUntil) autoplayVid = null;
    }
    if (owned && !v) { // 離開影片頁、沒有播放器：停聲音
      if (!noVideoSince) noVideoSince = now();
      else if (now() - noVideoSince > 4000) { release(); noVideoSince = 0; log('沒有播放器，停止'); }
      return;
    }
    noVideoSince = 0;
    // 影片在播但聲音沒被接手（例如錯過了 play 事件）：補接手
    if (!owned && unlocked && v && !v.paused && pv === aVid && aReady) { want = true; takeOver(v); }
    if (!owned || !v || pv !== aVid) return;
    if (!v.muted) v.muted = true;
    if (!want || A.paused) return;
    if (v.paused && !v.ended && now() - lastVPauseAt > 1500) v.play().catch(() => {});
    // 畫面對齊聲音：差很多就跳，差一點就微調影片速度（影片靜音，聽不出來）
    const d = A.currentTime - v.currentTime;
    if (v.seeking || v.readyState < 2) return; // 使用者正在拖進度：不搶
    if (Math.abs(d) > 0.5) { if (DEBUG) log('對齊畫面 a=' + A.currentTime.toFixed(1) + ' v=' + v.currentTime.toFixed(1)); selfSeekAt = now(); selfSeekTo = A.currentTime + 0.1; v.currentTime = selfSeekTo; v.playbackRate = 1; }
    else if (Math.abs(d) > 0.1) v.playbackRate = d > 0 ? 1.2 : 0.85;
    else if (v.playbackRate !== 1) v.playbackRate = 1;
  }
  setInterval(tick, 1000);
  log('v2.5 啟動 ' + location.pathname);
  if (DEBUG) window.__cyt = { A, lines, state: () => ({ src: short(A.currentSrc || ''), err: A.error && A.error.code, aVid, aList, owned, want, unlocked, aT: +A.currentTime.toFixed(2), aPaused: A.paused, order: order.ids.length, known: [...srcFor.keys()] }) };
})();
