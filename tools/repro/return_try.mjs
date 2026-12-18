// 重複「切走→切回」抓切回那一下。兩種交錯：pic＝照驗收第 3 項在切回 0.5 秒量畫面；none＝4 秒內完全不碰頁面。
// 用法：node return_try.mjs <次數> <輸出檔.jsonl> [樣式，逗號分隔，預設 pic,none]
import { execFileSync } from 'node:child_process';
import { readFileSync, appendFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url)), DEV = HERE + '/../device';
const N = +process.argv[2] || 10, OUT = process.argv[3] || '/tmp/rr.json', MODES = (process.argv[4] || 'pic,none').split(',');
const MIX = process.env.MIX || 'https://m.youtube.com/watch?v=PZGwZwGQTlk&list=RD0ZUo_HhB564';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (js, g) => { for (let i = 0; ; i++) try { return execFileSync('node', ['ev.mjs', js, 'watch'], { cwd: DEV, env: { ...process.env, GESTURE: g ? '1' : '' }, encoding: 'utf8', timeout: 25000, maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n').pop(); } catch (e) { if (i > 2) throw e; } };
// dvt 那條管道會整個停止回應（2026-12-18 連切約 45 次後），退到 core-device
let via = ['dvt', 'launch'];
const sw = (b) => { const go = () => execFileSync('uvx', ['--python', '3.13', 'pymobiledevice3', 'developer', ...via, '--no-kill-existing', b], { stdio: 'ignore', timeout: 40000 }); try { go(); } catch (e) { if (via[0] !== 'dvt') throw e; via = ['core-device', 'launch-application']; console.log('dvt 失敗，改走 core-device'); go(); } };
const LIB = readFileSync(DEV + '/accept.mjs', 'utf8').match(/const LIB = `([\s\S]*?)`;/)[1];
sw('com.apple.mobilesafari');
if (!process.env.STAY) { ev(`(window.__old=1,location.href=${JSON.stringify(MIX)},1)`); for (let i = 0; i < 40; i++) { await sleep(500); try { if (ev(`!window.__old&&!!document.querySelector('#movie_player video')&&document.querySelector('#movie_player video').currentTime>1`) === 'true') break; } catch (e) { /* 換頁中 */ } } }
const REC = readFileSync(HERE + '/return_rec.js', 'utf8');
console.log('記錄器', ev(REC));
const A = (body, g) => JSON.parse(ev(`JSON.stringify((()=>{const a=${LIB};return ${body}})())`, g));
const cycle = async (away, mode) => {
  ev(`(window.__rr&&(window.__rr.tag=${JSON.stringify(mode)}),1)`);
  sw('com.apple.Preferences'); await sleep(away); sw('com.apple.mobilesafari');
  if (mode === 'pic') { await sleep(500); A('a.pic()'); }
  await sleep(4600);
  // 每次都當場存檔：頁面被系統殺掉重新載入時，前面的紀錄還在
  const r = A(`(window.__rr?{s:window.__rr.sum().slice(-1)[0],raw:window.__rr.runs.slice(-1)[0],log:window.__cyt.lines.filter(l=>/回來量測|卡住|暫停|續播/.test(l)).slice(-4)}:null)`);
  if (!r) { console.log('✗ 頁面被重新載入過，記錄器不見了', A(`({t:new Date(performance.timeOrigin).toTimeString().slice(0,8)})`).t); process.exit(3); }
  appendFileSync(OUT, JSON.stringify({ pre: PRE, away, ...r }) + '\n');
  const s = r.s, old = (r.log.filter((l) => /回來量測/.test(l)).pop() || '').replace(/.*缺口 /, '缺口 ');
  console.log(`${mode.padEnd(5)}離開${away} 停最久 ${s.停最久}@${s.停在} 卡最久 ${s.卡最久}@${s.卡在} 卡時媒體走 ${s.卡時媒體走} 四秒共少 ${s.四秒共少} ${s.靜音 ? '靜音 ' : ''}慢${JSON.stringify(s.慢呼叫)} ｜腳本：${old}`);
};
// PRE：play＝直接開聲音；click＝先點 3 支新影片（照驗收第 2 項）；muted＝沒點就切走過，回來才開聲音；crash＝網頁程序被關掉、自動重開後，同 muted
const PRE = process.env.PRE || 'play';
if (PRE === 'click') {
  A('a.unmute()', true);
  const SAFE = readFileSync(DEV + '/accept.mjs', 'utf8').match(/const SAFE_LINK = `([^`]*)`/)[1].replace(/\\\\/g, '\\');
  for (let i = 0; i < 3; i++) {
    A(`(()=>{const cur=new URLSearchParams(location.search).get('v'),l=[...document.querySelectorAll('a[href*="/watch?v="]')].filter(${SAFE}).find(x=>{const h=new URL(x.href,location.href);return h.searchParams.get('v')!==cur&&x.offsetParent});window.__cur=cur;if(l)l.click();return !!l})()`, true);
    for (let k = 0; k < 40; k++) { await sleep(500); if (A(`new URLSearchParams(location.search).get('v')!==window.__cur&&!a.v().paused&&a.v().currentTime>1`)) break; }
  }
}
// crash：強制關掉這個分頁的網頁程序（PID 由外面查好傳進來），重現「記憶體超過上限被 iOS 關掉、Safari 自動重開」
if (PRE === 'crash') {
  ev('(window.__old=1)');
  execFileSync('uvx', ['--python', '3.13', 'pymobiledevice3', 'developer', 'core-device', 'send-signal-to-process', process.env.PID, '9'], { stdio: 'ignore', timeout: 40000 });
  for (let i = 0; i < 40; i++) { await sleep(500); try { if (A('!window.__old&&!!a.v()&&a.v().currentTime>1')) break; } catch (e) { /* 重開中 */ } }
  console.log('重開後', JSON.stringify(A(`({t:new Date(performance.timeOrigin).toTimeString().slice(0,8),nav:performance.getEntriesByType('navigation')[0].type,m:a.v().muted,p:a.v().paused,old:!!window.__old})`)), ev(REC));
}
if (PRE === 'muted' || PRE === 'crash') { console.log('靜音時切走：'); await cycle(3000, 'none'); await cycle(1000, 'none'); }
console.log('開聲音', A('(a.P().unMute&&a.P().unMute(),a.unmute())', true), PRE);
await sleep(PRE === 'click' ? 500 : 3000);
const aways = [1000, 3000, 1000, 3000, 800, 2000];
for (let i = 0; i < N; i++) await cycle(aways[i % 6], MODES[(i + Math.floor(i / 6)) % MODES.length]);
