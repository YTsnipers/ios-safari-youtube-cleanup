// ==UserScript==
// @name         YouTube Keep Playing (no pause on switch)
// @namespace    https://github.com/YTsnipers
// @version      1.0
// @description  Stop YouTube from pausing when Safari tab/app loses visibility
// @match        https://m.youtube.com/*
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
(function () {
  'use strict';

  // 1. 讓頁面永遠以為自己可見
  const realHidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden').get;
  const def = (name, value) => {
    try { Object.defineProperty(document, name, { configurable: true, get: () => value }); } catch (e) {}
  };
  def('hidden', false);
  def('webkitHidden', false);
  def('visibilityState', 'visible');
  def('webkitVisibilityState', 'visible');

  // 2. 在最前面攔截可見性事件，YouTube 的監聽器收不到
  let guardUntil = 0;
  const block = (e) => {
    if (realHidden.call(document)) guardUntil = Date.now() + 3000;
    e.stopImmediatePropagation();
  };
  ['visibilitychange', 'webkitvisibilitychange'].forEach((n) => {
    window.addEventListener(n, block, true);
    document.addEventListener(n, block, true);
  });

  // 3. 保險：切走後 3 秒內若影片被暫停，自動接著播
  document.addEventListener('pause', (e) => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement)) return;
    if (Date.now() < guardUntil && !v.ended) {
      v.play().catch(() => {});
    }
  }, true);
})();
