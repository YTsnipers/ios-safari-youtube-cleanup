// 記憶體對照實驗（會打斷播放，跑之前先講）：全新程序裡重複換曲或整頁重新載入，每次強制回收後量分頁用量，看每次多漲多少。
// 用法：node mem_exp.mjs songs|reload <次數> <輸出.jsonl> <標籤>
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url)), DEV = HERE + '/../device';
const [mode, n, OUT, tag] = process.argv.slice(2), N = +n;
const MIX = process.env.MIX || 'https://m.youtube.com/watch?v=PZGwZwGQTlk&list=RD0ZUo_HhB564';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (js, env = {}) => { for (let i = 0; ; i++) try { return execFileSync('node', ['ev.mjs', js, 'watch'], { cwd: DEV, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 25000, stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n').pop(); } catch (e) { if (i > 3) throw e; } };
const until = async (f, max, step = 500) => { const end = Date.now() + max; while (Date.now() < end) { try { const v = f(); if (v) return v; } catch (e) { /* 換頁中 */ } await sleep(step); } return null; };
const V = `document.querySelector('#movie_player video:not([data-mirror])')`;
const st = () => JSON.parse(ev(`JSON.stringify({id:new URLSearchParams(location.search).get('v'),t:${V}?${V}.currentTime:0,d:${V}?${V}.duration:0,p:${V}?${V}.paused:true,old:!!window.__old,ad:!!document.querySelector('.ad-showing,.ad-interrupting'),ver:window.__cytBg||'無'})`));
// 沒裝腳本時不會自動開播：用模擬手勢請播放器靜音播
const play = () => { const s = st(); if (s.p && !s.old) ev(`(()=>{const P=document.querySelector('#movie_player');P&&P.mute&&P.mute();P&&P.playVideo&&P.playVideo();return 1})()`, { GESTURE: '1' }); return s; };
const playing = (min) => until(() => { const s = play(); return !s.old && !s.p && !s.ad && s.t > min && s; }, 60000, 1000);
function sample(i) {
  ev('1', { GC: '1' });
  const o = execFileSync('node', [HERE + '/mem.mjs', '/tmp/mem/_s.jsonl', '1', '1'], { encoding: 'utf8', timeout: 90000 }).trim();
  appendFileSync(OUT, JSON.stringify({ tag, mode, i, line: o }) + '\n'); console.log(`[${tag}/${mode} ${i}] ${o}`);
}
ev(`(window.__old=1,location.href=${JSON.stringify(MIX)},1)`);
const s0 = await playing(6); if (!s0) { console.log('✗ 沒開播'); process.exit(1); }
console.log('腳本', s0.ver); sample(0);
for (let i = 1; i <= N; i++) {
  if (mode === 'reload') { ev(`(window.__old=1,setTimeout(()=>location.reload(),50),1)`); if (!await playing(6)) { console.log('✗ 重新載入後沒開播'); break; } }
  else {
    const a = st(); ev(`(typeof _lact==='number'&&(_lact=Date.now()),document.querySelector('#movie_player').seekTo(${V}.duration-3,true),1)`);
    if (!await until(() => { const s = play(); return s.id !== a.id && !s.p && !s.ad && s.t > 6; }, 60000, 1000)) { console.log('✗ 沒換曲'); break; }
  }
  sample(i);
}
process.exit(0);
