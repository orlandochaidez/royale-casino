/*
 * Royale Casino slot loading messages. Loaded ONLY by the hub's own copy of a slot build (arcade/casino/slots/<game>/),
 * never by the standalone game pages. While the slot's own boot screen (#boot, with its #bootbar progress bar) is up,
 * it adds the bar's percentage and a reassuring line that changes every 2.5 s, styled like the boot screen. It reads
 * the bar's width (which the game itself drives from Phaser's loader) and never touches the game. It stops on its own
 * when the game removes #boot. Same message list as src/games/LoadingMessages.tsx.
 */
(function () {
  'use strict';
  var MESSAGES = ['Loading…', 'Shuffling the reels…', 'Almost done…', 'Big games take a sec — hang tight!', "Don't refresh, it's coming…"];
  var ROTATE_MS = 2500;
  var me = document.currentScript;
  var START = Math.max(0, Math.min(MESSAGES.length - 1, parseInt((me && me.getAttribute('data-start')) || '0', 10) || 0));
  function at(n) {
    var i = START + n, L = MESSAGES.length;
    return i < L ? MESSAGES[i] : MESSAGES[1 + ((i - 1) % (L - 1))];
  }
  function run() {
    var boot = document.getElementById('boot');
    if (!boot || !boot.isConnected) return;
    var bar = document.getElementById('bootbar');
    var reduce = false;
    try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* old browser */ }
    var css = document.createElement('style');
    css.textContent =
      '#boot .rc-load-pct{margin-top:6px;font-size:12px;letter-spacing:1px;opacity:.8;font-variant-numeric:tabular-nums}' +
      '#boot .rc-load-msg{margin-top:10px;padding:0 16px;max-width:320px;text-align:center;font-size:14px;font-weight:600;letter-spacing:.5px;min-height:1.4em}' +
      '#boot .rc-load-msg.rc-in{animation:rc-load-fade .35s ease-out}' +
      '@keyframes rc-load-fade{from{opacity:0}}' +
      '@media (prefers-reduced-motion: reduce){#boot .rc-load-msg.rc-in{animation:none}}';
    document.head.appendChild(css);
    var pct = null;
    if (bar) {
      pct = document.createElement('div');
      pct.className = 'rc-load-pct';
      pct.setAttribute('data-rc', 'load-pct');
      boot.appendChild(pct);
    }
    var msg = document.createElement('div');
    msg.className = 'rc-load-msg';
    msg.setAttribute('data-rc', 'load-msg');
    msg.setAttribute('aria-live', 'polite');
    boot.appendChild(msg);
    var n = 0;
    function show() {
      msg.textContent = at(n);
      if (!reduce) { msg.classList.remove('rc-in'); void msg.offsetWidth; msg.classList.add('rc-in'); }
    }
    function readPct() {
      if (!pct || !bar) return;
      var w = parseFloat(bar.style.width || '0');
      if (isFinite(w)) pct.textContent = Math.max(0, Math.min(100, Math.round(w))) + '%';
    }
    show();
    readPct();
    var obs = null;
    if (bar && window.MutationObserver) {
      obs = new MutationObserver(readPct);
      obs.observe(bar, { attributes: true, attributeFilter: ['style'] });
    }
    var timer = 0;
    function tick() {
      // The game removes #boot when it starts, or replaces its text with an error: stop either way.
      if (!boot.isConnected || !msg.isConnected) { clearInterval(timer); if (obs) obs.disconnect(); return; }
      n++;
      show();
    }
    timer = setInterval(tick, ROTATE_MS);
    // The hub keeps its own loading screen over the frame until this page's load event, so start the sequence over
    // from the first line at that moment: that is when players first see this screen.
    if (document.readyState !== 'complete') {
      window.addEventListener('load', function () {
        if (!boot.isConnected || !msg.isConnected) return;
        clearInterval(timer);
        n = 0;
        show();
        timer = setInterval(tick, ROTATE_MS);
      });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();
