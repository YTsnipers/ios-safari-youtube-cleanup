// 聲音分流（audio 模組）「當使用者」實驗：真 m.youtube.com（MSE 分開音訊／視訊 SourceBuffer）+ iOS 手勢限制模擬 + 假 Vinegar（隔離環境暫停別的媒體）
// 切走：離焦 → 系統只暫停 <video>（iOS 對 Audio 類型不設背景限制）→ 變背景。量 <audio> 有沒有斷。
// 用法：node sim217.mjs ../../userscripts/clean-youtube-v3.0.user.js；IPHONE=1 模擬 iPhone（沒有 window.MediaSource／SourceBuffer，只有 ManagedMediaSource）
import { webkit, devices } from 'playwright';
import fs from 'fs';
const scripts = process.argv.slice(2).map((f) => fs.readFileSync(f, 'utf8')); // 可給多支腳本，照順序注入
const VID = 'dQw4w9WgXcQ', VID2 = 'kJQP7kiw5Fk';
const results = [];
const check = (name, ok, info) => { results.push(ok); console.log(ok ? 'PASS' : 'FAIL', name, JSON.stringify(info)); };
const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
await c.addInitScript((iphone) => {
  if (iphone) { delete window.MediaSource; delete window.SourceBuffer; }
  // 假 Vinegar：網頁裡任何「不是主播放器」的媒體一開始播，就用原生 pause（腳本攔不到，等同擴充功能隔離環境）把它停掉
  const vp = HTMLMediaElement.prototype.pause;
  window.__vinegarHits = 0;
  document.addEventListener('play', (e) => { const el = e.target; if (el.closest && !el.closest('#movie_player')) setTimeout(() => { window.__vinegarHits++; vp.call(el); }, 50); }, true);
  let hidden = false;
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => hidden });
  const np = HTMLMediaElement.prototype.pause, npl = HTMLMediaElement.prototype.play;
  window.__np = (el) => np.call(el); window.__npl = (el) => npl.call(el);
  const V = () => document.querySelector('#movie_player video');
  window.__leave = () => { window.dispatchEvent(new Event('blur')); np.call(V()); hidden = true; document.dispatchEvent(new Event('visibilitychange')); };
  window.__leave2 = () => { np.call(V()); window.dispatchEvent(new Event('blur')); hidden = true; document.dispatchEvent(new Event('visibilitychange')); }; // 系統 pause 比 blur 先到
  window.__back = () => { hidden = false; document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); };
  // 每 20ms 取樣 <audio>：暫停次數、時間有沒有卡住
  window.__mon = () => { const a = window.__cytAudio.au; const m = { pauses: 0, maxStall: 0, samples: 0 }; let lt = a.currentTime, lw = performance.now();
    const onp = () => m.pauses++; a.addEventListener('pause', onp);
    const id = setInterval(() => { const t = a.currentTime, w = performance.now(); m.samples++; if (t !== lt) { lt = t; lw = w; } else m.maxStall = Math.max(m.maxStall, Math.round(w - lw)); }, 20);
    return () => { clearInterval(id); a.removeEventListener('pause', onp); return m; }; };
}, !!process.env.IPHONE);
await c.addInitScript(fs.readFileSync(new URL('ios_gesture_sim.js', import.meta.url), 'utf8'));
for (const sc of scripts) await c.addInitScript(sc);
const p = await c.newPage(); const w = (ms) => p.waitForTimeout(ms);
const st = () => p.evaluate(() => { const v = document.querySelector('#movie_player video'), a = window.__cytAudio.au, R = window.__cytAudio.realMuted;
  return { v: v && { t: +v.currentTime.toFixed(2), paused: v.paused, realMuted: R(v), muted: v.muted }, a: { t: +a.currentTime.toFixed(2), paused: a.paused, muted: R(a), src: !!a.src }, log: window.__cyt.lines.slice(-12) }; });
