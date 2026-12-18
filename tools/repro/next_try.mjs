// 換曲重現：開合輯 → 跳到曲終前 OFF 秒 → 等換曲，整段狀態存檔。分開測「假閒置」「離曲終多近」「背景」。
// 用法：node next_try.mjs '<JSON 陣列：{lact:0|1, off:秒, bg:0|1, reuse:0|1}>' [輸出資料夾]   reuse=1 不重開頁、接著現在這首
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url)), DEV = HERE + '/../device';
const REC = readFileSync(HERE + '/next_rec.js', 'utf8');
const MIX = process.env.MIX || 'https://m.youtube.com/watch?v=PZGwZwGQTlk&list=RD0ZUo_HhB564';
const OUT = process.argv[3] || '/tmp/nr'; mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (js, g) => { for (let i = 0; ; i++) { try { return execFileSync('node', ['ev.mjs', js, 'watch'], { cwd: DEV, env: { ...process.env, GESTURE: g ? '1' : '' }, encoding: 'utf8', timeout: 25000, maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n').pop(); } catch (e) {
  if (i >= 2) throw e; if (i === 1) execFileSync('sh', ['-c', 'pkill ios_webkit_debug_proxy; sleep 1; (nohup ios_webkit_debug_proxy >/tmp/iwdp.log 2>&1 &); sleep 6']); } } };
const sw = (b) => execFileSync('uvx', ['--python', '3.13', 'pymobiledevice3', 'developer', 'dvt', 'launch', '--no-kill-existing', b], { stdio: 'ignore', timeout: 40000 });
const until = async (f, max, step = 500) => { const end = Date.now() + max; let v; while (Date.now() < end) { try { v = f(); if (v) return v; } catch (e) { /* 換頁中 */ } await sleep(step); } return v; };
const V = `document.querySelector('#movie_player video:not([data-mirror])')`, P = `document.querySelector('#movie_player')`;
const S = `JSON.stringify({id:new URLSearchParams(location.search).get('v'),p:${V}.paused,m:${V}.muted,ct:${V}.currentTime,dur:${V}.duration,st:${P}.getPlayerState(),vis:document.visibilityState})`;
const st = () => JSON.parse(ev(S));
let n = 0;
for (const t of JSON.parse(process.argv[2])) {
  n++;
  sw('com.apple.mobilesafari'); // 前提：Safari 在前景。在背景重開頁會斷掉使用者的歌，也量不到前景
  await until(() => ev(`window.__cytVisible&&__cytVisible()?'y':''`) === 'y', 8000); // Vinegar 把 document.visibilityState 改成永遠 visible，要讀腳本留的真值
  if (!t.reuse) {
    ev(`window.__oldPage=1; location.href=${JSON.stringify(MIX)},1`);
    await until(() => ev(`!window.__oldPage&&!!${V}&&!${V}.paused&&${V}.currentTime>0.5?'y':''`) === 'y', 15000);
    ev(`(()=>{const f=document.createElement('iframe');f.style.display='none';document.body.appendChild(f);Object.getOwnPropertyDescriptor(f.contentWindow.HTMLMediaElement.prototype,'muted').set.call(${V},false);f.remove();return 1})()`, true);
  }
  // 跟 accept.mjs 第 9 項同樣時序：開播後馬上跳（記錄器同一次呼叫裝上，不多等）；背景版先跳再切走
  const off = t.off, a = JSON.parse(ev(`(()=>{const s=${S};${REC.trim().replace(/^(\/\/.*\n)+/, '')};${t.lact ? 'window._lact=Date.now()-2400000;' : ''}window.__nrT=Date.now();${P}.seekTo(${V}.duration-${off},true);return s})()`));
  const t0 = a.w = Number(ev('String(window.__nrT)'));
  if (t.bg) sw('com.apple.Preferences');
  await sleep(off * 1000);
  const r = (await until(() => { const x = st(); return x.id !== a.id && !x.p && x.ct > 4 && x; }, 30000)) || st();
  const ok = r.id !== a.id && !r.p && r.ct > 4;
  const f = `${OUT}/${Date.now()}_${ok ? 'ok' : 'FAIL'}_lact${t.lact || 0}_off${off}_bg${t.bg || 0}.json`;
  writeFileSync(f, JSON.stringify({ t, a, r, log: JSON.parse(ev(`JSON.stringify(__cyt.lines.slice(-25))`)), ev: JSON.parse(ev(`window.__nr?__nr.dump(${t0 - 500}):'[]'`)) }));
  if (t.bg) { sw('com.apple.mobilesafari'); await sleep(1500); }
  console.log(`${n} ${ok ? '成功' : '失敗'} lact=${t.lact || 0} off=${off} bg=${t.bg || 0}  ${a.id}→${r.id} ${r.p ? '暫停' : '在播'} t=${r.ct.toFixed(1)} st=${r.st}  ${f}`);
}
