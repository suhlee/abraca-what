/* 아브라카왓 — 화면과 진행 */
(function () {
  'use strict';

  var app = document.getElementById('app');
  var veil = document.getElementById('veil');
  var sheet = document.getElementById('sheet');
  var stage = document.getElementById('stage');
  var fx = document.getElementById('fx');

  var S = null;
  var sel = null;
  var busy = false;
  var lastSlot = null;
  var lastLine = '';
  var waver = null;
  var roundSfxRound = -1;
  var roundFlipRound = -1;
  var flipMine = false;      // 판이 끝날 때 내 돌이 3D로 한 바퀴 돈다
  var peekFace = null;       // 4번으로 엿본 비밀 돌의 숫자
  var tableDie = null;       // 탁자 위 주사위가 보여 주는 눈
  var tableRoll = false;     // 탁자 위 주사위가 데굴데굴

  var opts = {
    mode: '2p',
    easy: true,
    sound: true,
    bgm: true,
    hint: false,
    d3: true,
    names: ['아빠', '승민']
  };

  /* ---------- 저장 ---------- */

  function savePref(key, val) {
    try { localStorage.setItem('abq.' + key, String(val)); } catch (e) {}
  }
  function loadPrefs() {
    try {
      var m = localStorage.getItem('abq.mode'); if (m === '2p' || m === 'ai' || m === 'remote') opts.mode = m;
      var e = localStorage.getItem('abq.easy'); if (e !== null) opts.easy = e !== '0';
      var sd = localStorage.getItem('abq.sound'); if (sd !== null) opts.sound = sd !== '0';
      var bg = localStorage.getItem('abq.bgm'); if (bg !== null) opts.bgm = bg !== '0';
      var h = localStorage.getItem('abq.hint'); if (h !== null) opts.hint = h === '1';
      var d3 = localStorage.getItem('abq.d3'); if (d3 !== null) opts.d3 = d3 !== '0';
      var n0 = localStorage.getItem('abq.name0'); if (n0) opts.names[0] = n0;
      var n1 = localStorage.getItem('abq.name1'); if (n1) opts.names[1] = n1;
    } catch (e) {}
    if (!opts.names[0]) opts.names[0] = '아빠';
    if (!opts.names[1]) opts.names[1] = '승민';
  }

  /* ---------- 소리 ---------- */

  // 아이폰 화면에는 AudioContext가 없다. 소리는 <audio>로 재생되는 mp3 파일로 낸다.
  // 파일이 없거나 재생이 막히면 예전처럼 오실레이터 소리로 대신한다(되는 기기에서만).
  var SFX_FILES = {
    spell1: 'sounds/spell1.mp3',
    spell2: 'sounds/spell2.mp3',
    spell3: 'sounds/spell3.mp3',
    spell4: 'sounds/spell4.mp3',
    spell5: 'sounds/spell5.mp3',
    spell6: 'sounds/spell6.mp3',
    spell7: 'sounds/spell7.mp3',
    spell8: 'sounds/spell8.mp3',
    fail: 'sounds/fail.mp3',
    damage: 'sounds/damage.mp3',
    heal: 'sounds/heal.mp3',
    win: 'sounds/win.mp3',
    lose: 'sounds/lose.mp3',
    victory: 'sounds/victory.mp3',
    turn: 'sounds/turn.mp3',
    stone: 'sounds/stone.mp3',
    dice: 'sounds/dice.mp3',
    click: 'sounds/click.mp3',
    start: 'sounds/start.mp3'
  };
  // 주문 8가지가 저마다 다른 소리를 낸다(#1/#7, #3/#8 도 서로 다른 파일)
  var SPELL_SOUND = { 1: 'spell1', 2: 'spell2', 3: 'spell3', 4: 'spell4', 5: 'spell5', 6: 'spell6', 7: 'spell7', 8: 'spell8' };
  var KIND_SOUND = {
    tap: 'click', pick: 'stone', slot: 'click', go: 'click',
    die: 'dice', bad: 'fail', hit: 'damage', heal: 'heal',
    turn: 'turn', win: 'win', lose: 'lose', victory: 'victory', start: 'start'
  };

  // 주문 연출(vfx.js 의 cue)에서 화면이 크게 터지는 시각 — 피격·회복 소리를
  // 주문 소리와 같은 프레임에 얹는다. 연출 길이는 2.4초(CHAR_MS).
  var SPELL_MS = { 1: 2420, 2: 2420, 3: 2420, 4: 2420, 5: 2420, 6: 2420, 7: 2420, 8: 2420 };
  var SPELL_HIT_MS = { 1: 1130, 2: 2050, 5: 980, 6: 1120, 7: 1180 };
  var SPELL_HEAL_MS = { 3: 1200, 8: 1400 };

  var pool = null;
  var unlockState = 0;   // 0 시도 전, 1 시도 중, 2 됨
  var actx = null;

  // 효과음 재생 볼륨의 기본값. 파일 자체 피크도 -4.4dB 로 낮춰 두었지만,
  // 배경 음악·시스템 소리와 겹쳐도 아이폰 스피커에서 찢어지지 않도록 여기서도
  // 0.72 만 쓴다. 폰 볼륨을 올리면 그대로 크고 깨끗하게 들린다.
  var SFX_VOL = 0.72;

  function audioFiles() {
    if (pool) return pool;
    pool = {};
    if (typeof Audio === 'undefined') return pool;
    for (var k in SFX_FILES) {
      try {
        var a = new Audio(SFX_FILES[k]);
        a.preload = 'auto';
        a.volume = SFX_VOL;
        if (a.setAttribute) a.setAttribute('playsinline', '');
        pool[k] = a;
      } catch (e) { /* 이 소리만 건너뜀 */ }
    }
    return pool;
  }

  // 사용자가 처음 화면을 만졌을 때, 아이폰이 허락하는 그 순간에 모든 소리를
  // 아주 작게 한 번씩 재생해 두면 그 뒤로는 언제든 소리를 낼 수 있다.
  function unlockAudio() {
    if (!opts.sound || unlockState === 2) return;
    if (unlockState === 1) return;
    unlockState = 1;
    var files = audioFiles();
    for (var k in files) {
      (function (a) {
        try {
          a.muted = true;
          var pr = a.play();
          if (pr && pr.then) {
            pr.then(function () {
              unlockState = 2;
              try { a.pause(); a.currentTime = 0; a.muted = false; } catch (e) {}
            }, function () { try { a.muted = false; } catch (e) {} });
          } else {
            unlockState = 2;
            try { a.pause(); a.currentTime = 0; a.muted = false; } catch (e) {}
          }
        } catch (e) {}
      })(files[k]);
    }
    // 이번 손짓이 거절됐다면 다음 손짓에 다시 시도한다
    setTimeout(function () { if (unlockState !== 2) unlockState = 0; }, 800);
    startBgm();
  }

  function playFile(key, vol) {
    var files = audioFiles();
    var a = files[key];
    if (!a || typeof a.play !== 'function') return false;
    try {
      a.pause();
      a.currentTime = 0;
      a.muted = false;
      a.volume = (typeof vol === 'number') ? Math.max(0, Math.min(1, vol)) : SFX_VOL;
      var pr = a.play();
      if (pr && pr.catch) pr.catch(function () { toneFallback(key); });
      return true;
    } catch (e) { return false; }
  }

  function audio() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!actx) actx = new AC();
      if (actx.state === 'suspended' && actx.resume) actx.resume();
      return actx;
    } catch (e) { return null; }
  }

  function tone(freq, dur, type, delay, vol) {
    var c = audio();
    if (!c) return;
    try {
      var t0 = c.currentTime + (delay || 0);
      var o = c.createOscillator();
      var g = c.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol || 0.09, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(c.destination);
      o.start(t0); o.stop(t0 + dur + 0.02);
    } catch (e) {}
  }

  // 파일을 못 쓰는 곳에서만 쓰는 대체음 (주문 소리는 성격이 같은 계열로 대신한다)
  var FALLBACK_KIND = {
    spell1: 'fire', spell2: 'shadow', spell3: 'wind', spell4: 'owl',
    spell5: 'thunder', spell6: 'frost', spell7: 'blast', spell8: 'potion'
  };
  function toneFallback(kind) {
    kind = FALLBACK_KIND[kind] || kind;
    if (kind === 'fire') { tone(90, 0.28, 'sawtooth', 0, 0.06); tone(180, 0.16, 'square', 0.02, 0.05); }
    else if (kind === 'blast') { tone(120, 0.2, 'square', 0, 0.06); tone(60, 0.34, 'sawtooth', 0.06, 0.06); }
    else if (kind === 'shadow') { tone(320, 0.3, 'sine', 0, 0.05); tone(160, 0.3, 'sine', 0.12, 0.05); }
    else if (kind === 'wind') { tone(880, 0.14, 'sine', 0, 0.05); tone(1174, 0.18, 'sine', 0.1, 0.05); }
    else if (kind === 'potion') { tone(520, 0.06, 'sine', 0, 0.05); tone(780, 0.06, 'sine', 0.07, 0.05); tone(1046, 0.12, 'sine', 0.14, 0.05); }
    else if (kind === 'start') { tone(659, 0.1, 'sine', 0, 0.06); tone(880, 0.16, 'sine', 0.08, 0.06); }
    else if (kind === 'owl') { tone(392, 0.2, 'sine', 0, 0.06); tone(330, 0.24, 'sine', 0.26, 0.05); }
    else if (kind === 'frost') { tone(1600, 0.24, 'triangle', 0, 0.03); tone(2100, 0.2, 'triangle', 0.08, 0.03); }
    else if (kind === 'thunder') { tone(70, 0.3, 'sawtooth', 0, 0.06); tone(140, 0.2, 'square', 0.04, 0.05); }
    else if (kind === 'fail' || kind === 'bad') { tone(196, 0.16, 'sawtooth', 0, 0.05); tone(147, 0.22, 'sawtooth', 0.12, 0.05); }
    else if (kind === 'dice' || kind === 'die') { tone(180, 0.05, 'square', 0, 0.05); tone(240, 0.05, 'square', 0.08, 0.05); tone(150, 0.07, 'square', 0.16, 0.05); }
    else if (kind === 'victory' || kind === 'win') { tone(523, 0.11, 'triangle', 0, 0.08); tone(659, 0.11, 'triangle', 0.1, 0.08); tone(784, 0.11, 'triangle', 0.2, 0.08); tone(1047, 0.3, 'triangle', 0.3, 0.09); }
    else if (kind === 'click' || kind === 'tap' || kind === 'pick') tone(1250, 0.05, 'triangle', 0, 0.05);
    else tone(520, 0.07, 'triangle', 0, 0.05);
  }

  function sfx(kind, vol) {
    if (!opts.sound || !kind) return;
    if (SFX_FILES[kind]) { if (playFile(kind, vol)) return; }
    var key = KIND_SOUND[kind];
    if (key && SFX_FILES[key]) { if (playFile(key, vol)) return; }
    toneFallback(key || kind);
  }

  // 연출의 한 장면에 소리를 맞춰 놓는다 (ms 뒤에 울린다)
  function sfxAt(kind, ms, vol) {
    if (!opts.sound || !kind) return;
    var wait = Math.max(0, ms | 0);
    if (!wait) { sfx(kind, vol); return; }
    setTimeout(function () { if (opts.sound) sfx(kind, vol); }, wait);
  }

  function spellSfx(n) {
    var key = SPELL_SOUND[n];
    if (!key) return;
    sfx(key);
    // 마법 소리가 주인공이 되도록 배경 음악을 연출 길이만큼 낮춘다
    duckBgm(SPELL_MS[n] || 2320);
  }

  /* ---------- 배경 음악 ---------- */

  var BGM_FILE = 'sounds/bgm.mp3';
  var BGM_VOL = 0.33;      // 마법사 대결 음악 — 효과음 아래에 깔리는 크기
  var BGM_DUCK = 0.10;     // 주문 연출 동안 확 낮춰 효과음을 또렷하게
  var bgmEl = null;
  var bgmFade = null;
  var duckTimer = null;    // 이 타이머가 살아 있는 동안은 ducked 상태

  function bgmAudio() {
    if (bgmEl) return bgmEl;
    if (typeof Audio === 'undefined') return null;
    try {
      bgmEl = new Audio(BGM_FILE);
      bgmEl.loop = true;
      bgmEl.preload = 'auto';
      bgmEl.volume = 0;
      if (bgmEl.setAttribute) bgmEl.setAttribute('playsinline', '');
    } catch (e) { bgmEl = null; }
    return bgmEl;
  }

  function fadeBgm(to, ms) {
    var a = bgmAudio();
    if (!a) return;
    if (bgmFade) { clearInterval(bgmFade); bgmFade = null; }
    if (typeof setInterval !== 'function') { try { a.volume = to; } catch (e) {} return; }
    var from = a.volume || 0;
    var t0 = Date.now();
    bgmFade = setInterval(function () {
      var k = Math.min(1, (Date.now() - t0) / ms);
      try { a.volume = from + (to - from) * k; } catch (e) {}
      if (k >= 1) { if (bgmFade) { clearInterval(bgmFade); bgmFade = null; } }
    }, 90);
  }

  function startBgm() {
    if (!opts.sound || !opts.bgm) return;
    var a = bgmAudio();
    if (!a || typeof a.play !== 'function') return;
    try {
      if (a.paused) {
        a.volume = 0;
        var pr = a.play();
        if (pr && pr.catch) pr.catch(function () {});
      }
      if (!duckTimer) fadeBgm(BGM_VOL, 1400);
    } catch (e) {}
  }

  // 주문 연출(2.4초) 동안 배경 음악을 낮춰 두었다가 천천히 되돌린다
  function duckBgm(ms) {
    if (!opts.sound || !opts.bgm) return;
    var a = bgmAudio();
    if (!a || a.paused) return;
    try {
      fadeBgm(BGM_DUCK, 130);
      if (duckTimer) clearTimeout(duckTimer);
      duckTimer = setTimeout(function () {
        duckTimer = null;
        if (opts.sound && opts.bgm) fadeBgm(BGM_VOL, 460);
      }, Math.max(400, ms | 0));
    } catch (e) {}
  }

  function stopBgm() {
    var a = bgmAudio();
    if (!a) return;
    if (bgmFade) { clearInterval(bgmFade); bgmFade = null; }
    if (duckTimer) { clearTimeout(duckTimer); duckTimer = null; }
    try { a.pause(); } catch (e) {}
  }

  function syncBgm() {
    if (opts.sound && opts.bgm) startBgm();
    else stopBgm();
  }

  /* ---------- 도구 ---------- */

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // 이름 뒤에 붙는 조사 — 받침이 있으면 '이/은/을', 없으면 '가/는/를'.
  // (승민가 → 승민이, 아빠은 → 아빠는 처럼 이름에 따라 달라진다)
  function josa(name, pair) {
    var s = String(name === null || name === undefined ? '' : name).trim();
    var last = s ? s.charAt(s.length - 1) : '';
    var code = last ? last.charCodeAt(0) : 0;
    var vowelEnd = true;                       // 한글이 아니면 받침 없는 것으로 본다
    if (code >= 0xAC00 && code <= 0xD7A3) vowelEnd = (code - 0xAC00) % 28 === 0;
    if (pair === '이') return vowelEnd ? '가' : '이';
    if (pair === '은') return vowelEnd ? '는' : '은';
    if (pair === '을') return vowelEnd ? '를' : '을';
    return '';
  }

  function gem(n, cls) {
    return '<span class="gem ' + (cls || 's') + ' c' + n + '">' + n + '</span>';
  }

  // 탁자에 세워 둔 3D 마법석 (앞면 + 윗면 + 옆면 + 그림자)
  function stone(n, cls) {
    return '<span class="stone3d c' + n + (cls ? ' ' + cls : '') + '">'
      + '<span class="s-top"></span><span class="s-side"></span><span class="s-shadow"></span>'
      + gem(n, 's') + '</span>';
  }

  // 내 쪽에 등을 돌리고 선 돌 — 두툼한 장식 뚜껑이 보인다
  function backStone(empty, cls) {
    return '<span class="stone3d my' + (empty ? ' empty' : '') + (cls ? ' ' + cls : '') + '">'
      + '<span class="s-top"></span><span class="s-side"></span><span class="s-shadow"></span>'
      + '<span class="back' + (empty ? ' empty' : '') + '">' + (empty ? '·' : '✦') + '</span></span>';
  }

  // 주사위 큐브의 여섯 면 (1·2·3 눈이 두 번씩)
  function dieFaces() {
    var eyes = [1, 2, 3, 1, 2, 3];
    var map = { 1: [4], 2: [0, 8], 3: [0, 4, 8] };
    var out = '';
    for (var f = 0; f < 6; f++) {
      var on = map[eyes[f]];
      var cells = '';
      for (var i = 0; i < 9; i++) cells += '<i class="' + (on.indexOf(i) !== -1 ? 'on' : '') + '"></i>';
      out += '<span class="cface f' + (f + 1) + '">' + cells + '</span>';
    }
    return out;
  }

  function hearts(p) {
    var out = '';
    for (var i = 0; i < Abraca.MAX_HP; i++) out += '<i class="' + (i < S.hp[p] ? '' : 'off') + '">♥</i>';
    return '<span class="hp" data-hp="' + p + '">' + out + '</span>';
  }

  function vpBox(p) {
    return '<span class="vp"><span class="star">⭐</span><span class="num">' + S.vp[p]
      + '</span><span class="of">/' + Abraca.WIN_VP + '</span></span>';
  }

  function viewer() {
    if (!S) return 0;
    if (S.mode === 'ai') return 0;
    if (S.mode === 'remote') return (S.you === 0 || S.you === 1) ? S.you : 0;
    return S.turn;
  }

  /* ---------- 진짜 3D (Three.js/WebGL) ---------- */

  function three3d() { return window.Abraca3D || null; }

  // WebGL 이 되고 사용자가 3D 를 켜 두었을 때만 3D 탁자를 쓴다.
  function use3d() {
    var D = three3d();
    if (!D || !D.available) return false;
    if (opts.d3 === false) return false;
    try { return !!D.available() && !(D.failed && D.failed()); } catch (e) { return false; }
  }

  // 3D 를 못 여는 기기(아이폰 WebView 등)에서는 오류 화면 대신 2.5D 판으로 내려간다
  var fellBack = false;
  function fallbackTo2d() {
    if (fellBack) return;
    fellBack = true;
    opts.d3 = false;
    savePref('d3', '0');
    try { paint(); } catch (e) {}
  }

  // 그려 둔 화면의 .scene-slot 안에 3D 캔버스를 앉히고 판을 넘긴다
  function sync3d() {
    var D = three3d();
    if (!D || !D.attach) return;
    var slot = null;
    try { slot = app.querySelector ? app.querySelector('.scene-slot') : null; } catch (e) { slot = null; }
    if (!slot) { try { D.detach(); } catch (e) {} return; }
    var ok = false;
    try { ok = !!D.attach(slot); } catch (e) { ok = false; }
    if (!ok) { fallbackTo2d(); return; }
    try {
      D.setGame(S, {
        viewer: viewer(), hl: lastSlot, peek: peekFace, flip: flipMine,
        die: tableDie, rolling: tableRoll
      });
    } catch (e) {}
  }

  function unownedSecrets() {
    var c = 0;
    for (var i = 0; i < S.secrets.length; i++) if (S.secrets[i].owner === null) c++;
    return c;
  }

  function sleep(ms) {
    var factor = (window.AbracaApp && window.AbracaApp.slowFactor) || 1;
    var wait = Math.max(0, ms * factor);
    return new Promise(function (resolve) {
      var finished = false;
      var timer = setTimeout(done, wait);
      function done() { if (finished) return; finished = true; waver = null; clearTimeout(timer); resolve(); }
      waver = done;
    });
  }
  function skipNow() { if (waver) waver(); }

  /* ---------- 시작 화면 ---------- */

  function modeCard(id, emoji, title, sub) {
    return '<button class="mode-card' + (opts.mode === id ? ' on' : '') + '" data-act="mode" data-mode="' + id + '">'
      + '<span class="memoji">' + emoji + '</span>'
      + '<span><b>' + title + '</b><small>' + sub + '</small></span>'
      + '</button>';
  }

  function startHTML() {
    var nameFields = opts.mode === 'ai'
      ? '<div class="names" style="grid-template-columns:1fr"><label class="field"><span>내 이름</span>'
        + '<input data-name="0" value="' + esc(opts.names[0]) + '" maxlength="8" placeholder="나" autocomplete="off"></label></div>'
      : opts.mode === 'remote'
      ? '<div class="names" style="grid-template-columns:1fr"><label class="field"><span>내 이름</span>'
        + '<input data-name="0" value="' + esc(opts.names[0]) + '" maxlength="8" placeholder="나" autocomplete="off"></label></div>'
        + '<p class="remote-note">🌐 <b>⋯ → 공유 → 함께 쓰기</b> 로 상대를 초대한 뒤, 두 사람이 이 화면을 열어요.<br>서로 다른 폰에서 같은 판을 봐요.</p>'
      : '<div class="names">'
        + '<label class="field"><span>플레이어 1</span><input data-name="0" value="' + esc(opts.names[0]) + '" maxlength="8" placeholder="아빠" autocomplete="off"></label>'
        + '<label class="field"><span>플레이어 2</span><input data-name="1" value="' + esc(opts.names[1]) + '" maxlength="8" placeholder="승민" autocomplete="off"></label>'
        + '</div>';

    return ''
      + '<div class="screen start">'
      + '  <div class="hero">'
      + '    <div class="crown">' + gem(2, 'm') + gem(4, 'm') + gem(6, 'm') + gem(8, 'm') + '</div>'
      + '    <h1 class="title">아브라카왓</h1>'
      + '    <p class="subtitle">내 돌은 안 보이고, <b>상대 돌은 다 보인다!</b></p>'
      + '  </div>'
      + '  <div class="mode-grid">'
      +      modeCard('2p', '👫', '둘이서 한 폰으로', '번갈아 하며 서로의 돌을 봐 줘요')
      +      modeCard('ai', '🥒', '피클 AI와 대결', '혼자서도 추리 연습')
      +      modeCard('remote', '🌐', '원격 대전', '각자 폰에서 함께')
      + '  </div>'
      + nameFields
      + '  <div class="toggle-row">'
      + '    <div class="tg"><b>7살도 쉬운 규칙</b><small>켜 두면 이어서 외칠 때 숫자 순서를 안 따져요</small></div>'
      + '    <button class="switch" data-act="easy" aria-pressed="' + (opts.easy ? 'true' : 'false') + '"><span></span></button>'
      + '  </div>'
      + '  <div class="toggle-row">'
      + '    <div class="tg"><b>배경 음악</b><small>잔잔한 마법 음악이 흘러요</small></div>'
      + '    <button class="switch" data-act="bgm" aria-pressed="' + (opts.bgm && opts.sound ? 'true' : 'false') + '"><span></span></button>'
      + '  </div>'
      + (rNotice ? '<p class="remote-note warn">' + esc(rNotice) + '</p>' : '')
      + '  <div class="stack start-actions">'
      + '    <button class="btn primary big" data-act="start">' + (opts.mode === 'remote' ? '🌐 방 들어가기' : '🪄 게임 시작') + '</button>'
      + '    <button class="btn quiet" data-act="rules">📜 규칙과 주문 8가지 보기</button>'
      + '    <p class="fineprint">돌은 36개 — 1번은 1개, 8번은 8개.<br>8점을 먼저 모으면 이겨요. 💡 버튼을 누르면 확률 힌트도 볼 수 있어요.</p>'
      + '  </div>'
      + '</div>';
  }

  /* ---------- 게임 화면 ---------- */

  function turnBarHTML() {
    var label;
    if (S.phase === 'cast') label = '지금 <b>' + esc(S.names[S.turn]) + '</b> 차례';
    else if (S.phase === 'handoff') label = esc(S.names[S.turn]) + ' 차례 준비';
    else if (S.phase === 'roundEnd') label = '판이 끝났어요';
    else label = '';
    var ai = S.mode === 'ai' && S.turn === 1 ? ' 🤖' : '';
    var net = S.mode === 'remote' ? '<span class="roundtag net">🌐 원격</span>' : '';
    var D = three3d();
    var can3d = !!(D && D.available && D.available());
    var viewBtn = can3d
      ? '<button class="icobtn' + (use3d() ? ' on' : '') + '" data-act="view" aria-label="3D 시점 전환">' + (use3d() ? '🧊' : '🗺') + '</button>'
      : '';
    return '<div class="turnbar">'
      + '<span class="roundtag">🎴 ' + S.round + '판</span>'
      + net
      + '<span class="turntag">' + label + ai + '</span>'
      + '<span class="icons">'
      + viewBtn
      + '<button class="icobtn' + (opts.hint ? ' on' : '') + '" data-act="hint" aria-label="추리 힌트">💡</button>'
      + '<button class="icobtn' + (opts.sound ? ' on' : '') + '" data-act="sound" aria-label="소리">' + (opts.sound ? '🔊' : '🔇') + '</button>'
      + '<button class="icobtn' + (opts.sound && opts.bgm ? ' on' : '') + '" data-act="bgm" aria-label="배경 음악">' + (opts.bgm ? '🎶' : '🎵') + '</button>'
      + '<button class="icobtn on" data-act="rules" aria-label="규칙">📜</button>'
      + '</span>'
      + '</div>';
  }

  function foePanel(p) {
    var st = '';
    var i;
    for (i = 0; i < S.hand[p].length; i++) st += stone(S.hand[p][i].n);
    for (i = S.hand[p].length; i < Abraca.HAND_SIZE; i++) st += backStone(true);
    var secCount = S.secretsOwned[p].length;
    var isAi = S.mode === 'ai' && p === 1;
    return '<section class="panel foe">'
      + '<div class="prow">'
      + '  <span class="pname"><span class="avatar">' + (isAi ? '🥒' : '🧙') + '</span><b>' + esc(S.names[p]) + '</b>'
      + '  <span class="badge">' + (isAi ? 'AI 상대' : '상대') + '</span></span>'
      +    hearts(p) + vpBox(p)
      + '</div>'
      + '<div class="rack"><span class="racklabel"><span class="badge">👀 ' + (isAi ? 'AI' : '상대') + ' 돌</span></span>'
      + '<div class="stones">' + st + '</div></div>'
      + (secCount ? '<div class="secrets"><span class="sl">상대 비밀 돌</span><span class="none">🔮 ' + secCount + '개</span></div>' : '')
      + '</section>';
  }

  function mePanel(p) {
    var st = '';
    var i;
    // 숫자를 모르는 내 돌(원격 대전)은 뒤집어 보여 줄 수 없다 — 어떤 경우에도 숫자는 내 화면에 없다
    var canFlip = flipMine && !(S && S.mode === 'remote');
    for (i = 0; i < S.hand[p].length; i++) st += backStone(false, canFlip ? 'flip' : '');
    for (i = S.hand[p].length; i < Abraca.HAND_SIZE; i++) st += backStone(true);
    var owned = S.secretsOwned[p];
    var sec = '';
    if (owned.length) {
      sec = '<span class="sl">내 비밀 돌</span>';
      for (i = 0; i < owned.length; i++) sec += gem(owned[i].n, 's');
    } else {
      sec = '<span class="none">4번 주문으로 모은 비밀 돌은 +1점</span>';
    }
    return '<section class="panel mepanel">'
      + '<div class="prow">'
      + '  <span class="pname"><span class="avatar">🙋</span><b>' + esc(S.names[p]) + '</b><span class="badge me">나</span></span>'
      +    hearts(p) + vpBox(p)
      + '</div>'
      + '<div class="rack"><span class="racklabel"><span class="badge">🙈 내 돌</span></span>'
      + '<div class="stones">' + st + '</div></div>'
      + '<div class="secrets">' + sec + '</div>'
      + '</section>';
  }

  function boardHTML(v) {
    var rows = Abraca.deduction(S, v);
    var slots = '';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var pile = '';
      var show = Math.min(r.onBoard, 3);
      for (var k = 0; k < show; k++) {
        pile += '<span class="stone3d c' + r.n + '">'
          + '<span class="s-top"></span><span class="s-side"></span>'
          + gem(r.n, 's' + (k === 0 && lastSlot === r.n ? ' pop' : '')) + '</span>';
      }
      slots += '<button class="slot' + (lastSlot === r.n ? ' hot' : '') + '" data-act="slot" data-n="' + r.n + '">'
        + '<span class="recess"><span class="carve">' + r.n + '</span>'
        + (show ? '<span class="mound">' + pile + '</span>' : '')
        + '</span>'
        + '<span class="cinfo"><span class="cnt"><b>' + r.onBoard + '</b>/' + r.total + '</span>'
        + (r.inOpp ? '<span class="mini">👤' + r.inOpp + '</span>' : '<span class="mini">&nbsp;</span>')
        + '</span></button>';
    }
    var left = unownedSecrets();
    var pods = '';
    var total = (S.secrets && S.secrets.length) || 4;
    for (var q = 0; q < total; q++) {
      var onTable = q < left;
      var reveal = (peekFace !== null && q === 0);
      pods += '<span class="pod' + (onTable ? '' : ' taken') + (reveal ? ' flip reveal' : '') + '">'
        + '<span class="pstone"' + (reveal ? ' data-n="' + peekFace + '"' : '') + '></span></span>';
    }
    var face = tableDie || 3;
    return '<section class="panel board">'
      + '<div class="boardhead"><b>🪄 마법진</b><small>나온 돌 / 전체 · 👤는 상대 손</small>'
      + '<span class="piles">🃏 <b>' + S.draw.length + '</b> · 🔮 <b>' + left + '</b></span></div>'
      + '<div class="surface">'
      + '<div class="slots">' + slots + '</div>'
      + '<div class="undershelf">'
      + '<div class="secretrow"><span class="sl">비밀 돌</span>' + pods + '</div>'
      + '<div class="diewrap"><div class="die tdie" data-face="' + face + '"' + (tableRoll ? ' data-roll="1"' : '') + '>'
      + dieFaces() + '</div><small>주사위</small></div>'
      + '</div></div>'
      + '</section>';
  }

  function spellsHTML(v) {
    var active = S.phase === 'cast' && S.turn === v && !busy;
    var probs = opts.hint ? Abraca.handProbs(S, v) : null;
    var html = '';
    for (var i = 0; i < Abraca.SPELLS.length; i++) {
      var sp = Abraca.SPELLS[i];
      var cls = 'spell c' + sp.n;
      if (!S.easy && S.lastCast !== null && sp.n < S.lastCast) cls += ' blocked';
      if (!active) cls += ' off';
      if (S.excluded[v].indexOf(sp.n) !== -1) cls += ' miss-known';
      if (sel === sp.n) cls += ' sel';
      html += '<button class="' + cls + '" data-act="pick" data-n="' + sp.n + '">'
        + gem(sp.n, 'm')
        + '<span class="stx"><b>' + sp.name + '</b><i>' + sp.emoji + ' ' + sp.tag + '</i></span>'
        + (probs ? '<span class="pct">' + Math.round(probs[sp.n] * 100) + '%</span>' : '')
        + '</button>';
    }
    return '<section class="panel spells-panel"><div class="spellgrid">' + html + '</div>' + guidelineHTML(v) + '</section>';
  }

  function guidelineHTML(v) {
    var tip;
    if (S.phase !== 'cast') {
      return '<div class="guideline"><p>' + (lastLine ? esc(lastLine) : '잠시만요...') + '</p></div>';
    }
    if (S.turn !== v) {
      if (S.mode === 'remote') {
        // 두 줄로 넘치면 주문 버튼이 화면 밖으로 밀린다 — 한 줄로 짧게
        return '<div class="guideline"><p>🌐 <b>' + esc(S.names[S.turn]) + '</b>' + josa(S.names[S.turn], '이') + ' 외치는 중...</p></div>';
      }
      return '<div class="guideline"><p>🤖 <b>' + esc(S.names[S.turn]) + '</b>' + josa(S.names[S.turn], '이') + ' 추리하는 중...</p></div>';
    }
    if (sel) {
      var sp = Abraca.spellOf(sel);
      return '<div class="guideline">'
        + '<p><b>' + sel + '번 ' + sp.name + '</b> · 이대로 외칠까요?</p>'
        + '<button class="cancel" data-act="cancel">취소</button>'
        + '<button class="btn primary cast" data-act="go">🪄 외치기!</button>'
        + '</div>';
    }
    if (S.canContinue) {
      tip = S.easy
        ? '한 번 더 외치거나 <b>멈추기</b>를 고를 수 있어요.'
        : '이제 <b>' + S.lastCast + '~8번</b>만 이어서 외칠 수 있어요.';
    } else if (S.lastCast !== null && !S.easy) {
      tip = '이제 <b>' + S.lastCast + '~8번</b>만 외칠 수 있어요.';
    } else {
      tip = '숫자를 골라 <b>외쳐</b> 보세요. 내 손에 있는 숫자라야 성공!';
    }
    return '<div class="guideline"><p>' + tip + '</p></div>';
  }

  // 3D 화면 위아래에 깔리는 HUD — 이름·생명·점수만 얇게
  function hudHTML(p, side) {
    var isAi = S.mode === 'ai' && p === 1;
    var foe = side === 'foe';
    var avatar = foe ? (isAi ? '🥒' : '🧙') : '🙋';
    var badge = foe ? (isAi ? 'AI 상대' : '상대') : '나';
    var sec = S.secretsOwned[p].length;
    return '<section class="hud hud-' + side + '">'
      + '<span class="pname"><span class="avatar">' + avatar + '</span><b>' + esc(S.names[p]) + '</b>'
      + '<span class="badge' + (foe ? '' : ' me') + '">' + badge + '</span></span>'
      + '<span class="hud-sub">'
      + (foe
        ? '🔮 <b>' + sec + '</b> · 🃏 <b>' + S.draw.length + '</b>'
        : '🙈 <b>' + S.hand[p].length + '</b> · 🔮 <b>' + sec + '</b>')
      + '</span>'
      + hearts(p) + vpBox(p)
      + '</section>';
  }

  // 3D 무대 아래 띠 — 상대 돌이 실제로 몇 번인지 숫자로 읽히게 (3D 타일이 작아도 한눈에)
  function foeStripHTML(v) {
    var p = 1 - v;
    var arr = S.hand[p] || [];
    var chips = '';
    for (var i = 0; i < Abraca.HAND_SIZE; i++) {
      if (i < arr.length) {
        var n = arr[i] ? arr[i].n : null;
        if (n === null || n === undefined) chips += '<span class="fstone unk">?</span>';
        else chips += '<span class="fstone c' + n + '">' + n + '</span>';
      } else {
        chips += '<span class="fstone empty">·</span>';
      }
    }
    var isAi = S.mode === 'ai' && p === 1;
    return '<div class="foe-strip">'
      + '<span class="strip-label">👀 ' + (isAi ? 'AI' : '상대') + ' 돌</span>'
      + '<span class="fstones">' + chips + '</span>'
      + '</div>';
  }

  // 3D 화면 아래 마법진 띠 — 숫자별 “나온 돌/전체”와 상대 손(👤), 빗나간 숫자
  function boardStripHTML(v) {
    var rows = Abraca.deduction(S, v);
    var html = '';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var cls = 'bchip c' + r.n;
      if (r.excluded) cls += ' miss';
      if (lastSlot === r.n) cls += ' hot';
      html += '<button class="' + cls + '" data-act="slot" data-n="' + r.n + '" aria-label="' + r.n + '번 돌 ' + r.onBoard + '개">'
        + '<b>' + r.n + '</b>'
        + '<i>' + r.onBoard + '/' + r.total + (r.inOpp ? '<span class="opp">·' + r.inOpp + '</span>' : '') + '</i>'
        + '</button>';
    }
    return '<div class="board-strip"><span class="strip-label">🪄 마법진</span>' + html + '</div>';
  }

  // CSS 로 기울인 2.5D 판 (3D 가 안 되는 기기·시점 전환에 쓰는 판)
  function tableHTML(v) {
    return '<div class="tabletop">'
      + '<span class="tablemat" aria-hidden="true"></span>'
      + '<div class="seat foe-seat">' + foePanel(1 - v) + '</div>'
      + '<div class="seat board-seat">' + boardHTML(v) + '</div>'
      + '<div class="seat my-seat">' + mePanel(v) + '</div>'
      + '</div>';
  }

  // 한 줄 힌트 — 말이 없을 때도 자리를 비워 두어 판이 위아래로 튀지 않게 한다
  function lastLineHTML() {
    return '<p class="lastline">' + (lastLine ? esc(lastLine) : '&nbsp;') + '</p>';
  }

  function gameHTML() {
    if (S && S.mode === 'remote' && (S.phase === 'waiting' || S.phase === 'none' || !(S.you === 0 || S.you === 1))) {
      return waitingHTML();
    }
    var v = viewer();
    var deep = use3d();
    var board2d = '<div id="board2d" class="board2d' + (deep ? ' hidden2d' : '') + '">' + tableHTML(v) + '</div>';
    if (deep) {
      return '<div class="screen game deep3d">'
        + turnBarHTML()
        + '<div class="col left">'
        + hudHTML(1 - v, 'foe')
        + '<div class="scene-slot"><span class="scene-tip">↔ 끌어서 시점 · 돌을 눌러 자세히</span></div>'
        + foeStripHTML(v)
        + lastLineHTML()
        + '</div>'
        + boardStripHTML(v)
        + '<div class="col right">' + hudHTML(v, 'me') + spellsHTML(v) + '</div>'
        + board2d
        + '</div>';
    }
    return '<div class="screen game">'
      + turnBarHTML()
      + '<div class="col left">'
      + tableHTML(v)
      + lastLineHTML()
      + '</div>'
      + '<div class="col right">' + spellsHTML(v) + '</div>'
      + '</div>';
  }

  function endHTML() {
    var w = S.winner === 1 ? 1 : 0;
    var l = 1 - w;
    return '<div class="screen end">'
      + '<div class="win-hero"><div class="trophy">🏆</div><h2>' + esc(S.names[w]) + ' 우승!</h2>'
      + '<p>' + S.vp[w] + '점 · ' + S.vp[l] + '점</p></div>'
      + '<div class="panel">'
      + '<div class="scoreline win"><span class="nm">🥇 ' + esc(S.names[w]) + '</span><span class="tot">⭐ ' + S.vp[w] + '</span></div>'
      + '<div class="scoreline"><span class="nm">🥈 ' + esc(S.names[l]) + '</span><span class="tot">⭐ ' + S.vp[l] + '</span></div>'
      + '<p class="reason">' + S.round + '판 만에 8점을 넘었어요!</p>'
      + '</div>'
      + '<button class="btn primary big" data-act="again">🔁 다시 하기</button>'
      + '<button class="btn ghost" data-act="home">🏠 처음 화면으로</button>'
      + '</div>';
  }

  function paint() {
    try {
      if (!S) { app.innerHTML = startHTML(); sync3d(); return; }
      if (S.phase === 'gameEnd') { app.innerHTML = endHTML(); sync3d(); return; }
      app.innerHTML = gameHTML();
      sync3d();
    } catch (e) {
      app.innerHTML = '<div class="panel" style="margin-top:40px">화면을 그리다 문제가 생겼어요. 처음으로 돌아갈게요.<br><button class="btn ghost" data-act="home" style="margin-top:10px">처음으로</button></div>';
    }
  }

  /* ---------- 가림막 ---------- */

  function showVeil() {
    var p = S.turn;
    veil.innerHTML = '<div class="veil-card">'
      + '<div class="veil-emoji">🤫</div>'
      + '<h2>' + esc(S.names[p]) + ' 차례!</h2>'
      + '<p>폰을 <b>' + esc(S.names[p]) + '</b>에게 넘겨주세요.</p>'
      + '<span class="warn">상대방은 화면을 보지 마세요!</span>'
      + '<button class="btn primary big" data-act="begin">🪄 ' + esc(S.names[p]) + ', 시작!</button>'
      + '<p class="veil-note">🪄 <b>시작!</b> 을 누르면 탁자가 펴져요.<br>상대 돌은 숫자가 다 보이고, 내 돌 5개만 뒷면이에요!</p>'
      + '</div>';
    veil.hidden = false;
  }
  function hideVeil() { veil.hidden = true; veil.innerHTML = ''; }

  /* ---------- 시트 ---------- */

  function showSheet(html) { sheet.innerHTML = html; sheet.hidden = false; }
  function hideSheet() { sheet.hidden = true; sheet.innerHTML = ''; }

  function openRules() {
    var list = '';
    for (var i = 0; i < Abraca.SPELLS.length; i++) {
      var sp = Abraca.SPELLS[i];
      list += '<div class="rule">' + gem(sp.n, 's')
        + '<div class="rt"><b>' + sp.name + ' <small style="display:inline;color:var(--dim-2)">' + sp.tag + '</small></b>'
        + '<small>' + sp.desc + '</small></div></div>';
    }
    showSheet('<div class="sheet">'
      + '<h3>📜 주문 8가지</h3>'
      + '<p class="lead">숫자가 클수록 돌이 많아 성공하기 쉬워요.<br>1번은 1개뿐이라 제일 위험해요!</p>'
      + list
      + '<div class="sect"><h4>이렇게 해요</h4>'
      + '<p>내 돌 5개는 <b>나만 못 봐요</b>. 상대 돌과 마법진에 나온 돌을 세어 내 숫자를 추리해요.</p>'
      + '<p>외친 숫자가 내 손에 있으면 성공! 그 돌은 마법진에 공개돼요. 없으면 생명 1을 잃고 차례가 끝나요(1번은 주사위만큼).</p>'
      + '<p>성공하면 한 번 더 외칠 수 있어요. 공식 규칙은 <b>직전 숫자 이상</b>만 되고, 작은 숫자를 외치면 생명 1을 잃어요.</p>'
      + '<p>차례가 끝나면 더미에서 돌을 <b>5개까지</b> 채워요.</p>'
      + '</div>'
      + '<div class="sect"><h4>한 판이 끝나면</h4>'
      + '<p>돌을 다 쓴 사람 <b>+3점</b>. 상대의 마지막 생명을 가져간 사람 <b>+3점</b> + 모은 비밀 돌 1개당 1점.</p>'
      + '<p>스스로 생명을 잃으면 상대가 <b>+1점</b> + 그 사람의 비밀 돌만큼.</p>'
      + '<p><b>8점</b>을 먼저 모으면 우승!</p>'
      + '</div>'
      + '<div class="row" style="margin-top:12px">'
      + '<button class="btn ghost" data-act="close" style="flex:2">닫기</button>'
      + '<button class="btn ghost" data-act="homeConfirm" style="flex:1;color:var(--dim-2)">그만두기</button>'
      + '</div>'
      + '</div>');
  }

  function openHomeConfirm() {
    showSheet('<div class="sheet">'
      + '<h3>판을 그만둘까요?</h3>'
      + '<p class="lead">지금 모은 점수는 사라져요.</p>'
      + '<div class="row">'
      + '<button class="btn ghost" data-act="rules">아니요</button>'
      + '<button class="btn primary" data-act="home">🏠 그만두기</button>'
      + '</div></div>');
  }

  function openSlot(n) {
    var v = viewer();
    var row = Abraca.deduction(S, v)[n - 1];
    var probs = Abraca.handProbs(S, v);
    var extra = [];
    if (row.inOpp === 0) extra.push('상대 손에는 없어요');
    if (row.excluded) extra.push('이번 차례에 이미 빗나간 숫자예요');
    showSheet('<div class="sheet detail">'
      + '<h3>' + n + '번 돌은 몇 개?</h3>'
      + '<div class="bigrow">'
      + '<span class="kv"><b>' + row.total + '</b><span>전체</span></span>'
      + '<span class="kv"><b>' + row.onBoard + '</b><span>마법진</span></span>'
      + '<span class="kv"><b>' + row.inOpp + '</b><span>상대 손</span></span>'
      + '<span class="kv"><b>' + row.unknown + '</b><span>아직 모름</span></span>'
      + '</div>'
      + '<p class="lead">내 손 5개 중 하나가 <b>' + n + '번</b>일 확률은 <b>' + Math.round(probs[n] * 100) + '%</b>'
      + (extra.length ? '<br><small>' + extra.join(' · ') + '</small>' : '') + '</p>'
      + '<button class="btn ghost" data-act="close">닫기</button>'
      + '</div>');
  }

  function openContinue() {
    showSheet('<div class="sheet">'
      + '<h3>한 번 더 외칠까요?</h3>'
      + '<p class="lead">' + (S.easy
        ? '쉬운 규칙이라 아무 숫자나 이어서 외칠 수 있어요.'
        : '이제 <b>' + S.lastCast + '~8번</b>만 이어서 외칠 수 있어요.') + '<br>멈추면 더미에서 돌을 채우고 차례를 넘겨요.</p>'
      + '<div class="stack">'
      + '<button class="btn primary" data-act="continue">🔥 계속 외치기</button>'
      + '<button class="btn ghost" data-act="stop">✋ 멈추고 돌 채우기</button>'
      + '</div></div>');
  }

  var roundIntroRound = -1;

  // 판이 끝나면 먼저 내 돌이 3D로 뒤집히는 걸 보여 주고, 잠깐 뒤에 점수판을 올린다
  function openRoundEnd(immediate) {
    var r = S.roundResult;
    if (!r) { return; }
    if (!immediate && roundIntroRound !== S.round) {
      roundIntroRound = S.round;
      flipRackOnce();
      if (roundSfxRound !== S.round) {
        roundSfxRound = S.round;
        sfx('victory');
        if (window.AbracaVfx) window.AbracaVfx.cast('win', {});
        sparkle(10);
      }
      setTimeout(function () { try { openRoundEnd(true); } catch (e) {} }, 950);
      return;
    }
    var w = r.winner;
    var reason = '';
    if (r.reason === 'empty') {
      reason = '<b>' + esc(S.names[w]) + '</b>' + josa(S.names[w], '이') + ' 손에 있던 돌을 <b>모두</b> 썼어요!';
    } else if (r.reason === 'oppDown') {
      reason = '<b>' + esc(S.names[w]) + '</b>' + josa(S.names[w], '이') + ' ' + esc(S.names[1 - w]) + '의 마지막 생명을 가져갔어요!';
    } else {
      reason = '<b>' + esc(S.names[w]) + '</b>' + josa(S.names[w], '이') + ' 살아남았어요. ' + esc(S.names[1 - w])
        + josa(S.names[1 - w], '이') + ' 스스로 생명을 잃었어요.';
    }
    if (r.reason !== 'empty' && r.secrets[w]) reason += '<br>모은 비밀 돌 ' + r.secrets[w] + '개만큼 보너스!';

    var rows = '';
    for (var p = 0; p < 2; p++) {
      var add = r.award[p];
      rows += '<div class="scoreline' + (p === w ? ' win' : '') + '">'
        + '<span class="nm">' + (p === w ? '🏅 ' : '') + esc(S.names[p]) + '</span>'
        + '<span class="add' + (add ? '' : ' zero') + '">' + (add ? '+' + add : '+0') + '</span>'
        + '<span class="tot">⭐ ' + S.vp[p] + '</span>'
        + '</div>';
    }
    var over = S.vp[0] >= Abraca.WIN_VP || S.vp[1] >= Abraca.WIN_VP;
    showSheet('<div class="sheet">'
      + '<h3>🎴 ' + r.round + '판 끝!</h3>'
      + '<p class="reason">' + reason + '</p>'
      + rows
      + '<div class="stack" style="margin-top:12px">'
      + '<button class="btn primary big" data-act="next">' + (over ? '🏆 최종 결과 보기' : '▶ 다음 판') + '</button>'
      + '</div></div>');
  }

  /* ---------- 연출 ---------- */

  function ptOf(player) {
    try {
      var el = document.querySelector('[data-hp="' + player + '"]');
      if (!el || !el.getBoundingClientRect) return null;
      var r = el.getBoundingClientRect();
      if (!r.width) return null;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    } catch (e) { return null; }
  }

  // 연출이 터지는 자리: 그 사람의 돌이 놓인 패널 가운데(없으면 하트)
  function anchorPt(player) {
    var sels = [player === viewer() ? '.mepanel .stones' : '.foe .stones', '.mepanel', '.foe'];
    for (var i = 0; i < sels.length; i++) {
      try {
        var el = document.querySelector(sels[i]);
        if (!el || !el.getBoundingClientRect) continue;
        var r = el.getBoundingClientRect();
        if (!r.width) continue;
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      } catch (e) {}
    }
    return ptOf(player);
  }

  // 주문이 터지는 자리: 외치는 사람의 자리 → 맞는 사람의 자리
  function castVfx(ev) {
    var V = window.AbracaVfx;
    var D = three3d();
    if (!ev) return;
    var miss = ev.kind === 'miss' || ev.kind === 'chainFail';
    var spell = miss ? 'fail' : ev.spell;
    var from = null, to = null;
    if (use3d() && D && D.ready() && D.ready()) {
      try { D.cast(spell, ev); } catch (e) {}
      try { from = D.screenPoint(ev.player); to = D.screenPoint(1 - ev.player); } catch (e) { from = null; to = null; }
    }
    if (!V) return;
    if (!from) from = anchorPt(ev.player);
    if (!to) to = anchorPt(1 - ev.player);
    if (!from) from = { x: (window.innerWidth || 360) / 2, y: (window.innerHeight || 640) * 0.72 };
    if (!to) to = { x: (window.innerWidth || 360) / 2, y: (window.innerHeight || 640) * 0.28 };
    var opt = { from: from, to: to, power: ev.roll || 1 };
    if (miss) V.cast('fail', opt);
    else V.cast(ev.spell, opt);
  }

  function showStage(html) { stage.innerHTML = html; stage.hidden = false; }
  function hideStage() { stage.hidden = true; stage.innerHTML = ''; }

  function dieHTML(face, rolling) {
    return '<div class="die" data-face="' + (face || 1) + '"' + (rolling ? ' data-roll="1"' : '') + '>'
      + dieFaces() + '</div>';
  }

  function stageCast(p, sp) {
    return '<div class="stage-card">'
      + '<div class="stage-who"><b>' + esc(S.names[p]) + '</b>의 주문' + (S.mode === 'ai' && p === 1 ? ' 🤖' : '') + '</div>'
      + '<div class="stage-spell">' + gem(sp.n, 'l') + '<div class="txt"><b>' + sp.name + '</b><small>' + sp.emoji + ' ' + sp.tag + '</small></div></div>'
      + '<p class="stage-line">"' + sp.name + '!"</p>'
      + '<p class="stage-sub">화면을 누르면 넘어가요</p>'
      + '</div>';
  }

  function stageRolling() {
    var faces = [1, 2, 3];
    return '<div class="stage-card">' + '<div class="stage-who">주사위!</div>'
      + dieHTML(faces[Math.floor(Math.random() * 3)], true)
      + '<p class="stage-line">데굴데굴...</p></div>';
  }

  function stageRoll(face) {
    return '<div class="stage-card">'
      + '<div class="stage-who">주사위는 <b>' + face + '</b>!</div>'
      + dieHTML(face, false)
      + '<p class="stage-sub">화면을 누르면 넘어가요</p>'
      + '</div>';
  }

  function stageThink() {
    return '<div class="stage-card"><div class="stage-who"><b>' + esc(S.names[1]) + '</b></div>'
      + '<p class="stage-line">🤔 ... 생각 중 ...</p></div>';
  }

  function effectText(ev) {
    var me = ev.player;
    var opp = 1 - me;
    var meName = esc(S.names[me]);
    var oppName = esc(S.names[opp]);
    if (ev.kind === 'chainFail') {
      return meName + ' 생명 <em>-1</em> · 차례가 끝나요';
    }
    if (ev.kind === 'miss') {
      var dmg = -ev.hpDelta[me];
      var why = ev.roll !== null ? ' (1번 주문은 주사위 ' + ev.roll + '만큼!)' : '';
      return meName + ' 생명 <em>-' + dmg + '</em>' + why + ' · 차례가 끝나요';
    }
    switch (ev.spell) {
      case 1: return oppName + ' 생명 <em>-' + ev.roll + '</em> (주사위 ' + ev.roll + ')';
      case 2: return oppName + ' <em>-1</em> → ' + meName + ' <em class="up">+1</em>';
      case 3: return ev.hpDelta[me] > 0 ? meName + ' 생명 <em class="up">+' + ev.hpDelta[me] + '</em>'
        : meName + josa(S.names[me], '은') + ' 이미 생명이 가득!';
      case 4: return ev.secret !== null && ev.secret !== undefined
        ? '비밀 돌은 <b>' + ev.secret + '</b>! 살아남으면 +1점'
        : '비밀 돌이 남아 있지 않아요';
      case 5:
      case 6:
      case 7: return oppName + ' 생명 <em>-1</em>';
      case 8: return ev.hpDelta[me] > 0 ? meName + ' 생명 <em class="up">+1</em>'
        : meName + josa(S.names[me], '은') + ' 이미 생명이 가득!';
    }
    return '';
  }

  function stageResult(ev) {
    var p = ev.player;
    var sp = Abraca.spellOf(ev.spell);
    var head = '';
    if (ev.success) {
      head = '<div class="verdict good">✨ 성공!</div>'
        + '<div class="stage-line small">내 돌은 진짜 <b>' + ev.spell + '번</b>이었어요</div>';
    } else if (ev.kind === 'chainFail') {
      head = '<div class="verdict bad">😵 순서를 어겼어요</div>'
        + '<div class="stage-line small">' + (ev.chainFrom === null ? '' : '이어서는 <b>' + ev.chainFrom + '번 이상</b>만!') + '</div>';
    } else {
      head = '<div class="verdict bad">💨 빗나갔어요</div>'
        + '<div class="stage-line small"><b>' + ev.spell + '번</b>이 내 손에 없었어요</div>';
    }
    return '<div class="stage-card">'
      + '<div class="stage-who"><b>' + esc(S.names[p]) + '</b> · ' + (sp ? sp.name : '') + '</div>'
      + head
      + '<div class="stage-effect">' + effectText(ev) + '</div>'
      + '<p class="stage-sub">화면을 누르면 넘어가요</p>'
      + '</div>';
  }

  function floatOver(target, text, up) {
    try {
      var el = document.querySelector('[data-hp="' + target + '"]');
      if (!el || !el.getBoundingClientRect) return;
      var r = el.getBoundingClientRect();
      if (!r.width) return;
      var d = document.createElement('div');
      d.className = 'float' + (up ? ' up' : '');
      d.textContent = text;
      d.style.left = (r.left + r.width / 2) + 'px';
      d.style.top = (r.top + r.height / 2) + 'px';
      fx.appendChild(d);
      setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 1300);
    } catch (e) {}
  }

  function react(ev) {
    if (!ev) return;
    if (ev.hpDelta) {
      if (ev.hpDelta[0] < 0) floatOver(0, '' + ev.hpDelta[0], false);
      if (ev.hpDelta[1] < 0) floatOver(1, '' + ev.hpDelta[1], false);
      if (ev.hpDelta[0] > 0) floatOver(0, '+' + ev.hpDelta[0], true);
      if (ev.hpDelta[1] > 0) floatOver(1, '+' + ev.hpDelta[1], true);
    }
    castVfx(ev);
    if (ev.kind === 'miss' || ev.kind === 'chainFail') {
      sfx('fail');
      // 빗나간 주문이 내 생명을 앗아간다 — 연기가 걷힐 즈음 퍽 (VFX fail 1.5초)
      if ((ev.hpDelta && ev.hpDelta[0] < 0) || (ev.hpDelta && ev.hpDelta[1] < 0)) sfxAt('damage', 260, 0.60);
    } else if (ev.spell) {
      spellSfx(ev.spell);
      // 앗아간 생명은 그 마법이 터지는 프레임에, 되찾은 생명은 회복의 차임에
      if (ev.hits && ev.hits.length && SPELL_HIT_MS[ev.spell]) sfxAt('damage', SPELL_HIT_MS[ev.spell], 0.45);
      if (ev.heals && ev.heals.length && SPELL_HEAL_MS[ev.spell]) sfxAt('heal', SPELL_HEAL_MS[ev.spell], 0.50);
    }
    // 4번이 성공하면 비밀 돌이 탁자 위에서 3D로 뒤집혀 숫자를 보여 준다
    if (ev.spell === 4 && ev.success && ev.secret !== null && ev.secret !== undefined) showPeek(ev.secret);
  }

  // 이 폰을 든 사람이 이겼는가 — AI·원격은 자리(seat)로 가른다
  function localWins() {
    if (!S) return true;
    var w = S.winner === 1 ? 1 : 0;
    if (S.mode === 'ai') return w === 0;
    if (S.mode === 'remote') return w === viewer();
    return true;   // 한 폰을 같이 쓰는 2인 — 두 사람이 함께 보는 자리
  }

  // 게임이 끝났을 때: 이기면 팡파르, 지면 아쉬운 하강음
  function endSfx() {
    if (!S) return;
    if (localWins()) {
      sfx('win');
      sparkle(16);
      if (window.AbracaVfx) window.AbracaVfx.cast('win', {});
    } else {
      sfx('lose');
      if (window.AbracaVfx) window.AbracaVfx.cast('fail', {});
    }
  }

  function showPeek(n) {
    peekFace = n;
    flipMine = true;
    try { paint(); } catch (e) {}
    setTimeout(function () {
      peekFace = null;
      flipMine = false;
      try { paint(); } catch (e) {}
    }, 1600);
  }

  function flipRackOnce() {
    if (!S || roundFlipRound === S.round) return;
    roundFlipRound = S.round;
    flipMine = true;
    try { paint(); } catch (e) {}
    setTimeout(function () {
      flipMine = false;
      try { paint(); } catch (e) {}
    }, 1400);
  }

  function shakeApp() {
    var V = window.AbracaVfx;
    if (V && V.shake) { V.shake('soft'); return; }
    try {
      app.classList.remove('shake');
      void app.offsetWidth;
      app.classList.add('shake');
      setTimeout(function () { app.classList.remove('shake'); }, 460);
    } catch (e) {}
  }

  function sparkle(n) {
    try {
      for (var i = 0; i < n; i++) {
        var s = document.createElement('span');
        s.className = 'spark';
        s.textContent = ['✨', '⭐', '💫', '🌟'][i % 4];
        s.style.left = (20 + Math.random() * 60) + '%';
        s.style.top = (30 + Math.random() * 30) + '%';
        s.style.setProperty('--dx', (Math.random() * 120 - 60) + 'px');
        s.style.setProperty('--dy', (-40 - Math.random() * 90) + 'px');
        fx.appendChild(s);
        (function (node) { setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 950); })(s);
      }
    } catch (e) {}
  }

  /* ---------- 원격 대전 (판은 서버가 들고, 각자 자기 폰에서 본다) ---------- */

  var R = null;            // 서버가 내 눈에 맞춰 준 방 상태
  var rseq = 0;            // 마지막으로 처리한 소식 번호
  var rAnimSeq = 0;        // 마지막으로 화면에 보여 준 소식 번호(연출 중복 방지)
  var rTimer = null;
  var rBusy = false;
  var rPlaying = false;
  var rQueue = [];
  var rLog = [];           // 최근 소식을 어떻게 처리했는지 (점검용, 최대 12줄)
  var rNotice = '';
  var rRoundShown = -1;

  function remoteMode() { return opts.mode === 'remote'; }

  function api(method, path, body) {
    if (typeof fetch !== 'function') return Promise.resolve(null);
    var opt = { method: method, cache: 'no-store', headers: { 'Content-Type': 'application/json' } };
    if (body) opt.body = JSON.stringify(body);
    return fetch(path, opt).then(function (res) {
      return res.json().catch(function () { return null; });
    }).catch(function () { return null; });
  }

  // 서버가 준 방 → 화면이 쓰는 판 모양(S). 내 손만 숫자가 없고(null) 개수만 있다.
  function buildRemoteState(room) {
    var me = room.you;
    var s = {
      mode: 'remote', easy: room.easy !== false,
      names: [ (room.seats && room.seats[0] && room.seats[0].name) || (room.names && room.names[0]) || '플레이어 1',
               (room.seats && room.seats[1] && room.seats[1].name) || (room.names && room.names[1]) || '플레이어 2' ],
      round: room.round || 1, hp: (room.hp || [6, 6]).slice(), vp: (room.vp || [0, 0]).slice(),
      hand: [[], []], board: {}, secrets: [], secretsOwned: [[], []],
      draw: new Array(room.draw || 0), turn: room.turn || 0, phase: room.phase || 'cast',
      lastCast: room.lastCast === undefined ? null : room.lastCast,
      canContinue: !!room.canContinue,
      excluded: [ (room.excluded && room.excluded[0]) || [], (room.excluded && room.excluded[1]) || [] ],
      roundResult: room.roundResult || null, winner: room.winner || null,
      roundStarter: 0, turnCount: 0, history: [], log: [],
      _remote: true, you: me, seats: room.seats, notice: room.notice || ''
    };
    if (me === 0 || me === 1) {
      for (var i = 0; i < (room.me_hand_count || 0); i++) s.hand[me].push({ n: null, id: 'me' + i });
      var opp = room.opp_hand || [];
      for (var j = 0; j < opp.length; j++) s.hand[1 - me].push({ n: opp[j], id: 'op' + j });
      var sec = room.secrets || {};
      for (var a = 0; a < (sec.mine || []).length; a++) {
        var obj = { n: sec.mine[a], owner: me, id: 'sec' + a };
        s.secrets.push(obj);
        s.secretsOwned[me].push(obj);
      }
      for (var b = 0; b < (sec.opp || 0); b++) s.secrets.push({ n: null, owner: 1 - me, id: 'so' + b });
      for (var c = 0; c < (sec.left || 0); c++) s.secrets.push({ n: null, owner: null, id: 'sl' + c });
    }
    for (var n = 1; n <= 8; n++) {
      s.board[n] = [];
      var cnt = (room.board && room.board[n]) || 0;
      for (var k = 0; k < cnt; k++) s.board[n].push({ n: n, id: 'b' + n + '-' + k });
    }
    return s;
  }

  function remoteErrorText(d) {
    var code = d && d.error;
    if (code === 'full') return '이 방의 두 자리가 이미 찼어요. 방 주인에게 새 판을 부탁해 주세요.';
    if (code === 'not_your_turn') return '아직 내 차례가 아니에요.';
    if (code === 'waiting') return '상대가 들어오기를 기다리는 중이에요.';
    if (code === 'not_seated') return '먼저 방에 들어와야 해요.';
    if (code === 'not_round_end') return '아직 판이 끝나지 않았어요.';
    return '서버와 이야기하지 못했어요. 잠시 뒤 다시 해 볼게요.';
  }

  function applyRoom(d) {
    if (!d || !d.room) return false;
    R = d.room;
    // 방의 규칙(쉬운 규칙 여부)은 서버가 들고 있다 — 화면 스위치도 그 값에 맞춘다
    if (R.easy === true || R.easy === false) opts.easy = R.easy;
    S = buildRemoteState(R);
    // 상대 폰에서 다음 판을 시작했으면, 내 화면에 남은 '판 끝' 시트를 닫는다
    // (안 닫으면 내 차례인데 그 시트가 탁자를 가린다)
    if (S.phase !== 'roundEnd' && S.phase !== 'gameEnd' && sheet && sheet.hidden === false
        && sheet.querySelector && sheet.querySelector('[data-act="next"]')) {
      hideSheet();
    }
    // 소식 번호만 맞춰 둔다 — 연출용 rAnimSeq 는 enqueueRemote 가 따로 센다
    if (typeof d.seq === 'number') rseq = d.seq;
    if (R.notice) rNotice = R.notice;
    else if (R.phase === 'cast' || R.phase === 'roundEnd' || R.phase === 'gameEnd') rNotice = '';
    return true;
  }

  function stopPoll() { if (rTimer) { clearTimeout(rTimer); rTimer = null; } }

  function startPoll() {
    stopPoll();
    if (!remoteMode()) return;
    rTimer = setTimeout(function () {
      rTimer = null;
      if (!remoteMode()) return;
      if (typeof document !== 'undefined' && document.visibilityState && document.visibilityState !== 'visible') {
        startPoll();
        return;
      }
      remoteSync();
    }, 2500);
  }

  function remoteSync() {
    if (!remoteMode()) return;
    if (rBusy) { startPoll(); return; }
    // 주문 연출(2.4초)을 보여 주는 중에는 폴링 답으로 판을 갈아 끼우지 않는다.
    // 갈아 끼우면 연출 뒤에 생명·돌·로그가 어긋난다. 연출이 끝나면 다음 폴링이 맞춘다.
    if (busy || rPlaying) { startPoll(); return; }
    rBusy = true;
    api('GET', 'api/room?since=' + rseq).then(function (d) {
      rBusy = false;
      if (!d || d.ok === false) {
        rNotice = d && d.ok === false ? remoteErrorText(d) : '서버에 닿지 않아요. 잠시 뒤 다시 해 볼게요.';
        if (S) { S.notice = rNotice; paint(); }
        else paint();
        startPoll();
        return;
      }
      if (busy || rPlaying) {          // 답을 기다리는 사이 연출이 시작됐다
        startPoll();
        return;
      }
      applyRoom(d);
      paint();
      maybeOpenRemoteRound();
      if (d.events && d.events.length) enqueueRemote(d.events);
      startPoll();
    });
  }

  function maybeOpenRemoteRound() {
    if (!S || S.mode !== 'remote') return;
    if (S.phase === 'roundEnd' && rRoundShown !== S.round) {
      rRoundShown = S.round;
      setTimeout(openRoundEnd, 200);
    }
  }

  function rNote(ev, how) {
    rLog.push({ seq: ev && ev.seq, kind: ev && ev.kind, player: ev && ev.player, viewer: viewer(), how: how });
    if (rLog.length > 12) rLog.shift();
  }

  function enqueueRemote(evs) {
    for (var i = 0; i < evs.length; i++) {
      var ev = evs[i];
      if (!ev) continue;
      if (ev.seq && ev.seq <= rAnimSeq) { rNote(ev, 'old'); continue; }   // 이미 보여 준 소식
      if (ev.seq) rAnimSeq = ev.seq;
      if (ev.kind === 'start' || ev.kind === 'next' || ev.kind === 'blocked') { rNote(ev, 'meta'); continue; }
      // 내가 외친 주문은 내 화면에서 이미 연출했다 — 폴링으로 한 번 더 보여 주지 않는다
      if (ev.player === viewer()) { rNote(ev, 'mine'); continue; }
      rNote(ev, 'play');
      rQueue.push(ev);
    }
    if (!rPlaying) drainRemote();
  }

  async function drainRemote() {
    if (rPlaying) return;
    rPlaying = true;
    try {
      while (rQueue.length) await playRemoteEvent(rQueue.shift());
    } catch (e) {
      rLog.push({ how: 'error', why: String((e && e.message) || e), kind: rQueue.length ? 'queue' : 'item' });
      if (rLog.length > 12) rLog.shift();
    }
    rPlaying = false;
    if (S) paint();
  }
  function stageRemoteResult(ev) {
    var sp = ev.spell ? Abraca.spellOf(ev.spell) : null;
    var who = S && S.names ? esc(S.names[ev.player]) : '상대';
    var head;
    if (ev.kind === 'chainFail') {
      head = '<div class="verdict bad">😵 순서를 어겼어요</div>';
    } else if (ev.success) {
      head = '<div class="verdict good">✨ 성공!</div>'
        + '<div class="stage-line small">' + who + '의 돌은 진짜 <b>' + ev.spell + '번</b>이었어요</div>';
    } else {
      head = '<div class="verdict bad">💨 빗나갔어요</div>'
        + '<div class="stage-line small"><b>' + ev.spell + '번</b>이 ' + who + '의 손에 없었어요</div>';
    }
    return '<div class="stage-card">'
      + '<div class="stage-who">🌐 <b>' + who + '</b>의 주문' + (sp ? ' · ' + sp.name : '') + '</div>'
      + head
      + '<div class="stage-effect">' + effectText(ev) + '</div>'
      + '</div>';
  }

  async function playRemoteEvent(ev) {
    if (ev.kind === 'stop') {
      lastLine = (S && S.names ? S.names[ev.player] : '상대') + ': 멈추고 돌을 채웠어요';
      paint();
      await sleep(420);
      return;
    }
    if (ev.kind === 'blocked') return;
    showStage(stageRemoteResult(ev));
    react(ev);
    await sleep(1900);
    hideStage();
    lastLine = lineFor(ev);
    paint();
  }

  async function remoteJoin() {
    rNotice = '';
    var name = (opts.names[0] || '나').slice(0, 8) || '나';
    var d = await api('POST', 'api/room/join', { name: name, easy: !!opts.easy });
    if (!d) {
      rNotice = '서버에 닿지 않아요. 미니앱으로 열었는지(⋯ → 공유) 확인해 주세요.';
      paint();
      return;
    }
    if (d.ok === false && d.error === 'full') {
      applyRoom(d);
      rNotice = remoteErrorText(d);
      paint();
      return;
    }
    if (d.ok === false) { rNotice = remoteErrorText(d); paint(); return; }
    applyRoom(d);
    rseq = d.seq || 0;
    rAnimSeq = rseq;
    rRoundShown = -1;
    lastLine = '';
    paint();
    startPoll();
  }

  async function remoteCast(n) {
    if (!remoteMode() || !S || S.phase !== 'cast' || busy) return;
    if (S.turn !== viewer()) return;
    var sp = Abraca.spellOf(n);
    busy = true;
    sel = null;
    showStage(stageCast(viewer(), sp));
    await sleep(340);
    var d = await api('POST', 'api/room/cast', { n: n });
    if (!d || d.ok === false) {
      hideStage();
      busy = false;
      rNotice = remoteErrorText(d);
      paint();
      startPoll();
      return;
    }
    applyRoom(d);
    if (typeof d.seq === 'number') { rseq = d.seq; if (rseq > rAnimSeq) rAnimSeq = rseq; }
    var ev = d.event || { player: viewer(), spell: n, success: false, hpDelta: [0, 0] };
    if (ev.roll !== null && ev.roll !== undefined) {
      sfx('die');
      tableDie = null; tableRoll = true; paint();
      for (var k = 0; k < 3; k++) { showStage(stageRolling()); await sleep(120); }
      tableRoll = false; tableDie = ev.roll; paint();
      showStage(stageRoll(ev.roll));
      await sleep(360);
    }
    lastSlot = ev.stone || null;
    paint();
    showStage(stageResult(ev));
    react(ev);
    await sleep(ev.roll !== null && ev.roll !== undefined ? 700 : 620);
    await sleep(1200);
    hideStage();
    lastSlot = null;
    busy = false;
    paint();
    if (S.phase === 'roundEnd') { maybeOpenRemoteRound(); startPoll(); return; }
    if (S.canContinue) { setTimeout(openContinue, 220); }
    startPoll();
  }

  async function remoteEndTurn() {
    var d = await api('POST', 'api/room/end_turn', {});
    if (!d || d.ok === false) { rNotice = remoteErrorText(d); paint(); return; }
    applyRoom(d);
    if (typeof d.seq === 'number') { rseq = d.seq; if (rseq > rAnimSeq) rAnimSeq = rseq; }
    lastLine = S.names[viewer()] + ': 멈추고 돌을 채웠어요';
    paint();
    startPoll();
  }

  async function remoteNewMatch() {
    var d = await api('POST', 'api/room/new', {});
    if (!d || d.ok === false) { rNotice = remoteErrorText(d); paint(); return; }
    applyRoom(d);
    rseq = d.seq || 0;
    rAnimSeq = rseq;
    rRoundShown = -1;
    lastLine = '';
    paint();
    startPoll();
  }

  async function remoteNextRound() {
    hideSheet();
    var d = await api('POST', 'api/room/next_round', {});
    if (!d || d.ok === false) { rNotice = remoteErrorText(d); paint(); return; }
    applyRoom(d);
    if (typeof d.seq === 'number') { rseq = d.seq; if (rseq > rAnimSeq) rAnimSeq = rseq; }
    rRoundShown = -1;
    lastLine = S.round + '판 시작!';
    if (S.phase === 'gameEnd') { endSfx(); }
    paint();
    startPoll();
  }

  function waitingHTML() {
    var room = R || S || {};
    var you = (room.you === 0 || room.you === 1) ? room.you : null;
    var seats = room.seats || [{ name: opts.names[0] || '나', joined: true }, { name: '상대', joined: false }];
    var rows = '';
    for (var i = 0; i < 2; i++) {
      rows += '<div class="seat-row' + (you === i ? ' me' : '') + '">'
        + '<span class="seat-dot' + (seats[i] && seats[i].joined ? ' on' : '') + '"></span>'
        + '<b>' + esc((seats[i] && seats[i].name) || ('플레이어 ' + (i + 1))) + '</b>'
        + '<span class="seat-tag">' + (you === i ? '나' : (seats[i] && seats[i].joined ? '들어옴' : '기다리는 중')) + '</span>'
        + '</div>';
    }
    return '<div class="screen start">'
      + '<div class="hero"><div class="crown">' + gem(2, 'm') + gem(4, 'm') + gem(6, 'm') + gem(8, 'm') + '</div>'
      + '<h1 class="title" style="font-size:34px">원격 대전</h1>'
      + '<p class="subtitle">' + esc(rNotice || (R && R.notice) || '상대가 들어오면 시작돼요.') + '</p></div>'
      + '<section class="panel">' + rows + '</section>'
      + '<p class="remote-note">🌐 상대를 부르는 방법: 이 미니앱 화면 위 <b>⋯ → 공유 → 함께 쓰기</b> 로 초대해요.<br>초대받은 사람도 이 화면에서 <b>원격 대전</b>을 골라 들어오면 시작돼요.</p>'
      + '<div class="stack start-actions">'
      + '<button class="btn primary big" data-act="rrefresh">🔄 지금 확인</button>'
      + '<button class="btn ghost" data-act="home">🏠 처음 화면으로</button>'
      + '</div></div>';
  }

  /* ---------- 진행 ---------- */

  function lineFor(ev) {
    var me = S.names[ev.player];
    var sp = Abraca.spellOf(ev.spell);
    if (ev.kind === 'chainFail') return me + ': 순서 위반, 생명 -1';
    if (ev.kind === 'miss') return me + ': ' + ev.spell + '번 실패 → 생명 ' + ev.hpDelta[ev.player];
    if (ev.success) return me + ': ' + ev.spell + '번 ' + (sp ? sp.name : '') + ' 성공!';
    return '';
  }

  function recover(err) {
    try { if (window.console && console.error) console.error('[abraca]', err); } catch (e) {}
    busy = false; waver = null; sel = null;
    try { hideStage(); hideSheet(); } catch (e) {}
    try { paint(); } catch (e) {}
  }

  async function castFlow(n) {
    try { await runCast(n); } catch (err) { recover(err); }
  }

  async function runCast(n) {
    if (S && S.mode === 'remote') { remoteCast(n); return; }
    if (!S || S.phase !== 'cast' || busy) return;
    if (S.mode === 'ai' && S.turn === 1) return;
    if (!S.easy && S.lastCast !== null && n < S.lastCast) return;

    busy = true;
    sel = null;
    var me = S.turn;
    var sp = Abraca.spellOf(n);
    showStage(stageCast(me, sp));
    await sleep(340);

    var ev = Abraca.cast(S, n);
    lastLine = lineFor(ev);

    if (ev.roll !== null) {
      var k;
      sfx('die');
      tableDie = null; tableRoll = true; paint();
      for (k = 0; k < 3; k++) { showStage(stageRolling()); await sleep(120); }
      tableRoll = false; tableDie = ev.roll; paint();
      showStage(stageRoll(ev.roll));
      await sleep(360);
    }

    lastSlot = ev.stone || null;
    paint();
    showStage(stageResult(ev));
    react(ev);                  // 연출은 카드 뒤에서 계속 된다
    await sleep(ev.roll !== null ? 700 : 620);
    await sleep(1200);          // 연출(2.2~2.6초)을 충분히 본 뒤에 넘어간다
    hideStage();
    lastSlot = null;
    busy = false;
    paint();

    afterCast(ev);
  }

  function afterCast(ev) {
    // 늦게 뜨는 창이 다음 판·다음 차례를 덮지 않도록, 그때의 판을 기억해 둔다
    var s = S;
    var run = function (fn) { setTimeout(function () { if (S === s) fn(); }, 240); };
    if (ev.next === 'roundEnd') { run(openRoundEnd); return; }
    if (ev.next === 'turnEnd') { run(advance); return; }
    if (ev.next === 'continue') {
      setTimeout(function () { if (S === s && !busy) openContinue(); }, 220);
    }
  }

  var aiRunning = false;
  async function aiTurn() {
    if (aiRunning) return;
    aiRunning = true;
    try { await runAi(); } catch (err) { recover(err); }
    finally { aiRunning = false; }
  }

  async function runAi() {
    if (!S || S.mode !== 'ai') return;
    busy = true;
    var guard = 0;
    while (S && S.phase === 'cast' && S.turn === 1 && guard++ < 40) {
      await sleep(480);
      var plan = Abraca.aiPlan(S);
      var n = plan ? plan.n : 1;
      var sp = Abraca.spellOf(n);
      showStage(stageThink());
      await sleep(380);
      showStage(stageCast(1, sp));
      await sleep(400);

      var ev = Abraca.cast(S, n);
      lastLine = lineFor(ev);
      if (ev.roll !== null) {
        var k;
        sfx('die');
        tableDie = null; tableRoll = true; paint();
        for (k = 0; k < 3; k++) { showStage(stageRolling()); await sleep(120); }
        tableRoll = false; tableDie = ev.roll; paint();
        showStage(stageRoll(ev.roll));
        await sleep(360);
      }
      lastSlot = ev.stone || null;
      paint();
      showStage(stageResult(ev));
      react(ev);
      await sleep(ev.roll !== null ? 700 : 620);
      await sleep(1200);
      hideStage();
      lastSlot = null;
      paint();

      if (ev.next === 'roundEnd') { busy = false; openRoundEnd(); return; }
      if (ev.next === 'turnEnd') break;
      if (!Abraca.aiWantsContinue(S)) {
        Abraca.stopTurn(S);
        lastLine = S.names[1] + ': 여기서 멈추고 돌을 채웠어요';
        paint();
        break;
      }
    }
    busy = false;
    advance();
  }

  function advance() {
    if (!S) return;
    if (S.mode === 'remote') { paint(); return; }
    if (S.phase === 'gameEnd') { paint(); return; }
    if (S.phase === 'roundEnd') { openRoundEnd(); return; }
    if (S.phase !== 'handoff') { paint(); return; }
    if (S.mode === 'ai') {
      Abraca.beginTurn(S);
      paint();
      if (S.turn === 1) { aiTurn(); }
      return;
    }
    sfx('turn');       // 폰을 건네는 순간의 짧은 바람과 두 음
    paint();
    showVeil();
  }

  function startGame() {
    unlockAudio();
    if (opts.mode === 'remote') {
      stopPoll();
      R = null;
      S = null;
      rQueue = [];
      rseq = 0;
      rAnimSeq = 0;
      rRoundShown = -1;
      remoteJoin();
      return;
    }
    var names = opts.mode === 'ai'
      ? [opts.names[0] || '나', '피클']
      : [opts.names[0] || '아빠', opts.names[1] || '승민'];
    S = Abraca.createGame({ names: names, easy: opts.easy, mode: opts.mode });
    sel = null;
    busy = false;
    lastSlot = null;
    lastLine = '';
    roundSfxRound = -1;
    roundFlipRound = -1;
    roundIntroRound = -1;
    flipMine = false;
    peekFace = null;
    tableDie = null;
    tableRoll = false;
    unlockAudio();
    syncBgm();
    hideVeil();
    hideSheet();
    hideStage();
    if (window.AbracaVfx) window.AbracaVfx.clear();
    if (window.Abraca3D) { try { window.Abraca3D.clear(); window.Abraca3D.resetView(); } catch (e) {} }
    paint();
    sfx('start');
    if (S.mode === 'ai') {
      Abraca.beginTurn(S);
      lastLine = '내 돌 5개는 안 보여요. 상대 돌을 세어 추리해요!';
      paint();
    } else {
      showVeil();
    }
  }

  function nextRoundFlow() {
    hideSheet();
    if (S && S.mode === 'remote') { remoteNextRound(); return; }
    var res = Abraca.nextRound(S);
    if (!res) return;
    paint();
    if (res.kind === 'gameEnd') { endSfx(); return; }
    sel = null;
    lastLine = res.round + '판 시작!';
    advance();
  }

  function stopNow() {
    hideSheet();
    if (!S) return;
    if (S.mode === 'remote') { remoteEndTurn(); return; }
    var ev = Abraca.stopTurn(S);
    lastLine = S.names[ev.player] + ': 멈추고 돌을 채웠어요';
    paint();
    advance();
  }

  /* ---------- 입력 ---------- */

  function pick(n) {
    if (!S || S.phase !== 'cast' || busy) return;
    if (S.turn !== viewer()) return;
    if (!S.easy && S.lastCast !== null && n < S.lastCast) { sfx('bad'); return; }
    sel = (sel === n) ? null : n;
    sfx(sel ? 'stone' : 'click');
    paint();
  }

  function handle(act, data) {
    data = data || {};
    switch (act) {
      case 'mode':
        opts.mode = data.mode === 'ai' ? 'ai' : (data.mode === 'remote' ? 'remote' : '2p');
        savePref('mode', opts.mode);
        if (opts.mode !== 'remote') stopPoll();
        rNotice = '';
        paint();
        break;
      case 'easy':
        opts.easy = !opts.easy;
        savePref('easy', opts.easy ? '1' : '0');
        sfx('tap');
        paint();
        break;
      case 'hint':
        opts.hint = !opts.hint;
        savePref('hint', opts.hint ? '1' : '0');
        sfx('tap');
        paint();
        break;
      case 'view':
        opts.d3 = opts.d3 === false;
        fellBack = false;
        savePref('d3', opts.d3 ? '1' : '0');
        sfx('tap');
        paint();
        break;
      case 'sound':
        opts.sound = !opts.sound;
        savePref('sound', opts.sound ? '1' : '0');
        if (opts.sound) { unlockAudio(); sfx('click'); }
        syncBgm();
        paint();
        break;
      case 'bgm':
        opts.bgm = !opts.bgm;
        savePref('bgm', opts.bgm ? '1' : '0');
        syncBgm();
        if (opts.bgm) sfx('click');
        paint();
        break;
      case 'start':
        startGame();
        break;
      case 'rrefresh':
        if (remoteMode()) { rNotice = ''; remoteSync(); }
        break;
      case 'rules':
        openRules();
        break;
      case 'close':
        hideSheet();
        break;
      case 'begin':
        hideVeil();
        unlockAudio();
        if (S) { Abraca.beginTurn(S); paint(); }
        sfx('click');
        break;
      case 'pick':
        pick(parseInt(data.n, 10));
        break;
      case 'go':
        if (sel) { sfx('go'); castFlow(sel); }
        break;
      case 'cancel':
        sel = null;
        paint();
        break;
      case 'slot':
        openSlot(parseInt(data.n, 10));
        break;
      case 'continue':
        hideSheet();
        sfx('tap');
        paint();
        break;
      case 'stop':
        stopNow();
        break;
      case 'next':
        nextRoundFlow();
        break;
      case 'again':
        if (remoteMode()) remoteNewMatch();
        else startGame();
        break;
      case 'homeConfirm':
        openHomeConfirm();
        break;
      case 'home':
        S = null;
        R = null;
        lastLine = '';
        rNotice = '';
        rRoundShown = -1;
        rQueue = [];
        rseq = 0;
        rAnimSeq = 0;
        stopPoll();
        hideSheet(); hideVeil(); hideStage();
        syncBgm();
        paint();
        break;
      case 'skip':
        skipNow();
        break;
    }
  }

  function onClick(e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!t) {
      if (e.currentTarget === stage) skipNow();
      return;
    }
    var act = t.getAttribute('data-act');
    var data = {};
    if (t.dataset) { for (var k in t.dataset) data[k] = t.dataset[k]; }
    handle(act, data);
  }

  function onInput(e) {
    var t = e.target;
    if (!t || !t.dataset || t.dataset.name === undefined) return;
    var idx = parseInt(t.dataset.name, 10) === 1 ? 1 : 0;
    var val = String(t.value || '').slice(0, 8);
    opts.names[idx] = val;
    savePref('name' + idx, val);
  }

  function bind() {
    app.addEventListener('click', onClick);
    veil.addEventListener('click', onClick);
    sheet.addEventListener('click', onClick);
    stage.addEventListener('click', onClick);
    app.addEventListener('input', onInput);
    // 첫 손짓에 소리를 열어 둔다(아이폰은 그 순간에만 허락한다)
    if (document.addEventListener) {
      document.addEventListener('pointerdown', unlockAudio, true);
      document.addEventListener('touchstart', unlockAudio, { capture: true, passive: true });
      document.addEventListener('click', unlockAudio, true);
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) stopBgm();
        else { syncBgm(); if (remoteMode()) remoteSync(); }
      });
    }
  }

  function boot() {
    loadPrefs();
    if (opts.sound) audioFiles();
    bind();
    // 3D 탁자에서 돌을 누르면 그 숫자의 속내를 연다
    var D = three3d();
    if (D && D.onPick) {
      D.onPick(function (kind, n) {
        if (kind === 'slot') handle('slot', { n: String(n) });
      });
    }
    // GPU 컨텍스트를 잃으면(백그라운드·메모리 부족) 2.5D 판으로 내려간다
    if (D) {
      try { D.onLost = function () { fallbackTo2d(); }; } catch (e) {}
    }
    paint();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // 테스트/점검용 손잡이
  window.AbracaApp = {
    handle: handle,
    paint: paint,
    options: opts,
    slowFactor: 1,
    state: function () { return S; },
    setState: function (s) { S = s; },
    render: function () { paint(); return app.innerHTML; },
    busyState: function () { return busy; },
    audio: { files: function () { return audioFiles(); }, unlock: unlockAudio, play: playFile, bgm: function () { return bgmAudio(); }, startBgm: startBgm, stopBgm: stopBgm },
    remote: {
      state: function () { return R; }, seq: function () { return rseq; }, sync: remoteSync,
      animSeq: function () { return rAnimSeq; }, playing: function () { return rPlaying; },
      log: function () { return rLog.slice(); },
      join: remoteJoin, cast: remoteCast, endTurn: remoteEndTurn, nextRound: remoteNextRound,
      newMatch: remoteNewMatch,
      build: buildRemoteState, mode: remoteMode, queue: function () { return rQueue.slice(); },
      notice: function () { return rNotice; }, poll: startPoll, stop: stopPoll
    },
    vfxOf: function (ev) { castVfx(ev); return window.AbracaVfx ? window.AbracaVfx.stats() : null; },
    _t: { effectText: effectText, stageResult: stageResult, stageCast: stageCast, stageRoll: stageRoll, dieHTML: dieHTML, lineFor: lineFor, openContinue: openContinue, castVfx: castVfx, spellSfx: spellSfx, anchor: anchorPt, react: react, showPeek: showPeek, dieFaces: dieFaces, endSfx: endSfx, duckBgm: duckBgm, localWins: localWins },
    html: {
      start: startHTML, game: gameHTML, end: endHTML, rulesSheet: function () { openRules(); return sheet.innerHTML; },
      slotSheet: function (n) { openSlot(n); return sheet.innerHTML; },
      roundEndSheet: function () { openRoundEnd(true); return sheet.innerHTML; },
      veil: function () { showVeil(); return veil.innerHTML; }
    }
  };
})();
