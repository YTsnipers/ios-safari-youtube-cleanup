// ==UserScript==
// @name         Clean YouTube
// @namespace    https://github.com/YTsnipers
// @version      3.16
// @description  Hide Shorts and the app banner; keep playing in background (with Vinegar) without pausing on switch-away/back; autoplay within ~1s of load
// @match        https://m.youtube.com/*
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

// ===== 開關：出問題時把懷疑的模組改成 false，存檔後重新整理 =====
//   ui    ：隱藏 Shorts、贊助商卡片、修搜尋轉圈
//   play  ：聲音、畫面拆兩個元素（切換不卡）、載入時免疫切背景暫停、重新整理自動播放、切走被系統暫停時補播（後備）、背景下一首補播、閒置久了換曲不跳「要繼續觀賞嗎」、日誌
{ // 區塊包住：CYT 不外洩成全域
const CYT = { ui: true, play: true };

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
// 分工：控制列與「下一首」交給 Vinegar；本模組負責切換不中斷（規則 1、3、5）與背景下一首補播（規則 2）。
// WebKit 機制（PlatformMediaSession／MediaElementSession 原始碼）：
//   ① App 進背景：沒有「中斷紀錄」的有聲影片被系統暫停，留下一筆中斷紀錄；回前景時清掉這筆並自動續播（＝切回那一下卡）。
//   ② 頁面變隱藏那一刻影片若是「靜音或暫停」：再記一筆。這筆在切回時「影片有聲在播」就不會被清，
//      之後每次進背景都因為「已有中斷紀錄」不再暫停——這就是「控制中心按一次播放之後怎麼切都不卡」。
//   ③ 隱藏中的頁面，網頁 JS 不准把暫停的影片「有聲」起播（要手勢）；靜音起播不受限。
// 所以補播一律靜音起播，等頁面真的隱藏後才開聲音：①②兩筆都留下，之後切走、切回都不再卡。
//   ④（v3.3）載入時就先放一筆「卡住」的中斷紀錄，連第一次切走都不暫停：影片設 autoplay 屬性再移出可視範圍，
//      WebKit 會記一筆 InvisibleAutoplay 中斷；這時拿掉 autoplay、呼叫 play()、再移回來，這筆就不會被清（實機 iOS 27 驗過前半段）。
//      前提：這支 <video> 還沒被非手勢的 play() 呼叫過（呼叫過 WebKit 會撤掉這條限制）→ 所以要搶在 YouTube 之前。
// 不再改寫 visibilityState（沒裝腳本的原生行為本來就順，改寫只會偏離它）。
CYT.play && (function () {
  'use strict';
  if (location.hostname !== 'm.youtube.com') return;
  const VERSION = '3.16';
  // 冪等：同一頁只跑一份（例如舊版沒刪、或注入兩次）；第二份若再改寫 visibilityState 會讀到假值而失效
  if (window.__cytBg) return console.warn('[cyt] 已有 ' + window.__cytBg + ' 在跑，' + VERSION + ' 不啟動');
  window.__cytBg = VERSION;

  const LEAVE_WINDOW = 2000;  // 離開（離焦或變背景）前後這段內的系統暫停 → 視為切走造成，續播
  const JS_PAUSE_WINDOW = 1000; // pause() 呼叫後這段內的 pause 事件算 JS（YouTube／使用者按的）
  const NEXT_WINDOW = 20000;  // 背景曲終後這段內，下一首沒開播就幫忙開
  const MAX_KICKS = 3;        // 補按失敗時最多重試幾次（成功一次就停，避免跟 iOS 或 Vinegar 互搶）
  const AUTOSTART_GIVEUP = 12000; // 新開／重新整理的觀看頁：這段時間內還沒在播就放棄並寫原因

  // ---- 可觀測性：日誌（毫秒）一直記錄、跨換頁保留在 sessionStorage（接線用 __cyt.lines 讀，驗收靠它）----
  // 左下角平常不顯示；有報錯（⚠ 開頭、出錯、失敗、放棄）才跳出最近幾行，8 秒後收起
  const BAD = /⚠|出錯|失敗|放棄/;
  let lines = [];
  try { lines = JSON.parse(sessionStorage.getItem('cyt-log') || '[]'); } catch (e) {}
  let badge = null, badgeTimer = 0;
  function log(msg) {
    const d = new Date();
    lines.push(d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0') + ' ' + msg);
    if (lines.length > 60) lines.shift();
    try { sessionStorage.setItem('cyt-log', JSON.stringify(lines)); } catch (e) {}
    if (!BAD.test(msg) || !document.body) return;
    if (!badge || !badge.isConnected) {
      badge = document.createElement('div');
      badge.style.cssText = 'position:fixed;left:2px;bottom:56px;z-index:2147483647;max-width:72vw;font:9px/1.3 -apple-system,monospace;color:#fff;background:rgba(0,0,0,.7);padding:2px 4px;border-radius:3px;pointer-events:none;white-space:pre-wrap';
      document.body.appendChild(badge);
    }
    badge.textContent = lines.slice(-6).join('\n');
    badge.style.display = '';
    clearTimeout(badgeTimer); badgeTimer = setTimeout(() => { badge.style.display = 'none'; }, 8000);
  }

  const now = () => Date.now();
  const isVideo = (v) => !!v && v.tagName === 'VIDEO' && !v.hasAttribute('data-mirror') && !!(v.currentSrc || v.src);
  // 唯一的主影片入口：YouTube 播放器裡的 <video>；找不到（Vinegar 改版）就退回頁面上第一個有來源的 <video>
  const mainVideo = () => { const y = document.querySelector('#movie_player video:not([data-mirror])'); return isVideo(y) ? y : [...document.querySelectorAll('video')].find(isVideo) || y || null; };
  const isMain = (v) => isVideo(v) && v === mainVideo();

  // 真實前景／背景：開頁當下抓原生 getter，之後別人（擴充功能、其他腳本）改寫 visibilityState 也不受騙
  const realVis = (Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState') || {}).get;
  const visible = () => (realVis ? realVis.call(document) : document.visibilityState) === 'visible';
  // Vinegar（ios.js）把頁面的 HTMLMediaElement.prototype.muted setter 換成空函式：v.muted = x 完全沒作用（實機讀回不變）。
  // 從乾淨的 iframe 拿原生 setter（拿到後 iframe 就移除，setter 照樣能用；實機驗過）。
  let nativeMutedSet = null;
  function setMuted(v, m) {
    if (!nativeMutedSet) {
      try {
        const f = document.createElement('iframe'); f.style.display = 'none';
        (document.body || document.documentElement).appendChild(f);
        nativeMutedSet = Object.getOwnPropertyDescriptor(f.contentWindow.HTMLMediaElement.prototype, 'muted').set;
        f.remove();
      } catch (e) {}
    }
    if (nativeMutedSet) nativeMutedSet.call(v, m); else v.muted = m;
  }
  window.__cytVisible = visible;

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
  // 本來就靜音（自動播放）→ 直接播。有聲的 → 靜音起播，開聲音交給 unmuteLater（見上方機制 ②）。
  // 失敗（被擋、等待中被按暫停的 AbortError）：還原靜音狀態、不重試。
  const inflight = new WeakMap();
  function requestPlay(v, why) {
    if (inflight.has(v)) return inflight.get(v);
    const t0 = now(), wasMuted = v.muted;
    if (!wasMuted) setMuted(v, true);
    const p = v.play().then(() => { log(why + '：' + (wasMuted ? '直接播 ' : '靜音起播 ') + (now() - t0) + 'ms'); if (!wasMuted) unmuteLater(v, why); return true; },
      (e) => { if (!wasMuted) setMuted(v, false); log(why + '：失敗 ' + e.name); return false; })
      .then((r) => { inflight.delete(v); return r; });
    inflight.set(v, p);
    return p;
  }
  // 頁面隱藏滿 HOLD 毫秒才開聲音（WebKit 先處理完「頁面隱藏」那一步）；還沒隱藏就等；使用者先回來了就立刻開。
  const HOLD = 300;
  let pendingUnmute = null; // { v, why, timer }
  function unmuteLater(v, why) {
    if (pendingUnmute) clearTimeout(pendingUnmute.timer);
    pendingUnmute = { v, why, timer: 0 };
    if (!visible()) armUnmute(Math.max(0, HOLD - (now() - hiddenAt)));
    else if (!blurAt && !hiddenAt) doUnmute('已回來'); // 靜音起播還沒完成使用者就回來了（v3.16）：以前落到下面多靜音 3 秒
    else pendingUnmute.timer = setTimeout(() => doUnmute('沒進背景'), 3000); // 只離焦（例如拉下控制中心）沒進背景
  }
  function armUnmute(ms) { if (!pendingUnmute) return; clearTimeout(pendingUnmute.timer); pendingUnmute.timer = setTimeout(() => doUnmute('背景'), ms); }
  function doUnmute(when) {
    const u = pendingUnmute; if (!u) return;
    clearTimeout(u.timer); pendingUnmute = null;
    if (u.v.muted && !u.v.paused) { setMuted(u.v, false); log(u.why + '：開聲音（' + when + '）'); }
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
  function back(why) { if (why === '回前景') measureReturn(); leaveId++; doUnmute('回來'); if (blurAt || hiddenAt) log(why); blurAt = hiddenAt = 0; lastPause = null; resumed = false; fails = 0; }
  document.addEventListener('pause', (e) => {
    const v = e.target;
    if (!isMain(v) || v.ended) return;
    const p = lastPause = { v, at: now(), sys: bySystem(v) };
    check('切走時被系統暫停'); // 先續播再寫日誌：日誌要寫 sessionStorage 和畫面，會拖慢續播
    log('暫停（' + (p.sys ? '系統' : byTap() ? '點擊' : 'JS') + '）');
  }, true);
  // 捕獲階段會收到頁面內元素（搜尋框、按鈕）的 focus/blur，只算 window 本身的
  window.addEventListener('blur', (e) => { if (e.target !== window) return; tapAt = 0; blurAt = now(); markLeave(); check('離焦'); log('離開焦點'); }, true);
  window.addEventListener('focus', (e) => { if (e.target === window && visible()) back('回到焦點'); }, true);
  window.addEventListener('visibilitychange', (e) => {
    if (visible()) return back('回前景');
    tapAt = 0; hiddenAt = now(); markLeave(); armUnmute(HOLD); check('切到背景'); log('切到背景');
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
  // 規則 4（v3.14）：換曲前把「最後一次手指活動」（window._lact）設成現在。
  // YouTube 換曲時把「現在 − _lact」送給伺服器；超過約 17 分鐘，下一首的播放回應夾 youThereRenderer，
  // 換頁完成 1 秒後 pauseVideo() 跳「影片已暫停，要繼續觀賞嗎？」（ytmweb 原始碼；前景卡對話框、背景聲音斷）。
  // 只在曲終這一刻改：_lact 也決定「背景超過 60 秒降畫質」，全程改會動到背景流量。還沒初始化（不是數字）不碰，否則 YouTube 會跳過初始化活動監聽。
  document.addEventListener('ended', (e) => {
    if (!isMain(e.target)) return;
    if (typeof window._lact === 'number') window._lact = Date.now();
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

  // ---- 規則 3：新開／重新整理的觀看頁：先讓影片免疫切背景暫停（機制 ④），再立刻靜音起播 ----
  // iOS 不准新頁面在使用者點過之前有聲播放（WebKit RequireUserGestureForAudioRateChange），網頁無法繞過；
  // 所以靜音起播（Vinegar 把 muted setter 換成空函式，用原生 setter），使用者第一次點畫面時開聲音。
  // 不再透過 YouTube 的 mute()/playVideo()（v3.2 那條路多一次系統暫停、又要等 3 秒）。
  // 只認真的點擊（click 或原地點一下的 touchend）：捲動結束的 touchend 不算手勢，那時取消靜音會被 iOS 暫停。
  // autoMuted：腳本靜音過，第一次點擊要還原聲音。played：主影片開播過，之後的暫停是使用者或 YouTube 的，不再補播。
  let touched = false, autoMuted = false, played = false;
  function firstTap() {
    if (touched) return;
    touched = true;
    if (!autoMuted) return;
    autoMuted = false;
    const v = mainVideo(), mp = document.getElementById('movie_player');
    if (mp && typeof mp.unMute === 'function') mp.unMute();
    if (v) setMuted(v, false); // 只開聲音、不碰播放／暫停：第一下可能就是按暫停
    log('第一次點擊：開聲音');
  }
  // ---- ④ 預先放一筆中斷：讓第一次切到桌面也不被暫停 ----
  // iOS 進背景時對正在播的影片 beginInterruption(EnteringBackground) → 暫停。若堆疊裡已經有一筆中斷，新的那筆會被忽略（不暫停）。
  // 實機 WebKit 日誌：沒裝這個時，第一次離開會暫停，之後的離開都不會，因為第一次留下一筆沒被結束的中斷。
  // 做法：元素第一次 play() 之前（WebKit 的 InvisibleAutoplayNotPermitted 限制還在），開 autoplay 屬性並 display:none
  // → WebKit 判定「不可見的自動播放」→ beginInterruption(InvisibleAutoplay)。接著先拿掉 autoplay、再恢復顯示（順序不能反，
  // 屬性還在時恢復顯示會結束那筆中斷），再真的 play()：狀態變成播放中，那筆中斷留在堆疊裡。
  // 必須在 play() 之前：沒手勢的 play() 會拿掉那個限制（v3.3–v3.5 在播放器開播後才做，實機日誌確認來不及）。
  const ARM_WAIT = 50; // 等 WebKit 的 media 任務跑完 updateShouldAutoplay
  const origPlay = HTMLMediaElement.prototype.play;
  const armed = new WeakSet();
  let armOk = false;
  HTMLMediaElement.prototype.play = function () {
    const v = this;
    if (armed.has(v) || !(v instanceof HTMLVideoElement) || v.hasAttribute('data-mirror') || !v.paused) return origPlay.apply(v, arguments);
    armed.add(v);
    const st = v.style, prevDisplay = st.getPropertyValue('display'), prevPrio = st.getPropertyPriority('display');
    v.autoplay = true;
    st.setProperty('display', 'none', 'important');
    return new Promise((res, rej) => setTimeout(() => {
      v.autoplay = false; // 一律拿掉：留著的話恢復顯示時 WebKit 會結束那筆中斷
      if (prevDisplay) st.setProperty('display', prevDisplay, prevPrio); else st.removeProperty('display');
      armOk = true;
      log('免疫：已設（play 前）');
      origPlay.call(v).then(res, rej);
    }, ARM_WAIT));
  };
  const navStart = performance.timeOrigin || now();
  const sinceLoad = () => Math.round(now() - navStart) + 'ms';
  if (/^\/watch/.test(location.pathname)) {
    const t0 = now();
    let busy = false, retryAt = 0, kicked = false, playingSince = 0;
    const tick = setInterval(() => {
      if (busy || now() < retryAt) return;
      const v = document.querySelector('#movie_player video'), mp = document.getElementById('movie_player');
      if (touched) return clearInterval(tick);
      // 連續播 400ms 才算成功：播放器開播時會把靜音改回有聲 → iOS 立刻系統暫停（實機看到），要接著靜音重播
      if (v && !v.paused) {
        if (!v.muted && !touched) { autoMuted = true; setMuted(v, true); }
        if (!playingSince) playingSince = now();
        if (now() - playingSince < 400) return;
        clearInterval(tick);
        return log('已在播' + (v.muted ? '（靜音，點一下開聲音）' : '') + ' 載入後 ' + sinceLoad() + (armOk ? '；免疫已設' : ''));
      }
      playingSince = 0;
      if (now() - t0 > AUTOSTART_GIVEUP) { clearInterval(tick); return log('⚠ 自動播放沒成功：' + (v ? 'src=' + +!!(v.currentSrc || v.src) + ' rs=' + v.readyState : 'no video')); }
      if (!v || !v.isConnected || !v.getBoundingClientRect().width) return;
      if (!(v.currentSrc || v.src) || v.readyState < 1) {
        // YouTube 還沒載入串流（要等播放請求才載）：靜音後請播放器自己開播，一次就好。
        // 播放器會先用有聲狀態起播 → iOS 系統暫停一次（畫面還沒出來，看不到）；串流一到可播就由下面靜音重播（實機：請播放器→開播約 0.6 秒）
        if (!kicked && mp && typeof mp.playVideo === 'function') { kicked = true; autoMuted = true; if (typeof mp.mute === 'function') mp.mute(); setMuted(v, true); mp.playVideo(); log('自動播放：還沒載入，請播放器開播'); } // mp.mute()：播放器自己的狀態也要靜音，否則它的有聲 play 被拒後會把影片暫停
        return;
      }
      busy = true; autoMuted = true; setMuted(v, true);
      requestPlay(v, '自動播放').then((r) => { busy = false; if (!r) retryAt = now() + 500; }); // 被擋：0.5 秒後再試，直到 AUTOSTART_GIVEUP
    }, 100);
  }

  // ---- 時間軸：主影片事件與「畫面在、時間卻沒走」的卡住偵測（前景才量；背景計時器會被凍結，量了不準）----
  ['playing', 'waiting', 'stalled', 'seeking', 'emptied'].forEach((n) => document.addEventListener(n, (e) => {
    const v = e.target; if (!isMain(v)) return;
    log(n + ' t=' + v.currentTime.toFixed(2) + (v.muted ? ' 靜音' : '') + (v.error ? ' 錯誤碼=' + v.error.code : ''));
  }, true));
  // 時間走不到 0.05 秒就算沒走（只差 0.01 秒的「恢復」是假的，實機日誌）
  let lastT = -1, lastAt = 0, stuckLogged = false, kickAt = 0;
  setInterval(() => {
    const v = mainVideo();
    if (!v || v.paused || v.seeking || !visible()) { lastT = -1; return; }
    const t = v.currentTime, n = now();
    if (lastT < 0 || Math.abs(t - lastT) > 0.05) { if (stuckLogged) log('恢復走動 t=' + t.toFixed(2)); lastT = t; lastAt = n; stuckLogged = false; return; }
    if (n - lastAt < 400) return;
    if (!stuckLogged) { stuckLogged = true; log('⚠ 卡住（播放中但時間沒走）t=' + t.toFixed(2) + ' rs=' + v.readyState + ' 已載=' + ranges(v.buffered)); }
    // 資料在手上卻不走：重新整理後沒點就切走、回來再按暫停／播放，WebKit 會「在播」但卡 14 秒（實機，v3.12 就有）。原地跳一下立刻恢復
    let ahead = 0; for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= t && t < v.buffered.end(i)) ahead = v.buffered.end(i) - t;
    if (v.readyState >= 3 && ahead > 1 && n - kickAt > 1500) { kickAt = n; v.currentTime = t; log('卡住：資料在，原地跳一下'); }
  }, 100);

  const away = () => !!(blurAt || hiddenAt) || !visible();
  const ranges = (r) => [...Array(r.length)].map((_, i) => r.start(i).toFixed(1) + '-' + r.end(i).toFixed(1)).join(',') || '無';

  // ---- 可觀測性：新影片時間線（從點影片算起：開始載入、每次下載影片資料、第一段影像、開始播） ----
  const nv = { t0: 0, tap: 0, played: true };
  const sinceStart = () => Math.round(performance.now() - nv.t0);
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('a[href*="/watch"]')) nv.tap = performance.now(); }, true);
  document.addEventListener('loadstart', (e) => {
    if (!isMain(e.target)) return;
    const n = performance.now(), fromTap = nv.tap && n - nv.tap < 3000;
    nv.t0 = fromTap ? nv.tap : n; nv.tap = 0; nv.played = false;
    log('新影片：開始載入 +' + sinceStart() + 'ms（' + (fromTap ? '從點擊算' : '從載入算') + '）');
  }, true);
  document.addEventListener('playing', (e) => { if (isMain(e.target) && !nv.played) { nv.played = true; log('新影片：開始播 +' + sinceStart() + 'ms'); } }, true);

  // ---- 規則 5（v3.9）：聲音、畫面拆成兩個元素 ----
  // 同一個元素只要有影像，WebKit 就讓聲音等第一張畫面（切回、開回影像、拖進度後影像沒到都會停 0.1～數秒）；
  // 改成關影像軌又會讓拖進度卡死（實機：空殼腳本只關軌，5 次卡 4 次）。
  // 拆開：YouTube 要的影像 SourceBuffer 換成假的，資料全部轉給另一個靜音影像元素（蓋在上面）；主元素只有聲音，沒有影像可等。
  // 舊版的「離開時關影像軌、回來再開」（v3.5–v3.8）在拆開後是空操作，v3.12 已刪。
  const mir = { m: null, broken: false };
  (() => {
    const MMS = window.ManagedMediaSource || window.MediaSource;
    if (!MMS) return;
    const MP = MMS.prototype, mine = new WeakSet(), fakes = new WeakMap(); // fakes：主 MediaSource → 它的影像元素控制
    const origAdd = MP.addSourceBuffer, origRemoveSB = MP.removeSourceBuffer, origEos = MP.endOfStream;
    // duration 定義在 MediaSource.prototype，不在 ManagedMediaSource.prototype：要往上找，否則改不到
    let durD = null;
    for (let p = MP; p && !durD; p = Object.getPrototypeOf(p)) durD = Object.getOwnPropertyDescriptor(p, 'duration');
    MP.addSourceBuffer = function (type) {
      if (mine.has(this) || !/^video\//.test(type)) return origAdd.call(this, type);
      const f = mirrorFor(type); fakes.set(this, f); return f.sb;
    };
    MP.removeSourceBuffer = function (sb) { const f = fakes.get(this); if (f && f.sb === sb) return; return origRemoveSB.call(this, sb); };
    MP.endOfStream = function () { const r = origEos.apply(this, arguments); const f = fakes.get(this); if (f) f.later(() => { if (f.ms().readyState === 'open') origEos.call(f.ms()); }); return r; };
    if (durD && durD.set) Object.defineProperty(MP, 'duration', { configurable: true, enumerable: true, get() { return durD.get.call(this); }, set(x) { durD.set.call(this, x); const f = fakes.get(this); if (f) { f.dur = x; f.later(() => durD.set.call(f.ms(), x)); } } });
    const NONE = { length: 0, start() { throw new DOMException('', 'IndexSizeError'); }, end() { throw new DOMException('', 'IndexSizeError'); } };
    const u8 = (d) => (d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array(d.buffer, d.byteOffset, d.byteLength));
    // 初始化片段（MP4 開頭 ftyp、WebM 開頭 EBML）：影像元素出錯重建時要先補回這段，後面的資料才解得開
    const isInit = (d) => { const b = u8(d); return b.length > 8 && ((b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) || (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3)); };
    // 換曲丟掉舊影像元素時要撤銷它的 blob 網址：網址還登記著，舊 MediaSource 就回收不掉（v3.14 以前每首留一份，
    // 背景整晚播 6～7 小時 WebContent 超過 1.5GB 被系統殺掉、頁面重新整理變靜音；accept.mjs 第 10 項）
    function dispose(m) {
      const u = m.getAttribute('src');
      try { m.pause(); m.removeAttribute('src'); m.load(); m.remove(); } catch (e) { /* 舊的影像元素 */ }
      if (u && u.startsWith('blob:')) URL.revokeObjectURL(u);
    }
    function mirrorFor(type) {
      if (mir.m) dispose(mir.m);
      const m = document.createElement('video');
      m.muted = true; m.playsInline = true; m.disableRemotePlayback = true; m.preload = 'auto';
      m.setAttribute('playsinline', ''); m.setAttribute('data-mirror', '');
      m.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
      // 點影像元素的事件不往上傳：YouTube 在 #movie_player 上的「點兩下快轉」會把單擊判成暫停（0.25 秒後 pauseVideo()，v3.11–v3.12 的 bug）。
      // 停在影像元素本身的冒泡階段：系統控制列（影像元素內部）和腳本在捕獲階段的監聽照常收到。
      ['pointerdown', 'pointerup', 'pointercancel', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart', 'touchmove', 'touchend'].forEach((n) => m.addEventListener(n, (e) => e.stopPropagation(), { passive: true }));
      // 馬上放進頁面：沒放進去的影像元素 sourceopen 會晚到，前幾段資料只能排隊
      const v0 = mainVideo(); if (v0) v0.after(m); else document.documentElement.appendChild(m);
      const sb = new EventTarget(), q = [], st = { timestampOffset: 0, appendWindowStart: 0, appendWindowEnd: Infinity, mode: 'segments' };
      let ms = null, url = null, msb = null, pending = 0, swallow = 0, init = null, rebuilds = 0, firstAt = 0;
      const f = { sb, ms: () => ms, later: null, dur: NaN };
      const fire = (n) => { const e = new Event(n); sb.dispatchEvent(e); const h = sb['on' + n]; if (typeof h === 'function') h.call(sb, e); };
      const fireLater = (...ns) => setTimeout(() => ns.forEach(fire), 0);
      const idle = () => msb && !msb.updating && !q.length;
      // 影像元素的錯一律不轉給 YouTube：轉過去它會重建播放器（主元素 emptied、時間跳回去、聲音斷）
      const settle = (op) => { if (op.upd) { pending = Math.max(0, pending - 1); fireLater('update', 'updateend'); } };
      const pump = () => { while (msb && !msb.updating && q.length) { const op = q.shift(); try { op(); } catch (e) { log('影像元素：' + e.name); settle(op); } } };
      const later = (op) => { if (idle()) { try { op(); } catch (e) { /* 影像元素的錯不影響聲音 */ } } else { q.push(op); pump(); } };
      f.later = later;
      const upd = (op) => { // append/remove：閒著就直接做（容量滿等例外照丟給 YouTube，跟真的 SourceBuffer 一樣），忙就排隊
        op.upd = true;
        if (idle()) { op(); pending++; return; }
        q.push(op); pending++; pump();
      };
      function open() {
        ms = new MMS(); mine.add(ms); msb = null;
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(ms); m.src = url;
        ms.addEventListener('sourceopen', () => {
          const b = msb = origAdd.call(ms, type); // 重建後舊的 SourceBuffer 還可能送事件：只認目前這個
          if (!isNaN(f.dur)) try { durD.set.call(ms, f.dur); } catch (e) { /* 同上 */ }
          for (const k of ['mode', 'timestampOffset', 'appendWindowStart', 'appendWindowEnd']) try { if (msb[k] !== st[k]) msb[k] = st[k]; } catch (e) { /* 同上 */ }
          b.addEventListener('update', () => { if (b === msb && !swallow) fire('update'); });
          b.addEventListener('bufferedchange', () => { if (b === msb) fire('bufferedchange'); });
          b.addEventListener('updateend', () => { if (b !== msb) return; if (swallow) swallow--; else { pending = Math.max(0, pending - 1); fire('updateend'); } pump(); });
          if (init) { const d = init; q.unshift(() => msb.appendBuffer(d)); } // 重建：先補初始化片段（不算 YouTube 的 pending）
          pump();
        }, { once: true });
      }
      // 影像元素出錯 → 換一個新的 MediaSource 重來（最多 3 次）。buffered 會變空，YouTube 看到就重新下載這段影像
      m.addEventListener('error', () => {
        if (mir.m !== m) return; // 已換新影片的舊影像元素
        const why = m.error ? m.error.code + ' ' + m.error.message : '?';
        const p = q.filter((op) => op.upd).length + (msb && msb.updating && !swallow ? 1 : 0);
        q.length = 0; swallow = 0; pending = 0;
        if (p) fireLater('update', 'updateend');
        if (rebuilds >= 3) { mir.broken = true; msb = null; log('影像元素出錯（' + why + '）：重建 3 次仍失敗，只剩聲音'); return; }
        rebuilds++; log('影像元素出錯（' + why + '）：重建第 ' + rebuilds + ' 次');
        open();
      });
      sb.appendBuffer = (d) => {
        if (!firstAt) { firstAt = 1; log('新影片：第一段影像資料 +' + sinceStart() + 'ms'); }
        if (isInit(d)) init = d;
        upd(() => msb.appendBuffer(d));
      };
      sb.remove = (a, b) => upd(() => msb.remove(a, b));
      // abort：清掉排隊的 append/remove（狀態設定照留）、中止進行中的、清掉解析到一半的片段（照規格每次都轉發），
      // appendWindow 回到預設。進行中那筆的 updateend 是舊的，吞掉，不然會把下一筆算成已完成。
      sb.abort = () => {
        const had = pending > 0;
        for (let i = q.length - 1; i >= 0; i--) if (q[i].upd) q.splice(i, 1);
        pending = 0; st.appendWindowStart = 0; st.appendWindowEnd = Infinity;
        if (msb && ms.readyState === 'open') {
          if (msb.updating) swallow++;
          try { msb.abort(); } catch (e) { /* 同上 */ }
        }
        if (had) fireLater('abort', 'updateend');
      };
      sb.changeType = (t) => later(() => msb.changeType(t));
      Object.defineProperties(sb, {
        updating: { get: () => pending > 0 },
        buffered: { get: () => (msb ? msb.buffered : NONE) },
        audioTracks: { value: [] }, videoTracks: { value: [] }, textTracks: { value: [] },
      });
      for (const k of Object.keys(st)) Object.defineProperty(sb, k, { get: () => st[k], set: (x) => { st[k] = x; later(() => { msb[k] = x; }); } });
      open();
      mir.m = m; mir.broken = false; window.__cytMirror = m; // 驗收腳本用
      log('影像元素：已建立（' + type.split(';')[0] + '）');
      return f;
    }
    // v3.11：影像元素在上層、接得到手指，使用者看到、拖的是它的系統進度條（Vinegar 開的）。
    // 主元素沒有影像，放上層的話它的控制列會把畫面蓋黑（實機截圖）；所以反過來：影像元素上的操作轉給主元素。
    // 分辨方式：手指 1.5 秒內碰過影像元素才算使用者操作。iOS 切背景時會自己暫停靜音影片，那個不能轉，轉了背景聲音就停。
    const own = { seek: NaN };
    let touchAt = 0;
    const mSeek = (m, t) => { own.seek = t; m.currentTime = t; };
    const byFinger = () => now() - touchAt < 1500 && !away();
    ['touchstart', 'touchmove', 'touchend', 'pointerdown', 'pointerup'].forEach((n) => document.addEventListener(n, (e) => { if (e.target === mir.m) touchAt = now(); }, true));
    document.addEventListener('seeking', (e) => {
      const m = mir.m; if (e.target !== m) return;
      if (Math.abs(m.currentTime - own.seek) < 0.1) { own.seek = NaN; return; }
      const v = mainVideo(); if (!v || !byFinger() || Math.abs(v.currentTime - m.currentTime) < 0.3) return;
      log('拖畫面進度條 → ' + m.currentTime.toFixed(2)); v.currentTime = m.currentTime;
    }, true);
    document.addEventListener('pause', (e) => { const v = mainVideo(); if (e.target === mir.m && v && !v.paused && byFinger()) { log('畫面上按暫停'); v.pause(); } }, true);
    // 前景、已開過聲音：直接有聲播（走 requestPlay 會先靜音 3 秒）。被擋才退回靜音起播
    document.addEventListener('play', (e) => {
      const v = mainVideo(); if (e.target !== mir.m || !v || !v.paused || !byFinger()) return;
      v.currentTime = v.currentTime; // 先原地跳一下：沒點就切走過的頁面，暫停後直接 play() 會「在播」但卡住（見卡住偵測）
      if (v.muted || !visible()) return requestPlay(v, '畫面上按播放');
      v.play().then(() => log('畫面上按播放：有聲直接播'), (er) => { log('畫面上按播放：有聲被擋 ' + er.name); requestPlay(v, '畫面上按播放'); });
    }, true);
    // 跟著主元素：位置、播放／暫停、速度、時間（差超過 0.2 秒就對齊；對齊只讓畫面頓一下，聲音不受影響）
    setInterval(() => {
      const m = mir.m, v = mainVideo();
      if (!m || mir.broken || !v) return;
      if (m.previousSibling !== v) v.after(m);
      const cs = v.getAttribute('style') || '';
      if (m.dataset.cs !== cs) { m.dataset.cs = cs; m.setAttribute('style', cs); m.className = v.className; }
      if (document.hidden) return;
      if (now() - touchAt < 1500) return; // 手指正在影像元素上操作：先別拉回去，等上面的轉送讓主元素跟上
      if (v.paused) { if (!m.paused) m.pause(); } else if (m.paused && m.readyState >= 2) m.play().catch(() => {});
      if (m.playbackRate !== v.playbackRate) m.playbackRate = v.playbackRate;
      // 影像元素跳轉中還沒到（例如目標沒下載到）時，主元素又跳走 → 直接改目標；不改會一直卡在舊目標，畫面永遠不動
      if (m.readyState >= 1 && Math.abs(m.currentTime - v.currentTime) > (m.seeking ? 1.5 : 0.2)) mSeek(m, v.currentTime);
    }, 250);
    document.addEventListener('seeking', (e) => { const m = mir.m; if (m && !mir.broken && isMain(e.target) && m.readyState >= 1) mSeek(m, e.target.currentTime); }, true);
  })();

  // ---- 量測切回那一下：聲音缺口＝牆鐘走的時間減媒體時間走的時間；畫面不用 requestVideoFrameCallback：它會讓 WebKit 改走解碼工作階段，切走時拆畫面層（量測本身會製造卡頓） ----
  // 離開當下的 { wall, ct, played, songs, lost }；回來時算整段離開期間聲音少了多少
  let leaveMark = null;
  function markLeave() { const v = mainVideo(); if (v && !v.paused && !leaveMark) leaveMark = { wall: performance.now(), ct: v.currentTime, played: 0, songs: 0, lost: false }; }
  // 離開期間換曲（v3.15）：上一首播到的那段先記進 played，新曲從 0 算。
  // 沒這段時，缺口會算成「離開時間 −（新曲時間 − 上一首時間）」：背景換過一首就量出 244 秒的假缺口（實機日誌）。
  // 沒經過曲終就換來源（重載、出錯）：不知道上一首播到哪，缺口記「?」
  document.addEventListener('ended', (e) => { const m = leaveMark; if (m && !m.lost && isMain(e.target)) { m.played += e.target.currentTime - m.ct; m.ct = 0; m.songs++; } }, true);
  document.addEventListener('loadstart', (e) => { const m = leaveMark; if (m && m.ct !== 0 && isMain(e.target)) m.lost = true; }, true);
  function measureReturn() {
    const v = mainVideo(), m = leaveMark; leaveMark = null;
    if (!v) return;
    const t0 = performance.now(), ct0 = v.currentTime;
    const bgGap = m && !m.lost && !v.paused ? Math.round((t0 - m.wall) - (m.played + ct0 - m.ct) * 1000) + 'ms' + (m.songs ? '（中間換曲 ' + m.songs + ' 次）' : '') : '?';
    // 聲音少了多少＝每一幀「牆鐘走的 − 媒體走的」累加，取累加值從低點爬升最多的那一段。
    // v3.15 以前看「currentTime 多久沒變」：網頁主執行緒卡住時看不到更新，聲音照走也被算成停（實機：有聲切回 36 次，
    // 報的「停最久」每次都等於網頁卡住那段，媒體時間一毫秒沒少）。網頁卡住另外記，不算聲音停。
    let lastW = t0, lastCt = ct0, lost = 0, low = 0, lowAt = t0, stall = 0, stallAt = 0, jam = 0, jamAt = 0, mute = 0;
    const raf = () => {
      const n = performance.now(), ct = v.currentTime, dw = n - lastW, dm = (ct - lastCt) * 1000 / (v.playbackRate || 1);
      if (dw > jam) { jam = dw; jamAt = lastW - t0; }
      if (v.paused || dm < -50 || dm > dw + 500) { low = lost; lowAt = n; } // 暫停、換曲、跳轉：不是卡住，重新起算
      else {
        lost += dw - dm;
        if (lost <= low + 1) { low = Math.min(low, lost); lowAt = n; } // 1ms 以內是時鐘誤差，停頓起點跟著往後移
        if (lost - low > stall) { stall = lost - low; stallAt = lowAt - t0; }
      }
      if (v.muted) mute += dw; // 時間照走但靜音：使用者一樣聽不到
      lastW = n; lastCt = ct;
      if (n - t0 < 3000) return requestAnimationFrame(raf);
      log('回來量測：離開期間聲音缺口 ' + bgGap + '；回來 3 秒內 聲音停最久 ' + Math.round(stall) + 'ms、主執行緒卡最久 ' + Math.round(jam) + 'ms'
        + (stall > 100 ? '；聲音從回來後 ' + Math.round(stallAt) + 'ms 開始停' : '') + (jam > 100 ? '；網頁從回來後 ' + Math.round(jamAt) + 'ms 開始卡' : '')
        + (stall > 100 || jam > 100 ? '（rs' + v.readyState + (v.muted ? ' 靜音中' : ' 有聲') + '）' : '') + (mute ? '；其中靜音 ' + Math.round(mute) + 'ms' : '') + (v.paused ? '；目前暫停' : ''));
    };
    requestAnimationFrame(raf);
  }

  // ---- 健康檢查：Vinegar 改版若打破前提，這裡會顯示 ----
  log('v' + VERSION + ' 啟動 ' + location.pathname);
  document.addEventListener('DOMContentLoaded', () => {
    const nav = (performance.getEntriesByType('navigation')[0] || {}).type; // navigate／reload／back_forward
    log('進頁方式：' + nav);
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
  window.__cyt = { lines };
})();

}
