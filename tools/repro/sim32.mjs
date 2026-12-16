// WebKit 中斷紀錄模型（照 PlatformMediaSession.cpp／MediaElementSession.cpp／MediaSessionManagerInterface.cpp 寫）+ 真 m.youtube.com
// 量「切走時被系統暫停幾次」：控制中心按一次播放之後應該不再暫停（使用者實機觀察），腳本要在不按控制中心的情況下做到一樣。
// 用法：node sim32.mjs [腳本…]；ORDER=A|B|C 切走時事件順序（A：系統暫停 → JS 處理 → 頁面隱藏；B：系統暫停 → 頁面隱藏 → JS；C：頁面隱藏 → 系統暫停）
//       CC=1 在背景被暫停時模擬「控制中心按播放」（有手勢的 play）
import { webkit, devices } from 'playwright';
import fs from 'fs';
const scripts = process.argv.slice(2).map((f) => fs.readFileSync(f, 'utf8'));
const ORDER = process.env.ORDER || 'A', CC = !!process.env.CC, CYCLES = 5;
const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
await c.addInitScript(() => {
  if (window.top !== window) return;
  const NP = HTMLMediaElement.prototype.play, NPa = HTMLMediaElement.prototype.pause;
  const md = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted');
  let hidden = false;
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => hidden });
  const S = new WeakMap();
  const ses = (el) => { if (!S.has(el)) S.set(el, { stack: [], state: 'Idle', restore: 'Idle' }); return S.get(el); };
  const M = window.__wk = { sysPauses: 0, resumes: 0, denied: 0, ev: [] };
  const V = () => document.querySelector('#movie_player video');
  const active = (s) => s.stack.filter((x) => !x.ign).length;
  // PlatformMediaSession::beginInterruption
  function begin(el, why) {
    const s = ses(el);
    if (active(s)) { s.stack.push({ ign: true }); M.ev.push(why + ':略過'); return; }
    s.stack.push({ ign: false }); s.restore = s.state; s.state = 'Interrupted';
    if (!el.paused) { M.sysPauses++; M.ev.push(why + ':系統暫停'); NPa.call(el); } else M.ev.push(why + ':記一筆');
  }
  // PlatformMediaSession::endInterruption(MayResumePlaying)
  function end(el, why) {
    const s = ses(el); if (!s.stack.length) return;
    const x = s.stack.pop();
    if (active(s) || x.ign) { M.ev.push(why + ':清略過'); return; }
    const r = s.restore; s.restore = 'Idle'; s.state = r;
    if (r === 'Playing' && el.paused) { M.resumes++; M.ev.push(why + ':系統續播'); NP.call(el); } else M.ev.push(why + ':清紀錄');
  }
  const audible = (el) => !el.paused && !md.get.call(el) && el.volume > 0;
  // MediaElementSession::startingAudiblePlaybackWhileHiddenRequiresUserGesture + commitPlaybackAdmission
  HTMLMediaElement.prototype.play = function () {
    const s = ses(this), g = (navigator.userActivation && navigator.userActivation.isActive) || window.__ccGesture;
    if (hidden && this.paused && s.state !== 'Playing' && !md.get.call(this) && this.volume && !g) { M.denied++; M.ev.push('隱藏中有聲 play 被拒'); return Promise.reject(new DOMException('wk', 'NotAllowedError')); }
    return NP.apply(this, arguments).then((r) => { s.restore = 'Playing'; s.state = 'Playing'; return r; });
  };
  HTMLMediaElement.prototype.pause = function () { const s = ses(this); if (s.state === 'Interrupted') s.restore = 'Paused'; else s.state = 'Paused'; return NPa.apply(this, arguments); };
  const setHidden = (h) => { hidden = h; const v = V(); if (h ? !audible(v) : !audible(v)) h ? begin(v, '頁面隱藏') : end(v, '頁面顯示'); document.dispatchEvent(new Event('visibilitychange')); };
  const blur = () => window.dispatchEvent(new Event('blur')), focus = () => window.dispatchEvent(new Event('focus'));
  window.__leave = (order) => {
    blur();
    if (order === 'C') { setHidden(true); begin(V(), 'App 進背景'); }
    else if (order === 'B') { begin(V(), 'App 進背景'); setHidden(true); }
    else { begin(V(), 'App 進背景'); setTimeout(() => setHidden(true), 60); }
  };
  window.__back = () => { setHidden(false); focus(); end(V(), 'App 回前景'); };
  window.__cc = () => { window.__ccGesture = true; const p = V().play(); window.__ccGesture = false; window.__ccr = 'pending'; p.then(() => { window.__ccr = 'ok'; }, (e) => { window.__ccr = e.name; }); return 1; };
});
// 假 Vinegar ios.js（實機抓到的原始碼）：頁面的 muted setter 換成空函式，只在最上層頁面
await c.addInitScript(() => { if (window.top !== window) return; const w = HTMLMediaElement.prototype, k = Object.getOwnPropertyDescriptor(w, 'muted'); Object.defineProperty(w, 'muted', { get: function () { return k.get.call(this); }, set: function (e) {} }); });
await c.addInitScript(fs.readFileSync(new URL('ios_gesture_sim.js', import.meta.url), 'utf8'));
for (const sc of scripts) await c.addInitScript(sc);
// 手機上 YouTube（配 Vinegar）頁面隱藏時不會重設串流；Mac 上的 YouTube 會。腳本之後才蓋掉：腳本已抓到真的 getter，YouTube 看到的永遠是前景
await c.addInitScript(() => { Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => 'visible' }); Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => false }); });
const p = await c.newPage(); const w = (ms) => p.waitForTimeout(ms);
await p.goto('https://m.youtube.com/watch?v=dQw4w9WgXcQ', { waitUntil: 'domcontentloaded' });
await w(7000);
const r = await p.evaluate(() => { const b = document.getElementById('movie_player').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
await p.touchscreen.tap(r.x, r.y); await w(800);
const vs = () => p.evaluate(() => { const v = document.querySelector('#movie_player video'); return { t: +v.currentTime.toFixed(2), paused: v.paused, muted: v.muted }; });
if ((await vs()).paused) await p.evaluate(() => document.getElementById('movie_player').playVideo());
await w(1500);
if ((await vs()).muted) { await p.touchscreen.tap(r.x, r.y); await w(500); if ((await vs()).paused) await p.evaluate(() => document.getElementById('movie_player').playVideo()); await w(800); }
console.error("ready", JSON.stringify(await vs()));
const rows = [];
for (let i = 0; i < CYCLES; i++) {
  const before = await p.evaluate(() => ({ ...window.__wk, ev: window.__wk.ev.length }));
  console.error('leave', i + 1); await p.evaluate((o) => { window.__leave(o); return 1; }, ORDER); await w(1200); console.error('left');
  let cc = '';
  if (CC && (await vs()).paused) { await p.evaluate(() => window.__cc()); await w(500); cc = await p.evaluate(() => window.__ccr); }
  const t1 = await vs(); await w(1000); const bg = await vs();
  await p.evaluate(() => { window.__back(); return 1; }); await w(1000);
  const a = await p.evaluate(() => ({ ...window.__wk, ev: [...window.__wk.ev] }));
  console.error("cycle", i + 1);
  rows.push({ i: i + 1, 系統暫停: a.sysPauses - before.sysPauses, 系統續播: a.resumes - before.resumes, 被拒: a.denied - before.denied, 背景在播: !bg.paused && bg.t > t1.t, 背景有聲: !bg.muted, cc, ev: a.ev.slice(before.ev).join(' → ') });
}
const log = await p.evaluate(() => (window.__cyt && window.__cyt.lines.slice(-10)) || []);
await b.close();
for (const x of rows) console.log(JSON.stringify(x));
if (log.length) console.log('腳本日誌：\n  ' + log.join('\n  '));
const later = rows.slice(1);
const ok = later.every((x) => x.系統暫停 === 0 && x.系統續播 === 0 && x.背景在播 && x.背景有聲) && rows[0].背景在播;
console.log((ok ? 'PASS' : 'FAIL') + ` ORDER=${ORDER}${CC ? ' CC' : ''}：第 2 次起切走／切回 0 次系統暫停、0 次系統續播，背景有聲在播`);
process.exit(ok ? 0 : 1);
