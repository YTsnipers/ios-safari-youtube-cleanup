// 假 Vinegar（只供 Mac 測試）：在 /watch 頁放一個原生 <video>，src 指向 https://shim.test/<id>.mp4，
// 換頁時重設 src 並自動播放；YouTube 自己的 blob 播放器一律靜音暫停，避免干擾。
(() => {
  let v = null;
  setInterval(() => {
    document.querySelectorAll('video').forEach((x) => {
      if (x === v || x.dataset.shim) return;
      if (window.__blobSrc) { x.muted = true; x.pause(); x.remove(); return; } // 手機探針：頁面上只剩 Vinegar 一個 <video>
      if ((x.currentSrc || '').startsWith('blob:')) { x.muted = true; if (!x.paused) x.pause(); }
    });
    if (location.pathname !== '/watch' || !document.body) return;
    const id = new URLSearchParams(location.search).get('v');
    if (window.__newEl && v && v.dataset.vid && v.dataset.vid !== id) { v.remove(); v = null; } // 每首換新 <video>
    if (!v || !v.isConnected) { v = document.createElement('video'); v.setAttribute('playsinline', ''); v.controls = true; v.dataset.shim = '1'; if (window.__reloadOnEnd) v.addEventListener('ended', (e) => { location.href = '/watch?v=' + e.target.dataset.vid + '&reloaded=1'; }); /* 模擬曲終整頁重載 */ v.style.cssText = 'position:fixed;top:0;left:0;width:320px;height:180px;z-index:9999;background:#000'; document.body.appendChild(v); }
    if (v.dataset.vid !== id) {
      v.dataset.vid = id;
      const u = 'https://shim.test/' + id + '.mp4', start = () => { if (!window.__noAutoplay) v.play().catch(() => {}); };
      if (window.__blobSrc) fetch(u).then((r) => r.blob()).then((b) => { if (v.dataset.vid === id) { v.src = URL.createObjectURL(b); start(); } }); // 手機上 Vinegar 是 blob 來源
      else { v.src = u; start(); }
    }
  }, 200);
})();
