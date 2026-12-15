// v2.4 背景音訊＋專輯連播 端到端測試：真實 m.youtube.com（站內換頁、播放清單 API）＋假 Vinegar（原生 <video>）
// 模擬切背景：改寫 visibilityState 並由測試替系統暫停 <video>。用法：node bg24.mjs <腳本路徑>
import { webkit, devices } from 'playwright';
import fs from 'fs';
const script = fs.readFileSync(process.argv[2], 'utf8');
const LIST = 'PL_ZtFZKd5QfWHAP6-EEaEpunV0KTkrqRB';
const media = [0, 1, 2, 3].map((i) => fs.readFileSync(new URL(`media/t${i}.mp4`, import.meta.url)));
const results = [];
const check = (name, ok, info) => { results.push(ok); console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(info)); };

async function setup({ autoplay = true } = {}) {
  const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
  await c.route('https://shim.test/**', async (route) => { // 支援 Range 的假串流
    const id = route.request().url().split('/').pop().replace('.mp4', '');
    if (id === 'bad') return route.fulfill({ status: 403, body: '' });
    const buf = media[(id.charCodeAt(0) + id.charCodeAt(1)) % 4];
    const m = /bytes=(\d+)-(\d*)/.exec((await route.request().allHeaders()).range || '');
    if (!m) return route.fulfill({ status: 200, body: buf, headers: { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' } });
    const s = +m[1], e = m[2] ? Math.min(+m[2], buf.length - 1) : buf.length - 1;
    route.fulfill({ status: 206, body: buf.subarray(s, e + 1), headers: { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${s}-${e}/${buf.length}` } });
  });
  await c.addInitScript(() => {
    let hidden = false;
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => hidden });
    window.__setHidden = (h) => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); };
  });
  if (!autoplay) await c.addInitScript(() => { window.__noAutoplay = true; });
  await c.addInitScript(fs.readFileSync(new URL('fake_vinegar.js', import.meta.url), 'utf8'));
  await c.addInitScript(script);
  const p = await c.newPage();
  return { b, p };
}
const st = (p) => p.evaluate(() => { const v = document.querySelector('video[data-shim]'); return { ...window.__cyt.state(), page: new URLSearchParams(location.search).get('v'), v: v && { t: +v.currentTime.toFixed(2), paused: v.paused, muted: v.muted, ended: v.ended }, log: window.__cyt.lines.slice(-8) }; });
const SV = (p, js) => p.evaluate(`(() => { const v = document.querySelector('video[data-shim]'); ${js} })()`);

// 取清單順序
let ids;
{ const { b, p } = await setup(); await p.goto('https://m.youtube.com/', { waitUntil: 'domcontentloaded' });
  ids = await p.evaluate(async (list) => { const r = await fetch('/youtubei/v1/next?prettyPrint=false', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ playlistId: list, context: { client: { clientName: 'MWEB', clientVersion: ytcfg.get('INNERTUBE_CLIENT_VERSION') } } }) }); const ids = []; JSON.stringify(await r.json(), (k, v) => { if (v && v.playlistPanelVideoRenderer && !ids.includes(v.playlistPanelVideoRenderer.videoId)) ids.push(v.playlistPanelVideoRenderer.videoId); return v; }); return ids; }, LIST);
  await b.close(); }
console.log('playlist', ids.length, 'tracks');

// ===== 主流程 =====
{
  const { b, p } = await setup();
  const w = (ms) => p.waitForTimeout(ms);
  await p.goto(`https://m.youtube.com/watch?v=${ids[0]}&list=${LIST}&index=1`, { waitUntil: 'domcontentloaded' });
  await w(4000);
  let s = await st(p);
  check('T0 沒觸控前不接手、不靜音影片', !s.owned && s.v && !s.v.muted, s);
  await p.touchscreen.tap(160, 90); await SV(p, 'if (v.paused) v.play()'); await w(2500); s = await st(p);
  check('T1 第一次觸控後接手：<audio> 播、<video> 靜音在播', s.owned && !s.aPaused && s.v.muted && !s.v.paused && s.aVid === ids[0], s);
  await w(3000); s = await st(p);
  check('T2 畫面與聲音同步 <0.3s', Math.abs(s.v.t - s.aT) < 0.3, s);
  await SV(p, 'v.pause()'); await w(1500); s = await st(p);
  check('T3 使用者暫停影片 → 聲音停', s.aPaused && !s.want, s);
  await SV(p, 'v.play()'); await w(3500); s = await st(p); // 無頭 WebKit 暫停後再播，影片時間會跳到牆上時間，留一次對時
  check('T4 使用者按播放 → 聲音續播、仍同步', !s.aPaused && s.want && Math.abs(s.v.t - s.aT) < 0.5, s);
  await SV(p, 'v.currentTime = 15'); await w(1500); s = await st(p);
  check('T5 使用者拖到 15s → 聲音跟上', Math.abs(s.aT - s.v.t) < 0.6 && s.aT > 14, s);
  await SV(p, 'v.currentTime = 3; v.muted = false'); await w(1500); s = await st(p);
  check('T6 使用者取消靜音被拉回（不會兩個聲音）', s.v.muted, s);
  await p.evaluate(() => { window.__cyt.A.pause(); }); await w(1200); s = await st(p);
  check('T7 控制中心按暫停（暫停 <audio>）→ 影片也停', !s.want && s.v.paused, s);
  await SV(p, 'v.play()'); await w(2000);
  // 切背景：先 hidden 再系統暫停
  await p.evaluate(() => { window.__setHidden(true); document.querySelector('video[data-shim]').pause(); });
  const t0 = (await st(p)).aT; await w(1000); s = await st(p);
  check('T8 切背景：影片被系統暫停，聲音續播', !s.aPaused && s.aT > t0 + 0.5 && s.v.paused, s);
  await w(2500); s = await st(p);
  check('T9 背景預載：頁面先跳到第 2 首、拿到它的網址，聲音仍在第 1 首', s.page === ids[1] && s.known.includes(ids[1]) && s.aVid === ids[0] && !s.aPaused, s);
  await p.evaluate(() => { const A = window.__cyt.A; A.currentTime = A.duration - 1; }); await w(2000); s = await st(p);
  check('T10 背景曲終：1 秒內換到第 2 首並在播', s.aVid === ids[1] && !s.aPaused && s.aT < 3, s);
  await w(2500); s = await st(p);
  check('T11 背景再預載第 3 首', s.page === ids[2] && s.known.includes(ids[2]), s);
  await p.evaluate(() => window.__setHidden(false)); await w(3500); s = await st(p);
  check('T12 回前景：頁面回到正在播的第 2 首，影片靜音、對齊、在播', s.page === ids[1] && s.v.muted && !s.v.paused && Math.abs(s.v.t - s.aT) < 0.4, s);
  // 順序相反：先系統暫停、0.3 秒後才 hidden
  await SV(p, 'v.pause()'); await w(300); await p.evaluate(() => window.__setHidden(true)); await w(1500); s = await st(p);
  check('T13 先暫停後 hidden：聲音仍續播', !s.aPaused && s.want, s);
  await p.evaluate(() => window.__setHidden(false)); await w(3500);
  // 前景曲終
  await p.evaluate(() => { const A = window.__cyt.A; A.currentTime = A.duration - 1; }); await w(4500); s = await st(p);
  check('T14 前景曲終：聲音＋頁面一起到第 3 首，影片靜音在播', s.aVid === ids[2] && s.page === ids[2] && !s.aPaused && s.v.muted && !s.v.paused, s);
  await w(2000); s = await st(p);
  check('T15 換曲後仍同步', Math.abs(s.v.t - s.aT) < 0.4, s);
  await p.evaluate(() => { const x = document.createElement('video'); document.body.appendChild(x); x.dispatchEvent(new Event('pause')); x.dispatchEvent(new Event('seeked')); }); await w(1500); s = await st(p);
  check('T15b 非 Vinegar 的 <video> 暫停：不影響聲音', s.want && !s.aPaused && s.owned, s);
  // <audio> 出錯 → 交還影片聲音
  await p.evaluate(() => { window.__cyt.A.src = 'https://shim.test/bad.mp4'; window.__cyt.A.play().catch(() => {}); }); await w(2000); s = await st(p);
  check('T16 音訊出錯：交還影片、影片取消靜音（不會無聲）', !s.owned && !s.v.muted && s.aPaused, s);
  await w(2500); s = await st(p);
  check('T16a 出錯後不會自己再出聲（不雙重聲音）', !s.owned && s.aPaused && !s.v.muted, s);
  await SV(p, 'v.currentTime = v.duration - 1.5'); await w(6000); s = await st(p);
  check('T16b 交還後影片播完 → 頁面自動到清單第 4 首並在播', s.page === ids[3] && s.v && !s.v.paused, s);
  // 使用者自己點別支影片（不在清單）
  await p.evaluate(() => { const a = document.createElement('a'); a.href = '/watch?v=jNQXAC9IVRw'; document.body.appendChild(a); a.click(); }); await w(4000); s = await st(p);
  check('T17 換到別支影片：聲音接手新影片、不雙重', s.aVid === 'jNQXAC9IVRw' && s.owned && !s.aPaused && s.v.muted && !s.v.paused, s);
  await p.evaluate(() => { const A = window.__cyt.A; A.currentTime = A.duration - 1; }); await w(2500); s = await st(p);
  check('T18 非清單影片播完：停止，不亂跳', !s.want && s.page === 'jNQXAC9IVRw', s);
  // 離開影片頁
  await p.evaluate(() => { document.querySelector('video[data-shim]').play(); }); await w(1500);
  await p.evaluate(() => { const a = document.createElement('a'); a.href = '/'; document.body.appendChild(a); a.click(); document.querySelector('video[data-shim]').remove(); }); await w(6500); s = await st(p);
  check('T19 離開影片頁、播放器消失：聲音停止', s.aPaused, s);
  await p.evaluate(() => window.__setHidden(true)); await w(2000); await p.evaluate(() => window.__setHidden(false)); await w(2000); s = await st(p);
  check('T19b 在首頁切背景再回來：不會被拉回舊影片', !s.owned && s.page === null, s);
  await b.close();
}

console.log(`\n${results.filter(Boolean).length}/${results.length} PASS`);
