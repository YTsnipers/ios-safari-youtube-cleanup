// 切回 Safari 那一下的記錄器（只給量測用，用 ev 注入頁面；重新整理就沒了）。
// 每次回前景記 4 秒：每一幀的牆鐘／主元素時間／影像元素狀態；Worker 每 10ms 的心跳（分辨「只有主執行緒卡」還是「整個程序停」）；
// 主執行緒上可疑的同步呼叫各花多久（誰卡的）。
(() => {
  if (window.__rr) return 'already';
  const R = window.__rr = { runs: [], cur: null, worker: null };
  const V = () => document.querySelector('#movie_player video:not([data-mirror])');
  const T = () => performance.timeOrigin + performance.now();
  try {
    const w = new Worker(URL.createObjectURL(new Blob(['let l=performance.timeOrigin+performance.now();setInterval(()=>{const n=performance.timeOrigin+performance.now();if(n-l>40)postMessage([l,n]);l=n},10)'])));
    w.onmessage = (e) => { if (R.cur) R.cur.wgap.push(e.data.map((x) => Math.round(x - R.cur.t0))); };
    R.worker = 'ok';
  } catch (e) { R.worker = 'x ' + e.name; }
  // 同步呼叫計時：超過 8ms 才記
  const wrap = (o, k, name) => { const f = o && o[k]; if (typeof f !== 'function') return; o[k] = function () { const s = performance.now(); try { return f.apply(this, arguments); } finally { const d = performance.now() - s; if (R.cur && d > 8) R.cur.slow.push([name, Math.round(T() - d - R.cur.t0), Math.round(d)]); } }; };
  wrap(Storage.prototype, 'setItem', 'setItem');
  wrap(CanvasRenderingContext2D.prototype, 'drawImage', 'drawImage');
  wrap(CanvasRenderingContext2D.prototype, 'getImageData', 'getImageData');
  wrap(HTMLMediaElement.prototype, 'play', 'play');
  wrap(HTMLMediaElement.prototype, 'pause', 'pause');
  wrap(Element.prototype, 'getBoundingClientRect', 'rect');
  for (const n of ['playing', 'waiting', 'stalled', 'seeking', 'seeked', 'pause', 'play', 'volumechange', 'ratechange', 'resize']) document.addEventListener(n, (e) => { if (R.cur && e.target.tagName === 'VIDEO') R.cur.ev.push([n, e.target.hasAttribute('data-mirror') ? '影像' : '主', Math.round(T() - R.cur.t0)]); }, true);
  window.addEventListener('visibilitychange', () => {
    if (!window.__cytVisible()) return; // 不能用 document.hidden：Vinegar 把它改成永遠 false
    const v = V(), c = R.cur = { t0: T(), id: new URLSearchParams(location.search).get('v'), fr: [], wgap: [], slow: [], ev: [], tag: R.tag || '' };
    R.runs.push(c);
    const f = () => {
      const m = window.__cytMirror, t = T() - c.t0;
      c.fr.push([+t.toFixed(1), +(v.currentTime).toFixed(4), +v.paused, +v.muted, m ? +m.currentTime.toFixed(3) : -1, m ? +m.paused : -1, m ? +m.seeking : -1, m ? m.readyState : -1]);
      if (t < 4000) requestAnimationFrame(f); else { c.done = 1; R.cur = null; }
    };
    f();
  }, true);
  // 摘要：聲音真的少了多少＝最後一幀與第一幀的（牆鐘差 − 媒體時間差）；停最久＝腳本現在的算法；卡最久＝兩幀最大間隔
  R.sum = () => R.runs.filter((c) => c.done).map((c) => {
    const a = c.fr; let hold = 0, at = 0, mv = a[0][0], lc = a[0][1], raf = 0, ra = 0, jump = 0;
    for (let i = 1; i < a.length; i++) {
      const g = a[i][0] - a[i - 1][0]; if (g > raf) { raf = g; ra = a[i - 1][0]; jump = (a[i][1] - a[i - 1][1]) * 1000; }
      if (a[i][1] !== lc) { if (a[i][0] - mv > hold) { hold = a[i][0] - mv; at = mv; } mv = a[i][0]; lc = a[i][1]; }
    }
    const z = a[a.length - 1];
    return { tag: c.tag, id: c.id, 停最久: Math.round(hold), 停在: Math.round(at), 卡最久: Math.round(raf), 卡在: Math.round(ra), 卡時媒體走: Math.round(jump), 四秒共少: Math.round((z[0] - a[0][0]) - (z[1] - a[0][1]) * 1000), 背景執行緒空檔: c.wgap, 慢呼叫: c.slow, 事件: c.ev, 靜音: z[3] };
  });
  return 'ok ' + R.worker;
})()
