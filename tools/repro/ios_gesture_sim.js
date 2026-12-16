// 在 Mac WebKit 模擬 iOS 的有聲播放限制（MediaElementSession: RequireUserGestureForAudioRateChange）：
// 沒有使用者手勢時，有聲 play() 被拒（NotAllowedError）、播放中被取消靜音會暫停。靜音播放不受限。
(() => {
  if (window.top !== window) return; // 只模擬最上層頁面（腳本借用的隱藏 iframe 不算）
  const gesture = () => navigator.userActivation && navigator.userActivation.isActive;
  const unlocked = new WeakSet(); // WebKit：元素在手勢中播過或取消靜音後，限制解除
  const play = HTMLMediaElement.prototype.play;
  const t0 = Date.now();
  HTMLMediaElement.prototype.play = function () {
    // __blockAutoplayMs：重現手機上 V:none（YouTube／Vinegar 載入後沒自己開播）——這段時間內任何 play() 都被拒
    if (window.__blockAutoplayMs && Date.now() - t0 < window.__blockAutoplayMs) { (window.__sim = window.__sim || []).push('blocked autoplay'); return Promise.reject(new DOMException('sim', 'NotAllowedError')); }
    if (gesture()) unlocked.add(this);
    if (!this.muted && this.volume && !unlocked.has(this)) { (window.__sim = window.__sim || []).push('denied play'); return Promise.reject(new DOMException('sim', 'NotAllowedError')); }
    return play.apply(this, arguments);
  };
  // autoplay 屬性自己開播（沒經 play()）：iOS 一樣不准有聲、也不准在看不見時開（InvisibleAutoplayNotPermitted）；Mac 沒這些限制，這裡代為擋下
  const called = new WeakMap(), _play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { const at = Date.now(), el = this; called.set(el, at); const r = _play.apply(el, arguments); r.catch(() => { if (called.get(el) === at) called.delete(el); }); return r; };
  document.addEventListener('play', (e) => {
    const v = e.target; if (!(v instanceof HTMLMediaElement) || Date.now() - (called.get(v) || 0) < 1000) return;
    const hidden = getComputedStyle(v).visibility !== 'visible';
    if ((!v.muted && v.volume && !unlocked.has(v)) || hidden) { (window.__sim = window.__sim || []).push('denied attr autoplay'); v.pause(); }
  }, true);
  const md = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted');
  Object.defineProperty(HTMLMediaElement.prototype, 'muted', { configurable: true, get() { return md.get.call(this); }, set(m) {
    if (gesture()) unlocked.add(this);
    md.set.call(this, m);
    if (!m && !this.paused && !unlocked.has(this)) { (window.__sim = window.__sim || []).push('unmute w/o gesture -> pause'); this.pause(); }
  } });
})();
