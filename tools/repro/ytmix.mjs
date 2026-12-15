// 真 YouTube 播放器（新版 Vinegar 的情況）：合輯在背景播完一首，YouTube 自己會不會換下一首並播放
import { webkit, devices } from 'playwright';
import fs from 'fs';
const script = process.argv[2] ? fs.readFileSync(process.argv[2], 'utf8') : '';
const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
if (process.env.FG) await c.addInitScript(() => { window.__fg = 1; });
await c.addInitScript(() => {
  let hidden = false;
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => hidden });
  window.__setHidden = (h) => { hidden = h; document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); };
});
if (script) await c.addInitScript(script);
const p = await c.newPage();
await p.goto('https://m.youtube.com/watch?v=19pyJo0mP34&list=RD19pyJo0mP34', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(6000);
await p.evaluate(() => { const v = document.querySelector('video'); v.muted = false; v.play().catch(() => {}); });
await p.waitForTimeout(3000);
const st = () => p.evaluate(() => { const v = document.querySelector('video'); return { url: new URLSearchParams(location.search).get('v'), paused: v && v.paused, t: v && +v.currentTime.toFixed(1), d: v && +v.duration.toFixed(0) }; });
console.log('start', JSON.stringify(await st()));
await p.evaluate(() => { if (!window.__fg) window.__setHidden(true); const v = document.querySelector('video'); v.currentTime = v.duration - 3; });
for (const s of [4, 8, 12]) { await p.waitForTimeout(4000); console.log('hidden +' + s + 's', JSON.stringify(await st())); }
await b.close();
