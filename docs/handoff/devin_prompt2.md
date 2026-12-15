你是審查者，只讀不改任何檔案。請審查下面貼的程式碼（clean-youtube-v2.14.user.js 第二個 IIFE「背景續播」模組，含行號）。不用讀任何檔案或跑指令，直接審。

背景：
- 這是 iPhone Safari 的 Userscripts 擴充在 m.youtube.com 執行的腳本（@run-at document-start、跑在頁面環境）。另一個擴充 Vinegar 讓 YouTube 自己的播放器（blob/MSE、#movie_player）播放，並負責「播完自動下一首」。
- iOS WebKit 規則（已讀原始碼確認）：(1) 有畫面的 <video> 在 App 進背景那一刻被系統暫停一次（MediaSessionManageriOS BackgroundProcessPlaybackRestricted），之後再 play() 不擋；(2) 隱藏頁面不准把暫停的影片有聲起播，需靜音起播再取消靜音；(3) 新頁面沒有使用者手勢前不准有聲播放（RequireUserGestureForAudioRateChange），靜音可以；(4) YouTube 發現 visibilityState 是 hidden 會重設串流，所以腳本改寫 Document.prototype.visibilityState。
- 設計目標：像原生 App；切 App／鎖屏不中斷、不卡；Vinegar 會持續升級，要與它解耦；冪等；可觀測。
- 測試：tools/repro/t212.mjs（17 項，Mac Playwright WebKit 模擬系統暫停）、tools/repro/autoplay_probe.mjs（模擬 iOS 手勢限制）。都通過。

請找：正確性缺陷、競態、邊界條件、與 Vinegar／YouTube 可能互搶的情況、會讓使用者按的暫停被腳本推翻的情況、重構後還能再收斂的重複。
不要挑風格。每項給：位置（行號）、具體觸發情境、後果、建議修法。最後一句給整體結論（可上線／需修）。用繁體中文。

