// ==UserScript==
// @name         Clean YouTube
// @namespace    https://github.com/YTsnipers
// @version      3.1
// @description  Hide Shorts and the app banner; keep playing with picture in background (with Vinegar); autoplay on reload; optional audio split for zero hitch
// @match        https://m.youtube.com/*
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

// ===== 開關：出問題時把懷疑的模組改成 false，存檔後重新整理 =====
//   ui    ：隱藏 Shorts、贊助商卡片、修搜尋轉圈
//   play  ：背景續播、背景下一首補播、重新整理自動播放、左下角日誌
//   audio ：聲音分流（實驗，預設關）：v3.0 實機失敗。WebKit 規定頁面隱藏時「靜音的」影片會被暫停
//           （MediaElementSession：Suspending silent playback after page visibility: hidden），分流正好讓 <video> 靜音；
//           實機上原生 muted 也設不進去、<audio> 被反覆暫停（一直補播）。不要打開，除非在研究它
{ // 區塊包住：CYT 不外洩成全域
const CYT = { ui: true, play: true, audio: false };

// ===== 模組 1：介面清理 =====
CYT.ui && (function () {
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



// ===== 模組 2：背景續播 =====
// 分工：畫面與「下一首」交給 Vinegar（YouTube 自己的播放器 + Autoplay Next Video）；本模組只補 iOS 的背景限制。
// 與 Vinegar 解耦：只用標準網頁介面（<video> 事件、document.visibilityState），不碰 Vinegar 的 DOM、class、設定。
// 依賴的前提（Vinegar 改版若打破，健康檢查那行會顯示）：① 頁面上有 <video>（不在 shadow DOM 裡）② 腳本跑在頁面環境。
// 已知耦合：攔下 visibilitychange 事件，Vinegar 若之後也監聽它會收不到（Mac 實測只改 getter 也夠，但手機只驗過兩者並用）。
//
// iOS 規則（WebKit MediaSessionManageriOS）：有畫面的 <video> 在 App 進背景那一刻被系統暫停一次（只有子母畫面／AirPlay 例外，網頁擋不掉），只能事後立刻 play()；
// 隱藏中的頁面不准把暫停的影片「有聲」起播，要靜音起播再取消靜音。
CYT.play && (function () {
  'use strict';
  if (location.hostname !== 'm.youtube.com') return;
  const VERSION = '3.1';
  const DEBUG = true; // 左下角顯示最近事件，手機測試用；確認正常後改 false
  // 冪等：同一頁只跑一份（例如舊版沒刪、或注入兩次）；第二份若再改寫 visibilityState 會讀到假值而失效
  if (window.__cytBg) return console.warn('[cyt] 已有 ' + window.__cytBg + ' 在跑，' + VERSION + ' 不啟動');
  window.__cytBg = VERSION;

  const LEAVE_WINDOW = 2000;  // 離開（離焦或變背景）前後這段內的系統暫停 → 視為切走造成，續播
  const JS_PAUSE_WINDOW = 1000; // pause() 呼叫後這段內的 pause 事件算 JS（YouTube／使用者按的）
  const NEXT_WINDOW = 20000;  // 背景曲終後這段內，下一首沒開播就幫忙開
  const MAX_KICKS = 3;        // 補按失敗時最多重試幾次（成功一次就停，避免跟 iOS 或 Vinegar 互搶）
  const AUTOSTART = [3000, 12000]; // 新開／重新整理的觀看頁：這段時間內還沒在播就幫忙開

  // ---- 可觀測性：左下角日誌（毫秒），跨換頁保留在 sessionStorage ----
  let lines = [];
  try { lines = JSON.parse(sessionStorage.getItem('cyt-log') || '[]'); } catch (e) {}
  let badge = null;
  function log(msg) {
    if (!DEBUG) return;
    const d = new Date();
    lines.push(d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0') + ' ' + msg);
    if (lines.length > 14) lines.shift();
    try { sessionStorage.setItem('cyt-log', JSON.stringify(lines)); } catch (e) {}
    if (!document.body) return;
    if (!badge || !badge.isConnected) {
      badge = document.createElement('div');
      badge.style.cssText = 'position:fixed;left:2px;bottom:56px;z-index:2147483647;max-width:72vw;font:9px/1.3 -apple-system,monospace;color:#fff;background:rgba(0,0,0,.7);padding:2px 4px;border-radius:3px;pointer-events:none;white-space:pre-wrap';
      document.body.appendChild(badge);
    }
    badge.textContent = lines.join('\n');
  }

  window.__cytLog = log; // 給 audio 模組寫同一個日誌
  const now = () => Date.now();
  const isVideo = (v) => !!v && v.tagName === 'VIDEO' && !!(v.currentSrc || v.src);
  // 唯一的主影片入口：YouTube 播放器裡的 <video>；找不到（Vinegar 改版）就退回頁面上第一個有來源的 <video>
  const mainVideo = () => { const y = document.querySelector('#movie_player video'); return isVideo(y) ? y : [...document.querySelectorAll('video')].find(isVideo) || y || null; };
  const isMain = (v) => isVideo(v) && v === mainVideo();

  // ---- 讓 YouTube 以為頁面一直在前景（它發現背景會把串流重設）；腳本自己用原本的 getter 判斷真實狀態 ----
  const visDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
  const realVis = visDesc && visDesc.get;
  const visible = () => (realVis ? realVis.call(document) : 'visible') === 'visible';
  window.__cytVisible = visible; // 分流腳本要知道真實的前景／背景
  let spoofed = false;
  try {
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => 'visible' });
    Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => false });
    spoofed = !!realVis;
  } catch (e) {}

  // ---- 分辨誰暫停的：YouTube／使用者都經 video.pause()；iOS 系統暫停不經 JS。在暫停當下判定一次，事後不重算 ----
  const jsPauseAt = new WeakMap();
  const origPause = HTMLMediaElement.prototype.pause;
  HTMLMediaElement.prototype.pause = function () { jsPauseAt.set(this, now()); return origPause.apply(this, arguments); };
  // 使用者剛點過畫面（1 秒內）的暫停算使用者按的：Vinegar 的按鈕跑在擴充功能的隔離環境，它呼叫 pause() 腳本攔不到，
  // 沒這條會被當成「切走時的系統暫停」而續播（按暫停後馬上切桌面又自己播）。捲動（手指有移動）不算點。
  let tapAt = 0, tx = 0, ty = 0;
  window.addEventListener('touchstart', (e) => { const t = e.touches[0]; if (t) { tx = t.clientX; ty = t.clientY; } }, { capture: true, passive: true });
  // 原地點一下的 touchend 也算手勢：點 <video> 叫出控制列時 YouTube 吃掉 click，只剩 touchend（捲動結束的 touchend 不算）
  window.addEventListener('touchend', (e) => { const t = e.changedTouches[0]; if (e.isTrusted && t && Math.abs(t.clientX - tx) < 10 && Math.abs(t.clientY - ty) < 10) { tapAt = now(); firstTap(); } }, { capture: true, passive: true });
  window.addEventListener('click', (e) => { if (e.isTrusted) { tapAt = now(); firstTap(); } }, true);
  const byTap = () => now() - tapAt < JS_PAUSE_WINDOW;
  const bySystem = (v) => now() - (jsPauseAt.get(v) || 0) > JS_PAUSE_WINDOW && !byTap();

  // ---- 唯一的「補按播放」入口。同一支影片同時只有一個請求；回傳是否成功 ----
  // 前景（或使用者自己靜音）直接播；被政策擋（NotAllowedError）或已在背景，才靜音起播 → 取消靜音。
  // 其他失敗（例如等待中被按暫停的 AbortError）視為使用者取消，不重試。
  const inflight = new WeakMap();
  function requestPlay(v, why) {
    if (inflight.has(v)) return inflight.get(v);
    const t0 = now(), wasMuted = v.muted;
    let mutedByUs = false;
    const ok = (how) => { log(why + '：' + how + ' ' + (now() - t0) + 'ms'); return true; };
    const mutedPlay = () => { mutedByUs = true; v.muted = true; return v.play().then(() => { if (!wasMuted) v.muted = false; return ok('靜音起播'); }); };
    const split = window.__cytSplit && window.__cytSplit(v); // 分流中 <video> 實際靜音：直接播，不要動 muted（會連帶把聲音關掉）
    const first = split ? v.play().then(() => ok('直接播（畫面）'))
      : visible() || wasMuted
      ? v.play().then(() => ok('直接播'), (e) => { if (wasMuted || e.name !== 'NotAllowedError' || !v.paused || !v.isConnected) throw e; return mutedPlay(); })
      : mutedPlay();
    const p = first.catch((e) => { if (mutedByUs) v.muted = wasMuted; log(why + '：失敗 ' + e.name); return false; })
      .then((r) => { inflight.delete(v); return r; });
    inflight.set(v, p);
    return p;
  }

  // ---- 規則 1：離開（離焦或變背景）前後 LEAVE_WINDOW 內的「系統」暫停 → 立刻續播 ----
  // 不等 visibilitychange（那段等待就是卡一秒）。pause、blur、visibilitychange 誰先到都只呼叫 check()。
  // WebKit 每次進背景只暫停一次，所以每次離開只救一次：成功就用掉資格，之後的暫停（鎖屏／控制中心按的）不碰。
  let blurAt = 0, hiddenAt = 0, lastPause = null, resumed = false, fails = 0, leaveId = 0; // leaveId：每次回來 +1，舊的續播結果不算到下一次離開
  function check(why) {
    const p = lastPause;
    if (!p || !p.sys || resumed || fails >= MAX_KICKS) return;
    const v = p.v;
    if (!v.paused || v.ended || !v.isConnected || inflight.has(v)) return;
    if (![blurAt, hiddenAt].some((t) => t && Math.abs(p.at - t) <= LEAVE_WINDOW)) return;
    const id = leaveId;
    requestPlay(v, '續播（' + why + '）').then((r) => { if (id !== leaveId) return check('補檢'); if (r) resumed = true; else if (++fails >= MAX_KICKS) log('續播放棄（失敗 ' + MAX_KICKS + ' 次）'); });
  }
  function back(why) { leaveId++; if (blurAt || hiddenAt) log(why); blurAt = hiddenAt = 0; lastPause = null; resumed = false; fails = 0; }
  document.addEventListener('pause', (e) => {
    const v = e.target;
    if (!isMain(v) || v.ended) return;
    const p = lastPause = { v, at: now(), sys: bySystem(v) };
    check('切走時被系統暫停'); // 先續播再寫日誌：日誌要寫 sessionStorage 和畫面，會拖慢續播
    log('暫停（' + (p.sys ? '系統' : byTap() ? '點擊' : 'JS') + '）');
  }, true);
  // 捕獲階段會收到頁面內元素（搜尋框、按鈕）的 focus/blur，只算 window 本身的
  window.addEventListener('blur', (e) => { if (e.target !== window) return; tapAt = 0; blurAt = now(); check('離焦'); log('離開焦點'); }, true);
  window.addEventListener('focus', (e) => { if (e.target === window && visible()) back('回到焦點'); }, true);
  window.addEventListener('visibilitychange', (e) => {
    e.stopImmediatePropagation(); // YouTube 收不到；配合上面改寫的 visibilityState
    if (visible()) return back('回前景');
    tapAt = 0; hiddenAt = now(); check('切到背景'); log('切到背景');
  }, true);

  // ---- 規則 2：背景曲終後，下一首已載入卻沒開播（iOS 擋掉 YouTube 在隱藏頁的有聲 play）→ 幫忙開 ----
  // 只在背景曲終時啟動；前景曲終由 YouTube／Vinegar 自己決定要不要接下一首。可播（canplay）就立刻檢查，計時器兜底。
  let next = null; // { at, helps }
  function checkNext() {
    if (!next || visible() || now() - next.at > NEXT_WINDOW || next.helps >= MAX_KICKS) return;
    const v = mainVideo();
    if (!v || !v.paused || v.ended || v.readyState < 2 || inflight.has(v)) return;
    next.helps++;
    requestPlay(v, '背景下一首');
  }
  document.addEventListener('ended', (e) => {
    if (!isMain(e.target)) return;
    const bg = !visible();
    log('本首結束' + (bg ? '（背景）' : '') + '，交給 Vinegar 換下一首');
    next = bg ? { at: now(), helps: 0 } : null;
  }, true);
  document.addEventListener('canplay', checkNext, true);
  setInterval(checkNext, 1000);

  // 主影片開播：下一首等待結束、暫停紀錄失效
  document.addEventListener('playing', (e) => {
    const v = e.target;
    if (!isMain(v)) return;
    next = null;
    played = true;
    jsPauseAt.delete(v); tapAt = 0; // 「JS 暫停／點擊 → 又播 → 1 秒內系統暫停」不被誤判成 JS 或點擊
    if (lastPause && lastPause.v === v) lastPause = null;
  }, true);

  // ---- 規則 3：新開／重新整理的觀看頁自己開始播 ----
  // iOS 不准新頁面在使用者點過之前有聲播放（WebKit RequireUserGestureForAudioRateChange），網頁無法繞過；
  // 所以用 YouTube 播放器自己的 mute()+playVideo() 靜音起播，使用者第一次點畫面時 unMute()。
  // 3 秒後還沒在播：<video> 有來源就直接靜音 play() 一次；沒成功就在日誌寫出原因（被擋的錯誤名稱或沒載入來源）。
  // 只認真的點擊（click 或原地點一下的 touchend）：捲動結束的 touchend 不算手勢，那時取消靜音會被 iOS 暫停。
  // autoMuted：腳本靜音過，第一次點擊要還原聲音（起播失敗也一樣）。重新整理後的靜音一律當成腳本造成的：使用者第一下就有聲音。
  // played：主影片開播過，之後的暫停是使用者或 YouTube 的，不再補播。
  let touched = false, autoMuted = false, played = false;
  function firstTap() {
    if (touched) return;
    touched = true;
    if (!autoMuted) return;
    autoMuted = false;
    const v = mainVideo(), mp = document.getElementById('movie_player');
    if (mp && typeof mp.unMute === 'function') mp.unMute();
    if (v) v.muted = false; // 只開聲音、不碰播放／暫停：第一下可能就是按暫停
    log('第一次點擊：開聲音');
  }
  if (/^\/watch/.test(location.pathname)) {
    const t0 = now();
    const tick = setInterval(() => {
      const v = mainVideo(), mp = document.getElementById('movie_player');
      if (touched) return clearInterval(tick);
      if (v && !v.paused) { clearInterval(tick); if (v.muted) autoMuted = true; return log('已在播' + (v.muted ? '（靜音，點一下開聲音）' : '')); }
      if (now() - t0 > AUTOSTART[1]) { clearInterval(tick); return log('⚠ 自動播放沒成功：播放器沒就緒 ' + (mp ? '' : 'no movie_player ') + (v ? 'src=' + +!!(v.currentSrc || v.src) : 'no video')); }
      if (now() - t0 < AUTOSTART[0] || !mp || typeof mp.playVideo !== 'function' || typeof mp.mute !== 'function') return;
      clearInterval(tick);
      autoMuted = true; mp.mute(); mp.playVideo();
      log('自動播放：靜音起播，點一下開聲音');
      setTimeout(() => {
        const x = document.querySelector('#movie_player video') || mainVideo(); // 播放器自己的 <video> 優先，不去播頁面上別的預覽影片
        if (touched || played || (x && !x.paused)) return;
        const st = (x ? 'src=' + +!!(x.currentSrc || x.src) + ' rs=' + x.readyState + ' m=' + +x.muted : 'no video') + ' yt=' + (typeof mp.getPlayerState === 'function' ? mp.getPlayerState() : '?');
        if (!x || !(x.currentSrc || x.src)) return log('⚠ 自動播放沒成功：沒載入來源 ' + st);
        x.muted = true;
        requestPlay(x, '自動播放（直接播）').then((r) => { if (r) return; log('⚠ 自動播放沒成功 ' + st); check('補檢'); }); // 播放中途切走：系統暫停被 inflight 擋掉，結算後補檢
      }, 3000);
    }, 500);
  }

  // ---- 健康檢查：Vinegar 改版若打破前提，這裡會顯示 ----
  log('v' + VERSION + ' 啟動 ' + location.pathname + (spoofed ? '' : '；⚠ 改寫 visibilityState 失敗：切走會被 YouTube 重設'));
  document.addEventListener('DOMContentLoaded', () => {
    const nav = (performance.getEntriesByType('navigation')[0] || {}).type; // navigate／reload／back_forward
    log('進頁方式：' + nav + (window.ytcfg ? '' : '；⚠ 可能跑在隔離環境：騙不過 YouTube'));
  });
  let healthy = false;
  document.addEventListener('playing', (e) => {
    if (healthy || !isVideo(e.target)) return;
    healthy = true;
    const v = e.target, u = v.currentSrc || v.src;
    log('播放器：' + (u.startsWith('blob:') ? 'blob' : (u.match(/\/\/([^./]+)/) || [])[1]) + '@' + (v.parentElement || {}).localName + (isMain(v) ? '' : '；⚠ 不是主影片'));
  }, true);
  setTimeout(() => { if (/^\/watch/.test(location.pathname) && !mainVideo()) log('⚠ 找不到 <video>（可能被 Vinegar 改版藏進 shadow DOM）'); }, 8000);
  window.addEventListener('pagehide', () => log('整頁卸載'));
  if (DEBUG) window.__cyt = { lines };
})();

