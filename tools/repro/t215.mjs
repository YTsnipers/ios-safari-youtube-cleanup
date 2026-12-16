// v2.15 背景續播 端到端測試（t212 ＋ G1–G6：Devin／Gemini 審查找到的缺陷回歸）：真實 m.youtube.com ＋假 Vinegar（blob 來源，同手機探針結果）
// iOS 的系統暫停由測試代做（hidden 後 pause）；Mac 的 WebKit 不會套用 iOS 背景限制，所以只驗腳本邏輯。
// 用法：node al26.mjs <腳本路徑>
import { webkit, devices } from 'playwright';
import fs from 'fs';
const scripts = process.argv.slice(2).map((f) => fs.readFileSync(f, 'utf8')); // 可給多支腳本，照順序注入
const LIST = 'PL_ZtFZKd5QfWHAP6-EEaEpunV0KTkrqRB';
const media = [0, 1, 2, 3].map((i) => fs.readFileSync(new URL(`media/t${i}.mp4`, import.meta.url)));
const results = [];
const check = (name, ok, info) => { results.push(ok); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(info)); };

async function setup({ autoplay = true, flags = {}, fakeHls = false } = {}) {
  const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
  // v2.9：腳本用 fetch 抓下一首的 /watch HTML 取 HLS 網址；測試把它換成假 Vinegar 用的 mp4（換歌機制跟格式無關）
  if (fakeHls) await c.route(/m\.youtube\.com\/watch\?/, (route) => {
    if (route.request().resourceType() !== 'fetch') return route.continue();
    const id = new URL(route.request().url()).searchParams.get('v');
    route.fulfill({ status: 200, contentType: 'text/html', body: `<script>var ytInitialPlayerResponse = {"streamingData":{"hlsManifestUrl":"https:\\/\\/shim.test\\/${id}.mp4"},"videoDetails":{"videoId":"${id}","title":"T ${id}","author":"A"}};</script>` });
  });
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
    const np = HTMLMediaElement.prototype.pause; // 腳本包裝前先存：模擬 iOS 系統暫停（不經 JS 的 pause）
    window.__sysPause = () => np.call(document.querySelector('video[data-shim]'));
    window.__blur = (b) => window.dispatchEvent(new Event(b ? 'blur' : 'focus'));
  });
  if (!autoplay) await c.addInitScript(() => { window.__noAutoplay = true; });
  await c.addInitScript((f) => Object.assign(window, f), flags);
  await c.addInitScript(fs.readFileSync(new URL('fake_vinegar.js', import.meta.url), 'utf8'));
  for (const sc of scripts) await c.addInitScript(sc);
  const p = await c.newPage();
  return { b, p, w: (ms) => p.waitForTimeout(ms) };
}
const st = (p) => p.evaluate(() => { const v = document.querySelector('video[data-shim]'); return { page: new URLSearchParams(location.search).get('v'), audios: [...document.querySelectorAll('audio')].filter((a) => !window.__cyt || a !== window.__cyt.au).length, v: v && { src: (v.currentSrc || '').slice(0, 5), t: +v.currentTime.toFixed(2), d: +v.duration.toFixed(1), paused: v.paused, muted: v.muted }, log: (window.__cyt || { lines: [] }).lines.slice(-6) }; });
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
  await p.evaluate(() => { window.__setHidden(true); window.__sysPause(); }); await w(1500); s = await st(p);
  check('B1 切走後被系統暫停 → 自動續播、有聲', !s.v.paused && !s.v.muted, s);
  await p.evaluate(() => window.__setHidden(false)); await w(1000);
  await p.evaluate(() => window.__sysPause()); await w(300); await p.evaluate(() => window.__setHidden(true)); await w(1500); s = await st(p);
  check('B2 先被暫停、0.3 秒後才切走 → 自動續播', !s.v.paused && !s.v.muted, s);
  await w(2500); await p.evaluate(() => window.__sysPause()); await w(1500); s = await st(p);
  check('B3 背景 4 秒後才暫停（使用者在控制中心按）→ 不動', s.v.paused, s);
  await p.evaluate(() => window.__setHidden(false)); await SV(p, 'v.play()'); await w(1000);
  await SV(p, 'v.pause()'); await w(2000); s = await st(p);
  check('B4 前景使用者暫停 → 不動', s.v.paused, s);
  await p.evaluate(() => window.__setHidden(true)); await w(1500); s = await st(p);
  check('B5 已暫停的影片切走 → 不會被自己播起來', s.v.paused, s);
  await p.evaluate(() => window.__setHidden(false)); await SV(p, 'v.muted = true; v.play()'); await w(800);
  await p.evaluate(() => { window.__setHidden(true); window.__sysPause(); }); await w(1500); s = await st(p);
  check('B6 使用者自己靜音的影片 → 續播但維持靜音', !s.v.paused && s.v.muted, s);
  await b.close();
}

