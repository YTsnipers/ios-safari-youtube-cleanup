// ==UserScript==
// @name         Clean YouTube
// @namespace    https://github.com/YTsnipers
// @version      0.0.1
// @description  Hide Shorts and the app banner; keep playing in background (with Vinegar) without pausing on switch-away/back; autoplay within ~1s of load
// @match        https://m.youtube.com/*
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
// 暫時的實驗腳本：不接任何偵錯工具，頁面自己重新載入 10 次，時間記在 sessionStorage
window.__cytBg='自動重載';
if (window.top === window) {
  const s = JSON.parse(sessionStorage.memx || '[]'); s.push(Date.now()); sessionStorage.memx = JSON.stringify(s);
  const id = setInterval(() => { const P = document.querySelector('#movie_player'), v = document.querySelector('#movie_player video'); if (v && !v.paused && v.currentTime > 1) return clearInterval(id); if (P && P.playVideo) { P.mute(); P.playVideo(); } }, 1000);
  if (s.length <= 10) setTimeout(() => location.reload(), s.length === 1 ? 75000 : 15000);
}
