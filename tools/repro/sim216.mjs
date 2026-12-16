// v2.16 一次性「當使用者」實驗：真 m.youtube.com 播放器 + iOS 手勢限制模擬（ios_gesture_sim.js）
// R：重新整理後自動播放（各種被擋情況）；S：切走／切回（假 Vinegar，量系統暫停到重播的間隔、暫停次數）
// 用法：node sim216.mjs <腳本路徑>
import { webkit, devices } from 'playwright';
import fs from 'fs';
const scripts = process.argv.slice(2).map((f) => fs.readFileSync(f, 'utf8')); // 可給多支腳本，照順序注入
const VID = 'jNQXAC9IVRw';
const results = [];
const check = (name, ok, info) => { results.push(ok); console.log(ok ? 'PASS' : 'FAIL', name, JSON.stringify(info)); };

// ---- R：重新整理後自動播放 ----
async function reload({ block = 0, delayMedia = 0, tapAt = 0, wait = 13000 }) {
  const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
  await c.addInitScript((ms) => { window.__blockAutoplayMs = ms; }, block);
  await c.addInitScript(fs.readFileSync(new URL('ios_gesture_sim.js', import.meta.url), 'utf8'));
  for (const sc of scripts) await c.addInitScript(sc);
  const p = await c.newPage();
  const navs = []; p.on('framenavigated', (f) => { if (f === p.mainFrame()) navs.push(((Date.now() - T0) / 1000).toFixed(1) + ' ' + f.url().split('?')[1]); });
  const T0 = Date.now();
  await p.goto('https://m.youtube.com/watch?v=' + VID, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(6000);
  // 重新整理：YouTube 自己的有聲自動播放在 iOS 會被擋（手勢模擬會拒絕），之後要靠腳本
  if (delayMedia) await c.route(/googlevideo\.com/, async (r) => { await new Promise((ok) => setTimeout(ok, delayMedia)); r.continue().catch(() => {}); });
  await p.evaluate(() => sessionStorage.removeItem('cyt-log')); // 日誌跨換頁保留：清掉才看得到這次的
  await p.reload({ waitUntil: 'domcontentloaded' });
  const t0 = Date.now();
  if (tapAt) {
    // 舊頁卸載時會把舊日誌寫回 sessionStorage：只認重新整理之後的那一行
    await p.waitForFunction((t) => (window.__cyt || { lines: [] }).lines.some((l) => l.includes('自動播放：') && Date.parse(new Date().toDateString() + ' ' + l.slice(0, 8)) >= t - 1000), t0, { timeout: wait });
    await p.waitForTimeout(tapAt); navs.push(((Date.now() - T0) / 1000).toFixed(1) + ' tap');
    const r = await p.evaluate(() => { const b = document.getElementById('movie_player').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
    await p.touchscreen.tap(r.x, r.y);
  }
  await p.waitForTimeout(Math.max(0, wait - (Date.now() - t0)));
  const s = await p.evaluate(() => { const v = document.querySelector('#movie_player video') || document.querySelector('video'); return { src: v ? (v.currentSrc || 'none').slice(0, 5) : 'novideo', paused: v && v.paused, muted: v && v.muted, t: v && +v.currentTime.toFixed(1), sim: (window.__sim || []).slice(-3), log: window.__cyt.lines.slice(-4) }; });
  s.navs = navs;
  await b.close();
  return s;
}
{ const s = await reload({ block: 2500 });
  check('R1 YouTube 沒自己開播（被擋 2.5 秒）→ 腳本靜音起播', s.paused === false && s.t > 0, s); }
{ const s = await reload({ block: 2500, tapAt: 300 });
  // 點影片本身時 YouTube 自己可能切換暫停（日誌「暫停（JS）」）；驗的是聲音有開、而且不是腳本開聲音害它被 iOS 暫停
  check('R2 自動播放後 0.3 秒就點畫面 → 聲音打開、沒被 iOS 因無手勢開聲音而暫停', s.muted === false && !s.sim.some((x) => x.includes('unmute w/o gesture')), s); }
{ const s = await reload({ block: 2500, delayMedia: 5000, wait: 16000 });
  check('R3 串流晚 5 秒才到（V:none）→ 仍靜音起播', s.paused === false && s.t > 0, s); }
{ const s = await reload({ block: 60000 });
  check('R4 低耗電模式（連靜音都擋）→ 日誌寫出被擋原因', s.paused !== false && s.log.some((l) => l.includes('NotAllowedError')), s); }

// ---- S：切走／切回（假 Vinegar：blob 來源 <video>，系統暫停由測試代做） ----
{
  const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
  await c.route('https://shim.test/**', (r) => r.fulfill({ status: 200, body: fs.readFileSync(new URL('media/t0.mp4', import.meta.url)), headers: { 'Content-Type': 'video/mp4', 'Access-Control-Allow-Origin': '*' } }));
  await c.addInitScript(() => {
    let hidden = false;
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => hidden });
    window.__blobSrc = true;
    const np = HTMLMediaElement.prototype.pause;
    const V = () => document.querySelector('video[data-shim]');
    window.__ev = [];
    ['pause', 'playing'].forEach((t) => document.addEventListener(t, (e) => { if (e.target.dataset.shim) window.__ev.push([t, performance.now()]); }, true));
    // iOS 切到桌面的順序：離焦 → 系統暫停 → 變背景；切回：變前景 → 回焦點
    window.__leave = () => { window.__ev = []; window.dispatchEvent(new Event('blur')); np.call(V()); hidden = true; document.dispatchEvent(new Event('visibilitychange')); };
    window.__back = () => { hidden = false; document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); };
  });
  await c.addInitScript(fs.readFileSync(new URL('fake_vinegar.js', import.meta.url), 'utf8'));
  for (const sc of scripts) await c.addInitScript(sc);
  const p = await c.newPage(); const w = (ms) => p.waitForTimeout(ms);
  await p.goto('https://m.youtube.com/watch?v=' + VID, { waitUntil: 'domcontentloaded' });
  await w(4000); await p.evaluate(() => { const v = document.querySelector('video[data-shim]'); v.muted = false; if (v.paused) v.play(); }); await w(1000);
  const gaps = [];
  for (let i = 0; i < 5; i++) {
    await p.evaluate(() => window.__leave()); await w(1200);
    const r = await p.evaluate(() => { const v = document.querySelector('video[data-shim]'); const e = window.__ev; const pz = e.filter((x) => x[0] === 'pause'); const pl = e.find((x) => x[0] === 'playing'); return { pauses: pz.length, gap: pl && pz[0] ? Math.round(pl[1] - pz[0][1]) : null, paused: v.paused, muted: v.muted }; });
    gaps.push(r);
    await p.evaluate(() => window.__back()); await w(800);
  }
  check('S1 切走 5 次：每次只有系統那一次暫停、都續播且有聲', gaps.every((g) => g.pauses === 1 && !g.paused && !g.muted), gaps);
  console.log('   系統暫停→重播間隔（Mac，毫秒）', gaps.map((g) => g.gap).join(','));
  // 快速切回：續播請求還沒完成就回來 → 下一次切走仍要續播（v2.15 MEDIUM）
  await p.evaluate(() => { window.__leave(); setTimeout(window.__back, 1); }); await w(1000);
  await p.evaluate(() => window.__leave()); await w(1200);
  const s = await p.evaluate(() => { const v = document.querySelector('video[data-shim]'); return { paused: v.paused, muted: v.muted, log: window.__cyt.lines.slice(-8) }; });
  check('S2 離開後馬上切回，下一次切走仍續播', !s.paused && !s.muted, s);
  await b.close();
}
console.log(results.filter(Boolean).length + '/' + results.length + ' passed');
process.exit(results.every(Boolean) ? 0 : 1);
