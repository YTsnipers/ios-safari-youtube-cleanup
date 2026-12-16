// 在接線 iPhone 的 YouTube 分頁錄一段時間軸：媒體事件、離焦／背景、畫面時間卡住多久。
// 用法：node rec.mjs start   → 你去切桌面／切回／控制中心…  → node rec.mjs dump
import { execFileSync } from 'child_process';
const ev = (js) => execFileSync('node', [new URL('ev.mjs', import.meta.url).pathname, js], { encoding: 'utf8' }).trim();
const START = `(() => {
  const R = window.__rec = { t0: Date.now(), ev: [] };
  const v = () => document.querySelector('#movie_player video');
  const vis = () => (window.__cytVisible ? (window.__cytVisible() ? 'V' : 'H') : '?');
  const add = (m) => { const x = v(); R.ev.push((Date.now() - R.t0) + 'ms ' + m + ' [' + vis() + (document.hasFocus() ? 'F' : '-') + (x ? ' t=' + x.currentTime.toFixed(2) + (x.paused ? ' P' : '') + (x.muted ? ' M' : '') : '') + ']'); };
  for (const t of ['play', 'playing', 'pause', 'waiting', 'stalled', 'seeking', 'ended', 'emptied', 'loadstart']) document.addEventListener(t, (e) => { if (e.target === v()) add(t); }, true);
  for (const t of ['blur', 'focus', 'pagehide', 'pageshow']) window.addEventListener(t, (e) => { if (e.target === window || t.startsWith('page')) add(t); }, true);
  document.addEventListener('visibilitychange', () => add('visibilitychange'), true);
  let lt = -1, lw = 0, stuck = 0;
  R.id = setInterval(() => { const x = v(); if (!x) return; const n = Date.now();
    if (x.paused || x.currentTime !== lt) { if (stuck > 150) add('畫面時間卡住 ' + stuck + 'ms'); stuck = 0; lt = x.currentTime; lw = n; } else stuck = n - lw; }, 50);
  add('開始錄');
  return 'recording';
})()`;
const cmd = process.argv[2];
if (cmd === 'start') console.log(ev(START));
else console.log(ev(`(window.__rec ? window.__rec.ev.join('\\n') : '沒在錄') + '\\n--- 日誌框 ---\\n' + ((window.__cyt && window.__cyt.lines) || []).slice(-15).join('\\n')`));
