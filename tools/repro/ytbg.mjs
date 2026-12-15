// 不用假 Vinegar：真的 m.youtube.com 播放器（blob/MSE）切到背景時，YouTube 自己會不會暫停；腳本續播後會不會被再暫停
import { webkit, devices } from 'playwright';
import fs from 'fs';
const script = process.argv[2] ? fs.readFileSync(process.argv[2], 'utf8') : '';
const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
await c.addInitScript(() => {
  let hidden = false;
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => hidden });
  window.__setHidden = (h) => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); if (window.__alsoBlur) window.dispatchEvent(new Event(h ? 'blur' : 'focus')); if (window.__alsoPagehide) window.dispatchEvent(new Event(h ? 'pagehide' : 'pageshow')); };
  window.__ev = [];
  const t0 = Date.now();
  ['play', 'pause', 'playing', 'emptied', 'abort', 'loadstart', 'ended', 'seeking'].forEach((t) => document.addEventListener(t, (e) => { if (e.target.tagName === 'VIDEO') window.__ev.push(((Date.now() - t0) / 1000).toFixed(1) + ' ' + t + (document.hidden ? ' (hidden)' : '')); }, true));
});
if (script) await c.addInitScript(script);
const p = await c.newPage();
await p.goto('https://m.youtube.com/watch?v=' + (process.argv[3] || 'jNQXAC9IVRw'), { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(6000);
const st = () => p.evaluate(() => { const v = [...document.querySelectorAll('video')].find((x) => x.currentSrc) || document.querySelector('video'); return v ? { src: (v.currentSrc || '').slice(0, 5), paused: v.paused, muted: v.muted, t: +v.currentTime.toFixed(1) } : null; });
await p.evaluate(() => { const v = document.querySelector('video'); if (v) { v.muted = false; v.play().catch((e) => window.__ev.push('play err ' + e.name)); } });
await p.waitForTimeout(2000);
console.log('before hide', JSON.stringify(await st()));
await p.evaluate((m) => { window.__alsoBlur = m.includes('blur'); window.__alsoPagehide = m.includes('pagehide'); window.__ev.push('--- hide ' + m); if (m !== 'none') window.__setHidden(true); if (m.includes('syspause')) { const v = document.querySelector('video'); v.pause(); } window.__ev.push('vis=' + document.visibilityState); }, process.env.MODE || '');
for (const s of [1, 3, 6]) { await p.waitForTimeout(s === 1 ? 1000 : s === 3 ? 2000 : 3000); console.log('hidden +' + s + 's', JSON.stringify(await st())); }
console.log((await p.evaluate(() => window.__ev)).join(' | '));
console.log('cyt', JSON.stringify(await p.evaluate(() => window.__cyt && window.__cyt.lines.slice(-5))));
await b.close();
