// 找一個專輯 playlist（OLAK5uy_），查 /next 回的曲目順序、頁面 DOM 裡的播放清單連結、合成 <a> 點擊能否 SPA 換頁
import { webkit, devices } from 'playwright';
const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
const p = await c.newPage();
await p.goto('https://m.youtube.com/', { waitUntil: 'domcontentloaded' });
const list = await p.evaluate(async () => {
  const res = await fetch('/youtubei/v1/search?prettyPrint=false', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'Adele 25 full album', params: 'EgIQAw%3D%3D', context: { client: { clientName: 'MWEB', clientVersion: ytcfg.get('INNERTUBE_CLIENT_VERSION'), hl: 'en', gl: 'US' } } }) });
  const t = await res.text();
  const m = t.match(/OLAK5uy_[A-Za-z0-9_-]{30,}/); if (m) return m[0]; const n = t.match(/"playlistId":"(PL[A-Za-z0-9_-]+)"/); return n && n[1];
});
console.log('list', list);
const nx = await p.evaluate(async (list) => {
  const res = await fetch('/youtubei/v1/next?prettyPrint=false', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playlistId: list, context: { client: { clientName: 'MWEB', clientVersion: ytcfg.get('INNERTUBE_CLIENT_VERSION'), hl: 'en', gl: 'US' } } }) });
  const j = await res.json();
  const ids = []; JSON.stringify(j, (k, v) => { if (v && v.playlistPanelVideoRenderer) ids.push(v.playlistPanelVideoRenderer.videoId); return v; });
  return ids;
}, list);
console.log('next ids', nx.length, nx.slice(0, 5));
await p.goto(`https://m.youtube.com/watch?v=${nx[0]}&list=${list}`, { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(5000);
const dom = await p.evaluate((list) => {
  const as = [...document.querySelectorAll(`a[href*="list=${list}"]`)].map(a => a.getAttribute('href'));
  const tags = [...new Set([...document.querySelectorAll('*')].map(e => e.tagName.toLowerCase()).filter(t => t.includes('playlist')))];
  return { n: as.length, first: as.slice(0, 4), tags };
}, list);
console.log('dom', JSON.stringify(dom));
// 合成連結點擊：看是 SPA（同一個 window 標記還在）還是整頁重載
await p.evaluate((id) => { window.__mark = 1; const a = document.createElement('a'); a.href = '/watch?v=' + id; document.body.appendChild(a); a.click(); }, nx[2]);
await p.waitForTimeout(4000);
console.log('synthetic click ->', p.url().slice(-40), 'spa=', await p.evaluate(() => window.__mark === 1));
// 頁內現成連結點擊
await p.evaluate(() => { window.__mark = 1; });
const ok = await p.evaluate((id) => { const a = document.querySelector(`a[href*="v=${id}"]`); if (a) a.click(); return !!a; }, nx[3]);
await p.waitForTimeout(4000);
console.log('native link exists', ok, '->', p.url().slice(-40), 'spa=', await p.evaluate(() => window.__mark === 1));
await b.close();