const mp = (fn, ...args) => p.evaluate(([fn, args]) => document.getElementById('movie_player')[fn](...args), [fn, args]);
await p.goto('https://m.youtube.com/watch?v=' + VID, { waitUntil: 'domcontentloaded' });
await w(7000);
const r = await p.evaluate(() => { const b = document.getElementById('movie_player').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
await p.touchscreen.tap(r.x, r.y); await w(800);
if ((await st()).v.paused) await mp('playVideo');
await w(2500);
let s = await st(), s2;
check('A1 分流開：<video> 實際靜音、<audio> 有聲在播、兩者對齊', s.v.realMuted && !s.v.muted && !s.a.paused && !s.a.muted && Math.abs(s.a.t - s.v.t) < 0.3 && s.log.some((l) => l.includes('分流開')), s);
const legs = [];
for (let i = 0; i < 6; i++) {
  await p.evaluate((i) => { window.__stop = window.__mon(); i % 2 ? window.__leave2() : window.__leave(); }, i); await w(1500);
  await p.evaluate(() => window.__back()); await w(1000);
  const m = await p.evaluate(() => window.__stop()); s = await st();
  legs.push({ ...m, vPaused: s.v.paused, drift: +(s.v.t - s.a.t).toFixed(2) });
}
check('S1 切走／切回 6 次（3 次 pause 比 blur 先到）：<audio> 0 次暫停、時間沒卡超過 100ms、畫面續播', legs.every((l) => l.pauses === 0 && l.maxStall < 100 && !l.vPaused), legs);
await w(4000); s = await st();
check('D1 切回 5 秒後畫面跟聲音差 < 0.35 秒', Math.abs(s.v.t - s.a.t) < 0.35, s);
check('V1 假 Vinegar 碰不到 <audio>（不在網頁裡）', (await p.evaluate(() => window.__vinegarHits)) === 0, await p.evaluate(() => window.__vinegarHits));
// 點畫面叫出控制列（沒暫停）→ 0.2 秒內切桌面 → 系統暫停不可被當成「點擊暫停」（Neon 審查 2）
await p.touchscreen.tap(r.x, r.y); await w(200);
await p.evaluate(() => { window.__m = window.__mon(); window.__leave(); }); await w(2500); s = await st(); s2 = await p.evaluate(() => window.__m());
await p.evaluate(() => window.__back()); await w(800);
check('T1 點畫面後 0.2 秒內切桌面 → 畫面續播、聲音沒停', !s.v.paused && !s.a.paused && s2.pauses === 0, { s, mon: s2 });
// 使用者在 Vinegar 介面按暫停（隔離環境的 pause，腳本攔不到）→ 0.3 秒內切桌面 → 不准自己又播
await p.touchscreen.tap(r.x, r.y + 60); await p.evaluate(() => window.__np(document.querySelector('#movie_player video'))); await w(300);
await p.evaluate(() => window.__leave()); await w(2500); s = await st();
await p.evaluate(() => window.__back()); await w(800);
check('P1 點畫面暫停後馬上切桌面 → 畫面和聲音都保持暫停', s.v.paused && s.a.paused, s);
await mp('playVideo'); await w(1500);
await mp('pauseVideo'); await w(600); s = await st();
const okPause = s.a.paused && s.v.paused;
await mp('playVideo'); await w(1200); s2 = await st();
check('C1 使用者暫停／播放 → 聲音跟著', okPause && !s2.a.paused && !s2.v.paused, { pause: s, play: s2 });
await mp('seekTo', 60, true); await w(5000); s = await st();
check('C2 跳到 60 秒 → 聲音跟著跳、畫面差 < 0.35 秒', Math.abs(s.a.t - s.v.t) < 0.35 && s.a.t > 59, s);
await mp('mute'); await w(300); s = await st();
const okMute = s.a.muted && s.v.muted && s.v.realMuted;
await mp('unMute'); await w(300); s2 = await st();
check('C3 YouTube 靜音／取消靜音 → 作用在 <audio>，<video> 一直實際靜音', okMute && !s2.a.muted && !s2.v.muted && s2.v.realMuted, { mute: s, unmute: s2 });
await p.evaluate(() => window.__leave()); await w(1500); // 鎖屏：頁面隱藏
await p.evaluate(() => window.__np(window.__cytAudio.au)); await w(600); s = await st();
const okLock = s.v.paused && s.a.paused;
await p.evaluate(() => window.__npl(window.__cytAudio.au)); await w(1200); s2 = await st();
await p.evaluate(() => window.__back()); await w(800);
check('C4 鎖屏按暫停／播放（作用在 <audio>）→ 畫面跟著', okLock && !s2.v.paused && !s2.a.paused, { pause: s, play: s2 });
// 前景、影片暫停時用耳機／媒體鍵按播放（iOS 直接播 <audio>）→ 畫面跟著播（Neon 審查 3）
await mp('pauseVideo'); await w(800);
await p.evaluate(() => window.__npl(window.__cytAudio.au)); await w(1500); s = await st();
check('H1 前景耳機按播放（作用在 <audio>）→ 畫面跟著播', !s.v.paused && !s.a.paused, s);
await mp('loadVideoById', VID2); await w(9000); s = await st();
check('N1 換下一首 → 分流重建、聲音接著播', !s.a.paused && !s.a.muted && s.v.realMuted && !s.v.paused && Math.abs(s.a.t - s.v.t) < 0.5, s);
await p.evaluate(() => window.__leave()); await w(1500);
await p.evaluate(() => window.__np(window.__cytAudio.au)); await w(800); s = await st();
const okLock2 = s.v.paused && s.a.paused;
await p.evaluate(() => window.__npl(window.__cytAudio.au)); await w(1200); s2 = await st();
await p.evaluate(() => window.__back()); await w(800);
check('C5 換曲後鎖屏按暫停 → 畫面跟著停（換曲不能吃掉暫停）', okLock2 && !s2.v.paused && !s2.a.paused, { pause: s, play: s2 });
// 下一首在背景：切走後換曲
await p.evaluate(() => window.__leave()); await w(500);
await mp('loadVideoById', VID); await w(6000); s = await st();
await p.evaluate(() => window.__back()); await w(500);
check('N2 背景換曲 → 聲音照樣起播', !s.a.paused && !s.a.muted && s.a.t > 1, s);
// 聲音在前景被外部暫停（不管是誰）：畫面不准停；第 1 次補播，10 秒內第 3 次退回 <video> 出聲
await p.evaluate(() => window.__np(window.__cytAudio.au)); await w(800); s = await st();
const okKick = !s.v.paused && !s.a.paused;
await p.evaluate(() => window.__np(window.__cytAudio.au)); await w(800);
await p.evaluate(() => window.__np(window.__cytAudio.au)); await w(1200); s2 = await st();
check('X1 聲音被外部暫停 → 畫面不停、先補播、第 3 次退回 <video> 出聲', okKick && !s2.v.paused && !s2.v.realMuted && s2.log.some((l) => l.includes('被外部暫停 3 次')), { first: s, third: s2 });
await mp('loadVideoById', VID2); await w(8000);
await p.evaluate(() => window.__cytAudio.au.dispatchEvent(new Event('encrypted'))); await w(1500); s = await st();
check('F1 分流失敗 → 退回 <video> 出聲、繼續播', !s.v.realMuted && !s.v.paused && s.a.paused && s.log.some((l) => l.includes('分流關閉')), s);
// 重新整理（iOS：沒點過不准有聲）→ 靜音起播 → 點一下 → 聲音從 <audio> 出來
await p.evaluate(() => sessionStorage.removeItem('cyt-log'));
await p.reload({ waitUntil: 'domcontentloaded' }); await w(8000);
const r2 = await p.evaluate(() => { const b = document.getElementById('movie_player').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
await p.touchscreen.tap(r2.x, r2.y); await w(1000);
if ((await st()).v.paused) await mp('playVideo'); // 點影片本身時 YouTube 可能切換成暫停：等於使用者再點一次播放
await w(2000); s = await st();
check('R5 重新整理後點一下 → 聲音從 <audio> 出來（有聲在播）', !s.a.paused && !s.a.muted && s.v.realMuted && !s.v.paused, s);
await b.close();
console.log(results.filter(Boolean).length + '/' + results.length + ' passed');
process.exit(results.every(Boolean) ? 0 : 1);
