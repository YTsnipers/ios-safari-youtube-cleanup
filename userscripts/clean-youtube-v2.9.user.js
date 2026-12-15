// ==UserScript==
// @name         Clean YouTube (Shorts + App banner + background audio)
// @namespace    https://github.com/YTsnipers
// @version      2.9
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

// ===== 2.6 背景續播＋專輯連播 =====
// 手機實測（v2.5 探針）：Vinegar Classic 的 <video> 是 blob（MSE）串流，腳本拿不到網址，也碰不到它的資料流；
// Audio Only 開關在 Safari 擴充選單裡，腳本按不到。本模組做兩件事：切走時影片被 iOS 暫停 → 自動補按播放（保留畫面）；以及連播：
// 清單／合輯裡一首播完 → 在同一個播放器裡直接換成下一首的串流（v2.9）。
// 手機實測（v2.7、v2.8）：任何換頁（含點 YouTube 自己的清單項目）在 iPhone 上都變成整頁重載，新頁面沒有觸控就不能有聲自動播，
// 而且常落到 Vinegar 的 Fallback 模式、播 5 秒就卡。所以改成不換頁：預先抓下一首的 HLS 網址，曲終時換掉同一個已解鎖的 <video> 的來源。
// 抓不到 HLS 網址時才退回舊的換頁做法。
(function () {
  'use strict';
  if (location.hostname !== 'm.youtube.com') return;
  const DEBUG = true; // 左下角顯示最近事件，手機測試用；確認正常後改 false
  const API = location.origin + '/youtubei/v1/';

  // 紀錄存在 sessionStorage：整頁重載後還看得到重載前發生什麼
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
  const qs = () => new URLSearchParams(location.search);
  const pageVid = () => (location.pathname === '/watch' ? qs().get('v') : null);
  const visible = () => document.visibilityState === 'visible';
  const hasSrc = (v) => !!(v.currentSrc || v.src);
  let cur = null, curPage = null;    // 原地換歌後實際在播的影片 id；網址不改（改網址可能觸發 Vinegar／YouTube 換頁）
  const nowVid = () => cur || pageVid();
  const player = () => { const vs = [...document.querySelectorAll('video')].filter(hasSrc); return vs.find((v) => !v.paused) || vs[vs.length - 1] || null; };

  let order = { list: null, ids: [] };
  let doneFor = null;                 // 已處理過曲終的影片 id（避免 ended 與卡尾偵測重複換頁）
  let target = null, targetUntil = 0; // 換頁後要自動開播的影片 id
  let navSrc = '', freshEl = null;   // 換頁前的串流位址、換頁後載入新串流的元素（避免把上一首當成下一首）
  let okEl = null, okAt = 0;         // 看到在播的元素與時間：同一元素連續 1 秒在播才算開播成功
  let stuckAt = -1, stuckN = 0, fetching = false;
  const kicked = new WeakMap();       // <video> -> 上次嘗試開播的時間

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

  // 站內換頁：優先點 YouTube 播放清單裡自己的項目連結（帶 YouTube 的路由資料，一定站內換頁）；
  // 手機實測（v2.7）：自建的隱形 <a> 在 iPhone 上會變成整頁重載，新頁面沒有觸控就不能自動播，所以只當最後手段。
  function go(vid, list) {
    if (pageVid() === vid || !document.body) return;
    const own = [...document.querySelectorAll('ytm-playlist-panel-video-renderer a[href*="/watch"]')]
      .find((a) => { try { return new URL(a.href, location.origin).searchParams.get('v') === vid; } catch (e) { return false; } });
    let how = '點清單項目';
    if (own) own.click();
    else {
      how = '自建連結';
      const idx = order.list === list ? order.ids.indexOf(vid) + 1 : 0;
      const a = document.createElement('a');
      a.href = '/watch?v=' + vid + '&list=' + list + (idx ? '&index=' + idx : '');
      a.style.display = 'none';
      document.body.appendChild(a); a.click(); a.remove();
    }
    try { sessionStorage.setItem('cyt-nav', JSON.stringify({ how, at: now() })); } catch (e) {}
    log('換到下一首 ' + vid + '（' + how + (visible() ? '' : '，背景') + '）');
  }

  // 預載下一首：抓 /watch 頁面 HTML，取出 HLS 網址與標題（Vinegar 正常模式用的就是這種 manifest 網址）
  let pre = { vid: null, url: null, at: 0, busy: false };
  const unesc = (x) => { try { return JSON.parse('"' + x + '"'); } catch (e) { return x.replace(/\\u0026/g, '&').replace(/\\\//g, '/'); } };
  async function prefetch(n, list) {
    pre = { vid: n, url: null, at: now(), busy: true };
    try {
      const html = await (await fetch('/watch?v=' + n + '&list=' + list, { credentials: 'include' })).text();
      if (pre.vid !== n) return;
      const m = html.match(/"hlsManifestUrl":"([^"]+)"/);
      const t = html.match(/"videoDetails":\{"videoId":"[^"]+","title":"((?:[^"\\]|\\.)*)"/);
      const a = html.match(/"author":"((?:[^"\\]|\\.)*)"/);
      pre.url = m ? unesc(m[1]) : null; let src = '頁面';
      pre.title = t ? unesc(t[1]) : ''; pre.author = a ? unesc(a[1]) : '';
      if (!pre.url) { // 第二來源：iOS 用戶端 API（Mac 實測：一般影片有 HLS，音樂版權影片沒有）
        const r = await (await fetch(API + 'player?prettyPrint=false', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ videoId: n, context: { client: { clientName: 'IOS', clientVersion: '20.10.4', deviceModel: 'iPhone16,2', hl: 'en' } } }) })).json();
        if (pre.vid !== n) return;
        pre.url = (r.streamingData && r.streamingData.hlsManifestUrl) || null; src = 'iOS API';
        if (r.videoDetails) { pre.title = pre.title || r.videoDetails.title || ''; pre.author = pre.author || r.videoDetails.author || ''; }
      }
      log(pre.url ? '下一首已備好（HLS，來源：' + src + '）' : '下一首沒有 HLS 網址，曲終會改用換頁');
    } catch (e) { if (pre.vid === n) log('預載失敗 ' + e.name); } finally { if (pre.vid === n) pre.busy = false; }
  }
  const ready = (n) => pre.vid === n && pre.url && now() - pre.at < 3600e3;

  // 原地換歌：同一個 <video> 換來源。這個元素已被使用者點過（WebKit 視為已解鎖），前景可直接有聲播；
  // 背景用跟背景續播同一招（靜音起播 → 取消靜音），手機上已驗證可行。
  function swap(v, n, list) {
    const muted = v.muted;
    v.src = pre.url;
    cur = n; curPage = pageVid(); doneFor = null;
    log('原地換到下一首 ' + n + (visible() ? '' : '（背景）') + (pre.title ? ' ' + pre.title.slice(0, 24) : ''));
    try {
      if ('mediaSession' in navigator && window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({ title: pre.title || '', artist: pre.author || '', artwork: [{ src: 'https://i.ytimg.com/vi/' + n + '/hqdefault.jpg', sizes: '480x360', type: 'image/jpeg' }] });
    } catch (e) {}
    const viaMute = () => { v.muted = true; return v.play().then(() => { if (!muted) v.muted = false; log('原地換歌：靜音起播→已取消靜音'); }); };
    const p = visible() ? v.play().then(() => log('原地換歌：開播'), viaMute) : viaMute();
    p.catch((e) => { v.muted = muted; log('原地換歌開播被擋 ' + e.name); });
    pre = { vid: null, url: null, at: 0, busy: false };
  }

  function advanceTo(n, list) {
    const v = player(); navSrc = v ? v.currentSrc : ''; freshEl = null; okEl = null;
    target = n; targetUntil = now() + 20000;
    go(n, list);
  }

  function next(why) {
    const pv = nowVid(), list = qs().get('list');
    if (!pv || !list || doneFor === pv) return;
    doneFor = pv;
    log('本首結束（' + why + '）');
    const v = player();
    playlist(list, pv).then((ids) => {
      const i = ids.indexOf(pv), n = ids[i + 1];
      if (i < 0) return log('清單裡找不到本首');
      if (!n) return log('清單結束');
      if (ready(n) && v) swap(v, n, list); else advanceTo(n, list);
    }).catch((e) => log('清單讀取失敗 ' + e.name));
  }

  // iOS 規則（WebKit Document::mediaUserGestureReason）：使用者點過的影片播完後 1 秒內，整份文件視同「有觸控」。
  // 這 1 秒內對頁面上每個新 <video> 呼叫一次 play()，它就永久解鎖（之後可有聲自動播）；靜音＋立刻 pause，不會出聲。
  function bless(ended) {
    const t0 = now(), done = new WeakSet([ended]);
    const id = setInterval(() => {
      if (now() - t0 > 950) return clearInterval(id);
      document.querySelectorAll('video').forEach((v) => {
        if (done.has(v)) return;
        done.add(v);
        const m = v.muted; v.muted = true;
        v.play().catch(() => {}); v.pause(); v.muted = m;
        log('新播放器已解鎖');
      });
    }, 50);
  }

  // 換頁後讓下一首開播
  function kick() {
    if (!target) return;
    if (now() > targetUntil) { log('自動開播逾時 ' + target); target = null; return; }
    if (pageVid() !== target) return;
    const v = player();
    if (!v || (v !== freshEl && v.currentSrc === navSrc)) return;
    if (!v.paused) {
      if (okEl !== v) { okEl = v; okAt = now(); return; }
      if (now() - okAt >= 1000 && v.isConnected) { log('下一首在播 ' + target); target = null; }
      return;
    }
    okEl = null;
    if (now() - (kicked.get(v) || 0) < 1500) return;
    kicked.set(v, now());
    if (visible()) { v.play().catch((e) => log('開播被擋 ' + e.name)); return; }
    // 背景：iOS 不准暫停中的元素有聲起播；靜音起播允許，開播後取消靜音也允許
    const wasMuted = v.muted;
    v.muted = true;
    v.play().then(() => { if (!wasMuted) v.muted = false; log('背景靜音起播→已取消靜音'); },
      (e) => { v.muted = wasMuted; log('背景開播被擋 ' + e.name); });
  }

  // ---- 背景續播 ----
  // WebKit（MediaSessionManagerInterface::applicationDidEnterBackground）只在「App 進背景那一刻」暫停有畫面的影片一次；
  // 之後在背景再按播放，iOS 不擋（iOS 沒設 InterruptedPlaybackNotPermitted）——這就是控制中心按播放能續播的原因。
  // 腳本代替使用者補按：靜音起播（避開隱藏頁面的有聲起播限制）→ 開播後取消靜音。
  // 只處理「切走前後 3 秒內」的暫停；之後的暫停視為使用者從鎖屏／控制中心按的，不碰。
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

  // 曲終：清單已備好就「同步」站內換頁，並攔下 Vinegar／YouTube 自己的曲終處理（它們會整頁重載，新頁面沒有觸控就不能自動播）。
  // capture 階段掛在 document，比掛在 <video> 上的處理器先跑；DOM 事件跨擴充的隔離環境共用，stopImmediatePropagation 對它們也有效。
  document.addEventListener('ended', (e) => {
    const v = e.target;
    if (v.tagName !== 'VIDEO') return;
    const pv = nowVid(), list = qs().get('list');
    const i = pv && list && order.list === list ? order.ids.indexOf(pv) : -1;
    if (i >= 0 && doneFor !== pv) {
      const n = order.ids[i + 1];
      if (!n) return log('清單結束');
      e.stopImmediatePropagation();
      doneFor = pv;
      log('本首結束（ended），攔下其他處理');
      if (ready(n)) return swap(v, n, list);
      advanceTo(n, list);
      bless(v);
      return;
    }
    next('ended');
  }, true);
  window.addEventListener('pagehide', () => log('整頁卸載 ' + (qs().get('v') || location.pathname)));
  document.addEventListener('loadstart', (e) => { if (target && e.target.tagName === 'VIDEO') freshEl = e.target; }, true);
  ['loadedmetadata', 'canplay'].forEach((t) => document.addEventListener(t, (e) => { if (e.target.tagName === 'VIDEO') kick(); }, true));
  // 同一首重播：允許再次觸發曲終
  document.addEventListener('play', (e) => { const v = e.target; if (v.tagName === 'VIDEO' && doneFor === nowVid() && v.duration - v.currentTime > 5) doneFor = null; }, true);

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

  function tick() {
    if (DEBUG && visible()) probe();
    if (cur && pageVid() !== curPage) cur = null; // 使用者自己換了頁
    const pv = nowVid();
    if (doneFor && pv !== doneFor) doneFor = null;
    const list = qs().get('list');
    if (pv && list && !fetching && !(order.list === list && order.ids.includes(pv))) { fetching = true; playlist(list, pv).catch(() => {}).then(() => { fetching = false; }); }
    if (pv && list && order.list === list) { // 預載下一首的串流網址（過期前 10 分鐘重抓）
      const n = order.ids[order.ids.indexOf(pv) + 1];
      if (n && !pre.busy && !(pre.vid === n && (pre.url ? now() - pre.at < 3000e3 : now() - pre.at < 60e3))) prefetch(n, list);
    }
    kick();
    // 備援：串流播到結尾卻沒發 ended（MSE 沒呼叫 endOfStream 時會這樣），連續 3 秒卡在最後 1 秒內就當作播完
    const v = player();
    if (!v || v.paused || !pv || !isFinite(v.duration) || v.duration < 5) { stuckN = 0; return; }
    if (v.duration - v.currentTime < 1 && v.currentTime === stuckAt) { if (++stuckN >= 3) next('卡在結尾'); } else stuckN = 0;
    stuckAt = v.currentTime;
  }
  setInterval(tick, 1000);
  setTimeout(() => { // 診斷：本頁 YouTube 自己的播放資料裡有沒有 HLS 網址（判斷 Vinegar 的 manifest 從哪來）
    const txt = [...document.scripts].map((x) => x.textContent).join('');
    if (pageVid()) log('本頁播放資料 HLS：' + (/hlsManifestUrl/.test(txt) ? '有' : '無'));
  }, 3000);
  const pn = performance.navigation; // document-start 時 navigation timing entry 還沒建立，用舊 API
  const navType = pn ? ['連結進入', '重新載入', '上一頁'][pn.type] || '其他' : '?';
  log('v2.9 啟動 ' + location.pathname + '（' + navType + '）');
  try { // 換頁後 5 秒內整頁載入 → 記下是哪種換頁方式造成重載
    const nav = JSON.parse(sessionStorage.getItem('cyt-nav') || 'null');
    if (nav && now() - nav.at < 5000) log('⚠ 上次換頁變成整頁重載（' + nav.how + '）');
    sessionStorage.removeItem('cyt-nav');
  } catch (e) {}
  if (DEBUG) window.__cyt = { lines, state: () => ({ doneFor, target, cur, pre: pre.vid, order: order.ids.length }) };
})();