// ===== v2.12：切走那一刻的系統暫停，不等 visibilitychange 立刻續播 =====
{
  const { b, p, w } = await setup();
  await p.goto(`https://m.youtube.com/watch?v=${ids[0]}&list=${LIST}&index=1`, { waitUntil: 'domcontentloaded' });
  await w(4000); await SV(p, 'if (v.paused) v.play()'); await w(1000);
  const reset = async () => { await p.evaluate(() => { window.__setHidden(false); window.__blur(false); }); await SV(p, 'v.muted = false; if (v.paused) v.play()'); await w(800); };
  let s;
  await p.evaluate(() => window.__blur(true)); await w(100); await p.evaluate(() => window.__sysPause()); await w(250); s = await st(p);
  check('F1 離焦→0.1 秒後系統暫停 → 0.25 秒內已續播（v3.2：還沒變背景前保持靜音，WebKit 才會留下中斷紀錄）', !s.v.paused && s.v.muted, s);
  await p.evaluate(() => window.__setHidden(true)); await w(1500); s = await st(p);
  check('F1b 之後才變背景 → 仍在播', !s.v.paused && !s.v.muted, s);
  await reset();
  await p.evaluate(() => window.__sysPause()); await w(100); await p.evaluate(() => window.__blur(true)); await w(250); s = await st(p);
  check('F2 系統暫停→0.1 秒後離焦 → 0.25 秒內已續播（靜音）', !s.v.paused && s.v.muted, s);
  await p.evaluate(() => window.__setHidden(true)); await w(600); s = await st(p);
  check('F2b 變背景 0.6 秒內開聲音、仍在播', !s.v.paused && !s.v.muted, s);
  await reset();
  await p.evaluate(() => window.__blur(true)); await w(2500); await p.evaluate(() => window.__sysPause()); await w(1500); s = await st(p);
  check('F3 打開控制中心 2.5 秒後按暫停 → 不動', s.v.paused, s);
  await reset();
  await SV(p, 'v.pause()'); await w(300); await p.evaluate(() => window.__blur(true)); await w(200); await p.evaluate(() => window.__setHidden(true)); await w(1500); s = await st(p);
  check('F4 使用者按暫停後馬上切走 → 不動', s.v.paused, s);
  await reset();
  await p.evaluate(() => window.__sysPause()); await w(2000); s = await st(p);
  check('F5 前景拔耳機（系統暫停、沒離焦）→ 不動', s.v.paused, s);
  await b.close();
}