// ===== 模組 3：聲音分流 =====
// 為什麼：iOS 只對「有畫面的影片」設背景限制（切走時暫停、切回重建畫面時連聲音一起停）；<audio> 屬 Audio 類型，不受限。
// 做法：YouTube 寫進「音訊 SourceBuffer」的資料照抄一份給一個 <audio>；<video> 實際靜音只出畫面。同一份 bytes，不多下載。
// 三條安全原則（v2.17 實機壞掉的教訓）：
//   1. <audio> 不放進網頁：Vinegar（擴充功能，跑在隔離環境）和 YouTube 都看不到它，不會把它當成另一個播放器暫停。
//   2. 前景時，聲音停了絕不去停畫面：被外部暫停就補播，10 秒內第 3 次就整首退回 <video> 自己出聲。
//   3. 任何一步出錯都退回 <video> 出聲，等於沒裝這支。
CYT.audio && (function () {
  'use strict';
  if (location.hostname !== 'm.youtube.com' || window.__cytAudio) return;
  const VERSION = '3.1';
  const now = () => Date.now();
  const log = (m) => (window.__cytLog ? window.__cytLog('［聲］' + m) : console.log('[cyt-audio] ' + m));
  const visDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
  // play 模組會把 visibilityState 改成永遠 visible 騙 YouTube；真實值向它要（呼叫時才取，play 模組關掉也能用）
  const visible = () => (window.__cytVisible ? window.__cytVisible() : !visDesc || visDesc.get.call(document) === 'visible');
  let focused = true;
  window.addEventListener('blur', (e) => { if (e.target === window) { focused = false; tapAt = 0; } }, true);
  window.addEventListener('focus', (e) => { if (e.target === window) focused = true; }, true);
  const front = () => visible() && focused; // 使用者正看著這頁
  let tapAt = 0, tx = 0, ty = 0; // 使用者剛點過畫面：之後 1 秒內的暫停是使用者按的
  window.addEventListener('touchstart', (e) => { const t = e.touches[0]; if (t) { tx = t.clientX; ty = t.clientY; } }, { capture: true, passive: true });
  // 原地點一下的 touchend 也算手勢：點 <video> 叫出控制列時 YouTube 吃掉 click，只剩 touchend（捲動結束的 touchend 不算）
  window.addEventListener('touchend', (e) => { const t = e.changedTouches[0]; if (e.isTrusted && t && Math.abs(t.clientX - tx) < 10 && Math.abs(t.clientY - ty) < 10) gesture(); }, { capture: true, passive: true });
  const byTap = () => now() - tapAt < 1000;

  const au = document.createElement('audio'); // 不放進 DOM（原則 1）
  au.disableRemotePlayback = true; // ManagedMediaSource（iPhone）要求
  const mutedDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted');
  const realMuted = (el, m) => (m === undefined ? mutedDesc.get.call(el) : mutedDesc.set.call(el, m));
  const origPlay = HTMLMediaElement.prototype.play, origPause = HTMLMediaElement.prototype.pause;
  const mainV = () => document.querySelector('#movie_player video');

  // iPhone 只有 ManagedMediaSource（沒有 window.MediaSource／SourceBuffer）：攔截掛在真正擁有方法的父原型上，兩種都吃得到
  const protoOf = (C, k) => { for (let o = C && C.prototype; o; o = Object.getPrototypeOf(o)) if (Object.getOwnPropertyDescriptor(o, k)) return o; return null; };
  const MSC = window.MediaSource || window.ManagedMediaSource, SBC = window.SourceBuffer || window.ManagedSourceBuffer;
  const MSP = protoOf(MSC, 'addSourceBuffer'), SBO = protoOf(SBC, 'appendBuffer'), MEO = protoOf(MSC, 'endOfStream');
  const msUrl = new WeakMap(); // MediaSource → blob 網址，用來找它接在哪個 <video>
  const origURL = URL.createObjectURL;
  if (MSP) URL.createObjectURL = function (o) { const u = origURL.apply(this, arguments); if (MSP.isPrototypeOf(o)) msUrl.set(o, u); return u; };

  let tee = null, vMuted = false, auOp = 0, auUnlocked = false, fails = 0, auPauses = 0, kicks = [], unmuteLater = null;
  const teeOf = new WeakMap(); // YouTube 的音訊 SourceBuffer → tee
  const split = (v) => !!tee && v === tee.v && (v.src === tee.url || v.srcObject === tee.src);
  window.__cytSplit = split; // play 模組補播時要知道 <video> 是不是分流中（實際靜音）
  const auPause = () => { if (!au.paused) { auPauses++; origPause.call(au); } }; // 腳本自己停的，pause 事件不算外部
  function auPlay(why) {
    const v = tee && tee.v;
    if (!v || !split(v) || !au.paused || !auUnlocked) return; // 第一次點擊前 iOS 不准 <audio> 有聲起播：等點擊
    if (Math.abs(au.currentTime - v.currentTime) > 0.1) au.currentTime = v.currentTime;
    if (au.playbackRate !== v.playbackRate) au.playbackRate = v.playbackRate; // load() 會把倍速重設成 1
    auOp = now();
    const hid = !visible(); // 隱藏中從暫停有聲起播要手勢：先靜音起播再還原
    if (hid) realMuted(au, true);
    origPlay.call(au).then(() => { if (hid) realMuted(au, vMuted); log('聲音開始（' + why + '）'); },
      (e) => { if (hid) realMuted(au, vMuted); log('聲音開始失敗（' + why + '）' + e.name); });
  }
  function teeEnd(why, fail) {
    const t = tee;
    if (!t) return;
    tee = null;
    auPause(); au.removeAttribute('src'); au.load(); auPauses = 0; kicks = []; // load() 會取消還沒派發的 pause 事件
    // 隱藏中沒手勢把在播的 <video> 改成有聲，iOS 會暫停它：先維持靜音，回前景再開聲
    if (visible() || vMuted) realMuted(t.v, vMuted); else unmuteLater = t.v;
    if (fail) { fails++; log('⚠ 分流關閉：' + why + '（改回 <video> 出聲）'); }
  }

  // ---- 照抄 YouTube 對音訊 SourceBuffer 做的每一件事 ----
  const SB = {}, SBP = {};
  const origAdd = MSP ? MSP.addSourceBuffer : null;
  function pump(t) {
    const b = t.msb;
    while (b && tee === t && !b.updating && t.q.length) {
      const [k, x, y] = t.q.shift();
      try {
        if (k === 'append') return SB.appendBuffer.call(b, x);
        if (k === 'remove') return SB.remove.call(b, x, y);
        if (k === 'abort') SB.abort.call(b);
        else if (k === 'changeType') b.changeType(x);
        else if (k === 'eos') { if (t.ms.readyState === 'open') t.ms.endOfStream(); }
        else SBP[k].set.call(b, x); // timestampOffset／appendWindowStart／appendWindowEnd
      } catch (e) { return teeEnd('照抄 ' + k + ' 失敗 ' + e.name, true); }
    }
  }
  function startTee(src, sb, mime) {
    const url = msUrl.get(src);
    const v = [...document.querySelectorAll('video')].find((x) => (url && x.src === url) || x.srcObject === src);
    if (!v || v !== mainV()) return; // 只分流主播放器（首頁預覽等其他影片不動）
    teeEnd('換來源');
    const ms = new src.constructor(); // 跟頁面同型別（iPhone 是 ManagedMediaSource）
    const t = tee = { v, src, url, ms, msb: null, q: [] };
    teeOf.set(sb, t);
    vMuted = realMuted(v);
    realMuted(v, true);
    ms.addEventListener('sourceopen', () => {
      if (tee !== t) return;
      try { t.msb = origAdd.call(ms, mime); } catch (e) { return teeEnd('音訊緩衝 ' + e.name, true); }
      t.msb.addEventListener('updateend', () => pump(t));
      t.msb.addEventListener('error', () => { if (tee === t) teeEnd('音訊解碼錯誤', true); });
      pump(t);
    }, { once: true });
    auPause();
    auOp = now();
    au.src = origURL.call(URL, ms); auPauses = 0;
    realMuted(au, vMuted);
    log('分流開 ' + mime.split(';')[0]);
    if (!v.paused) auPlay('換來源');
  }
  const enqueue = (sb, item) => { const t = teeOf.get(sb); if (t && tee === t) { t.q.push(item); pump(t); } };
  const copy = (d) => (ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d)).slice();
  if (MSP && SBO && MEO) {
    MSP.addSourceBuffer = function (mime) {
      const sb = origAdd.apply(this, arguments);
      try { if (/^audio\//i.test(mime) && fails < 2) startTee(this, sb, mime); } catch (e) { teeEnd('建立失敗 ' + e.name, true); }
      return sb;
    };
    ['appendBuffer', 'remove', 'abort', 'changeType'].forEach((k) => {
      const o = protoOf(SBC, k);
      if (!o) return;
      const f = SB[k] = o[k];
      o[k] = function (a, b) {
        const r = f.apply(this, arguments); // 原本的先跑：丟例外（例如滿了）就不照抄
        if (teeOf.has(this)) enqueue(this, k === 'appendBuffer' ? ['append', copy(a)] : [k, a, b]);
        return r;
      };
    });
    ['timestampOffset', 'appendWindowStart', 'appendWindowEnd'].forEach((k) => {
      const o = protoOf(SBC, k), d = o && Object.getOwnPropertyDescriptor(o, k);
      if (!d || !d.set) return;
      SBP[k] = d;
      Object.defineProperty(o, k, { configurable: true, get: d.get, set(x) { d.set.call(this, x); if (teeOf.has(this)) enqueue(this, [k, x]); } });
    });
    const origEos = MEO.endOfStream;
    MEO.endOfStream = function () { const r = origEos.apply(this, arguments); if (tee && tee.src === this) enqueue([...this.sourceBuffers].find((b) => teeOf.get(b) === tee), ['eos']); return r; };
  }

  // ---- 靜音：YouTube 看到的 muted 是虛擬值；實際 <video> 一直靜音、<audio> 跟著虛擬值 ----
  Object.defineProperty(HTMLMediaElement.prototype, 'muted', { configurable: true,
    get() { return split(this) ? vMuted : realMuted(this); },
    set(m) { if (!split(this)) return realMuted(this, m); vMuted = !!m; realMuted(au, vMuted); this.dispatchEvent(new Event('volumechange', { bubbles: true })); } });
  // 原生全螢幕播放器／Vinegar 的靜音鍵直接改 <video>：改回實際靜音，把設定轉給 <audio>（不然兩個一起出聲）
  document.addEventListener('volumechange', (e) => { const v = e.target; if (split(v) && !realMuted(v)) { realMuted(v, true); vMuted = false; realMuted(au, false); } }, true);

  // ---- 聲音跟著畫面 ----
  document.addEventListener('playing', (e) => { if (split(e.target)) { tapAt = 0; auPlay('畫面在播'); } }, true);
  document.addEventListener('pause', (e) => {
    const v = e.target;
    if (!split(v)) return;
    if ((front() && byTap()) || v.webkitDisplayingFullscreen) return auPause(); // 使用者按的暫停：聲音立刻停
    // 其他暫停可能是切走時的系統暫停（blur 可能晚到）：0.5 秒後還在前景、畫面還停著才停聲音
    setTimeout(() => { if (split(v) && v.paused && front()) auPause(); }, 500);
  }, true);
  document.addEventListener('ended', (e) => { if (split(e.target)) auPause(); }, true);
  let seekTo = -1;
  document.addEventListener('seeking', (e) => { const v = e.target; if (!split(v)) return; if (Math.abs(v.currentTime - seekTo) < 0.05) { seekTo = -1; return; } au.currentTime = v.currentTime; }, true);
  document.addEventListener('ratechange', (e) => { const v = e.target; if (split(v)) au.playbackRate = v.playbackRate; }, true);
  document.addEventListener('loadstart', (e) => { if (tee && e.target === tee.v && !split(e.target)) teeEnd('換來源'); }, true);

  // ---- 聲音被腳本以外的東西暫停／開始 ----
  au.addEventListener('pause', () => {
    if (auPauses > 0) { auPauses--; return; }
    const v = tee && tee.v;
    if (!v || !split(v) || au.ended) return;
    if (!front()) { if (!v.paused) { log('聲音被暫停（鎖屏／控制中心）→ 畫面跟著停'); v.pause(); } return; }
    // 前景：不碰畫面（原則 2），把聲音補回來
    kicks = kicks.filter((t) => now() - t < 10000); kicks.push(now());
    if (kicks.length >= 3) return teeEnd('聲音 10 秒內被外部暫停 3 次', true);
    log('聲音被外部暫停 → 補播');
    if (!v.paused) auPlay('補播');
  });
  au.addEventListener('play', () => { const v = tee && tee.v; if (now() - auOp > 500 && v && split(v) && v.paused) { log('聲音被開始（鎖屏／耳機）→ 畫面跟著播'); v.play().catch(() => {}); } });
  au.addEventListener('encrypted', () => teeEnd('加密音訊', true));
  au.addEventListener('error', () => { if (tee) teeEnd('<audio> 錯誤 ' + (au.error ? au.error.code : ''), true); });
  au.addEventListener('playing', () => { if (tee) fails = 0; }); // 只記連續失敗

  // ---- 每 0.5 秒：看門狗＋對時 ----
  // 看門狗：「畫面在走、聲音不走」3 秒 → 分流壞了，退回。兩邊一起停是網路，不怪分流。
  // 對時：只在前景動 <video>（實際靜音），聲音不跳。差超過 0.3 秒、目標已緩衝，才把畫面跳到聲音的位置，3 秒內不重跳。
  // 跳轉要時間解碼，落地時聲音已往前走：lead 從實測學（跳完 1 秒後還差多少就補多少）。
  const inBuf = (v, x) => { for (let i = 0; i < v.buffered.length; i++) if (x >= v.buffered.start(i) && x < v.buffered.end(i) - 0.5) return true; return false; };
  let lastAt = -1, lastVt = -1, stuck = 0, lastSeek = 0, lead = 0, measured = true;
  setInterval(() => {
    if (unmuteLater && visible()) { if (!split(unmuteLater)) realMuted(unmuteLater, vMuted); unmuteLater = null; }
    const v = tee && tee.v;
    if (!v || !split(v) || v.paused || v.ended || v.seeking || !auUnlocked) { stuck = 0; lastVt = -1; return; }
    if (au.paused) auPlay('補播');
    const vMoved = lastVt >= 0 && v.currentTime !== lastVt;
    stuck = vMoved && !au.seeking && (au.paused || au.currentTime === lastAt) ? stuck + 1 : 0;
    lastAt = au.currentTime; lastVt = v.currentTime;
    if (stuck >= 6) return teeEnd('聲音 3 秒沒前進', true);
    if (au.paused || au.seeking || !visible()) return;
    const d = v.currentTime - au.currentTime; // 正：畫面超前
    if (lastSeek && now() - lastSeek >= 1000 && !measured) { measured = true; lead = Math.max(0, Math.min(1, lead - d)); }
    if (Math.abs(d) > 0.3 && now() - lastSeek > 3000 && inBuf(v, au.currentTime + lead)) { lastSeek = now(); measured = false; seekTo = v.currentTime = au.currentTime + lead; log('畫面' + (d < 0 ? '落後' : '超前') + Math.round(Math.abs(d) * 1000) + 'ms，對齊聲音'); }
  }, 500);

  // ---- 點擊：<audio> 拿到手勢（iOS 之後就不再擋它有聲起播）；畫面在播就讓聲音跟上 ----
  window.addEventListener('click', (e) => { if (e.isTrusted) gesture(); }, true);
  function gesture() {
    tapAt = now();
    const v = tee && tee.v;
    if (v && split(v) && !v.paused) { auUnlocked = true; origPlay.call(v).catch(() => {}); return auPlay('點擊'); } // <video> 也在手勢內 play 一次：日後退回 <video> 出聲時 iOS 才不擋
    if (auUnlocked) return;
    auUnlocked = true; auOp = now();
    origPlay.call(au).catch(() => {}); auPause();
  }

  // ---- 健康檢查 ----
  let seen = false;
  document.addEventListener('playing', (e) => {
    const v = e.target;
    if (seen || v !== mainV() || !(v.currentSrc || '').startsWith('blob:')) return;
    seen = true;
    setTimeout(() => { if (!tee) log('⚠ 沒抓到音訊 SourceBuffer：分流沒開（可能 YouTube 改版）'); }, 3000);
  }, true);
  setTimeout(() => log('v' + VERSION + ' 啟動' + (MSP && SBO && MEO ? '' : '；⚠ 沒有 MediaSource：不分流')), 0);
  window.__cytAudio = { au, realMuted, VERSION };
})();
}
