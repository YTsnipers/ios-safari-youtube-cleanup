// 記憶體取樣（唯讀，不打斷播放）：系統看到的分頁用量＋WebKit 自己的分類（JS／圖片／圖層／頁面）＋正在播哪首。
// 用法：node mem.mjs <輸出.jsonl> [間隔秒，預設 60] [次數，預設不停]。每筆存一行，印一行摘要。
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
const OUT = process.argv[2] || '/tmp/mem.jsonl', EVERY = +(process.argv[3] || 60) * 1000, MAX = +(process.argv[4] || 1e9);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MB = (b) => Math.round((b || 0) / 1048576);
function procs() {
  const d = JSON.parse(execFileSync('uvx', ['--python', '3.13', 'pymobiledevice3', 'developer', 'dvt', 'sysmon', 'process', 'single'], { encoding: 'utf8', maxBuffer: 1e8, timeout: 40000, stdio: ['ignore', 'pipe', 'ignore'] }));
  return d.filter((p) => /WebKit|MobileSafari/.test(p.name)).map((p) => ({ pid: p.pid, n: p.name.replace('com.apple.WebKit.', ''), mb: MB(p.physFootprint), comp: MB(p.memCompressed) })).sort((a, b) => b.mb - a.mb);
}
// 接到 YouTube 分頁：收一筆 Memory.trackingUpdate，再讀播放狀態
async function page() {
  const pg = (await (await fetch('http://localhost:9222/json')).json()).find((x) => x.url.includes('watch'));
  if (!pg) return { err: '找不到分頁' };
  return new Promise((done) => {
    const ws = new WebSocket(pg.webSocketDebuggerUrl); let id = 0, target = null, cat = null; const wait = new Map();
    const end = (r) => { clearTimeout(t); try { ws.close(); } catch (e) {} done(r); };
    const t = setTimeout(() => end({ err: '逾時', cat }), 15000);
    const call = (method, params = {}) => new Promise((res) => { const i = ++id; wait.set(i, res); ws.send(JSON.stringify({ id: ++id, method: 'Target.sendMessageToTarget', params: { targetId: target, message: JSON.stringify({ id: i, method, params }) } })); });
    ws.onerror = () => end({ err: '連線失敗' });
    ws.onmessage = async (e) => {
      const m = JSON.parse(e.data);
      if (m.method === 'Target.targetCreated' && !target) {
        target = m.params.targetInfo.targetId;
        const st = await call('Runtime.evaluate', { returnByValue: true, expression: `JSON.stringify((()=>{const v=document.querySelector('#movie_player video:not([data-mirror])');return{id:new URLSearchParams(location.search).get('v'),t:v&&+v.currentTime.toFixed(0),p:v&&v.paused,m:v&&v.muted,vis:window.__cytVisible&&__cytVisible(),ver:window.__cytBg,born:new Date(performance.timeOrigin).toTimeString().slice(0,8),dom:document.querySelectorAll('*').length,vids:document.querySelectorAll('video').length}})())` });
        await call('Memory.enable'); await call('Memory.startTracking');
        for (let i = 0; i < 20 && !cat; i++) await sleep(200);
        await call('Memory.stopTracking'); await call('Memory.disable');
        let s = {}; try { s = JSON.parse(st.result.result.value); } catch (x) { s = { err: '讀狀態失敗' }; }
        return end({ ...s, cat });
      }
      if (m.method !== 'Target.dispatchMessageFromTarget') return;
      const r = JSON.parse(m.params.message);
      if (r.method === 'Memory.trackingUpdate') cat = Object.fromEntries(r.params.event.categories.map((c) => [c.type, MB(c.size)]));
      else if (wait.has(r.id)) { wait.get(r.id)(r); wait.delete(r.id); }
    };
  });
}
for (let i = 0; i < MAX; i++) {
  const r = { at: new Date().toTimeString().slice(0, 8) };
  try { r.procs = procs(); } catch (e) { r.perr = '系統取樣失敗'; }
  try { r.page = await page(); } catch (e) { r.page = { err: String(e.message).slice(0, 80) }; }
  appendFileSync(OUT, JSON.stringify(r) + '\n');
  const w = (r.procs || []).find((p) => p.n === 'WebContent') || {}, g = (r.procs || []).find((p) => p.n === 'GPU') || {}, p = r.page;
  console.log(`${r.at} 分頁 ${w.mb ?? '?'}MB（pid ${w.pid}）GPU ${g.mb ?? '?'}MB ${JSON.stringify(p.cat || p.err || '')} ${p.id || ''} t=${p.t} ${p.m ? '靜音 ' : ''}${p.p ? '暫停 ' : ''}${p.vis === false ? '背景' : '前景'} 頁面 ${p.born} DOM ${p.dom}`);
  if (i + 1 < MAX) await sleep(EVERY);
}
process.exit(0);