// ===== v2.15：審查找到的缺陷 =====
{
  const { b, p, w } = await setup();
  await p.goto(`https://m.youtube.com/watch?v=${ids[0]}&list=${LIST}&index=1`, { waitUntil: 'domcontentloaded' });
  await w(4000); await SV(p, 'if (v.paused) v.play()'); await w(1000);
  const reset = async () => { await p.evaluate(() => { window.__setHidden(false); window.__blur(false); }); await SV(p, 'v.muted = false; if (v.paused) v.play()'); await w(800); };
  let s;
  await SV(p, 'v.pause()'); await w(1500); await p.evaluate(() => window.__blur(true)); await w(400); await p.evaluate(() => window.__setHidden(true)); await w(1500); s = await st(p);
  check('G1 使用者暫停 1.5 秒後才切走 → 不動', s.v.paused, s);
  await reset();
  await p.evaluate(() => window.__blur(true)); await w(100); await p.evaluate(() => window.__sysPause()); await w(600);
  await p.evaluate(() => window.__sysPause()); await w(1500); s = await st(p);
  check('G2 續播成功後 0.6 秒又被原生暫停（鎖屏按暫停）→ 不動', s.v.paused, s);
  await reset();
  await SV(p, "document.addEventListener('play', (e) => { if (e.target === v && window.__abortOnce) { window.__abortOnce = 0; v.pause(); } }, true); window.__abortOnce = 1");
  await p.evaluate(() => window.__blur(true)); await w(100); await p.evaluate(() => window.__sysPause()); await w(1500); s = await st(p);
  check('G3 續播等待中被按暫停（AbortError）→ 不重試', s.v.paused, s);
  await reset();
  await p.evaluate(() => { const i = document.createElement('input'); document.body.appendChild(i); i.focus(); i.blur(); i.remove(); }); await w(100);
  await p.evaluate(() => window.__sysPause()); await w(1500); s = await st(p);
  check('G4 頁面內輸入框失焦後拔耳機（系統暫停）→ 不動', s.v.paused, s);
  await reset();
  await p.evaluate(() => window.__blur(true)); await w(3000); await p.evaluate(() => window.__setHidden(true)); await w(100); await p.evaluate(() => window.__sysPause()); await w(1500); s = await st(p);
  check('G5 先離焦 3 秒（控制中心）再進背景被系統暫停 → 續播', !s.v.paused && !s.v.muted, s);
  await b.close();
}
{
  const { b, p, w } = await setup({ autoplay: false });
  await p.goto(`https://m.youtube.com/watch?v=${ids[0]}&list=${LIST}&index=1`, { waitUntil: 'domcontentloaded' });
  await w(4000); await SV(p, 'v.play()'); await w(1000);
  await SV(p, 'v.currentTime = v.duration - 1'); await w(2500);
  await p.evaluate(() => window.__setHidden(true)); await w(300);
  await SV(p, "fetch('https://shim.test/' + 'xx.mp4').then((r) => r.blob()).then((bb) => { v.src = URL.createObjectURL(bb); })"); await w(4000);
  const s = await st(p);
  check('G6 前景曲終後才切走、下一首沒開播 → 不主動播（交給 Vinegar）', s.v.paused, s);
  await b.close();
}

// ===== v2.10：曲終交給 Vinegar（假 Vinegar 曲終整頁換頁），腳本不得攔 =====
for (const hidden of [false, true]) {
  const { b, p, w } = await setup({ autoplay: false, flags: { __reloadOnEnd: true } });
  await p.goto(`https://m.youtube.com/watch?v=${ids[0]}&list=${LIST}&index=1`, { waitUntil: 'domcontentloaded' });
  await w(4000); await SV(p, 'v.play()'); await w(1000);
  if (hidden) await p.evaluate(() => window.__setHidden(true));
  await p.evaluate(() => { window.__alive = 1; });
  await SV(p, 'v.currentTime = v.duration - 1'); await w(4000);
  const url = await p.evaluate(() => (window.__alive === 1 ? 'same page ' : 'reloaded ') + location.search);
  check('E' + (hidden ? 2 : 1) + (hidden ? ' 背景' : ' 前景') + '曲終 → Vinegar 自己的換頁照常發生（沒被腳本攔）', url.startsWith('reloaded'), url);
  await b.close();
}
// ===== v2.11：背景曲終後，播放器在同一元素載入下一首卻沒開播（iOS 擋掉 YouTube 的 play）→ 腳本補開播 =====
{
  const { b, p, w } = await setup({ autoplay: false });
  await p.goto(`https://m.youtube.com/watch?v=${ids[0]}&list=${LIST}&index=1`, { waitUntil: 'domcontentloaded' });
  await w(4000); await SV(p, 'v.play()'); await w(1000);
  await p.evaluate(() => window.__setHidden(true)); await w(300);
  await SV(p, 'v.currentTime = v.duration - 1'); await w(2500);
  await SV(p, "fetch('https://shim.test/' + 'zz.mp4').then((r) => r.blob()).then((bb) => { v.src = URL.createObjectURL(bb); })"); await w(4000);
  let s = await st(p);
  check('E3 背景換下一首後沒開播 → 腳本補播且有聲', !s.v.paused && !s.v.muted && s.v.t < 6, s);
  await p.evaluate(() => window.__setHidden(false)); await w(500);
  await SV(p, 'v.currentTime = v.duration - 1'); await w(2500);
  await SV(p, "fetch('https://shim.test/' + 'yy.mp4').then((r) => r.blob()).then((bb) => { v.src = URL.createObjectURL(bb); })"); await w(4000);
  s = await st(p);
  check('E4 前景同樣情況 → 腳本不插手（前景由 YouTube 自己處理）', s.v.paused, s);
  await b.close();
}
console.log(results.filter(Boolean).length + '/' + results.length + ' passed');
