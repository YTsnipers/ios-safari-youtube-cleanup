// ==UserScript==
// @name         Clean YouTube：聲音分流（實驗）
// @namespace    https://github.com/YTsnipers
// @version      3.0
// @description  Play the sound from a hidden <audio> so leaving / returning to Safari does not stop it. Use together with cyt-play; turn this one off to go back to the old behaviour.
// @match        https://m.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

// 為什麼：iOS 只對「有畫面的影片」設背景限制（切走時暫停、切回重建畫面時連聲音一起停）；<audio> 屬 Audio 類型，不受限。
// 做法：YouTube 寫進「音訊 SourceBuffer」的資料照抄一份給一個 <audio>；<video> 實際靜音只出畫面。同一份 bytes，不多下載。
// 三條安全原則（v2.17 實機壞掉的教訓）：
//   1. <audio> 不放進網頁：Vinegar（擴充功能，跑在隔離環境）和 YouTube 都看不到它，不會把它當成另一個播放器暫停。
//   2. 前景時，聲音停了絕不去停畫面：被外部暫停就補播，10 秒內第 3 次就整首退回 <video> 自己出聲。
//   3. 任何一步出錯都退回 <video> 出聲，等於沒裝這支。
(function () {
  'use strict';
  if (location.hostname !== 'm.youtube.com' || window.__cytAudio) return;
  const VERSION = '3.0';
  const now = () => Date.now();
  const log = (m) => (window.__cytLog ? window.__cytLog('［聲］' + m) : console.log('[cyt-audio] ' + m));
  const visDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
  // cyt-play 會把 visibilityState 改成永遠 visible 騙 YouTube；真實值向它要（呼叫時才取，兩支載入順序不拘）
  const visible = () => (window.__cytVisible ? window.__cytVisible() : !visDesc || visDesc.get.call(document) === 'visible');
  let focused = true;
  window.addEventListener('blur', (e) => { if (e.target === window) focused = false; }, true);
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
  window.__cytSplit = split; // cyt-play 補播時要知道 <video> 是不是分流中（實際靜音）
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
    auPause(); au.removeAttribute('src'); au.load(); auPauses = 0; // load() 會取消還沒派發的 pause 事件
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
  document.addEventListener('playing', (e) => { if (split(e.target)) auPlay('畫面在播'); }, true);
  document.addEventListener('pause', (e) => {
    const v = e.target;
    if (!split(v)) return;
    if (byTap() || v.webkitDisplayingFullscreen) return auPause(); // 使用者按的暫停：聲音立刻停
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
  au.addEventListener('play', () => { const v = tee && tee.v; if (now() - auOp > 500 && v && split(v) && v.paused && !front()) { log('聲音被開始（鎖屏）→ 畫面跟著播'); v.play().catch(() => {}); } });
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
    if (v && split(v) && !v.paused) { auUnlocked = true; return auPlay('點擊'); }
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
