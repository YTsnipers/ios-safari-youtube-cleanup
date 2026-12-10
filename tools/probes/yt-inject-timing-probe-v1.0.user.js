// ==UserScript==
// @name         YT inject timing probe
// @namespace    probe
// @version      1.0
// @description  Measure when Userscripts injects a script relative to page load
// @match        https://m.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
(function () {
  'use strict';
  const t0 = performance.now();
  const rs0 = document.readyState;
  const head0 = !!document.head;
  const meta0 = document.querySelectorAll('meta[name="apple-itunes-app"]').length;
  setTimeout(() => {
    const n = performance.getEntriesByType('navigation')[0] || {};
    alert(
      'readyState at injection: ' + rs0 + '\n' +
      'head exists at injection: ' + head0 + '\n' +
      'meta count at injection: ' + meta0 + '\n' +
      'injected at ms: ' + Math.round(t0) + '\n' +
      'responseEnd ms: ' + Math.round(n.responseEnd || -1) + '\n' +
      'DCL start ms: ' + Math.round(n.domContentLoadedEventStart || -1) + '\n' +
      'load ms: ' + Math.round(n.loadEventStart || -1)
    );
  }, 6000);
})();
