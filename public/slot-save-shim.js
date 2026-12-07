/*
 * Royale Casino slot save shim. Loaded ONLY by the hub's own copy of a slot build (arcade/casino/slots/<game>/),
 * never by the standalone game pages. The frame is sandboxed without allow-same-origin, so it has an opaque origin
 * and no localStorage. This gives it an in-memory localStorage, seeded once from the frame's name (the hub's saved
 * data for THIS game), and posts the game's own save key to the hub after each change. It cannot reach the hub's
 * storage or wallet; the hub validates every message and keeps the data in a per-game save slot.
 * Virtual play money only.
 */
(function () {
  'use strict';
  try {
    var real = window.localStorage;
    real.setItem('__rc_probe__', '1');
    real.removeItem('__rc_probe__');
    return; // real storage works (not sandboxed): leave the page alone
  } catch (e) {
    /* opaque origin: shim below */
  }
  var me = document.currentScript;
  var GAME = (me && me.getAttribute('data-game')) || '';
  var PREFIXES = ((me && me.getAttribute('data-keys')) || '').split(',').filter(Boolean);
  var MAX = 60000;
  var KEY_RE = /^[A-Za-z0-9._-]{1,64}$/;
  var mem = Object.create(null);
  function synced(k) {
    if (!KEY_RE.test(k)) return false;
    for (var i = 0; i < PREFIXES.length; i++) if (k.indexOf(PREFIXES[i]) === 0) return true;
    return false;
  }
  try {
    var n = window.name;
    if (n && n.indexOf('rcsave1:') === 0) {
      var init = JSON.parse(n.slice(8));
      if (init && init.game === GAME && init.data && typeof init.data === 'object')
        for (var k in init.data) if (Object.prototype.hasOwnProperty.call(init.data, k) && synced(k) && typeof init.data[k] === 'string') mem[k] = init.data[k];
    }
  } catch (e) {
    /* unreadable: start fresh */
  }
  try {
    window.name = '';
  } catch (e) {
    /* ignore */
  }
  function push() {
    if (!GAME) return;
    var d = {};
    var size = 0;
    for (var k in mem)
      if (synced(k)) {
        d[k] = mem[k];
        size += k.length + mem[k].length;
      }
    if (size > MAX) return;
    try {
      parent.postMessage({ t: 'rc-slot-save', v: 1, game: GAME, data: d }, '*');
    } catch (e) {
      /* ignore */
    }
  }
  var store = {
    getItem: function (k) {
      k = String(k);
      return k in mem ? mem[k] : null;
    },
    setItem: function (k, v) {
      k = String(k);
      v = String(v);
      var changed = mem[k] !== v;
      mem[k] = v;
      if (changed && synced(k)) push();
    },
    removeItem: function (k) {
      k = String(k);
      if (k in mem) {
        delete mem[k];
        if (synced(k)) push();
      }
    },
    clear: function () {
      mem = Object.create(null);
      push();
    },
    key: function (i) {
      var ks = Object.keys(mem);
      return i >= 0 && i < ks.length ? ks[i] : null;
    },
    get length() {
      return Object.keys(mem).length;
    },
  };
  try {
    Object.defineProperty(window, 'localStorage', { configurable: true, enumerable: true, get: function () { return store; } });
  } catch (e) {
    /* could not install: the game falls back to its own memory store, as before */
  }
})();
