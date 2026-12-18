// 自動化驗收：在接線 iPhone 的 Safari（m.youtube.com/watch 分頁）上，照真人操作跑完整份清單，印出每項 PASS/FAIL。
// 需先跑 ios_webkit_debug_proxy、Safari 停在一支 YouTube 影片頁。用法：node accept.mjs [項目編號，逗號分隔；預設全跑]
// 每版交付前必須全過。新增的驗收條件加在 CHECKS 裡，不刪舊的。
import { execFileSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 等到 f() 回傳真值就走，最多等 max 毫秒（取代固定 sleep：快的時候不用陪等）。換頁中 ev 失敗當作還沒好
async function until(f, max, step = 300) {
  const end = Date.now() + max; let v;
  while (Date.now() < end) { try { v = f(); if (v) return v; } catch (e) { /* 換頁中 */ } await sleep(step); }
  return v;
}
function ev(expr, gesture = false, gc = false) {
  for (let i = 0; i < 3; i++) {
    try {
      const out = execFileSync('node', ['ev.mjs', expr, 'watch'], { cwd: DIR, env: { ...process.env, GESTURE: gesture ? '1' : '', GC: gc ? '1' : '' }, encoding: 'utf8', timeout: 25000, stdio: ['ignore', 'pipe', 'pipe'] });
      return out.trim().split('\n').pop();
    } catch (e) { // 逾時：第二次失敗就重開 ios_webkit_debug_proxy（它常卡住，重開就好）
      if (i === 1) { try { execFileSync('sh', ['-c', 'pkill ios_webkit_debug_proxy; sleep 1; (nohup ios_webkit_debug_proxy >/tmp/iwdp.log 2>&1 &); sleep 6']); } catch (e2) { /* 照樣重試 */ } }
    }
  }
  throw new Error('ev 連不上手機');
}
const evj = (expr, g) => JSON.parse(ev('JSON.stringify(' + expr + ')', g));
// dvt 那條管道會整個停止回應（2026-12-18 連切約 45 次後），失敗就退到 core-device，之後都走那條
let via = ['dvt', 'launch'];
const launch = (bundle) => execFileSync('uvx', ['--python', '3.13', 'pymobiledevice3', 'developer', ...via, '--no-kill-existing', bundle], { stdio: 'ignore', timeout: 40000 });
const sw = (bundle) => { try { launch(bundle); } catch (e) { if (via[0] !== 'dvt') throw e; via = ['core-device', 'launch-application']; launch(bundle); } };
const leave = () => sw('com.apple.Preferences');
const back = () => sw('com.apple.mobilesafari');

// 頁面內的共用小工具（每次 ev 前注入，冪等）
const LIB = `(window.__acc=window.__acc||{
  v(){return document.querySelector('#movie_player video:not([data-mirror])')},
  P(){return document.querySelector('#movie_player')},
  now(){const d=new Date();return d.toTimeString().slice(0,8)+'.'+String(d.getMilliseconds()).padStart(3,'0')},
  since(t){return ((window.__cyt&&__cyt.lines)||[]).filter(l=>l.slice(0,12)>=t)},
  pic(){const m=window.__cytMirror,v=this.v();if(!m||!m.isConnected)return {ok:false,why:'沒有影像元素'};
    const c=document.createElement('canvas');c.width=32;c.height=18;const x=c.getContext('2d');x.drawImage(m,0,0,32,18);
    const d=x.getImageData(0,0,32,18).data;let s=0;for(let i=0;i<d.length;i+=4)s+=d[i]+d[i+1]+d[i+2];
    const avg=Math.round(s/(d.length/4)),drift=+(m.currentTime-v.currentTime).toFixed(2);
    const r=m.getBoundingClientRect(),rv=v.getBoundingClientRect();
    return {ok:m.readyState>=2&&avg>8&&Math.abs(drift)<0.5&&(v.paused||!m.paused)&&Math.abs(r.width-rv.width)<2,avg,drift,mrs:m.readyState,mp:m.paused,w:Math.round(r.width)}},
  unmute(){const v=this.v(),f=document.createElement('iframe');f.style.display='none';document.body.appendChild(f);
    Object.getOwnPropertyDescriptor(f.contentWindow.HTMLMediaElement.prototype,'muted').set.call(v,false);f.remove();return !v.muted},
}, window.__acc)`;
const A = (body) => evj(`(()=>{const a=${LIB};return ${body}})()`);
const Ag = (body) => evj(`(()=>{const a=${LIB};return ${body}})()`, true);
const num = (re, lines) => lines.map((l) => (l.match(re) || [])[1]).filter((x) => x !== undefined).map(Number);

// 只在 Safari 裡驗收：每項跑完都查一次。離開 m.youtube.com/watch、Safari 跑到背景（App Store、YouTube App）、
// 或測試中有人碰手機（真的觸控事件）→ 記一筆 FAIL，整輪結果作廢。
const GUARD = `(()=>{if(window.__accT===undefined){window.__accT=0;addEventListener('touchstart',e=>{if(e.isTrusted)window.__accT++},{capture:true,passive:true})}
  return {host:location.host,path:location.pathname,vis:document.visibilityState,touch:window.__accT,itunes:!!document.querySelector('meta[name="apple-itunes-app"]')}})()`;
// 相關影片縮圖才可以點；YouTube 的「在 App 開啟」按鈕也是 /watch?v= 連結，點到會跳 App Store（曾經發生）
const SAFE_LINK = `x=>x.matches('ytm-media-item a.media-item-thumbnail-container[href*="/watch?v="]')&&!x.closest('#movie_player,ytm-button-renderer,[class*="open-app"],[class*="app-promo"]')&&!/itunes|apps\\.apple|intent:|vnd\\.youtube/.test(x.href)`;
const results = [];
// 已知例外：照量、照印，但不擋交付。每筆要有理由、使用者核准日、到期日；過期自動恢復成會擋。
// 只豁免「量到了但太慢」，量不到（點不到、出錯）照樣擋。
const KNOWN = {
  2: { why: 'YouTube 伺服器端廣告倒數＋首段下載，腳本端改不動（實測 0.4～1.6s，廣告時段 5s）', approved: '2026-12-16 使用者核准', expires: '2027-03-16' },
};
const waived = (r) => { const k = KNOWN[r.id]; return !r.pass && r.timing && k && new Date().toISOString().slice(0, 10) < k.expires; };
function record(id, name, pass, detail, timing = false) {
  const r = { id, name, pass, detail, timing }; results.push(r);
  console.log(`${pass ? 'PASS' : waived(r) ? 'KNOWN' : 'FAIL'}  ${id}. ${name}  ${detail}${waived(r) ? `  〔已知例外：${KNOWN[id].why}；${KNOWN[id].approved}，${KNOWN[id].expires} 到期〕` : ''}`);
}

// 換頁／重新整理只用這個（url 給 null ＝清日誌後重新整理）：先標記舊頁，等到新頁的主元素在播才回來。
// 不要自己寫「換頁＋sleep」：舊頁還會回答一陣子，固定等待不是太短（量到舊頁）就是太長（拖慢全套）
async function go(url, max = 12000) {
  ev(url ? `window.__oldPage=1; location.href=${JSON.stringify(url)},1` : `window.__oldPage=1; sessionStorage.removeItem('cyt-log'); setTimeout(()=>location.reload(),100), 'r'`);
  return until(() => A(`!window.__oldPage&&!!a.v()&&!a.v().paused&&a.v().currentTime>0.5`), max);
}
async function ensurePlaying() {
  const s = A(`{p:a.v().paused,m:a.v().muted}`);
  if (s.m) Ag(`a.unmute()`);
  if (s.p) { Ag(`a.P().playVideo(),1`); await sleep(1500); }
}

// 按影像元素上的系統暫停／播放鍵（先送手指落點事件，腳本才認得是手指）
const btn = (op) => Ag(`(()=>{const m=window.__cytMirror,r=m.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
  const o={bubbles:true,cancelable:true,composed:true,clientX:x,clientY:y,pointerId:7,pointerType:'touch',isPrimary:true,view:window};
  m.dispatchEvent(new PointerEvent('pointerdown',o));m.dispatchEvent(new PointerEvent('pointerup',o));m.${op}();return 1})()`);
// 手指把畫面上的進度條拖到曲終前 off 秒，之後讓它自然播完（規則 3：先確認手指落點是影像元素，再對它操作，不用 seekTo）
async function dragToEnd(off) {
  const hit = `(()=>{const m=window.__cytMirror,r=a.P().getBoundingClientRect();return !!m&&m.readyState>=1&&document.elementFromPoint(r.x+r.width/2,r.y+r.height-12)===m})()`;
  if (!await until(() => A(hit), 8000)) throw new Error('手指碰不到畫面進度條');
  A(`(()=>{const m=window.__cytMirror,touch=(n)=>m.dispatchEvent(new Event(n,{bubbles:true}));touch('touchstart');touch('touchmove');m.currentTime=a.v().duration-${off};setTimeout(()=>touch('touchend'),50);return 1})()`);
  if (!await until(() => A(`a.v().currentTime>a.v().duration-${off}-1`), 3000, 100)) throw new Error('拖了進度條，聲音沒跟到曲終前');
}
// 暫停 1.5 秒再播放：回傳播放後 2 秒內最後是否在播、有聲、走了多少（卡住會被腳本救回，所以看 2 秒）
async function pausePlay() {
  btn('pause'); await sleep(1500);
  const s0 = A(`{p:a.v().paused,ct:a.v().currentTime}`);
  btn('play'); await sleep(2000);
  const s = A(`{p:a.v().paused,m:a.v().muted,ct:a.v().currentTime}`);
  return { ok: s0.p && !s.p && !s.m && s.ct > s0.ct + 1.2, txt: `暫停${s0.p ? '✓' : '✗'}→播放後${s.p ? '暫停' : '在播'}${s.m ? '靜音' : '有聲'} 2 秒走${(s.ct - s0.ct).toFixed(1)}s` };
}

const CHECKS = {
  // 1. 重新整理後自動播放
  async 1() {
    await go(null, 9000);
    // 等到「已在播」而且相關影片清單長出來（使用者看到的「載完」）才往下，不然下一項點不到連結
    const lines = (await until(() => { const l = A(`window.__oldPage||![...document.querySelectorAll('a[href*="/watch?v="]')].some(${SAFE_LINK})?null:a.since('00')`); return l && l.some((x) => /已在播/.test(x)) && l; }, 9000)) || A(`a.since('00')`);
    const ms = num(/已在播.*載入後 (\d+)ms/, lines)[0];
    record(1, '重新整理後自動播放 ≤ 2000ms', ms !== undefined && ms <= 2000, `載入後 ${ms ?? '沒開播'}ms`);
    Ag(`a.unmute()`);
  },
  // 2. 點新影片 → 開始播放（時間開始走）≤ 300ms，畫面跟上
  async 2() {
    await ensurePlaying();
    const times = [], pics = [];
    for (let i = 0; i < 3; i++) {
      const r = Ag(`(()=>{const cur=new URLSearchParams(location.search).get('v');
        const l=[...document.querySelectorAll('a[href*="/watch?v="]')].filter(${SAFE_LINK}).find(x=>{const h=new URL(x.href,location.href);return h.searchParams.get('v')!==cur&&x.offsetParent});
        if(!l)return {err:'找不到相關影片連結'};
        window.__nv=null;const v0=a.v(),t0=performance.now();let seen=false;
        const tick=()=>{const n=performance.now()-t0,v=a.v(),id=new URLSearchParams(location.search).get('v');
          if(id!==cur&&v&&!v.paused&&v.currentTime>0.05&&v.currentTime<30){window.__nv={ms:Math.round(n)};return}
          if(n>15000){window.__nv={ms:-1,ct:v&&v.currentTime,p:v&&v.paused};return}requestAnimationFrame(tick)};
        l.click();requestAnimationFrame(tick);return {go:1}})()`);
      if (r.err) { record(2, '點新影片開始播放 ≤ 300ms', false, r.err); return; }
      let nv = null;
      nv = await until(() => A(`window.__nv`), 20000, 200);
      times.push(nv ? nv.ms : -1);
      await sleep(1500);
      pics.push(A(`a.pic()`));
    }
    const ok = times.every((t) => t >= 0 && t <= 300);
    // 三次都量到（只是慢）才算已知例外；有一次量不到（空白或 -1）照樣擋
    record(2, '點新影片開始播放 ≤ 300ms（3 次）', ok, `耗時 ${times.map((t) => t ?? '量不到').join('/')}ms`, times.every((t) => typeof t === 'number' && t >= 0));
    record('2b', '點新影片後畫面跟上', pics.every((p) => p.ok), pics.map((p) => `亮度${p.avg}差${p.drift}`).join(' / '));
  },
  // 3. 切桌面／切回：聲音不斷、第一次離開不暫停、切回 0.5 秒內畫面在動
  async 3() {
    await ensurePlaying();
    const t = A(`a.now()`);
    const pics = [];
    for (const away of [1000, 3000, 1000, 3000, 800, 2000]) {
      leave(); await sleep(away); back(); await sleep(500);
      let p = A(`a.pic()`);
      if (!p.ok) { await sleep(1000); const p2 = A(`a.pic()`); p = { ...p2, late: true, first: p }; }
      pics.push(p);
      await sleep(p.late ? 2500 : 3500);
    }
    const lines = A(`a.since(${JSON.stringify(t)})`);
    const gaps = num(/聲音缺口 (-?\d+)ms/, lines), stalls = num(/回來 3 秒內 聲音停最久 (\d+)ms/, lines);
    const paused = lines.filter((l) => /暫停（系統）/.test(l));
    const ok3 = gaps.length === 6 && gaps.every((g) => Math.abs(g) <= 50);
    // 失敗時附上回來量測以外的異常日誌（換曲、卡住、出錯、暫停、載入），查得到是哪一輪、為什麼
    record(3, '離開期間聲音缺口 ≤ 50ms（6 輪）', ok3, `缺口 ${gaps.join('/')}ms` + (ok3 ? '' : '｜' + lines.filter((l) => /缺口|卡住|恢復|出錯|暫停|新影片|emptied|waiting|換曲|結束/.test(l)).map((l) => l.slice(6, 12) + l.slice(12, 70)).join(' ／ ')));
    const jams = num(/主執行緒卡最久 (\d+)ms/, lines), ok3b = stalls.length === 6 && stalls.every((s) => s <= 100) && !lines.some((l) => /其中靜音/.test(l));
    record('3b', '切回時聲音停 ≤ 100ms', ok3b, `停 ${stalls.join('/')}ms（網頁卡 ${jams.join('/')}ms）` + (ok3b ? '' : '｜' + lines.filter((l) => /回來量測/.test(l)).map((l) => l.slice(6)).join(' ／ ')));
    record('3c', '離開時沒有被系統暫停', paused.length === 0, paused.length ? paused.join(' | ') : '無');
    record('3d', '切回 1.5 秒內畫面在動、跟聲音同步（0.5 秒先看一次）', pics.every((p) => p.ok), pics.map((p) => (p.ok ? (p.late ? `✓(1.5s，0.5s 時亮${p.first.avg})` : '✓') : `✗(${p.why || `rs${p.mrs} 亮${p.avg} 差${p.drift}`})`)).join(' ') + (pics.every((p) => p.ok) ? '' : `｜影片 ${A(`new URLSearchParams(location.search).get('v')`)}`));
    // 3e. 量測本身要分得出「網頁卡住」跟「聲音真的停」。v3.15 以前網頁卡 300ms 也報成聲音停 300ms，3b 偶發假失敗
    const probe = async (js) => {
      A(`(()=>{const f=()=>{if(!__cytVisible())return;removeEventListener('visibilitychange',f,true);setTimeout(()=>{const v=a.v();${js}},800)};addEventListener('visibilitychange',f,true);return 1})()`);
      const t1 = A(`a.now()`);
      leave(); await until(() => A(`!__cytVisible()`), 3000); back();
      const l = (await until(() => { const x = A(`a.since(${JSON.stringify(t1)})`).filter((y) => /回來量測/.test(y)); return x.length && x; }, 12000)) || [];
      return { stall: num(/聲音停最久 (\d+)ms/, l)[0], jam: num(/主執行緒卡最久 (\d+)ms/, l)[0] };
    };
    const pj = await probe(`const t=performance.now();while(performance.now()-t<300);`);
    const ps = await probe(`v.playbackRate=0;setTimeout(()=>{v.playbackRate=1},300)`);
    record('3e', '量測分得出網頁卡住和聲音停（各造 300ms）', pj.stall <= 100 && pj.jam >= 250 && ps.stall >= 200, `網頁卡 300ms → 報聲音停 ${pj.stall ?? '沒寫'}ms、網頁卡 ${pj.jam ?? '沒寫'}ms；聲音停 300ms → 報聲音停 ${ps.stall ?? '沒寫'}ms`);
    // 3f. 切走時被系統暫停 → 腳本靜音起播，但起播在使用者回來後才完成：聲音要馬上開（v3.15 以前多靜音 3 秒，時間照走、看不出來）
    // 造法：隱藏那一刻用原生 pause（不經頁面 JS＝系統暫停），play() 的完成訊號壓到回來後 200ms 才給
    A(`(()=>{const v=a.v(),f=document.createElement('iframe');f.style.display='none';document.body.appendChild(f);const np=f.contentWindow.HTMLMediaElement.prototype.pause;f.remove();
      window.__f3={played:0};const shown=()=>new Promise(r=>{const q=()=>__cytVisible()?setTimeout(r,200):setTimeout(q,50);q()});
      v.play=function(){__f3.played++;return HTMLMediaElement.prototype.play.call(v).then(shown)};
      const h=()=>{if(!__cytVisible()){np.call(v);return}removeEventListener('visibilitychange',h,true);const t=performance.now();
        const q=()=>{const n=performance.now()-t;if((!v.muted&&!v.paused&&n>250)||n>6000){__f3.ms=Math.round(n);delete v.play;return}setTimeout(q,20)};q()};
      addEventListener('visibilitychange',h,true);return 1})()`);
    leave(); await until(() => A(`!__cytVisible()&&__f3.played>0`), 3000); back();
    const f3 = (await until(() => { const x = A(`window.__f3`); return x.ms && x; }, 12000)) || {};
    record('3f', '切走被系統暫停、回來後才起播完成：1 秒內有聲', f3.played > 0 && f3.ms <= 1000, `起播 ${f3.played ?? 0} 次，回來後 ${f3.ms ?? '量不到'}ms 有聲`);
  },
  // 4. 手指拖時間軸（連續跳轉再放開）：停在放開的位置、不重建播放器、畫面跟上
  async 4() {
    await ensurePlaying();
    const out = [];
    for (const dir of [1, -1, 1]) {
      const t = A(`a.now()`);
      const r = A(`(()=>{const v=a.v(),P=a.P(),d=v.duration,c=v.currentTime;
        const fin=Math.max(5,Math.min(d-30,c+${dir}*60));const steps=[0.2,0.4,0.6,0.8,1].map(f=>c+(fin-c)*f);
        steps.forEach((s,i)=>setTimeout(()=>P.seekTo(s,i===steps.length-1),i*80));return {fin}})()`);
      await sleep(4000);
      const s = A(`{ct:a.v().currentTime,pic:a.pic(),bad:a.since(${JSON.stringify(t)}).filter(l=>/影像元素出錯|emptied|整頁卸載/.test(l))}`);
      const ok = s.ct >= r.fin - 0.5 && s.ct <= r.fin + 6 && s.pic.ok && !s.bad.length;
      out.push({ ok, txt: `目標${r.fin.toFixed(0)}→${s.ct.toFixed(1)}${s.bad.length ? ' ' + s.bad.join('|') : ''}${s.pic.ok ? '' : ' 畫面✗'}` });
    }
    record(4, '拖時間軸停在放開處、畫面跟上（3 次）', out.every((o) => o.ok), out.map((o) => o.txt).join(' / '));
    // 4b. 真手指拖的是系統進度條（Vinegar 開的）：使用者看到的是上層影像元素的進度條，手指要碰得到它
    const hit = A(`(()=>{const v=a.v(),m=window.__cytMirror,r=a.P().getBoundingClientRect();
      const at=(y)=>{const e=document.elementFromPoint(r.x+r.width/2,y);return e===v?'主':e===m?'影像':(e?e.tagName:'無')};
      return {mid:at(r.y+r.height/2),bot:at(r.y+r.height-12),controls:!!(m&&m.controls),above:!!(m&&(v.compareDocumentPosition(m)&Node.DOCUMENT_POSITION_FOLLOWING))}})()`);
    record('4b', '手指碰得到看得到的那條進度條（影像元素在上層、有進度條）', hit.mid === '影像' && hit.bot === '影像' && hit.controls && hit.above, `正中=${hit.mid} 底部=${hit.bot} 進度條=${hit.controls} 影像在上層=${hit.above}`);
    // 4c. 模擬手指拖影像元素的進度條：碰影像元素 → 系統改它的時間（連續 3 下）→ 放開。聲音要跟過去、停在那裡、不重載
    await ensurePlaying();
    const out2 = [];
    for (const dir of [1, -1]) {
      const t = A(`a.now()`);
      const r = A(`(()=>{const v=a.v(),m=window.__cytMirror,d=v.duration,c=v.currentTime;const fin=Math.max(5,Math.min(d-30,c+${dir}*50));
        const touch=(n)=>m.dispatchEvent(new Event(n,{bubbles:true}));touch('touchstart');
        [0.3,0.6,1].forEach((f,i)=>setTimeout(()=>{touch('touchmove');m.currentTime=c+(fin-c)*f;if(i===2)setTimeout(()=>touch('touchend'),50)},i*80));return {fin,href:location.href}})()`);
      await sleep(4000);
      const s = A(`{ct:a.v().currentTime,href:location.href,pic:a.pic(),bad:a.since(${JSON.stringify(t)}).filter(l=>/影像元素出錯|emptied|整頁卸載|啟動/.test(l))}`);
      const ok = s.ct >= r.fin - 0.5 && s.ct <= r.fin + 6 && s.pic.ok && !s.bad.length && s.href === r.href;
      out2.push({ ok, txt: `目標${r.fin.toFixed(0)}→${s.ct.toFixed(1)}${s.bad.length ? ' ' + s.bad.join('|') : ''}${s.pic.ok ? '' : ' 畫面✗'}` });
    }
    record('4c', '手指拖畫面進度條：聲音跟過去、停在那裡、不重載（2 次）', out2.every((o) => o.ok), out2.map((o) => o.txt).join(' / '));
  },
  // 5. 暫停後切換：回來仍暫停
  async 5() {
    await ensurePlaying();
    A(`a.P().pauseVideo(),1`); await sleep(1200);
    leave(); await sleep(2000); back(); await sleep(2500);
    const s = A(`{p:a.v().paused,mp:window.__cytMirror&&window.__cytMirror.paused}`);
    record(5, '暫停後切換回來仍暫停', s.p === true, `主${s.p ? '暫停' : '在播'} 畫面${s.mp ? '暫停' : '在播'}`);
    A(`a.P().playVideo(),1`); await sleep(1500);
  },
  // 6. 播完自動下一首（前景）：換到新影片、在播、畫面跟上
  async 6() {
    // 規格：專輯／合輯（Mix）自動下一首；單支影片片尾只有重播鍵，YouTube 本來就不接。用之前實測過的音樂 Mix 測
    const mix = process.env.MIX || 'https://m.youtube.com/watch?v=PZGwZwGQTlk&list=RD0ZUo_HhB564';
    await go(mix);
    await ensurePlaying();
    const id0 = A(`new URLSearchParams(location.search).get('v')`);
    A(`a.P().seekTo(a.v().duration-3,true),1`);
    const q = `{id:new URLSearchParams(location.search).get('v'),p:a.v().paused,ct:a.v().currentTime,pic:a.pic()}`;
    await sleep(3000);
    const s = (await until(() => { const x = A(q); return x.id !== id0 && !x.p && x.ct > 1 && x.pic.ok && x; }, 25000, 500)) || A(q);
    record(6, '播完自動下一首、畫面跟上', s.id !== id0 && !s.p && s.pic.ok, `換曲${s.id !== id0 ? '✓' : '✗'} ${s.p ? '暫停' : '在播'} t=${s.ct.toFixed(1)} 亮${s.pic.avg} 差${s.pic.drift}`);
  },
  // 7. 重新整理後沒點就切走（使用者 2026-12-16 定：照樣靜音自動播、不加提示，他自己點開聲音）
  // iOS 不准沒點過的頁面有聲播放（實機：背景硬開聲音當場被系統暫停）。要守住的是：切走 10 秒回來影片還在播、點一下就有聲
  async 7() {
    await go(null, 9000);
    const t0 = A(`a.v().currentTime`);
    leave(); await sleep(10000); back(); await sleep(1500);
    const s = A(`{p:a.v().paused,m:a.v().muted,ct:a.v().currentTime}`);
    Ag(`a.unmute()`); await sleep(1500);
    const u = A(`{p:a.v().paused,m:a.v().muted}`);
    record(7, '重新整理後沒點就切走 10 秒：回來還在播、點一下有聲', !s.p && s.ct > t0 + 8 && !u.p && !u.m,
      `回來${s.p ? '暫停' : '在播'}${s.m ? '（靜音）' : ''} 走了${(s.ct - t0).toFixed(1)}s｜點後${u.p ? '暫停' : '在播'}${u.m ? '靜音' : '有聲'}`);
    // 7b. 接著按暫停再按播放：v3.12／v3.13 初版會「在播」但時間卡 14 秒（只有沒點就切走過才會）
    const pp = [await pausePlay(), await pausePlay()];
    record('7b', '沒點就切走過，回來按暫停再播放：聲音在走（2 次）', pp.every((o) => o.ok), pp.map((o) => o.txt).join(' / '));
  },
  // 8. 點一下畫面（開聲音、叫出控制列）不能暫停。v3.11 起影像元素在上層接手指，點擊冒泡到 #movie_player，
  // YouTube 的「點兩下快轉」等 0.25 秒判定成單擊 → pauseVideo()（實機 pause() 呼叫來源：pauseVideo@base.js）。
  // 規則 3：先 elementFromPoint 找手指落點，再對那個元素送 pointer/click（YouTube 認 pointer 事件；只送 touch 重現不出來）
  async 8() {
    await ensurePlaying();
    const out = [];
    for (const [fx, fy] of [[0.5, 0.45], [0.7, 0.6], [0.3, 0.4]]) {
      const hit = Ag(`(()=>{const r=a.P().getBoundingClientRect(),x=r.x+r.width*${fx},y=r.y+r.height*${fy},el=document.elementFromPoint(x,y);
        const o={bubbles:true,cancelable:true,composed:true,clientX:x,clientY:y,pointerId:7,pointerType:'touch',isPrimary:true,view:window};
        for(const n of ['pointerdown','pointerup'])el.dispatchEvent(new PointerEvent(n,o));
        for(const n of ['mousedown','mouseup','click'])el.dispatchEvent(new MouseEvent(n,o));
        return el===window.__cytMirror?'影像':el===a.v()?'主':el.tagName})()`);
      await sleep(1200);
      const s = A(`{p:a.v().paused}`);
      out.push({ ok: !s.p, txt: `點${hit}→${s.p ? '暫停✗' : '在播'}` });
      if (s.p) { Ag(`a.v().play(),1`); await sleep(1000); }
    }
    record(8, '點一下畫面不會暫停（3 個落點）', out.every((o) => o.ok), out.map((o) => o.txt).join(' / '));
    // 8b. 按畫面上的暫停鍵、再按播放鍵：馬上有聲、時間在走（v3.12 會先靜音 3 秒）
    const out2 = [await pausePlay(), await pausePlay()];
    record('8b', '按畫面暫停鍵再按播放鍵：有聲、2 秒內走滿 1.2 秒（2 次）', out2.every((o) => o.ok), out2.map((o) => o.txt).join(' / '));
  },
  // 9. 很久沒碰手機，合輯自動換下一首不能跳「影片已暫停，要繼續觀賞嗎？」（2026-12-17 實機：前景跳對話框、背景聲音斷 111 秒）
  // 機制（ytmweb 原始碼）：換曲時把「離最後一次手指活動多久」（現在 − window._lact）送給伺服器；超過約 17 分鐘，
  // 下一首的播放回應夾 youThereRenderer → state-navigateend 後 1 秒 pauseVideo() ＋ 對話框。
  // 模擬閒置＝把 window._lact 改成 40 分鐘前（YouTube 每次都直接讀 window._lact）。9＝換曲時在前景，9b＝換曲時在背景
  async 9() {
    const mix = process.env.MIX || 'https://m.youtube.com/watch?v=PZGwZwGQTlk&list=RD0ZUo_HhB564';
    const q = `{id:new URLSearchParams(location.search).get('v'),p:a.v().paused,ct:a.v().currentTime,
      dlg:[...document.querySelectorAll('dialog')].some(d=>(d.open||d.offsetParent)&&/Continue watching|繼續觀賞|继续观看/.test(d.textContent))}`;
    const txt = (s, id0) => `換曲${s.id !== id0 ? '✓' : '✗'} ${s.p ? '暫停' : '在播'} t=${s.ct.toFixed(1)}${s.dlg ? ' 跳出「要繼續觀賞嗎」' : ''}`;
    for (const bg of [false, true]) {
      await go(mix);
      await ensurePlaying();
      const id0 = A(`new URLSearchParams(location.search).get('v')`);
      // 背景版從曲終前 12 秒開始：切到背景要 2～3 秒，留太短可能在前景就換曲了
      await dragToEnd(bg ? 12 : 6);
      A(`(window._lact=Date.now()-40*60*1000,1)`); // 拖完才設：手指事件會把它更新成現在
      let s;
      if (!bg) {
        // 對話框在換曲後約 1 秒才跳：新曲走到 4 秒才算過（有插廣告時換曲最多晚 25 秒）。
        // 看到「暫停」不能馬上判失敗：每次正常換曲都有約 0.2 秒「網址已換、新曲還沒播」（2026-12-18 實機 19 次，168～254ms），
        // 以前剛好看到這 0.2 秒就假失敗；真的卡住會等滿 30 秒才判失敗
        s = (await until(() => { const x = A(q); return (x.dlg || (x.id !== id0 && !x.p && x.ct > 4)) && x; }, 30000, 500)) || A(q);
        const ok9 = s.id !== id0 && !s.p && !s.dlg && s.ct > 4;
        record(9, '閒置 40 分鐘後前景自動下一首：不跳「要繼續觀賞嗎」、照樣在播', ok9, txt(s, id0) + (ok9 ? '' : '｜日誌：' + A(`a.since('00').slice(-8).map(l=>l.slice(6,12)+l.slice(12,50)).join(' ／ ')`)));
      } else {
        await until(() => A(`a.v().currentTime>a.v().duration-13`), 3000, 100);
        const t = A(`a.now()`), b0 = A(`{w:Date.now(),ct:a.v().currentTime,dur:a.v().duration}`);
        leave(); await sleep(30000); back(); await sleep(1500);
        s = A(q);
        record('9b', '閒置 40 分鐘後背景自動下一首：回來還在播、新曲走了 8 秒以上', s.id !== id0 && !s.p && !s.dlg && s.ct > 8, txt(s, id0));
        // 9c. 日誌的「離開期間聲音缺口」跨換曲也要量對（v3.14 以前拿上一首時間減新曲時間，背景換一首就寫 244 秒的假缺口）
        // 實際缺口＝牆鐘 −（上一首剩下的 ＋ 新曲走的）；兩邊參考點不同，但中間都在播，缺口一樣
        const b1 = A(`{w:Date.now(),ct:a.v().currentTime,id:new URLSearchParams(location.search).get('v')}`);
        const real = Math.round((b1.w - b0.w) - (b0.dur - b0.ct + b1.ct) * 1000);
        const ll = await until(() => { const l = A(`a.since(${JSON.stringify(t)})`); return l.some((x) => /回來量測/.test(x)) && l; }, 6000) || [];
        const logged = num(/回來量測：離開期間聲音缺口 (-?\d+)ms/, ll)[0], crossed = ll.some((x) => /回來量測.*中間換曲/.test(x));
        // 要有「中間換曲」：切到背景前就在前景換了曲的話，兩邊都量到 0，舊版也會假通過（agy 審查指出）
        record('9c', '背景換曲後回來：日誌的聲音缺口跟實際差 ≤ 1 秒', b1.id !== id0 && crossed && logged !== undefined && Math.abs(logged - real) <= 1000, `日誌 ${logged ?? '沒寫或寫「?」'}ms／實際 ${real}ms${crossed ? '' : '／日誌沒記到中間換曲'}`);
      }
    }
  },
  // 10. 換曲後，上一首的影像 MediaSource 要被回收（2026-12-18 實機：v3.14 換曲丟掉影像元素時沒撤銷 blob 網址，
  // 舊 MediaSource 一直被網址登記表留著，每首約多 12MB；背景整晚播 6～7 小時 WebContent 超過 1.5GB 被系統殺掉，
  // 頁面重新整理後只能靜音）。量法：攔 URL.createObjectURL 記下每個 MediaSource 的弱參照，換兩首後強制回收記憶體，
  // 不在任何 video 上卻還活著的就是漏掉的。YouTube 自己的會撤銷、會被回收（實機已確認），所以標準是 0 個。
  async 10() {
    const mix = process.env.MIX || 'https://m.youtube.com/watch?v=PZGwZwGQTlk&list=RD0ZUo_HhB564';
    await go(mix);
    await ensurePlaying();
    A(`(()=>{if(window.__msw)return 1;window.__msw=[];const o=URL.createObjectURL;
      URL.createObjectURL=function(x){const u=o.apply(URL,arguments);try{if(x&&/MediaSource/.test(x.constructor.name)){const r={w:new WeakRef(x),u,mir:false};__msw.push(r);
        queueMicrotask(()=>{r.mir=[...document.querySelectorAll('video[data-mirror]')].some(v=>v.src===u)})}}catch(e){}return u};return 1})()`);
    // 只算腳本的影像元素用的（建立後同一輪就掛到 data-mirror 上）；YouTube 自己的會撤銷，不算
    let n = 0;
    for (let i = 0; i < 2; i++) {
      const id0 = A(`new URLSearchParams(location.search).get('v')`);
      A(`(a.P().seekTo(a.v().duration-3,true),1)`);
      // 有插廣告時換曲最多晚 25 秒
      if (await until(() => A(`new URLSearchParams(location.search).get('v')!==${JSON.stringify(id0)}&&!a.v().paused&&a.v().currentTime>1&&!document.querySelector('.ad-showing,.ad-interrupting')`), 35000, 500)) n++;
    }
    const leak = `(()=>{const ms=document.querySelectorAll('video[data-mirror]'),on=new Set([...ms].map(v=>v.src)),w=__msw.filter(r=>r.mir);
      return {made:w.length,mirrors:ms.length,left:w.filter(r=>r.w.deref()&&!on.has(r.u)).length}})()`;
    // 回收要跨一個工作週期才看得到結果：最多試 6 秒
    const s = (await until(() => { ev('0', false, true); const x = A(leak); return x.left === 0 && x; }, 6000, 1000)) || A(leak);
    const ok10 = n === 2 && s.made >= 2 && s.mirrors === 1 && s.left === 0;
    record(10, '換 2 首後，舊的影像 MediaSource 都被回收（不在頁面上還活著的 = 0）', ok10, `換曲 ${n}/2，影像 MediaSource 建立 ${s.made} 個、沒回收 ${s.left} 個，影像元素 ${s.mirrors} 個`
      + (ok10 ? '' : '｜日誌：' + A(`a.since('00').slice(-8).map(l=>l.slice(6,12)+l.slice(12,50)).join(' ／ ')`)));
  },
};

const only = process.argv[2] ? process.argv[2].split(',') : Object.keys(CHECKS);
function guard(after) {
  const g = evj(GUARD);
  const out = g.host !== 'm.youtube.com' || g.path !== '/watch' || g.vis !== 'visible';
  if (out) record('S', `只在 Safari 的 m.youtube.com/watch（${after} 後）`, false, `${g.host}${g.path} ${g.vis}`);
  if (g.touch) record('T', `測試中沒人碰手機（${after} 後）`, false, `觸控 ${g.touch} 次：結果作廢`);
  if (g.itunes) record('S2', `頁面沒有「開 App」橫幅（${after} 後）`, false, 'apple-itunes-app meta 還在');
  return !out;
}
back(); await sleep(1500); // 前提：Safari 在前景（螢幕關掉或其他 App 在前面時先叫回來）

guard('開始');
for (const k of only) {
  try { await CHECKS[k](); } catch (e) { record(k, '執行失敗', false, String(e.message || e).slice(0, 200)); }
  try { if (!guard(`第 ${k} 項`)) break; } catch (e) { record('S', '查 Safari 狀態失敗', false, String(e.message || e).slice(0, 200)); break; }
}
// 只重跑「第一次失敗、原因在外部」的項目：1＝網路尾巴（v3.11/v3.12 同分布 1.4～1.8s，偶爾 2.1s）。
// 不准把第 3 組放進來：切換偶發卡頓正是使用者要抓的問題，重跑會把它藏起來。
const RETRY = { 1: '網路' };
for (const k of [...new Set(results.filter((r) => !r.pass && !waived(r) && RETRY[r.id]).map((r) => String(r.id)))]) {
  results.filter((r) => String(r.id) === k).forEach((r) => { r.retried = true; });
  console.log(`重跑第 ${k} 項（第一次失敗，原因可能是${RETRY[k]}）`);
  try { await CHECKS[k](); } catch (e) { record(k, '執行失敗', false, String(e.message || e).slice(0, 200)); }
}
const fail = results.filter((r) => !r.pass && !waived(r) && !r.retried);
const known = results.filter(waived).length;
const live = results.filter((r) => !r.retried);
console.log(`\n${live.length - fail.length - known}/${live.length} 通過${known ? `，${known} 項已知例外不擋` : ''}${results.length > live.length ? `（${results.length - live.length} 項第一次沒過、重跑通過或失敗見上）` : ''}`);
process.exit(fail.length ? 1 : 0);