```js
49: // ===== 背景續播 =====
50: // 分工：畫面與「下一首」交給 Vinegar（YouTube 自己的播放器 + Autoplay Next Video）；本模組只補 iOS 的背景限制。
51: // 與 Vinegar 解耦：只用標準網頁介面（<video> 事件、document.visibilityState），不碰 Vinegar 的 DOM、class、設定。
52: // 依賴的前提（Vinegar 改版若打破，健康檢查那行會顯示）：① 頁面上有 <video>（不在 shadow DOM 裡）② 腳本跑在頁面環境。
53: //
54: // iOS 規則（WebKit MediaSessionManageriOS）：有畫面的 <video> 在 App 進背景那一刻被系統暫停一次，之後再 play() 不擋；
55: // 隱藏中的頁面不准把暫停的影片「有聲」起播，要靜音起播再取消靜音。
56: (function () {
57:   'use strict';
58:   if (location.hostname !== 'm.youtube.com') return;
59:   const VERSION = '2.14';
60:   const DEBUG = true; // 左下角顯示最近事件，手機測試用；確認正常後改 false
61:   // 冪等：同一頁只跑一份（例如舊版沒刪、或注入兩次）；第二份若再改寫 visibilityState 會讀到假值而失效
62:   if (window.__cytBg) return console.warn('[cyt] 已有 ' + window.__cytBg + ' 在跑，' + VERSION + ' 不啟動');
63:   window.__cytBg = VERSION;
64: 
65:   const LEAVE_WINDOW = 2000;  // 離開（離焦或變背景）前後這段內的系統暫停 → 視為切走造成，續播
66:   const JS_PAUSE_WINDOW = 1000; // pause() 呼叫後這段內的 pause 事件算 JS（YouTube／使用者按的）
67:   const NEXT_WINDOW = 20000;  // 背景曲終後這段內，下一首沒開播就幫忙開
68:   const MAX_KICKS = 3;        // 每次切走、每首結束，最多補按幾次（避免跟 iOS 或 Vinegar 互搶）
69:   const AUTOSTART = [3000, 12000]; // 新開／重新整理的觀看頁：這段時間內還沒在播就幫忙開
70: 
71:   // ---- 可觀測性：左下角日誌（毫秒），跨換頁保留在 sessionStorage ----
72:   let lines = [];
73:   try { lines = JSON.parse(sessionStorage.getItem('cyt-log') || '[]'); } catch (e) {}
74:   let badge = null;
75:   function log(msg) {
76:     if (!DEBUG) return;
77:     const d = new Date();
78:     lines.push(d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0') + ' ' + msg);
79:     if (lines.length > 12) lines.shift();
80:     try { sessionStorage.setItem('cyt-log', JSON.stringify(lines)); } catch (e) {}
81:     if (!document.body) return;
82:     if (!badge || !badge.isConnected) {
83:       badge = document.createElement('div');
84:       badge.style.cssText = 'position:fixed;left:2px;bottom:56px;z-index:2147483647;max-width:72vw;font:9px/1.3 -apple-system,monospace;color:#fff;background:rgba(0,0,0,.7);padding:2px 4px;border-radius:3px;pointer-events:none;white-space:pre-wrap';
85:       document.body.appendChild(badge);
86:     }
87:     badge.textContent = lines.join('\n');
88:   }
89: 
90:   const now = () => Date.now();
91:   const isVideo = (v) => v && v.tagName === 'VIDEO' && !!(v.currentSrc || v.src);
92: 
93:   // ---- 讓 YouTube 以為頁面一直在前景（它發現背景會把串流重設）；腳本自己用原本的 getter 判斷真實狀態 ----
94:   const visDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
95:   const visible = () => (visDesc ? visDesc.get.call(document) : document.visibilityState) === 'visible';
96:   try {
97:     Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => 'visible' });
98:     Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => false });
99:   } catch (e) {}
100: 
101:   // ---- 分辨誰暫停的：YouTube／使用者都經 video.pause()；iOS 系統暫停不經 JS ----
102:   const jsPauseAt = new WeakMap();
103:   const origPause = HTMLMediaElement.prototype.pause;
104:   HTMLMediaElement.prototype.pause = function () { jsPauseAt.set(this, now()); return origPause.apply(this, arguments); };
105:   const bySystem = (v) => now() - (jsPauseAt.get(v) || 0) > JS_PAUSE_WINDOW;
106: 
107:   // ---- 唯一的「補按播放」：前景直接播；背景（或被擋）改靜音起播 → 取消靜音。play() 對播放中的影片無作用，重複呼叫無害 ----
108:   function kick(v, why) {
109:     const t0 = now(), wasMuted = v.muted;
110:     const done = (how) => log(why + '：' + how + ' ' + (now() - t0) + 'ms');
111:     const mutedPlay = () => { v.muted = true; return v.play().then(() => { if (!wasMuted) v.muted = false; done('靜音起播'); }); };
112:     const p = visible() || wasMuted ? v.play().then(() => done('直接播'), () => (v.paused ? mutedPlay() : null)) : mutedPlay();
113:     p.catch((e) => { v.muted = wasMuted; log(why + '：被擋 ' + e.name); });
114:   }
115: 
116:   // ---- 規則 1：切走前後 LEAVE_WINDOW 內的系統暫停 → 立刻續播（不等 visibilitychange，那段等待就是卡一秒） ----
117:   // 三個事件（pause、blur、visibilitychange）誰先到都一樣，都只呼叫 check()。
118:   let leftAt = 0, lastPause = null, kicks = 0;
119:   function check(why) {
120:     const v = lastPause && lastPause.v;
121:     if (!v || !v.paused || v.ended || !bySystem(v)) return;
122:     if (!leftAt || Math.abs(lastPause.at - leftAt) > LEAVE_WINDOW) return;
123:     if (kicks >= MAX_KICKS) return log('續播放棄（已試 ' + MAX_KICKS + ' 次）');
124:     kicks++;
125:     kick(v, '續播（' + why + '）');
126:   }
127:   const leave = (why) => { if (!leftAt) leftAt = now(); log(why); check(why); };
128:   const back = (why) => { if (leftAt) log(why); leftAt = 0; kicks = 0; };
129:   document.addEventListener('pause', (e) => {
130:     if (!isVideo(e.target) || e.target.ended) return;
131:     lastPause = { v: e.target, at: now() };
132:     log('暫停（' + (bySystem(e.target) ? '系統' : 'JS') + '）');
133:     check('切走時被系統暫停');
134:   }, true);
135:   window.addEventListener('blur', () => leave('離開焦點'), true);
136:   window.addEventListener('focus', () => back('回到焦點'), true);
137:   window.addEventListener('visibilitychange', (e) => {
138:     e.stopImmediatePropagation(); // YouTube 收不到；配合上面改寫的 visibilityState
139:     if (visible()) back('回前景'); else leave('切到背景');
140:   }, true);
141: 
142:   // ---- 規則 2：背景曲終後，下一首已載入卻沒開播（iOS 擋掉 YouTube 在隱藏頁的有聲 play）→ 幫忙開 ----
143:   let endedAt = 0, playedSinceEnd = true, helps = 0;
144:   document.addEventListener('ended', (e) => {
145:     if (!isVideo(e.target)) return;
146:     log('本首結束' + (visible() ? '' : '（背景）') + '，交給 Vinegar 換下一首');
147:     endedAt = now(); playedSinceEnd = false; helps = 0;
148:   }, true);
149:   setInterval(() => {
150:     if (playedSinceEnd || visible() || now() - endedAt > NEXT_WINDOW || helps >= MAX_KICKS) return;
151:     const v = [...document.querySelectorAll('video')].find((x) => isVideo(x) && x.paused && !x.ended && x.readyState >= 2);
152:     if (v) { helps++; kick(v, '背景下一首'); }
153:   }, 1000);
154: 
155:   // ---- 規則 3：新開／重新整理的觀看頁自己開始播 ----
156:   // iOS 不准新頁面在使用者點過之前有聲播放（WebKit RequireUserGestureForAudioRateChange），網頁無法繞過；
157:   // 所以用 YouTube 播放器自己的 mute()+playVideo() 靜音起播，使用者第一次點畫面任何地方時 unMute()。
158:   // 只在本頁還沒被點過時做；換頁（點影片）前一定有點擊，所以只影響新開與重新整理。
159:   let touched = false, autoMuted = false;
160:   const firstTouch = () => {
161:     if (touched) return;
162:     touched = true;
163:     if (!autoMuted) return;
164:     const mp = document.getElementById('movie_player'), v = document.querySelector('video');
165:     if (mp && mp.unMute) mp.unMute();
166:     if (v) v.muted = false; // 只開聲音、不碰播放／暫停：第一下可能就是按暫停
167:     log('第一次點擊：開聲音');
168:   };
169:   window.addEventListener('touchend', firstTouch, { capture: true, passive: true }); // iOS 在 touchend／click 才算手勢
170:   window.addEventListener('click', firstTouch, true);
171:   if (/^\/watch/.test(location.pathname)) {
172:     const t0 = now();
173:     const tick = setInterval(() => {
174:       const v = document.querySelector('video'), mp = document.getElementById('movie_player');
175:       if (touched || now() - t0 > AUTOSTART[1]) return clearInterval(tick);
176:       if (v && !v.paused) { autoMuted = v.muted; clearInterval(tick); return log('已在播' + (v.muted ? '（靜音，點一下開聲音）' : '')); }
177:       if (now() - t0 < AUTOSTART[0] || !mp || typeof mp.playVideo !== 'function') return;
178:       clearInterval(tick);
179:       mp.mute(); mp.playVideo(); autoMuted = true;
180:       log('自動播放：靜音起播，點一下開聲音');
181:       setTimeout(() => { const x = document.querySelector('video'); if (!x || x.paused) log('⚠ 自動播放沒成功（' + (x ? (x.currentSrc ? 'paused' : 'none') : 'no video') + '）'); }, 3000);
182:     }, 500);
183:   }
184: 
185:   // ---- 健康檢查：Vinegar 改版若打破前提，這裡會顯示 ----
186:   log('v' + VERSION + ' 啟動 ' + location.pathname);
187:   document.addEventListener('DOMContentLoaded', () => {
188:     const nav = (performance.getEntriesByType('navigation')[0] || {}).type; // navigate／reload／back_forward
189:     log('進頁方式：' + nav + (window.ytcfg ? '' : '；⚠ 跑在隔離環境：騙不過 YouTube，切走會被重設'));
190:   });
191:   let healthy = false;
192:   document.addEventListener('playing', (e) => {
193:     if (!isVideo(e.target)) return;
194:     playedSinceEnd = true;
195:     if (healthy) return;
196:     healthy = true;
197:     const u = e.target.currentSrc || e.target.src;
198:     log('播放器：' + (u.startsWith('blob:') ? 'blob' : (u.match(/\/\/([^./]+)/) || [])[1]) + '@' + (e.target.parentElement || {}).localName);
199:   }, true);
200:   setTimeout(() => { if (/^\/watch/.test(location.pathname) && !document.querySelector('video')) log('⚠ 找不到 <video>（可能被 Vinegar 改版藏進 shadow DOM）'); }, 8000);
201:   window.addEventListener('pagehide', () => log('整頁卸載'));
202:   if (DEBUG) window.__cyt = { lines };
203: })();
```
