// v2.6 背景續播＋專輯連播 端到端測試：真實 m.youtube.com ＋假 Vinegar（blob 來源，同手機探針結果）
// iOS 的系統暫停由測試代做（hidden 後 pause）；Mac 的 WebKit 不會套用 iOS 背景限制，所以只驗腳本邏輯。
// 用法：node al26.mjs <腳本路徑>
import { webkit, devices } from 'playwright';
import fs from 'fs';
const script = fs.readFileSync(process.argv[2], 'utf8');
const LIST = 'PL_ZtFZKd5QfWHAP6-EEaEpunV0KTkrqRB';
const media = [0, 1, 2, 3].map((i) => fs.readFileSync(new URL(`media/t${i}.mp4`, import.meta.url)));
const results = [];
const check = (name, ok, info) => { results.push(ok); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(info)); };

async function setup({ autoplay = true, flags = {} } = {}) {
  const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
  await c.route('https://shim.test/**', (route) => {
    const id = route.request().url().split('/').pop().replace('.mp4', '');
    route.fulfill({ status: 200, body: media[(id.charCodeAt(0) + id.charCodeAt(1)) % 4], headers: { 'Content-Type': 'video/mp4', 'Access-Control-Allow-Origin': '*' } });
  });
  await c.addInitScript(() => {
    let hidden = false;
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => hidden });
    window.__setHidden = (h) => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); };
    window.__blobSrc = true;
  });
  if (!autoplay) await c.addInitScript(() => { window.__noAutoplay = true; });
  await c.addInitScript((f) => Object.assign(window, f), flags);
  await c.addInitScript(fs.readFileSync(new URL('fake_vinegar.js', import.meta.url), 'utf8'));
  await c.addInitScript(script);
  const p = await c.newPage();
  return { b, p, w: (ms) => p.waitForTimeout(ms) };
}
const st = (p) => p.evaluate(() => { const v = document.querySelector('video[data-shim]'); return { page: new URLSearchParams(location.search).get('v'), audios: document.querySelectorAll('audio').length, v: v && { src: (v.currentSrc || '').slice(0, 5), t: +v.currentTime.toFixed(2), d: +v.duration.toFixed(1), paused: v.paused, muted: v.muted }, log: window.__cyt.lines.slice(-6) }; });
const SV = (p, js) => p.evaluate(`(() => { const v = document.querySelector('video[data-shim]'); ${js} })()`);

let ids;
{ const { b, p } = await setup(); await p.goto('https://m.youtube.com/', { waitUntil: 'domcontentloaded' });
  ids = await p.evaluate(async (list) => { const r = await fetch('/youtubei/v1/next?prettyPrint=false', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ playlistId: list, context: { client: { clientName: 'MWEB', clientVersion: ytcfg.get('INNERTUBE_CLIENT_VERSION') } } }) }); const ids = []; JSON.stringify(await r.json(), (k, v) => { if (v && v.playlistPanelVideoRenderer && !ids.includes(v.playlistPanelVideoRenderer.videoId)) ids.push(v.playlistPanelVideoRenderer.videoId); return v; }); return ids; }, LIST);
  await b.close(); }
console.log('playlist', ids.length, 'tracks');

// ===== 背景續播 =====
{
  const { b, p, w } = await setup();
  await p.goto(`https://m.youtube.com/watch?v=${ids[0]}&list=${LIST}&index=1`, { waitUntil: 'domcontentloaded' });
  await w(4000); await SV(p, 'if (v.paused) v.play()'); await w(1000);
  let s = await st(p);
  check('B0 假 Vinegar 是 blob 來源且在播、沒有額外 <audio>', s.v && s.v.src === 'blob:' && !s.v.paused && s.audios === 0, s);
  await p.evaluate(() => { window.__setHidden(true); document.querySelector('video[data-shim]').pause(); }); await w(1500); s = await st(p);
  check('B1 切走後被系統暫停 → 自動續播、有聲', !s.v.paused && !s.v.muted, s);
  await p.evaluate(() => window.__setHidden(false)); await w(1000);
  await SV(p, 'v.pause()'); await w(300); await p.evaluate(() => window.__setHidden(true)); await w(1500); s = await st(p);
  check('B2 先被暫停、0.3 秒後才切走 → 自動續播', !s.v.paused && !s.v.muted, s);
  await w(2500); await SV(p, 'v.pause()'); await w(1500); s = await st(p);
  check('B3 背景 4 秒後才暫停（使用者在控制中心按）→ 不動', s.v.paused, s);
  await p.evaluate(() => window.__setHidden(false)); await SV(p, 'v.play()'); await w(1000);
  await SV(p, 'v.pause()'); await w(2000); s = await st(p);
  check('B4 前景使用者暫停 → 不動', s.v.paused, s);
  await p.evaluate(() => window.__setHidden(true)); await w(1500); s = await st(p);
  check('B5 已暫停的影片切走 → 不會被自己播起來', s.v.paused, s);
  await p.evaluate(() => window.__setHidden(false)); await SV(p, 'v.muted = true; v.play()'); await w(800);
  await p.evaluate(() => { window.__setHidden(true); document.querySelector('video[data-shim]').pause(); }); await w(1500); s = await st(p);
  check('B6 使用者自己靜音的影片 → 續播但維持靜音', !s.v.paused && s.v.muted, s);
  await b.close();
}

