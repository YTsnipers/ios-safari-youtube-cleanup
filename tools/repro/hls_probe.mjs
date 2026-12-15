// 查 m.youtube.com（iPhone UA）的 player response 有沒有 HLS 網址、能不能 fetch、有沒有純音訊軌、<audio> 能不能播
import { webkit, devices } from 'playwright';
const id = process.argv[2] || 'jNQXAC9IVRw';
const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
const p = await c.newPage();
await p.goto('https://m.youtube.com/watch?v=' + id, { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(3000);
const r = await p.evaluate(async (id) => {
  const out = {};
  out.canHls = document.createElement('audio').canPlayType('application/vnd.apple.mpegurl');
  // 不靠頁面變數：自己抓 watch HTML 解析（之後換歌也是走這條）
  const html = await (await fetch('/watch?v=' + id, { credentials: 'include' })).text();
  const m = html.match(/"hlsManifestUrl":"([^"]+)"/);
  out.hlsFromHtml = m ? m[1].slice(0, 90) : null;
  out.hasAdaptive = /"adaptiveFormats"/.test(html);
  if (!m) return out;
  const master = m[1].replace(/\\u0026/g, '&');
  try {
    const res = await fetch(master); out.masterStatus = res.status;
    const txt = await res.text();
    out.audioMedia = txt.split('\n').filter(l => l.startsWith('#EXT-X-MEDIA') && l.includes('TYPE=AUDIO')).map(l => l.slice(0, 160));
    out.variants = txt.split('\n').filter(l => l.startsWith('#EXT-X-STREAM-INF')).length;
    const uri = (out.audioMedia[0] || '').match(/URI="([^"]+)"/);
    if (uri) {
      const a = document.createElement('audio'); a.src = uri[1]; a.muted = true; document.body.appendChild(a);
      out.audioPlay = await a.play().then(() => 'ok', e => 'err ' + e.name);
      await new Promise(r => setTimeout(r, 4000));
      out.audioT = a.currentTime; out.audioErr = a.error && a.error.code;
    }
  } catch (e) { out.masterErr = String(e); }
  return out;
}, id);
console.log(JSON.stringify(r, null, 1));
await b.close();
