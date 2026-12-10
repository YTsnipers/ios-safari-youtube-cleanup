// ==UserScript==
// @name         YT meta removal probe
// @namespace    probe
// @version      1.0
// @description  Log when the apple-itunes-app meta is removed (move clean-youtube out of the folder first)
// @match        https://m.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
(function () {
  'use strict';
  const T = () => Math.round(performance.now());
  const log = [];
  const sel = 'meta[name="apple-itunes-app"]';
  const kill = (why) => {
    const n = document.querySelectorAll(sel);
    if (n.length) { n.forEach((m) => m.remove()); log.push(why + '@' + T() + 'ms removed ' + n.length); }
  };
  log.push('injected@' + T() + 'ms rs=' + document.readyState + ' head=' + !!document.head);
  kill('start');
  new MutationObserver(() => kill('observer')).observe(document, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', () => { log.push('DCL@' + T() + 'ms'); kill('dcl'); });
  window.addEventListener('load', () => { log.push('load@' + T() + 'ms'); kill('load'); });
  setTimeout(() => alert(log.join('\n') + '\nmeta left: ' + document.querySelectorAll(sel).length), 6000);
})();
