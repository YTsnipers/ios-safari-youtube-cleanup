// 在接線 iPhone 的 Safari 分頁裡跑一段 JS，印出結果。需先跑 ios_webkit_debug_proxy。
// 用法：node ev.mjs '<JS 運算式>' [網址關鍵字，預設 m.youtube.com]。GESTURE=1 模擬手指觸發；GC=1 先強制回收記憶體再跑
const expr = process.argv[2] || 'location.href', key = process.argv[3] || 'm.youtube.com';
const pages = await (await fetch('http://localhost:9222/json')).json();
const pg = pages.find((x) => x.url.includes(key));
if (!pg) { console.error('找不到分頁：' + key); process.exit(1); }
const ws = new WebSocket(pg.webSocketDebuggerUrl);
let id = 0, target = null; const wait = new Map();
const raw = (m) => ws.send(JSON.stringify(m));
const call = (method, params = {}) => new Promise((res) => {
  const i = ++id; wait.set(i, res);
  if (target) raw({ id: ++id, method: 'Target.sendMessageToTarget', params: { targetId: target, message: JSON.stringify({ id: i, method, params }) } });
  else raw({ id: i, method, params });
});
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.method === 'Target.targetCreated' && !target) { target = m.params.targetInfo.targetId; go(); }
  if (m.method === 'Target.dispatchMessageFromTarget') { const r = JSON.parse(m.params.message); if (wait.has(r.id)) { wait.get(r.id)(r); wait.delete(r.id); } }
  else if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); }
};
let started = false;
async function go() {
  if (started) return; started = true;
  if (process.env.GC) { const g = await call('Heap.gc'); if (g.error || (g.result && g.result.error)) console.error('Heap.gc 失敗：' + JSON.stringify(g.error || g.result.error)); }
  const r = await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, emulateUserGesture: !!process.env.GESTURE });
  const v = r.result && r.result.result;
  console.log(r.error ? 'ERR ' + JSON.stringify(r.error) : v && 'value' in v ? (typeof v.value === 'string' ? v.value : JSON.stringify(v.value, null, 1)) : JSON.stringify(r.result));
  ws.close(); process.exit(0);
}
ws.onopen = () => setTimeout(() => { if (!target) go(); }, 3000); // 舊 iOS 沒有 Target 層
setTimeout(() => { console.error('逾時'); process.exit(2); }, 10000);