// ===== 專輯連播（關掉假 Vinegar 的自動播，驗腳本自己開播） =====
{
  const { b, p, w } = await setup({ autoplay: false });
  await p.goto(`https://m.youtube.com/watch?v=${ids[0]}&list=${LIST}&index=1`, { waitUntil: 'domcontentloaded' });
  await w(4000); await SV(p, 'v.play()'); await w(1000);
  await SV(p, 'v.currentTime = v.duration - 1'); await w(5000);
  let s = await st(p);
  check('A1 前景曲終 → 換到第 2 首並開播', s.page === ids[1] && s.v && !s.v.paused && s.v.t < 5, s);
  await p.evaluate(() => window.__setHidden(true)); await w(500);
  await SV(p, 'v.currentTime = v.duration - 1'); await w(5000); s = await st(p);
  check('A2 背景曲終 → 換到第 3 首、開播且有聲', s.page === ids[2] && s.v && !s.v.paused && !s.v.muted && s.v.t < 5, s);
  await p.evaluate(() => window.__setHidden(false)); await w(500);
  await SV(p, 'v.currentTime = v.duration - 1'); await w(5000); s = await st(p);
  check('A3 前景第 3 首結束 → 第 4 首在播', s.page === ids[3] && !s.v.paused && s.v.t < 5, s);
  await SV(p, 'v.currentTime = v.duration - 1'); await w(5000); s = await st(p);
  check('A4 連續第二次 → 第 5 首在播', s.page === ids[4] && !s.v.paused, s);
  await b.close();
}
{
  const { b, p, w } = await setup({ autoplay: false });
  await p.goto(`https://m.youtube.com/watch?v=${ids[0]}`, { waitUntil: 'domcontentloaded' });
  await w(4000); await SV(p, 'v.play()'); await w(1000);
  await SV(p, 'v.currentTime = v.duration - 1'); await w(4000);
  const s = await st(p);
  check('A5 不在清單裡的影片播完 → 不換頁', s.page === ids[0], s);
  await b.close();
}
// ===== v2.7：Vinegar 曲終整頁重載、每首換新 <video> =====
{
  const { b, p, w } = await setup({ autoplay: false, flags: { __reloadOnEnd: true, __newEl: true } });
  await p.goto(`https://m.youtube.com/watch?v=${ids[0]}&list=${LIST}&index=1`, { waitUntil: 'domcontentloaded' });
  await w(4000); await SV(p, 'v.play()'); await w(1000);
  await p.evaluate(() => { window.__alive = 1; });
  await SV(p, 'v.currentTime = v.duration - 1'); await w(5000);
  let s = await st(p); const alive = await p.evaluate(() => window.__alive === 1 && !location.search.includes('reloaded'));
  check('C1 曲終被攔下：沒有整頁重載、同頁換到第 2 首並在播', alive && s.page === ids[1] && s.v && !s.v.paused, { alive, ...s });
  check('C1b 換頁方式是點 YouTube 清單項目', (await p.evaluate(() => window.__cyt.lines.join('|'))).includes('點清單項目'), s);
  check('C2 新 <video> 在 1 秒內被解鎖', s.log.some((l) => l.includes('新播放器已解鎖')) || (await p.evaluate(() => window.__cyt.lines.join('|'))).includes('新播放器已解鎖'), s);
  await p.evaluate(() => window.__setHidden(true)); await w(300);
  await SV(p, 'v.currentTime = v.duration - 1'); await w(5000); s = await st(p);
  const alive2 = await p.evaluate(() => window.__alive === 1);
  check('C3 背景曲終也不重載、第 3 首有聲在播', alive2 && s.page === ids[2] && !s.v.paused && !s.v.muted, { alive2, ...s });
  await p.evaluate(() => window.__setHidden(false));
  await p.reload({ waitUntil: 'domcontentloaded' }); await w(1500);
  const lg = await p.evaluate(() => window.__cyt.lines.join('|'));
  check('C4 整頁重載後還看得到重載前的紀錄', lg.includes('整頁卸載') && lg.includes('（重新載入）'), lg.slice(-300));
  await b.close();
}
console.log(results.filter(Boolean).length + '/' + results.length + ' passed');
