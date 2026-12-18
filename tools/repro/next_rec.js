// 換曲記錄器（被動，只監聽＋記呼叫來源，不改行為）：注入 m.youtube.com/watch，查「播完沒接下一首」卡在哪一方。
// 注入：node ../device/ev.mjs "$(cat next_rec.js)" watch；讀：__nr.dump(起始毫秒)
(() => {
  if (window.__nr) return '已在錄';
  const R = window.__nr = { ev: [], t0: Date.now() };
  const V = () => document.querySelector('#movie_player video:not([data-mirror])');
  const P = () => document.querySelector('#movie_player');
  const q = (f) => { try { return f(); } catch (e) { return '!' + e.name; } };
  const snap = () => { const v = V(), p = P(); return {
    u: new URLSearchParams(location.search).get('v'), st: q(() => p.getPlayerState()), vd: q(() => p.getVideoData().video_id), ad: q(() => p.getAdState()),
    p: v ? +v.paused : -1, e: v ? +v.ended : -1, rs: v && v.readyState, ns: v && v.networkState, src: v ? (v.currentSrc || v.src).slice(-6) : '', at: v ? +v.hasAttribute('src') : -1,
    vis: document.visibilityState[0] + (window.__cytVisible ? (window.__cytVisible() ? 'v' : 'h') : '?') + (document.hasFocus() ? 'F' : '-'), dlg: [...document.querySelectorAll('dialog')].filter((d) => d.open || d.offsetParent).length }; };
  const add = (k, x) => { const d = new Date(); R.ev.push({ w: +d, k, ct: V() ? +V().currentTime.toFixed(2) : null, x }); if (R.ev.length > 1500) R.ev.shift(); };
  const stack = () => (new Error().stack || '').split('\n').slice(2, 9).map((l) => l.replace(/https?:\/\/[^ ]*\/([^/:]+):/, '$1:').slice(0, 70)).join(' < ');
  for (const n of ['play', 'playing', 'pause', 'waiting', 'stalled', 'seeking', 'ended', 'emptied', 'loadstart', 'loadedmetadata', 'canplay', 'error', 'abort', 'suspend'])
    document.addEventListener(n, (e) => { if (e.target === V()) add('事件 ' + n, snap()); else if (e.target.tagName === 'VIDEO') add('影像元素 ' + n); }, true);
  for (const n of ['visibilitychange', 'state-navigatestart', 'state-navigateend', 'state-change', 'video-data-change', 'yt-navigate-finish'])
    window.addEventListener(n, () => add('頁面 ' + n, snap()), true);
  for (const n of ['play', 'pause', 'load']) { const o = HTMLMediaElement.prototype[n]; HTMLMediaElement.prototype[n] = function () { if (this === V()) add('呼叫 video.' + n, stack()); return o.apply(this, arguments); }; }
  const p = P();
  for (const n of ['nextVideo', 'playVideo', 'pauseVideo', 'stopVideo', 'loadVideoByPlayerVars', 'cueVideoByPlayerVars', 'preloadVideoByPlayerVars', 'loadVideoById', 'cueVideoById', 'updatePlaylist', 'cancelPlayback', 'clearVideo'])
    if (p && typeof p[n] === 'function') { const o = p[n]; p[n] = function (a) { add('呼叫 player.' + n, { arg: a && (a.videoId || a.video_id || (typeof a === 'string' ? a : Object.keys(a).slice(0, 8).join())), s: stack() }); return o.apply(this, arguments); }; }
  if (p) for (const n of ['onStateChange', 'onError', 'onAutonavChangeRequest', 'onPlayVideo', 'videodatachange', 'onAdStateChange', 'onAutonavPauseRequest', 'onAutonavCoundownStarted'])
    q(() => p.addEventListener(n, (x) => add('播放器 ' + n, typeof x === 'object' ? q(() => JSON.stringify(x).slice(0, 120)) : x)));
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (/youtubei\/v1\/(player|next|get_watch|browse)|videoplayback|initplayback/.test(e.name)) add('網路 ' + (e.name.match(/v1\/\w+|videoplayback|initplayback/) || [])[0], { dur: Math.round(e.duration), end: Math.round(performance.timeOrigin + e.startTime + e.duration) - R.t0, st: e.responseStatus }); })).observe({ type: 'resource' }); } catch (e) { add('無 PerformanceObserver'); }
  window.addEventListener('error', (e) => add('錯誤', String(e.message).slice(0, 150)), true);
  window.addEventListener('unhandledrejection', (e) => add('拒絕', String(e.reason && (e.reason.stack || e.reason.message) || e.reason).slice(0, 200)));
  let last = '';
  setInterval(() => { const s = snap(), j = JSON.stringify(s); if (j !== last) { last = j; add('狀態', s); } }, 100);
  R.dump = (since = 0) => JSON.stringify(R.ev.filter((e) => e.w >= since));
  return '開始錄';
})()
