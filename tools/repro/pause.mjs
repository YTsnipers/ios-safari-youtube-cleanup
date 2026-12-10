import { webkit, devices } from 'playwright';
import fs from 'fs';
const variant = process.argv[2]; // none | keep
const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
const probe = `(()=>{window.__log=[];const rp=HTMLMediaElement.prototype.pause;HTMLMediaElement.prototype.pause=function(){window.__log.push('JS pause() t='+(Date.now()%100000));return rp.apply(this,arguments)};document.addEventListener('pause',()=>window.__log.push('pause event hidden='+document.hidden),true)})()`;
await c.addInitScript(probe);
if (variant === 'keep') await c.addInitScript(fs.readFileSync('keep.js', 'utf8'));
const p = await c.newPage();
await p.goto('https://m.youtube.com/watch?v=jNQXAC9IVRw', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(4000);
const st = () => p.evaluate(() => { const v = document.querySelector('video'); return v ? { paused: v.paused, t: +v.currentTime.toFixed(1), rs: v.readyState, err: v.error && v.error.code } : null; });
console.log('loaded', await st());
await p.evaluate(() => document.querySelector('video')?.play().catch(()=>{}));
await p.waitForTimeout(3000);
const before = await st(); console.log('after play', before);
// 模擬切走：偽造 hidden=true 並送 visibilitychange（真正隱藏無法在 headless 觸發）
await p.evaluate(() => {
  const real = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
  window.__fakeHidden = true;
  try { Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => true }); Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => 'hidden' }); } catch (e) {}
  document.dispatchEvent(new Event('visibilitychange'));
});
await p.waitForTimeout(3000);
console.log(`variant=${variant} after hide`, await st());
console.log(await p.evaluate(() => window.__log));
await b.close();
