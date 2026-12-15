// 重新整理後會不會自己播（iOS 限制模擬）。用法：node autoplay_probe.mjs [腳本]
import { webkit, devices } from 'playwright';
import fs from 'fs';
const script = process.argv[2] ? fs.readFileSync(process.argv[2], 'utf8') : '';
const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
if (process.env.BLOCK) await c.addInitScript((ms) => { window.__blockAutoplayMs = ms; }, +process.env.BLOCK);
await c.addInitScript(fs.readFileSync(new URL('ios_gesture_sim.js', import.meta.url), 'utf8'));
if (script) await c.addInitScript(script);
const p = await c.newPage();
await p.goto('https://m.youtube.com/watch?v=' + (process.argv[3] || 'jNQXAC9IVRw'), { waitUntil: 'domcontentloaded' });
const st = () => p.evaluate(() => { const v = document.querySelector('video'); const mp = document.getElementById('movie_player'); return { src: v ? (v.currentSrc || 'none').slice(0, 5) : 'novideo', paused: v && v.paused, muted: v && v.muted, t: v && +v.currentTime.toFixed(1), api: mp ? ['playVideo', 'mute', 'unMute', 'isMuted', 'getPlayerState'].filter((k) => typeof mp[k] === 'function').join(',') : 'no movie_player', sim: window.__sim, cyt: window.__cyt && window.__cyt.lines.slice(-4) }; });
await p.waitForTimeout(8000); console.log('load+8s', JSON.stringify(await st()));
await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForTimeout(8000); console.log('reload+8s', JSON.stringify(await st()));
if (process.env.TAP) { await p.touchscreen.tap(200, 150); await p.waitForTimeout(1500); console.log('after tap', JSON.stringify(await st())); }
await b.close();
