// 查：m.youtube.com 自己（站內換頁時）呼叫 /youtubei/v1/player 的回應有沒有 HLS 網址；請求帶了哪些欄位
import { webkit, devices } from 'playwright';
const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
const p = await c.newPage();
p.on('request', (q) => { const u = q.url(); if (/youtubei|pbj|googlevideo/.test(u)) console.log('REQ', q.method(), u.replace(/\?.*/, '').slice(0, 90)); });
p.on('response', async (r) => {
  if (r.url().includes('/get_watch')) { const t = await r.text().catch(() => ''); console.log('GET_WATCH len', t.length, 'HLS=', /hlsManifestUrl/.test(t), 'sd=', /streamingData/.test(t), 'reqkeys=', Object.keys(JSON.parse(r.request().postData() || '{}')).join(',')); return; }
  if (!r.url().includes('/youtubei/v1/player')) return;
  try {
    const req = JSON.parse(r.request().postData() || '{}'); const d = await r.json();
    console.log('PLAYER', req.videoId, 'client=', req.context?.client?.clientName, req.context?.client?.clientVersion,
      'keys=', Object.keys(req).join(','), 'poToken=', !!req.serviceIntegrityDimensions?.poToken,
      'status=', d.playabilityStatus?.status, 'HLS=', !!d.streamingData?.hlsManifestUrl, 'sd=', Object.keys(d.streamingData || {}).join(','));
  } catch (e) { console.log('PLAYER parse err', e.message); }
});
await p.goto('https://m.youtube.com/watch?v=19pyJo0mP34&list=RD19pyJo0mP34', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(6000);
const html = await p.content(); console.log('initial page HLS=', /hlsManifestUrl/.test(html));
const links = await p.$$eval('ytm-playlist-panel-video-renderer a[href*="/watch"]', (as) => as.map((a) => a.href).slice(0, 4));
console.log('panel links', links.length);
for (const i of [1, 2]) {
  if (!links[i]) break;
  await p.evaluate((h) => { const a = [...document.querySelectorAll('ytm-playlist-panel-video-renderer a[href*="/watch"]')].find((x) => x.href === h); a && a.click(); }, links[i]);
  await p.waitForTimeout(6000);
  console.log('after click', i, p.url().slice(0, 80));
}
await b.close();
