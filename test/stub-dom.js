/* 아주 작은 DOM 대역 — ui.js 를 quickjs에서 돌려 화면 HTML을 검사하기 위한 것 */
(function (g) {
  var store = {};
  var els = {};

  function El(tag) {
    this.tag = tag || 'div';
    this.id = '';
    this._html = '';
    this.hidden = false;
    this.dataset = {};
    this.children = [];
    this.parentNode = null;
    this.offsetWidth = 120;
    this._cls = {};
    var self = this;
    this.classList = {
      add: function (c) { self._cls[c] = 1; },
      remove: function (c) { delete self._cls[c]; },
      contains: function (c) { return !!self._cls[c]; }
    };
    this.style = { setProperty: function () {}, left: '', top: '' };
  }
  Object.defineProperty(El.prototype, 'innerHTML', {
    get: function () { return this._html; },
    set: function (v) { this._html = String(v); }
  });
  El.prototype.addEventListener = function () {};
  El.prototype.appendChild = function (c) { c.parentNode = this; this.children.push(c); return c; };
  El.prototype.removeChild = function (c) {
    var i = this.children.indexOf(c);
    if (i >= 0) this.children.splice(i, 1);
    c.parentNode = null;
  };
  El.prototype.getAttribute = function (k) {
    if (k.indexOf('data-') === 0) return this.dataset[k.slice(5)];
    return null;
  };
  El.prototype.querySelector = function () { return null; };
  El.prototype.getBoundingClientRect = function () { return { left: 0, top: 0, width: 0, height: 0 }; };

  g.__El = El;
  g.__els = els;
  g.document = {
    readyState: 'complete',
    getElementById: function (id) { if (!els[id]) { els[id] = new El('div'); els[id].id = id; } return els[id]; },
    createElement: function (tag) { return new El(tag); },
    querySelector: function () { return null; },
    addEventListener: function () {},
    body: new El('body')
  };
  g.localStorage = {
    getItem: function (k) { return store[k] === undefined ? null : store[k]; },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; }
  };
  g.setTimeout = function (fn, ms) { return 1; };
  g.clearTimeout = function () {};
  g.__store = store;

  /* 가짜 <audio> — 어떤 소리를 언제 재생했는지 기록한다 */
  g.__played = [];
  function FakeAudio(src) {
    this.src = src || '';
    this.preload = '';
    this.volume = 1;
    this.muted = false;
    this.currentTime = 0;
    this.paused = true;
    this.played = 0;
  }
  FakeAudio.prototype.play = function () {
    this.paused = false;
    this.played++;
    g.__played.push(String(this.src).replace(/^.*\//, ''));
    var done = { then: function (ok) { try { if (ok) ok(); } catch (e) {} return done; }, 'catch': function () { return done; } };
    return done;
  };
  FakeAudio.prototype.pause = function () { this.paused = true; };
  FakeAudio.prototype.setAttribute = function () {};
  g.Audio = FakeAudio;

  g.matchMedia = function () { return { matches: false, addListener: function () {}, removeListener: function () {} }; };

  g.window = g;
  g.self = g;
  g.navigator = { userAgent: 'test' };
})(typeof globalThis !== 'undefined' ? globalThis : this);
