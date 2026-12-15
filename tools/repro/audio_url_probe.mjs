// IOS client 的純音訊直連（itag 140）能否用 <audio> 播、播 15 秒、跳轉、換 src（模擬換歌）
import { webkit, devices } from 'playwright';
const ids = (process.argv[2] || 'jNQXAC9IVRw,dQw4w9WgXcQ').split(',');
const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
const p = await c.newPage();
await p.goto('https://m.youtube.com/', { waitUntil: 'domcontentloaded' });
const r = await p.evaluate(async (ids) => {
  const getAudio = async (id) => {
    const res = await fetch('/youtubei/v1/player?prettyPrint=false', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
      body: JSON.stringify({ videoId: id, context: { client: { clientName: 'IOS', clientVersion: '20.10.4', deviceMake: 'Apple', deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.3.2.22D82', hl: 'en', gl: 'US' } }, contentCheckOk: true, racyCheckOk: true }) });
    const j = await res.json();
    const af = (j.streamingData.adaptiveFormats || []).filter(f => f.url && /^audio\/mp4/.test(f.mimeType));
    return { itags: af.map(f => f.itag), url: (af.find(f => f.itag === 140) || af[0] || {}).url };
  };
  const out = [];
  const a = document.createElement('audio'); a.muted = true; document.body.appendChild(a);
  for (const id of ids) {
    const g = await getAudio(id);
    a.src = g.url;
    const pl = await a.play().then(() => 'ok', e => 'err ' + e.name);
    await new Promise(r => setTimeout(r, 6000));
    const t1 = a.currentTime;
    a.currentTime = 60; await new Promise(r => setTimeout(r, 4000));
    out.push({ id, itags: g.itags, play: pl, t1: +t1.toFixed(1), afterSeek: +a.currentTime.toFixed(1), dur: a.duration, err: a.error && a.error.code, rs: a.readyState });
  }
  return out;
}, ids);
console.log(JSON.stringify(r));
await b.close();
