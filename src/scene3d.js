/* 아브라카왓 — 진짜 3D 탁자 (Three.js / WebGL)
 *
 * CSS 로 기울인 2.5D 판이 아니라, WebGL 공간에 실제로 세운 탁자다.
 *  - 원목 탁자 + 펠트 매트 + 홈이 파인 마법진 + 촛불, 실시간 그림자
 *  - 도톰한 직육면체 마법석: 내 돌은 장식한 뒷면이, 상대 돌은 룬 숫자 앞면이
 *    이쪽을 향해 서 있고, 쓴 돌은 탁자 가운데에 앞면이 보이게 눕는다
 *  - 비밀 돌 4개(뒤집힌 돌), 더미, 눈이 새겨진 3D 주사위, 생명 수정·점수 보석
 *  - 주문 8가지가 3D 공간에서 날아가고 터진다(파티클 + 메시 + 카메라 흔들림)
 *
 * index.html 에 three.js 가 함께 들어가므로(외부 CDN 없음) 그대로 동작한다.
 * WebGL 이 없거나 three 가 없으면 조용히 꺼지고, 화면은 CSS 2.5D 판으로 돌아간다.
 */
(function (root) {
  'use strict';

  var api = root.Abraca3D = {};
  var THREE = root.THREE;

  function noop() {}
  function no() { return false; }
  if (!THREE) {
    api.available = function () { return false; };
    api.ready = function () { return false; };
    api.attach = no; api.detach = noop; api.setGame = no; api.cast = no;
    api.rollDie = noop; api.setDie = noop; api.peek = noop; api.clear = noop;
    api.shake = noop; api.resize = noop; api.tilt = noop; api.resetView = noop;
    api.screenPoint = function () { return null; };
    api.tileScreen = function () { return null; };
    api.parts = function () { return { me: 0, foe: 0, meHidden: 0, board: 0, secrets: 0, draw: 0, rails: 0, viewer: 0, error: 'three 없음' }; };
    api.hitTest = function () { return null; };
    api.stats = function () { return { ok: false, webgl: false, why: 'three 없음' }; };
    api.failed = function () { return false; };
    api.setQuality = no;
    return;
  }

  var TAU = Math.PI * 2;
  var PI = Math.PI;

  /* ---------- 숫자별 빛깔 (CSS 보석과 같은 계열) ---------- */

  var GEM = {
    1: ['#ff7b7b', '#6d1526'], 2: ['#ffa14d', '#6b2d05'], 3: ['#ffd93d', '#6d5a06'], 4: ['#6ee7a8', '#0b5334'],
    5: ['#45d4f0', '#06455a'], 6: ['#6c8cff', '#12246b'], 7: ['#b98cff', '#3a1469'], 8: ['#ff8ad8', '#6a0f47']
  };
  var GLOW = { 1: 0xff5a3d, 2: 0xff9a3d, 3: 0xffd24a, 4: 0x5cf0a4, 5: 0x4bd8ff, 6: 0x6c8cff, 7: 0xb98cff, 8: 0xff7ad0 };
  var SPELL_FX = { 1: 0xff6a2a, 2: 0x9a5cff, 3: 0x6cf0b4, 4: 0xffd27a, 5: 0x8fdcff, 6: 0xbfeaff, 7: 0xff8a2a, 8: 0xff8ad8 };

  /* ---------- 크기 ---------- */

  var TILE_W = 1.02, TILE_H = 1.34, TILE_D = 0.32;
  var ROW_X = [-2.06, -0.686, 0.686, 2.06];
  var BOARD_Z = [-1.78, -0.16];
  var FOE_Z = -3.58, MY_Z = 3.18;
  var RAIL_FOE = -4.06, RAIL_MY = 3.66;
  var HAND_X = [-2.42, -1.21, 0, 1.21, 2.42];
  var SECRET_Z = 1.42;
  var SECRET_X = [-1.62, -0.54, 0.54, 1.62];
  var DRAW_P = [-3.45, -2.15];
  var DIE_P = [3.45, -2.15];

  /* ---------- 상태 ---------- */

  var renderer = null, scene = null, camera = null, canvas = null, slotEl = null;
  var camOverlay = null;
  var world = null, dynTiles = null, dynBoard = null, dynSecrets = null, dynHands = null, dynMisc = null;
  var circleMesh = null, fxGroup = null;
  var dieGroup = null, dieMesh = null;
  var ready = false, failed = null, booted = false;
  var failedHard = false;   // 이 기기에서는 WebGL 자체를 못 연다
  var webgl = null;
  var raf = 0, running = false, frames = 0, lastT = 0;
  var viewer = 0, lastSig = '';
  var yaw = 0, pitch = 0.80, camDist = 15, pixelScale = 0;
  var camTarget = new THREE.Vector3(0, 0.15, 0.1);
  var shakeT = 0, shakePow = 0;
  var onPick = null;

  var tex = {}, mat = {}, geo = {};
  var raycaster = new THREE.Raycaster();
  var ndc = new THREE.Vector2();
  var pickables = [];

  /* ---------- 작은 도구 ---------- */

  function rnd(a, b) { return a + Math.random() * (b - a); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function now() { try { return (root.performance && root.performance.now) ? root.performance.now() : Date.now(); } catch (e) { return Date.now(); } }

  function webglSupported() {
    if (webgl !== null) return webgl;
    try {
      var c = root.document.createElement('canvas');
      webgl = !!(root.WebGLRenderingContext && c && c.getContext &&
        (c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl')));
    } catch (e) { webgl = false; }
    return webgl;
  }

  api.available = function () { return failedHard ? false : webglSupported(); };
  api.ready = function () { return ready; };

  /* ---------- 그림 재료(캔버스 텍스처) ---------- */

  function cv(w, h) {
    var c = root.document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  function mkTex(c, rep) {
    var t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding;
    try { t.anisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 1; } catch (e) { t.anisotropy = 1; }
    if (rep) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
    t.needsUpdate = true;
    return t;
  }

  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
    g.closePath();
  }

  // 원목 탁자 — 널판 결, 옹이, 기름 먹인 광택
  function woodTexture() {
    var W = 1024, H = 1024, c = cv(W, H), g = c.getContext('2d');
    var base = g.createLinearGradient(0, 0, 0, H);
    base.addColorStop(0, '#3a2317');
    base.addColorStop(0.45, '#2c1a11');
    base.addColorStop(1, '#20120b');
    g.fillStyle = base; g.fillRect(0, 0, W, H);
    // 널판
    for (var p = 0; p < 6; p++) {
      var y = (p / 6) * H;
      g.fillStyle = p % 2 ? 'rgba(255,220,170,.035)' : 'rgba(0,0,0,.10)';
      g.fillRect(0, y, W, H / 6);
      g.strokeStyle = 'rgba(0,0,0,.42)'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
      g.strokeStyle = 'rgba(255,225,180,.05)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(0, y + 3); g.lineTo(W, y + 3); g.stroke();
    }
    // 나뭇결
    for (var i = 0; i < 260; i++) {
      var yy = Math.random() * H;
      g.strokeStyle = 'rgba(' + (Math.random() < 0.5 ? '0,0,0,.16' : '255,214,160,.06') + ')';
      g.lineWidth = rnd(0.6, 2.1);
      g.beginPath();
      g.moveTo(-20, yy);
      var x = 0;
      while (x < W + 20) {
        var nx = x + rnd(60, 170);
        g.quadraticCurveTo(x + (nx - x) / 2, yy + rnd(-6, 6), nx, yy + rnd(-2, 2));
        x = nx;
      }
      g.stroke();
    }
    // 옹이
    for (var k = 0; k < 5; k++) {
      var kx = Math.random() * W, ky = Math.random() * H, kr = rnd(9, 26);
      var rg = g.createRadialGradient(kx, ky, 1, kx, ky, kr * 2.6);
      rg.addColorStop(0, 'rgba(20,10,4,.85)');
      rg.addColorStop(0.45, 'rgba(52,30,16,.55)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg;
      g.beginPath(); g.ellipse(kx, ky, kr * 2.6, kr * 1.5, rnd(0, PI), 0, TAU); g.fill();
    }
    return mkTex(c, true);
  }

  // 펠트 매트 — 짙은 보랏빛 천, 촘촘한 직조
  function feltTexture() {
    var S = 512, c = cv(S, S), g = c.getContext('2d');
    var lg = g.createRadialGradient(S / 2, S / 2, 20, S / 2, S / 2, S * 0.72);
    lg.addColorStop(0, '#1b1436');
    lg.addColorStop(0.6, '#150f2b');
    lg.addColorStop(1, '#0d0820');
    g.fillStyle = lg; g.fillRect(0, 0, S, S);
    for (var i = 0; i < 9000; i++) {
      g.fillStyle = 'rgba(' + (200 + Math.random() * 55 | 0) + ',' + (190 + Math.random() * 55 | 0) + ',255,' + rnd(0.015, 0.06).toFixed(3) + ')';
      g.fillRect(Math.random() * S, Math.random() * S, 1.4, 1.4);
    }
    g.strokeStyle = 'rgba(255,255,255,.022)'; g.lineWidth = 1;
    for (var x = 0; x < S; x += 4) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, S); g.stroke(); }
    for (var y = 0; y < S; y += 4) { g.beginPath(); g.moveTo(0, y); g.lineTo(S, y); g.stroke(); }
    return mkTex(c, true);
  }

  // 마법진 — 투명 바탕에 금빛 룬 고리
  function circleTexture() {
    var S = 1024, c = cv(S, S), g = c.getContext('2d');
    var cx = S / 2, cy = S / 2;
    function ring(r, w, a, dash) {
      g.save();
      g.strokeStyle = 'rgba(255,214,140,' + a + ')';
      g.lineWidth = w;
      if (dash) g.setLineDash(dash);
      g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.stroke();
      g.restore();
    }
    function star(r1, r2, pts, a) {
      g.save();
      g.strokeStyle = 'rgba(255,226,160,' + a + ')';
      g.lineWidth = 2.4;
      g.beginPath();
      for (var i = 0; i < pts * 2; i++) {
        var an = (i / (pts * 2)) * TAU - PI / 2;
        var r = i % 2 ? r2 : r1;
        var x = cx + Math.cos(an) * r, y = cy + Math.sin(an) * r;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.closePath(); g.stroke(); g.restore();
    }
    var glow = g.createRadialGradient(cx, cy, S * 0.05, cx, cy, S * 0.5);
    glow.addColorStop(0, 'rgba(150,110,255,.20)');
    glow.addColorStop(0.55, 'rgba(120,80,220,.10)');
    glow.addColorStop(1, 'rgba(80,40,160,0)');
    g.fillStyle = glow; g.beginPath(); g.arc(cx, cy, S * 0.5, 0, TAU); g.fill();

    ring(S * 0.468, 3, 0.55);
    ring(S * 0.436, 1.4, 0.35);
    ring(S * 0.372, 2.2, 0.45, [18, 14]);
    ring(S * 0.300, 1.2, 0.28);
    star(S * 0.362, S * 0.196, 8, 0.34);
    star(S * 0.300, S * 0.150, 3, 0.22);

    // 룬 문자 — 작은 획 조합
    for (var i = 0; i < 32; i++) {
      var an = (i / 32) * TAU;
      var r = S * 0.404;
      g.save();
      g.translate(cx + Math.cos(an) * r, cy + Math.sin(an) * r);
      g.rotate(an + PI / 2);
      g.strokeStyle = 'rgba(255,226,170,' + (0.30 + (i % 3) * 0.12) + ')';
      g.lineWidth = 2.2;
      g.beginPath();
      g.moveTo(0, -7);
      g.lineTo(0, 7);
      if (i % 4 === 0) { g.moveTo(0, -3); g.lineTo(5, 2); }
      if (i % 4 === 1) { g.moveTo(-5, -2); g.lineTo(5, -2); }
      if (i % 4 === 2) { g.moveTo(0, -7); g.lineTo(-5, 1); }
      g.stroke();
      g.restore();
    }
    return mkTex(c);
  }

  // 돌 앞면 — 룬 숫자와 보석빛
  // 숫자를 아는 돌(n=1~8)과 모르는 돌(원격 대전의 내 손 — n 이 null)을 모두 그린다.
  // 모르는 돌은 숫자 대신 '?' 만 새겨서, 어떤 경우에도 남의 손 숫자가 새어 나가지 않는다.
  function faceTexture(n) {
    var known = (n >= 1 && n <= 8);
    var key = known ? ('face' + n) : 'faceHidden';
    if (tex[key]) return tex[key];
    var W = 256, H = 336, c = cv(W, H), g = c.getContext('2d');
    var gem = known ? GEM[n] : ['#a892d8', '#2a2044'];
    g.clearRect(0, 0, W, H);
    // 돌 몸통
    var body = g.createLinearGradient(0, 0, W, H);
    body.addColorStop(0, '#3a3350');
    body.addColorStop(0.42, '#241f36');
    body.addColorStop(1, '#0e0b18');
    roundRect(g, 4, 4, W - 8, H - 8, 26);
    g.fillStyle = body; g.fill();
    // 베벨
    g.save(); roundRect(g, 4, 4, W - 8, H - 8, 26); g.clip();
    var bevel = g.createLinearGradient(0, 0, 0, H);
    bevel.addColorStop(0, 'rgba(255,255,255,.20)');
    bevel.addColorStop(0.16, 'rgba(255,255,255,.04)');
    bevel.addColorStop(0.86, 'rgba(0,0,0,.30)');
    bevel.addColorStop(1, 'rgba(0,0,0,.58)');
    g.fillStyle = bevel; g.fillRect(0, 0, W, H);
    // 결
    for (var s = 0; s < 220; s++) {
      g.fillStyle = 'rgba(255,255,255,' + rnd(0.008, 0.035).toFixed(3) + ')';
      g.fillRect(Math.random() * W, Math.random() * H, rnd(1, 5), 1);
    }
    g.restore();

    // 보석 홈
    var cx = W / 2, cy = H * 0.44, R = W * 0.35;
    var hole = g.createRadialGradient(cx, cy - R * 0.25, R * 0.1, cx, cy, R);
    hole.addColorStop(0, gem[1]);
    hole.addColorStop(0.55, '#150e22');
    hole.addColorStop(1, '#07040e');
    g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.fillStyle = hole; g.fill();
    g.lineWidth = 3; g.strokeStyle = 'rgba(255,230,180,.34)';
    g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.stroke();
    g.lineWidth = 1.2; g.strokeStyle = 'rgba(0,0,0,.7)';
    g.beginPath(); g.arc(cx, cy, R + 3, 0, TAU); g.stroke();

    // 숫자 (모르는 돌은 '?')
    var label = known ? String(n) : '?';
    g.save();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 158px Jua, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
    g.shadowColor = gem[0]; g.shadowBlur = 30;
    g.fillStyle = gem[0];
    g.fillText(label, cx, cy + 4);
    g.shadowBlur = 10;
    g.fillStyle = 'rgba(255,255,255,.92)';
    g.fillText(label, cx, cy + 4);
    g.restore();

    // 숫자만큼의 작은 다이아 (이 돌이 몇 개 있는지 한눈에)
    if (known) {
      var dw = 11, gap = 3;
      var total = n * (dw + gap) - gap;
      for (var d = 0; d < n; d++) {
        var dx = cx - total / 2 + d * (dw + gap) + dw / 2;
        var dy = H * 0.855;
        g.save(); g.translate(dx, dy); g.rotate(PI / 4);
        g.fillStyle = gem[0]; g.globalAlpha = 0.9;
        g.fillRect(-dw / 2, -dw / 2, dw, dw);
        g.globalAlpha = 1;
        g.restore();
      }
    }
    // 모서리 장식
    g.strokeStyle = 'rgba(255,226,170,.28)'; g.lineWidth = 2;
    [[16, 16, 1, 1], [W - 16, 16, -1, 1], [16, H - 16, 1, -1], [W - 16, H - 16, -1, -1]].forEach(function (q) {
      g.beginPath();
      g.moveTo(q[0] + q[2] * 22, q[1]);
      g.lineTo(q[0], q[1]);
      g.lineTo(q[0], q[1] + q[3] * 22);
      g.stroke();
    });
    tex[key] = mkTex(c);
    return tex[key];
  }

  // 돌 뒷면 — 금빛 봉인 문양 (내 돌은 이 면이 나를 향한다)
  function backTexture() {
    if (tex.back) return tex.back;
    var W = 256, H = 336, c = cv(W, H), g = c.getContext('2d');
    var body = g.createLinearGradient(0, 0, W, H);
    body.addColorStop(0, '#3a2560');
    body.addColorStop(0.4, '#221243');
    body.addColorStop(1, '#0b0619');
    roundRect(g, 4, 4, W - 8, H - 8, 26);
    g.fillStyle = body; g.fill();
    g.save(); roundRect(g, 4, 4, W - 8, H - 8, 26); g.clip();
    var bevel = g.createLinearGradient(0, 0, 0, H);
    bevel.addColorStop(0, 'rgba(255,255,255,.18)');
    bevel.addColorStop(0.2, 'rgba(255,255,255,.02)');
    bevel.addColorStop(1, 'rgba(0,0,0,.6)');
    g.fillStyle = bevel; g.fillRect(0, 0, W, H);
    for (var i = 0; i < 40; i++) {
      g.strokeStyle = 'rgba(255,255,255,.023)';
      g.lineWidth = 3;
      g.beginPath(); g.moveTo(-20, i * 9); g.lineTo(W + 20, i * 9 - 40); g.stroke();
    }
    g.restore();
    var cx = W / 2, cy = H / 2;
    var glow = g.createRadialGradient(cx, cy, 4, cx, cy, W * 0.5);
    glow.addColorStop(0, 'rgba(247,214,139,.30)');
    glow.addColorStop(1, 'rgba(247,214,139,0)');
    g.fillStyle = glow; g.beginPath(); g.arc(cx, cy, W * 0.5, 0, TAU); g.fill();
    g.strokeStyle = 'rgba(247,214,139,.62)'; g.lineWidth = 2.4;
    g.beginPath(); g.arc(cx, cy, W * 0.30, 0, TAU); g.stroke();
    g.lineWidth = 1.4; g.strokeStyle = 'rgba(247,214,139,.36)';
    g.beginPath(); g.arc(cx, cy, W * 0.22, 0, TAU); g.stroke();
    g.strokeStyle = 'rgba(255,240,200,.78)'; g.lineWidth = 2;
    g.beginPath();
    for (var k = 0; k < 8; k++) {
      var an = (k / 8) * TAU - PI / 2;
      var r1 = W * 0.29, r2 = W * 0.10;
      g.moveTo(cx + Math.cos(an) * r1, cy + Math.sin(an) * r1);
      g.lineTo(cx + Math.cos(an + PI / 8) * r2, cy + Math.sin(an + PI / 8) * r2);
    }
    g.stroke();
    g.fillStyle = 'rgba(255,246,214,.9)';
    g.beginPath(); g.arc(cx, cy, 6, 0, TAU); g.fill();
    // 모서리 문양
    g.strokeStyle = 'rgba(247,214,139,.42)'; g.lineWidth = 2;
    [[14, 14, 1, 1], [W - 14, 14, -1, 1], [14, H - 14, 1, -1], [W - 14, H - 14, -1, -1]].forEach(function (q) {
      g.beginPath();
      g.moveTo(q[0] + q[2] * 30, q[1]);
      g.lineTo(q[0], q[1]);
      g.lineTo(q[0], q[1] + q[3] * 30);
      g.stroke();
      g.beginPath();
      g.arc(q[0] + q[2] * 9, q[1] + q[3] * 9, 3.4, 0, TAU);
      g.stroke();
    });
    tex.back = mkTex(c);
    return tex.back;
  }

  // 돌 옆면·윗면 — 깎인 석재
  function sideTexture() {
    if (tex.side) return tex.side;
    var W = 128, H = 128, c = cv(W, H), g = c.getContext('2d');
    var lg = g.createLinearGradient(0, 0, 0, H);
    lg.addColorStop(0, '#4a4263');
    lg.addColorStop(0.5, '#241e38');
    lg.addColorStop(1, '#0b0814');
    g.fillStyle = lg; g.fillRect(0, 0, W, H);
    for (var i = 0; i < 400; i++) {
      g.fillStyle = 'rgba(255,255,255,' + rnd(0.01, 0.05).toFixed(3) + ')';
      g.fillRect(Math.random() * W, Math.random() * H, rnd(1, 4), 1);
    }
    tex.side = mkTex(c, true);
    return tex.side;
  }

  // 홈에 새긴 숫자 (돌이 없을 때 바닥에 보인다)
  function carveTexture(n) {
    if (tex['carve' + n]) return tex['carve' + n];
    var S = 160, c = cv(S, S), g = c.getContext('2d');
    g.clearRect(0, 0, S, S);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 108px Jua, "Apple SD Gothic Neo", sans-serif';
    g.fillStyle = 'rgba(0,0,0,.75)';
    g.fillText(String(n), S / 2, S / 2 + 6);
    g.fillStyle = 'rgba(247,214,139,.30)';
    g.fillText(String(n), S / 2, S / 2 + 3);
    g.strokeStyle = 'rgba(247,214,139,.16)'; g.lineWidth = 2;
    g.beginPath(); g.arc(S / 2, S / 2, S * 0.42, 0, TAU); g.stroke();
    tex['carve' + n] = mkTex(c);
    return tex['carve' + n];
  }

  // (개수 팻말은 화면 아래 HUD 띠가 맡는다 — 3D 무대는 돌과 연출만)

  // 주사위 눈 — 값 1·2·3 이 두 번씩
  function dieFaceTexture(v) {
    if (tex['die' + v]) return tex['die' + v];
    var S = 128, c = cv(S, S), g = c.getContext('2d');
    var lg = g.createLinearGradient(0, 0, S, S);
    lg.addColorStop(0, '#fffaea');
    lg.addColorStop(0.6, '#f2e2c0');
    lg.addColorStop(1, '#d9c092');
    roundRect(g, 3, 3, S - 6, S - 6, 20);
    g.fillStyle = lg; g.fill();
    g.strokeStyle = 'rgba(90,60,20,.28)'; g.lineWidth = 2; g.stroke();
    var pts = { 1: [[0.5, 0.5]], 2: [[0.3, 0.3], [0.7, 0.7]], 3: [[0.28, 0.28], [0.5, 0.5], [0.72, 0.72]] }[v] || [[0.5, 0.5]];
    pts.forEach(function (p) {
      var x = p[0] * S, y = p[1] * S, r = S * 0.11;
      var rg = g.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.15, x, y, r);
      rg.addColorStop(0, '#7a5aa0');
      rg.addColorStop(1, '#241038');
      g.fillStyle = rg;
      g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    });
    tex['die' + v] = mkTex(c);
    return tex['die' + v];
  }

  // 이름 패 — 탁자 위에 떠 있는 작은 팻말 (한 번 만들고 돌려 쓴다)
  function labelTexture(text, emoji, tint) {
    var key = 'label|' + text + '|' + (emoji || '') + '|' + (tint || '');
    if (tex[key]) return tex[key];
    var W = 512, H = 128, c = cv(W, H), g = c.getContext('2d');
    g.clearRect(0, 0, W, H);
    roundRect(g, 6, 18, W - 12, H - 40, 30);
    var lg = g.createLinearGradient(0, 18, 0, H - 22);
    lg.addColorStop(0, 'rgba(42,26,74,.94)');
    lg.addColorStop(1, 'rgba(14,8,32,.94)');
    g.fillStyle = lg; g.fill();
    g.strokeStyle = tint || 'rgba(247,214,139,.6)'; g.lineWidth = 3; g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 54px Jua, "Apple SD Gothic Neo", sans-serif';
    g.fillStyle = '#f7e9c6';
    g.fillText((emoji ? emoji + ' ' : '') + text, W / 2, H / 2 - 4);
    tex[key] = mkTex(c);
    return tex[key];
  }

  /* ---------- 장면 ---------- */

  function init() {
    canvas = root.document.createElement('canvas');
    canvas.className = 'scene-canvas';
    canvas.setAttribute('aria-label', '3D 마법 탁자');
    // 아이폰 미니앱 WebView 처럼 WebGL 이 까다로운 곳을 위해 가벼운 옵션부터
    // 차례로 시도한다. 모두 실패하면 3D 를 포기하고 2.5D 판으로 내려간다(오류 화면 없음).
    var tries = [
      { antialias: true, alpha: true, powerPreference: 'default', preserveDrawingBuffer: false },
      { antialias: false, alpha: true, powerPreference: 'default', preserveDrawingBuffer: false },
      { antialias: false, alpha: false, powerPreference: 'default', preserveDrawingBuffer: false, stencil: false }
    ];
    var lastErr = null;
    for (var t = 0; t < tries.length && !renderer; t++) {
      var c = root.document.createElement('canvas');
      c.className = 'scene-canvas';
      c.setAttribute('aria-label', '3D 마법 탁자');
      try {
        var opt = tries[t];
        opt.canvas = c;
        renderer = new THREE.WebGLRenderer(opt);
        canvas = c;
      } catch (e) {
        lastErr = e;
        renderer = null;
      }
    }
    if (!renderer) {
      failedHard = true;
      throw new Error('WebGLRenderer 를 열 수 없어요: ' + (lastErr && lastErr.message ? lastErr.message : lastErr));
    }
    // 소프트웨어 렌더러(SwiftShader·llvmpipe)면 그림자를 끄고 해상도를 낮춘다 — 느린 기기 배려
    var softGL = false;
    try {
      var gl = renderer.getContext();
      var dbg = gl.getExtension && gl.getExtension('WEBGL_debug_renderer_info');
      var rname = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      softGL = /swiftshader|llvmpipe|software|basic render/i.test(rname);
    } catch (e) { softGL = false; }
    api._soft = softGL;
    try {
      renderer.setPixelRatio(pixelScale || Math.min(root.devicePixelRatio || 1, softGL ? 1 : 1.75));
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      renderer.shadowMap.enabled = !softGL;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.setClearAlpha(0);
    } catch (e) { /* 그림자·톤매핑이 막히는 WebView 면 그냥 기본으로 */ }

    // 컨텍스트를 읽어 버리면 3D 를 접고 2D 판으로 넘긴다
    canvas.addEventListener('webglcontextlost', function (ev) {
      try { if (ev && ev.preventDefault) ev.preventDefault(); } catch (e) {}
      failedHard = true;
      ready = false;
      stop();
      if (api.onLost) { try { api.onLost(); } catch (e) {} }
    }, false);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(38, 1, 0.5, 120);
    world = new THREE.Group();
    scene.add(world);
    scene.add(camera);

    // 화면을 덮는 색막 — 메테오 섬광·블리자드 한기(카메라에 붙어 있다)
    camOverlay = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.2), new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0, depthTest: false, depthWrite: false
    }));
    camOverlay.position.set(0, 0, -1);
    camOverlay.frustumCulled = false;
    camOverlay.renderOrder = 999;
    camOverlay.visible = false;
    camera.add(camOverlay);

    buildLights();
    buildTable();

    dynHands = new THREE.Group(); world.add(dynHands);
    dynBoard = new THREE.Group(); world.add(dynBoard);
    dynSecrets = new THREE.Group(); world.add(dynSecrets);
    dynMisc = new THREE.Group(); world.add(dynMisc);
    dynTiles = new THREE.Group(); world.add(dynTiles);
    fxGroup = new THREE.Group(); world.add(fxGroup);

    buildDie();
    buildParticles();
    ready = true;
    booted = true;
  }

  function buildLights() {
    api._amb = new THREE.AmbientLight(0x6a5c96, 0.55);
    api._hemi = new THREE.HemisphereLight(0x9a86ff, 0x140a24, 0.5);
    scene.add(api._amb);
    scene.add(api._hemi);

    var key = new THREE.SpotLight(0xffe0b4, 1.5, 46, PI * 0.40, 0.5, 1.1);
    key.position.set(1.2, 13.5, 4.4);
    key.target.position.set(0, 0, 0.2);
    key.castShadow = true;
    key.shadow.mapSize.set(768, 768);
    key.shadow.camera.near = 4;
    key.shadow.camera.far = 34;
    key.shadow.camera.fov = 46;
    key.shadow.bias = -0.0016;
    key.shadow.radius = 3;
    scene.add(key); scene.add(key.target);
    api._key = key;

    var fill = new THREE.PointLight(0x7a4bff, 1.25, 30, 2);
    fill.position.set(-6.4, 4.0, -3.4); scene.add(fill);
    api._fill = fill;
    var rim = new THREE.PointLight(0x36d8ff, 0.95, 30, 2);
    rim.position.set(6.2, 3.2, 3.6); scene.add(rim);
    api._rim = rim;
    var warm = new THREE.PointLight(0xffb060, 0.75, 22, 2);
    warm.position.set(-3.4, 2.4, 5.2); scene.add(warm);
  }

  function buildTable() {
    // 탁자 상판 (화면 밖까지 이어진다)
    var wood = woodTexture();
    wood.repeat.set(2.4, 2.4);
    var topMat = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.72, metalness: 0.05, color: 0xb9a08c });
    var top = new THREE.Mesh(new THREE.BoxGeometry(30, 0.8, 24), topMat);
    top.position.y = -0.42;
    top.receiveShadow = true;
    world.add(top);

    // 테두리
    var trimMat = new THREE.MeshStandardMaterial({ color: 0x2a1a12, roughness: 0.55, metalness: 0.18 });
    var trim = new THREE.Mesh(new THREE.BoxGeometry(30.5, 0.42, 24.5), trimMat);
    trim.position.y = -0.62;
    world.add(trim);

    // 펠트 매트
    var felt = feltTexture();
    felt.repeat.set(1.2, 1.2);
    var feltMat = new THREE.MeshStandardMaterial({ map: felt, roughness: 0.98, metalness: 0.0, color: 0xcfc4ff });
    var matMesh = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.12, 10.6), feltMat);
    matMesh.position.set(0, 0.02, 0.05);
    matMesh.receiveShadow = true;
    world.add(matMesh);

    // 매트 테두리 가죽끈
    var edgeMat = new THREE.MeshStandardMaterial({ color: 0x241a3a, roughness: 0.75, metalness: 0.1 });
    var edge = new THREE.Mesh(new THREE.BoxGeometry(9.0, 0.1, 10.8), edgeMat);
    edge.position.set(0, -0.02, 0.05);
    world.add(edge);

    // 마법진
    var ct = circleTexture();
    var circleMat = new THREE.MeshBasicMaterial({
      map: ct, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.9, side: THREE.DoubleSide
    });
    circleMesh = new THREE.Mesh(new THREE.PlaneGeometry(7.1, 7.1), circleMat);
    circleMesh.rotation.x = -PI / 2;
    circleMesh.position.set(0, 0.095, 0.0);
    world.add(circleMesh);

    // 촛불 네 자리 (빛은 두 개만)
    var waxMat = new THREE.MeshStandardMaterial({ color: 0xf1e2c4, roughness: 0.7 });
    var flameMat = new THREE.MeshBasicMaterial({ color: 0xffc36a, transparent: true, opacity: 0.95 });
    var spots = [[-4.6, -4.4], [4.6, -4.4], [-4.6, 4.4], [4.6, 4.4]];
    spots.forEach(function (p, i) {
      var h = rnd(0.55, 0.95);
      var candle = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, h, 14), waxMat);
      candle.position.set(p[0], h / 2, p[1]);
      candle.castShadow = true;
      world.add(candle);
      var flame = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.34, 10), flameMat);
      flame.position.set(p[0], h + 0.18, p[1]);
      world.add(flame);
      api['_flame' + i] = flame;
      if (i < 2) {
        var pl = new THREE.PointLight(0xffa040, 0.7, 9, 2);
        pl.position.set(p[0], h + 0.4, p[1]);
        world.add(pl);
      }
    });

    // 탁자 위 먼지·별가루
    var dustGeo = new THREE.BufferGeometry();
    var dn = 220, arr = new Float32Array(dn * 3);
    for (var i = 0; i < dn; i++) {
      arr[i * 3] = rnd(-7, 7); arr[i * 3 + 1] = rnd(0.2, 5.5); arr[i * 3 + 2] = rnd(-7, 7);
    }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    var dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
      color: 0xc9b6ff, size: 0.055, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    world.add(dust);
    api._dust = dust;
  }

  /* ---------- 돌 ---------- */

  function getGeo(name) {
    if (geo[name]) return geo[name];
    if (name === 'tile') geo.tile = new THREE.BoxGeometry(TILE_W, TILE_H, TILE_D);
    if (name === 'plane') geo.plane = new THREE.PlaneGeometry(TILE_W * 0.985, TILE_H * 0.985);
    if (name === 'carve') geo.carve = new THREE.PlaneGeometry(1.16, 1.16);
    if (name === 'pad') geo.pad = new THREE.PlaneGeometry(1.28, 1.28);
    if (name === 'dot') geo.dot = new THREE.SphereGeometry(0.035, 6, 5);
    if (name === 'hp') geo.hp = new THREE.OctahedronGeometry(0.13, 0);
    if (name === 'vp') geo.vp = new THREE.DodecahedronGeometry(1, 0);
    if (name === 'glow') geo.glow = new THREE.SphereGeometry(1, 10, 8);
    if (name === 'rail1') geo.rail1 = new THREE.BoxGeometry(5.9, 0.16, 0.28);
    if (name === 'rail2') geo.rail2 = new THREE.BoxGeometry(5.9, 0.1, 0.12);
    return geo[name];
  }

  function frontMaterial(n) {
    var k = 'f' + ((n >= 1 && n <= 8) ? n : 'hidden');
    if (mat[k]) return mat[k];
    var t = faceTexture(n);
    mat[k] = new THREE.MeshStandardMaterial({
      map: t, emissiveMap: t, emissive: new THREE.Color(GLOW[n]), emissiveIntensity: 0.30,
      roughness: 0.55, metalness: 0.16
    });
    return mat[k];
  }

  function backMaterial() {
    if (mat.back) return mat.back;
    var t = backTexture();
    mat.back = new THREE.MeshStandardMaterial({
      map: t, emissiveMap: t, emissive: new THREE.Color(0x8a6bd0), emissiveIntensity: 0.34,
      roughness: 0.5, metalness: 0.3
    });
    return mat.back;
  }

  function sideMaterial() {
    if (mat.side) return mat.side;
    mat.side = new THREE.MeshStandardMaterial({ map: sideTexture(), roughness: 0.78, metalness: 0.12, color: 0xcdc4e8 });
    return mat.side;
  }

  // 앞면(front)·뒷면(back)·옆면이 있는 도톰한 마법석
  function makeTile(n) {
    if (!(n >= 1 && n <= 8)) n = 0;   // 모르는 숫자 → '?' 면
    var g = new THREE.Group();
    var body = new THREE.Mesh(getGeo('tile'), sideMaterial());
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);
    var f = new THREE.Mesh(getGeo('plane'), frontMaterial(n));
    f.position.z = TILE_D / 2 + 0.004;
    g.add(f);
    var b = new THREE.Mesh(getGeo('plane'), backMaterial());
    b.position.z = -TILE_D / 2 - 0.004;
    b.rotation.y = PI;
    g.add(b);
    g.userData = { n: n, body: body, front: f, back: b };
    return g;
  }

  // 세워 둔 돌: rot(π) 이면 뒷면이 이쪽을 향한다
  function standTile(n, x, z, faceMe, tilt, lean) {
    var t = makeTile(n);
    t.position.set(x, TILE_H / 2 + 0.06, z);
    t.rotation.y = faceMe ? PI : 0;
    t.rotation.x = (lean || 0);
    if (tilt) t.rotation.z = tilt;
    return t;
  }

  // 탁자에 눕힌 돌 (앞면이 위로)
  function layTile(n, x, z, y, rot) {
    var t = makeTile(n);
    t.rotation.x = -PI / 2 + 0.16;   // 살짝 이쪽으로 기울여 숫자가 잘 보이게
    t.rotation.z = rot || 0;
    t.position.set(x, (y || 0.2) + TILE_H * 0, z);
    return t;
  }

  function clearGroup(g) {
    if (!g) return;
    while (g.children.length) {
      g.remove(g.children[0]);
    }
  }

  /* ---------- 장면 갱신 ---------- */

  var stateRef = null;

  // 화면에 실제로 세워진 것들 — 검사·점검용 숫자
  var parts = { me: 0, foe: 0, meHidden: 0, board: 0, secrets: 0, draw: 0, rails: 0 };

  function boardCounts(S) {
    var out = [];
    for (var n = 1; n <= 8; n++) out.push((S.board[n] || []).length);
    return out;
  }

  // 손에 든 돌의 숫자까지 서명에 넣는다 — 같은 개수라도 숫자가 바뀌면 다시 세운다
  function handSig(h) {
    var out = [];
    for (var i = 0; i < (h || []).length; i++) {
      var v = h[i] ? h[i].n : null;
      out.push(v === null || v === undefined ? '?' : v);
    }
    return out.join('.') || '';
  }

  function signature(S, o) {
    return [viewer, S.round, S.turn, S.phase, (S.hp || []).join(','), (S.vp || []).join(','),
      handSig(S.hand[0]), handSig(S.hand[1]), (S.draw || []).length,
      boardCounts(S).join(','), (S.secrets || []).map(function (x) { return x.owner === null ? 'n' : x.owner; }).join(''),
      o.hl === undefined || o.hl === null ? '-' : o.hl, o.peek === undefined || o.peek === null ? '-' : o.peek,
      o.flip ? 'F' : '', o.die === undefined || o.die === null ? '-' : o.die, o.rolling ? 'R' : ''].join('|');
  }

  function rebuild(S, o) {
    stateRef = S;
    clearGroup(dynHands); clearGroup(dynBoard); clearGroup(dynSecrets); clearGroup(dynMisc); clearGroup(dynTiles);
    pickables = [];

    var me = S.hand[viewer] || [];
    var foe = S.hand[1 - viewer] || [];
    var i;
    parts = { me: 0, foe: 0, meHidden: 0, board: 0, secrets: 0, draw: 0, rails: 0 };

    // ---- 상대 손 (숫자 앞면이 이쪽을 향해 선다)
    for (i = 0; i < 5; i++) {
      if (i < foe.length) {
        var ft = standTile(foe[i].n, HAND_X[i], FOE_Z, false, rnd(-0.02, 0.02), -0.05);
        dynHands.add(ft);
        parts.foe++;
      }
    }
    // ---- 내 손 (장식한 뒷면이 나를 향한다) — 숫자를 모르는 돌(원격)은 '?' 면
    for (i = 0; i < 5; i++) {
      if (i < me.length) {
        var myN = (me[i] && me[i].n >= 1 && me[i].n <= 8) ? me[i].n : 0;
        var mt = standTile(myN, HAND_X[i], MY_Z, true, rnd(-0.02, 0.02), 0.05);
        dynHands.add(mt);
        parts.me++;
        if (!myN) parts.meHidden++;
        if (o.flip && myN) startFlip(mt, i);   // 숫자를 모르는 내 돌은 절대 뒤집지 않는다
      }
    }

    // ---- 받침대 (나무 레일)
    var railMat = mat.rail || (mat.rail = new THREE.MeshStandardMaterial({ color: 0x241409, roughness: 0.88, metalness: 0.05 }));
    [RAIL_FOE, RAIL_MY].forEach(function (z) {
      var rail = new THREE.Mesh(getGeo('rail1'), railMat);
      rail.position.set(0, 0.16, z);
      rail.castShadow = true; rail.receiveShadow = true;
      dynMisc.add(rail);
      parts.rails++;
      var rail2 = new THREE.Mesh(getGeo('rail2'), railMat);
      rail2.position.set(0, 0.05, z + (z < 0 ? -0.22 : 0.22));
      dynMisc.add(rail2);
    });

    // ---- 마법진 8칸: 홈 + 쌓인 돌
    for (var n = 1; n <= 8; n++) {
      var col = (n - 1) % 4, row = (n - 1) < 4 ? 0 : 1;
      var x = ROW_X[col], z = BOARD_Z[row];
      // 홈에 새긴 숫자
      var carveMat = mat['carve' + n] || (mat['carve' + n] = new THREE.MeshBasicMaterial({
        map: carveTexture(n), transparent: true, depthWrite: false, opacity: 0.85
      }));
      var carve = new THREE.Mesh(getGeo('carve'), carveMat);
      carve.rotation.x = -PI / 2;
      carve.position.set(x, 0.1, z);
      dynBoard.add(carve);

      var cnt = (S.board[n] || []).length;
      var show = Math.min(cnt, 5);
      for (var k = 0; k < show; k++) {
        var top = k === show - 1;
        var t = layTile(n, x + (top ? 0 : rnd(-0.06, 0.06)), z + (top ? 0 : rnd(-0.06, 0.06)), 0.22 + k * 0.095, top ? 0 : rnd(-0.14, 0.14));
        dynBoard.add(t);
        parts.board++;
        if (top) {
          t.userData.slot = n;
          t.userData.baseY = t.position.y;
          if (o.hl === n) t.userData.hot = true;
          pickables.push(t);
        }
      }
      // 홈 판(클릭 영역) — 돌이 없어도 눌러서 자세히 볼 수 있다
      var pad = new THREE.Mesh(getGeo('pad'), mat.pad || (mat.pad = new THREE.MeshBasicMaterial({ visible: false })));
      pad.rotation.x = -PI / 2;
      pad.position.set(x, 0.12, z);
      pad.userData.slot = n;
      dynBoard.add(pad);
      pickables.push(pad);

      // 개수 표시 — 홈 오른쪽 아래 작은 금빛 점
      if (cnt > 0) {
        var dotMat = mat.dot || (mat.dot = new THREE.MeshBasicMaterial({ color: 0xf7d68b }));
        for (var d = 0; d < Math.min(cnt, 8); d++) {
          var dot = new THREE.Mesh(getGeo('dot'), dotMat);
          dot.position.set(x + 0.44 - (d % 4) * 0.075, 0.16, z + 0.5 - Math.floor(d / 4) * 0.07);
          dynBoard.add(dot);
        }
      }
    }

    // ---- 비밀 돌 4개 (뒤집어 놓은 돌)
    var total = (S.secrets && S.secrets.length) || 4;
    var left = 0;
    for (i = 0; i < total; i++) if (S.secrets[i] && S.secrets[i].owner === null) left++;
    for (i = 0; i < total; i++) {
      var sec = S.secrets && S.secrets[i];
      var taken = !sec || sec.owner !== null;
      var face = (o.peek !== undefined && o.peek !== null && i === 0) ? o.peek : null;
      if (face !== null && face !== undefined) {
        var up = makeTile(face);
        up.rotation.x = -PI / 2 + 0.16;
        up.position.set(SECRET_X[i], 0.28, SECRET_Z);
        up.scale.setScalar(0.92);
        dynSecrets.add(up);
        parts.secrets++;
        var g2 = new THREE.Mesh(getGeo('glow'), mat.secGlow || (mat.secGlow = new THREE.MeshBasicMaterial({
          color: 0xffd27a, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false
        })));
        g2.position.set(SECRET_X[i], 0.4, SECRET_Z);
        g2.scale.setScalar(0.6);
        dynSecrets.add(g2);
      } else if (!taken) {
        var down = makeTile(1);
        down.rotation.x = PI / 2 - 0.16;   // 앞면이 탁자 쪽으로
        down.position.set(SECRET_X[i], 0.3, SECRET_Z);
        down.scale.setScalar(0.92);
        dynSecrets.add(down);
        parts.secrets++;
        down.userData.secret = i;
        pickables.push(down);
      }
    }

    // ---- 더미 (뒤집힌 돌 무더기 — 뒷면이 위로)
    var drawN = Math.min((S.draw || []).length, 9);
    parts.draw = drawN;
    for (i = 0; i < drawN; i++) {
      var d2 = makeTile(1);
      d2.rotation.x = PI / 2;
      d2.rotation.z = rnd(-0.08, 0.08);
      d2.position.set(DRAW_P[0] + rnd(-0.05, 0.05), 0.2 + i * 0.075, DRAW_P[1] + rnd(-0.05, 0.05));
      d2.scale.setScalar(0.78);
      dynMisc.add(d2);
    }
    if (!drawN) {
      var emptyPad = new THREE.Mesh(getGeo('pad'), new THREE.MeshBasicMaterial({
        color: 0x2a2044, transparent: true, opacity: 0.35, depthWrite: false
      }));
      emptyPad.rotation.x = -PI / 2;
      emptyPad.position.set(DRAW_P[0], 0.11, DRAW_P[1]);
      dynMisc.add(emptyPad);
    }

    // ---- 생명 수정 · 점수 보석 (각자 받침대 앞 펠트에 나란히)
    for (var p = 0; p < 2; p++) {
      var near = p === viewer;
      var lifeZ = near ? MY_Z : FOE_Z;
      var hp = S.hp ? S.hp[p] : 6;
      var hpMatOn = mat.hpOn || (mat.hpOn = new THREE.MeshStandardMaterial({ color: 0xff6a86, emissive: 0xff2f57, emissiveIntensity: 0.9, roughness: 0.28, metalness: 0.4 }));
      var hpMatOff = mat.hpOff || (mat.hpOff = new THREE.MeshStandardMaterial({ color: 0x3a2a44, roughness: 0.8, metalness: 0.2 }));
      for (var h = 0; h < 6; h++) {
        var crystal = new THREE.Mesh(getGeo('hp'), h < hp ? hpMatOn : hpMatOff);
        crystal.position.set(-3.5, 0.22 + h * 0.23, lifeZ);
        crystal.scale.y = 1.35;
        crystal.rotation.y = rnd(0, TAU);
        dynMisc.add(crystal);
      }
      // 점수 보석
      var vp = S.vp ? S.vp[p] : 0;
      var gem = new THREE.Mesh(getGeo('vp'),
        mat.vp || (mat.vp = new THREE.MeshStandardMaterial({ color: 0xffd478, emissive: 0xffa62e, emissiveIntensity: 0.7, roughness: 0.22, metalness: 0.85 })));
      gem.position.set(3.5, 0.36, lifeZ);
      gem.scale.setScalar(0.15 + Math.min(vp, 8) * 0.012);
      dynMisc.add(gem);
      var gemGlow = new THREE.Mesh(getGeo('glow'), mat.vpGlow || (mat.vpGlow = new THREE.MeshBasicMaterial({
        color: 0xffc85a, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false
      })));
      gemGlow.position.copy(gem.position);
      gemGlow.scale.setScalar(0.4);
      dynMisc.add(gemGlow);
    }

    // ---- 이름 패 (상대 자리 위에만 — 내 이름은 아래 HUD 에 있다)
    var foeLabel = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(S.names[1 - viewer] || '상대', '🧙'), transparent: true, depthWrite: false }));
    foeLabel.position.set(0, 2.42, FOE_Z - 0.35);
    foeLabel.scale.set(2.4, 0.6, 1);
    dynMisc.add(foeLabel);

    // ---- 지금 차례 표시 (그 사람 받침대 앞이 빛난다)
    var turnNear = (S.turn === viewer);
    var turnZ = turnNear ? MY_Z : FOE_Z;
    if (!api._turnRing) {
      api._turnRing = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.34), new THREE.MeshBasicMaterial({
        color: 0x8ef0b8, transparent: true, opacity: 0.5,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
      }));
      api._turnRing.rotation.x = -PI / 2;
      world.add(api._turnRing);
    }
    api._turnRing.material.color.setHex(turnNear ? 0x8ef0b8 : 0x9a7bff);
    api._turnRing.position.set(0, 0.155, turnZ + (turnNear ? 0.42 : -0.42));

    setDie(o.die === undefined || o.die === null ? 3 : o.die, o.rolling);
  }

  var flips = [];
  function startFlip(tile, delay) {
    flips.push({ tile: tile, t0: now() + (delay || 0) * 90, dur: 1050, base: tile.rotation.y });
  }

  api.parts = function () {
    var out = {};
    for (var k in parts) out[k] = parts[k];
    out.viewer = viewer;
    out.error = failed;
    return out;
  };

  api.setGame = function (S, o) {
    if (!ready || !S) return false;
    o = o || {};
    var v = o.viewer;
    viewer = (v === 1) ? 1 : 0;
    var sig = signature(S, o);
    if (sig === lastSig) return false;
    lastSig = sig;
    try {
      rebuild(S, o);
      return true;
    } catch (e) {
      failed = String(e);
      return false;
    }
  };

  /* ---------- 주사위 ---------- */

  var DIE_FACES = [1, 2, 3, 1, 2, 3];   // +X, -X, +Y, -Y, +Z, -Z
  function buildDie() {
    dieGroup = new THREE.Group();
    dieGroup.position.set(DIE_P[0], 0.36, DIE_P[1]);
    var mats = DIE_FACES.map(function (v) {
      return new THREE.MeshStandardMaterial({ map: dieFaceTexture(v), roughness: 0.5, metalness: 0.05 });
    });
    dieMesh = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.52, 0.52), mats);
    dieMesh.castShadow = true; dieMesh.receiveShadow = true;
    dieGroup.add(dieMesh);
    var pad = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.56, 0.08, 24), new THREE.MeshStandardMaterial({ color: 0x241a3c, roughness: 0.9 }));
    pad.position.y = -0.3;
    pad.receiveShadow = true;
    dieGroup.add(pad);
    world.add(dieGroup);
    var q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.35, 0.6, 0));
    dieMesh.quaternion.copy(q);
    dieState.q = q.clone();
  }

  var dieState = { rolling: false, t0: 0, face: 3, q: null, spin: new THREE.Vector3() };

  // 값을 위로 보이게 하는 자세
  function faceQuat(v) {
    var idx = DIE_FACES.indexOf(v);
    if (idx < 0) idx = 4;
    var e;
    if (idx === 0) e = new THREE.Euler(0, 0, PI / 2);        // +X → 위
    else if (idx === 1) e = new THREE.Euler(0, 0, -PI / 2);  // -X → 위
    else if (idx === 2) e = new THREE.Euler(0, 0, 0);        // +Y
    else if (idx === 3) e = new THREE.Euler(PI, 0, 0);       // -Y
    else if (idx === 4) e = new THREE.Euler(-PI / 2, 0, 0);  // +Z
    else e = new THREE.Euler(PI / 2, 0, 0);                  // -Z
    var q = new THREE.Quaternion().setFromEuler(e);
    q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rnd(-0.4, 0.4), 0)));
    return q;
  }

  api.rollDie = function () {
    if (!ready) return;
    dieState.rolling = true;
    dieState.t0 = now();
    dieState.spin.set(rnd(6, 11), rnd(5, 9), rnd(4, 8));
  };

  function setDie(face, rolling) {
    if (!dieMesh) return;
    dieState.face = face || 3;
    if (rolling) { api.rollDie(); return; }
    dieState.rolling = false;
    dieState.target = faceQuat(dieState.face);
  }
  api.setDie = setDie;

  api.peek = function (n) {
    if (!ready || !stateRef) return;
    var S = stateRef;
    lastSig = '';
    api.setGame(S, { viewer: viewer, peek: n, die: dieState.face });
  };

  /* ---------- 파티클 ---------- */

  var P_MAX = 900;
  var pPos, pCol, pSize, pAlpha, pPoints, pSlots;
  var pvx, pvy, pvz, plife, pmax, pdrag, pgrav, ps0, ps1;

  function buildParticles() {
    pPos = new Float32Array(P_MAX * 3);
    pCol = new Float32Array(P_MAX * 3);
    pSize = new Float32Array(P_MAX);
    pAlpha = new Float32Array(P_MAX);
    pvx = new Float32Array(P_MAX); pvy = new Float32Array(P_MAX); pvz = new Float32Array(P_MAX);
    plife = new Float32Array(P_MAX); pmax = new Float32Array(P_MAX);
    pdrag = new Float32Array(P_MAX); pgrav = new Float32Array(P_MAX);
    ps0 = new Float32Array(P_MAX); ps1 = new Float32Array(P_MAX);
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
    g.setAttribute('icolor', new THREE.BufferAttribute(pCol, 3));
    g.setAttribute('psize', new THREE.BufferAttribute(pSize, 1));
    g.setAttribute('palpha', new THREE.BufferAttribute(pAlpha, 1));
    var m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uK: { value: 900 } },
      vertexShader: [
        'attribute vec3 icolor;', 'attribute float psize;', 'attribute float palpha;',
        'uniform float uK;',
        'varying vec3 vC;', 'varying float vA;',
        'void main() {',
        '  vC = icolor; vA = palpha;',
        '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
        '  gl_PointSize = psize * uK / max(0.35, -mv.z);',
        '  gl_Position = projectionMatrix * mv;',
        '}'
      ].join('\n'),
      fragmentShader: [
        'varying vec3 vC;', 'varying float vA;',
        'void main() {',
        '  vec2 d = gl_PointCoord - vec2(0.5);',
        '  float r = length(d);',
        '  if (r > 0.5) discard;',
        '  float f = smoothstep(0.5, 0.02, r);',
        '  gl_FragColor = vec4(vC, f * f * vA);',
        '}'
      ].join('\n')
    });
    pPoints = new THREE.Points(g, m);
    pPoints.frustumCulled = false;
    fxGroup.add(pPoints);
    pSlots = 0;
  }

  var cursor = 0;
  function spawnParticle(x, y, z, o) {
    var i = -1, n = P_MAX;
    for (var k = 0; k < n; k++) {
      var idx = (cursor + k) % n;
      if (plife[idx] <= 0) { i = idx; cursor = (idx + 1) % n; break; }
    }
    if (i < 0) return;
    pPos[i * 3] = x; pPos[i * 3 + 1] = y; pPos[i * 3 + 2] = z;
    pvx[i] = o.vx || 0; pvy[i] = o.vy || 0; pvz[i] = o.vz || 0;
    pmax[i] = (o.life || 800) * 1.3; plife[i] = pmax[i];
    pdrag[i] = o.drag === undefined ? 0.97 : o.drag;
    pgrav[i] = o.grav === undefined ? -2 : o.grav;
    ps0[i] = (o.s0 === undefined ? 0.09 : o.s0) * 1.5;
    ps1[i] = (o.s1 === undefined ? 0.02 : o.s1) * 1.5;
    pSize[i] = ps0[i];
    pAlpha[i] = o.a === undefined ? 1 : o.a;
    var c = o.color || 0xffffff;
    pCol[i * 3] = ((c >> 16) & 255) / 255;
    pCol[i * 3 + 1] = ((c >> 8) & 255) / 255;
    pCol[i * 3 + 2] = (c & 255) / 255;
  }

  function burst(x, y, z, o) {
    o = o || {};
    var n = o.n || 30;
    for (var i = 0; i < n; i++) {
      var a = rnd(0, TAU), e = rnd(-0.5, 1.15), sp = rnd(o.min || 0.8, o.max || 3.4);
      var ch = Math.cos(e);
      spawnParticle(x + rnd(-0.1, 0.1), y + rnd(-0.08, 0.08), z + rnd(-0.1, 0.1), {
        vx: Math.cos(a) * ch * sp, vy: Math.sin(e) * sp + (o.up || 0), vz: Math.sin(a) * ch * sp,
        life: rnd((o.life || 800) * 0.55, o.life || 800), grav: o.grav === undefined ? -3.2 : o.grav,
        drag: o.drag === undefined ? 0.955 : o.drag, s0: rnd((o.s0 || 0.14) * 0.5, o.s0 || 0.14),
        s1: 0.01, a: 1, color: colorPick(o.colors || [o.color || 0xffffff])
      });
    }
  }

  function colorPick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  function updateParticles(dt) {
    var dirty = false;
    for (var i = 0; i < P_MAX; i++) {
      if (plife[i] <= 0) continue;
      plife[i] -= dt * 1000;
      dirty = true;
      if (plife[i] <= 0) { pAlpha[i] = 0; pSize[i] = 0; continue; }
      var d = Math.pow(pdrag[i], dt * 60);
      pvx[i] *= d; pvz[i] *= d; pvy[i] = pvy[i] * d + pgrav[i] * dt;
      pPos[i * 3] += pvx[i] * dt;
      pPos[i * 3 + 1] += pvy[i] * dt;
      pPos[i * 3 + 2] += pvz[i] * dt;
      if (pPos[i * 3 + 1] < 0.12) { pPos[i * 3 + 1] = 0.12; pvy[i] *= -0.32; pvx[i] *= 0.7; pvz[i] *= 0.7; }
      var u = 1 - plife[i] / pmax[i];
      pSize[i] = ps0[i] + (ps1[i] - ps0[i]) * u;
      pAlpha[i] = (1 - u) * (1 - u * 0.35);
    }
    if (dirty) {
      var g = pPoints.geometry;
      g.attributes.position.needsUpdate = true;
      g.attributes.icolor.needsUpdate = true;
      g.attributes.psize.needsUpdate = true;
      g.attributes.palpha.needsUpdate = true;
    }
  }

  function killParticles() {
    for (var i = 0; i < P_MAX; i++) { plife[i] = 0; pAlpha[i] = 0; pSize[i] = 0; }
    if (pPoints) {
      pPoints.geometry.attributes.palpha.needsUpdate = true;
      pPoints.geometry.attributes.psize.needsUpdate = true;
    }
  }

  /* ---------- 효과 메시 ---------- */

  var fxList = [];

  // 연출 길이 — 등장 → 클라이맥스 → 여운을 넉넉히 보여 주려고 1.35배로 늘린다.
  // 모든 애니메이션이 정규화 시간(u)으로 돌아가므로 ttl 만 늘리면 전체가 함께 길어진다.
  var FX_SCALE = 1.38;

  function fxAdd(obj, ttl, update, dispose) {
    fxGroup.add(obj);
    fxList.push({ obj: obj, ttl: (ttl || 1100) * FX_SCALE, age: 0, update: update, dispose: dispose !== false });
    return obj;
  }

  function disposeObj(obj) {
    obj.traverse(function (o) {
      if (o.geometry && !geo._shared) o.geometry.dispose && o.geometry.dispose();
      // 재질은 대부분 일회용이다
      if (o.material && o.userData.ownMat !== false) {
        if (o.material.map && o.material.map.userData !== 'shared') { /* 텍스처는 캐시라 남긴다 */ }
        o.material.dispose && o.material.dispose();
      }
    });
  }

  var sharedMat = {};
  function fxMat(color, opacity, blend) {
    return new THREE.MeshBasicMaterial({
      color: color, transparent: true, opacity: opacity === undefined ? 1 : opacity,
      blending: blend === false ? THREE.NormalBlending : THREE.AdditiveBlending, depthWrite: false
    });
  }

  function ringWave(x, z, color, r0, r1, dur, y) {
    var m = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.0, 64, 1), fxMat(color, 0.85));
    m.rotation.x = -PI / 2;
    m.position.set(x, (y === undefined ? 0.14 : y), z);
    fxAdd(m, dur || 800, function (o, u) {
      var r = r0 + (r1 - r0) * (1 - Math.pow(1 - u, 2));
      o.scale.set(r, r, r);
      o.material.opacity = 0.9 * (1 - u) * (1 - u);
    });
    return m;
  }

  function lightFlash(color, intensity, dur, pos) {
    var l = new THREE.PointLight(color, intensity || 3, 22, 2);
    l.position.copy(pos || new THREE.Vector3(0, 2.2, 0));
    fxAdd(l, dur || 420, function (o, u) { o.intensity = (intensity || 3) * (1 - u) * (1 - u); }, false);
    return l;
  }

  function sphereFlash(x, y, z, color, r, dur) {
    var m = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), fxMat(color, 0.75));
    m.position.set(x, y, z);
    fxAdd(m, dur || 500, function (o, u) {
      var s = 0.15 + r * (1 - Math.pow(1 - u, 2));
      o.scale.setScalar(s);
      o.material.opacity = 0.8 * (1 - u);
    });
    return m;
  }

  function projectile(from, to, color, arc, dur, onHit) {
    var m = new THREE.Mesh(new THREE.SphereGeometry(0.34, 16, 12), fxMat(color, 1));
    var halo = new THREE.Mesh(new THREE.SphereGeometry(0.86, 14, 10), fxMat(color, 0.26));
    m.add(halo);
    var light = new THREE.PointLight(color, 7, 12, 2);
    m.add(light);
    fxAdd(m, dur || 640, function (o, u, dt) {
      var e = u;
      var x = from.x + (to.x - from.x) * e;
      var z = from.z + (to.z - from.z) * e;
      var y = from.y + (to.y - from.y) * e + Math.sin(e * PI) * (arc || 1.2);
      o.position.set(x, y, z);
      burst(x, y, z, { n: 3, colors: [color, 0xffffff], min: 0.3, max: 1.4, life: 460, s0: 0.26, grav: -1, drag: 0.9 });
      if (u > 0.98 && onHit) { onHit(); onHit = null; }
    });
    return m;
  }

  function boltStrike(x, z, color, h, seed) {
    var pts = [];
    var steps = 9;
    var sx = x + rnd(-0.5, 0.5);
    for (var i = 0; i <= steps; i++) {
      var u = i / steps;
      pts.push(new THREE.Vector3(
        sx + (x - sx) * u + (i === steps ? 0 : rnd(-0.32, 0.32)),
        (h || 7) * (1 - u) + 0.14,
        z + (i === steps ? 0 : rnd(-0.3, 0.3))
      ));
    }
    var curve = new THREE.CatmullRomCurve3(pts);
    var tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 26, 0.09, 6, false), fxMat(0xffffff, 1));
    var glow = new THREE.Mesh(new THREE.TubeGeometry(curve, 26, 0.26, 6, false), fxMat(color, 0.5));
    var g = new THREE.Group();
    g.add(tube); g.add(glow);
    fxAdd(g, 340, function (o, u) {
      o.children[0].material.opacity = (1 - u) * (0.6 + Math.random() * 0.4);
      o.children[1].material.opacity = (1 - u) * 0.6;
      o.children[0].scale.x = 1 + Math.random() * 0.4;
    });
    for (var k = 0; k < 16; k++) {
      spawnParticle(x + rnd(-0.4, 0.4), rnd(0.2, 2.5), z + rnd(-0.4, 0.4), {
        vx: rnd(-2.4, 2.4), vy: rnd(-1, 2.2), vz: rnd(-2.4, 2.4), life: rnd(260, 620),
        grav: -4, drag: 0.94, s0: rnd(0.1, 0.22), color: colorPick([color, 0xffffff])
      });
    }
    return g;
  }

  function iceShard(x, y, z, color) {
    var m = new THREE.Mesh(new THREE.OctahedronGeometry(rnd(0.16, 0.42), 0), fxMat(color, 0.9, false));
    m.position.set(x, y, z);
    fxAdd(m, rnd(700, 1300), function (o, u) {
      o.rotation.x += 0.14; o.rotation.y += 0.1;
      o.position.y += 0.004;
      o.material.opacity = 0.85 * (1 - u);
      o.scale.setScalar(1 - u * 0.4);
    });
    return m;
  }

  function heartMesh(color) {
    var s = new THREE.Shape();
    s.moveTo(0, 0);
    s.bezierCurveTo(0, -0.26, -0.5, -0.26, -0.5, 0.08);
    s.bezierCurveTo(-0.5, 0.38, -0.18, 0.52, 0, 0.66);
    s.bezierCurveTo(0.18, 0.52, 0.5, 0.38, 0.5, 0.08);
    s.bezierCurveTo(0.5, -0.26, 0, -0.26, 0, 0);
    var m = new THREE.Mesh(new THREE.ExtrudeGeometry(s, {
      depth: 0.14, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 2, curveSegments: 12
    }), fxMat(color, 0.95, false));
    m.scale.setScalar(0.62);
    m.position.y += 0.1;
    return m;
  }

  function bubbleMesh(color, r) {
    var m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), new THREE.MeshBasicMaterial({
      color: color, transparent: true, opacity: 0.32, depthWrite: false
    }));
    var ring = new THREE.Mesh(new THREE.SphereGeometry(r * 1.01, 14, 10), new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.16, wireframe: true, depthWrite: false
    }));
    m.add(ring);
    return m;
  }

  function tendril(x0, z0, x1, z1, color) {
    var h = rnd(0.8, 2.1);
    var pts = [];
    var midx = (x0 + x1) / 2 + rnd(-1.2, 1.2), midz = (z0 + z1) / 2 + rnd(-1.2, 1.2);
    var curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(x0, 0.1, z0),
      new THREE.Vector3(midx, h * 0.8, midz),
      new THREE.Vector3(x1, 0.2, z1)
    ]);
    var m = new THREE.Mesh(new THREE.TubeGeometry(curve, 22, 0.055, 6, false), fxMat(color, 0.75));
    fxAdd(m, rnd(700, 1200), function (o, u) {
      o.material.opacity = 0.8 * Math.sin(Math.min(1, u * 1.4) * PI * 0.9);
      o.scale.y = 1 - u * 0.2;
    });
    return m;
  }

  function owlMesh() {
    var g = new THREE.Group();
    var bodyMat = new THREE.MeshStandardMaterial({ color: 0x241a3e, roughness: 0.8, emissive: 0x3a1f6a, emissiveIntensity: 0.4 });
    var body = new THREE.Mesh(new THREE.SphereGeometry(0.26, 16, 12), bodyMat);
    body.scale.set(1, 1.2, 0.85);
    g.add(body);
    var head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 16, 12), bodyMat);
    head.position.y = 0.26;
    g.add(head);
    var earMat = new THREE.MeshStandardMaterial({ color: 0x34235c, roughness: 0.8 });
    [-1, 1].forEach(function (s) {
      var ear = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.16, 8), earMat);
      ear.position.set(s * 0.11, 0.42, 0);
      ear.rotation.z = s * 0.22;
      g.add(ear);
    });
    var eyeMat = new THREE.MeshBasicMaterial({ color: 0xffe7a0 });
    [-1, 1].forEach(function (s) {
      var eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), eyeMat);
      eye.position.set(s * 0.075, 0.29, 0.16);
      g.add(eye);
    });
    var beak = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.1, 6), new THREE.MeshBasicMaterial({ color: 0xffb347 }));
    beak.position.set(0, 0.23, 0.2);
    beak.rotation.x = PI / 2;
    g.add(beak);
    [-1, 1].forEach(function (s) {
      var wing = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), bodyMat);
      wing.scale.set(0.3, 1, 0.8);
      wing.position.set(s * 0.26, 0.05, 0);
      wing.name = 'wing';
      g.add(wing);
    });
    return g;
  }

  /* ---------- 화면을 덮는 색막 ---------- */

  function screenTint(color, opacity, dur, hold) {
    if (!camOverlay) return;
    var mat = camOverlay.material;
    mat.color.setHex(color);
    mat.opacity = opacity;
    camOverlay.visible = true;
    var h = hold === undefined ? 0.12 : hold;
    fxAdd(new THREE.Object3D(), dur || 500, function (o, u) {
      var k = u < h ? (u / h) : 1;
      mat.opacity = opacity * (1 - clamp((u - h) / (1 - h), 0, 1)) * k;
    }, false);
  }

  function clearTint() {
    if (camOverlay) { camOverlay.material.opacity = 0; camOverlay.visible = false; }
  }

  /* ---------- 하늘에서 떨어지는 메테오 ---------- */

  function lavaTexture() {
    if (tex.lava) return tex.lava;
    var S = 256, c = cv(S, S), g = c.getContext('2d');
    var base = g.createRadialGradient(S * 0.42, S * 0.38, 8, S / 2, S / 2, S * 0.55);
    base.addColorStop(0, '#fff6c0');
    base.addColorStop(0.35, '#ffb040');
    base.addColorStop(0.7, '#c03a08');
    base.addColorStop(1, '#3a0d02');
    g.fillStyle = base; g.fillRect(0, 0, S, S);
    // 식은 암석 덩어리
    for (var i = 0; i < 26; i++) {
      var x = Math.random() * S, y = Math.random() * S, r = rnd(6, 26);
      g.fillStyle = 'rgba(30,10,4,' + rnd(0.25, 0.7).toFixed(2) + ')';
      g.beginPath(); g.ellipse(x, y, r, r * rnd(0.6, 1.1), rnd(0, PI), 0, TAU); g.fill();
    }
    // 갈라진 틈으로 새는 용암
    for (var k = 0; k < 40; k++) {
      var a = rnd(0, TAU), len = rnd(10, 46);
      var sx = S / 2 + Math.cos(a) * rnd(0, 40), sy = S / 2 + Math.sin(a) * rnd(0, 40);
      g.strokeStyle = 'rgba(255,' + (120 + Math.random() * 90 | 0) + ',40,' + rnd(0.5, 0.95).toFixed(2) + ')';
      g.lineWidth = rnd(1, 3.4);
      g.beginPath();
      g.moveTo(sx, sy);
      g.lineTo(sx + Math.cos(a) * len, sy + Math.sin(a) * len);
      g.stroke();
    }
    tex.lava = mkTex(c);
    return tex.lava;
  }

  function scorchTexture() {
    if (tex.scorch) return tex.scorch;
    var S = 256, c = cv(S, S), g = c.getContext('2d');
    g.clearRect(0, 0, S, S);
    var cx = S / 2, cy = S / 2;
    var rg = g.createRadialGradient(cx, cy, 6, cx, cy, S * 0.48);
    rg.addColorStop(0, 'rgba(8,4,2,.95)');
    rg.addColorStop(0.35, 'rgba(28,12,6,.8)');
    rg.addColorStop(0.62, 'rgba(52,24,10,.42)');
    rg.addColorStop(0.82, 'rgba(60,30,14,.16)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg;
    g.beginPath(); g.arc(cx, cy, S * 0.48, 0, TAU); g.fill();
    // 타들어간 갈라진 결
    g.strokeStyle = 'rgba(12,6,3,.75)';
    for (var i = 0; i < 14; i++) {
      var a = (i / 14) * TAU + rnd(-0.15, 0.15);
      var r0 = S * 0.08, r1 = S * rnd(0.22, 0.46);
      g.lineWidth = rnd(1.2, 3.4);
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      var mx = cx + Math.cos(a + rnd(-0.2, 0.2)) * (r0 + r1) * 0.5;
      var my = cy + Math.sin(a + rnd(-0.2, 0.2)) * (r0 + r1) * 0.5;
      g.quadraticCurveTo(mx, my, cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      g.stroke();
    }
    tex.scorch = mkTex(c);
    return tex.scorch;
  }

  function scorchMark(x, z, size) {
    var m = new THREE.Mesh(new THREE.PlaneGeometry(size || 3.6, size || 3.6), new THREE.MeshBasicMaterial({
      map: scorchTexture(), transparent: true, opacity: 0.85, depthWrite: false
    }));
    m.rotation.x = -PI / 2 + 0.14;
    m.position.set(x, 0.135, z);
    fxAdd(m, 5200, function (o, u) {
      o.material.opacity = 0.85 * (1 - u * 0.85);
      o.scale.setScalar(1 + u * 0.25);
    });
    return m;
  }

  // 진짜 메테오: 하늘 높은 곳에서 대각선으로 내리꽂혀 탁자에 충돌한다
  function meteorStrike(me, foe, opt) {
    opt = opt || {};
    var to = opt.to || new THREE.Vector3(0, 0.55, -1.1);
    var from = new THREE.Vector3(-3.2, 3.9, -4.2);   // 화면 안에서 보이는 하늘
    var core = new THREE.Mesh(new THREE.SphereGeometry(0.52, 20, 16), new THREE.MeshBasicMaterial({ map: lavaTexture() }));
    var shell = new THREE.Mesh(new THREE.SphereGeometry(0.92, 18, 14), fxMat(0xff7a2a, 0.6));
    var halo = new THREE.Mesh(new THREE.SphereGeometry(1.9, 16, 12), fxMat(0xff3a0a, 0.16));
    var light = new THREE.PointLight(0xff8a2a, 16, 30, 2);
    core.add(shell); core.add(halo); core.add(light);
    var dur = opt.dur || 640;
    var hit = false;
    shake(0.12, 300);
    // 떨어지기 전, 하늘이 먼저 붉게 달아오른다
    lightFlash(0xff6a2a, 8, 520, new THREE.Vector3(from.x * 0.5, 3.6, from.z * 0.5));
    fxAdd(core, dur, function (o, u) {
      var e = Math.pow(u, 1.55);                  // 점점 빨라진다
      o.position.set(
        from.x + (to.x - from.x) * e,
        from.y + (to.y - from.y) * e,
        from.z + (to.z - from.z) * e
      );
      o.scale.setScalar(1 + u * 0.35);
      var p = o.position;
      for (var i = 0; i < 6; i++) {
        spawnParticle(p.x + rnd(-0.25, 0.25), p.y + rnd(-0.2, 0.4), p.z + rnd(-0.25, 0.25), {
          vx: rnd(-0.5, 0.5) + 1.2, vy: rnd(0.4, 2.2), vz: rnd(0.2, 1.4),
          life: rnd(420, 980), grav: 0.8, drag: 0.955,
          s0: rnd(0.35, 0.95), s1: 0.05,
          color: colorPick([0xffe6a8, 0xffd27a, 0xff8a2a, 0xff3a0a])
        });
      }
      if (!hit && u > 0.985) { hit = true; meteorImpact(to); }
    });
  }

  function meteorImpact(to) {
    shake(0.85, 1200);
    screenTint(0xffd8a0, 0.7, 480, 0.08);
    lightFlash(0xffb060, 30, 760, new THREE.Vector3(to.x, 2.2, to.z));
    ringWave(to.x, to.z, 0xffe6a8, 0.2, 9.5, 620, 0.4);
    ringWave(to.x, to.z, 0xffb060, 0.25, 8.0, 820, 0.25);
    ringWave(to.x, to.z, 0xff5a1a, 0.3, 6.2, 1050, 0.16);
    burst(to.x, to.y + 0.35, to.z, {
      n: 150, colors: [0xffffff, 0xffe6a8, 0xffb060, 0xff6a2a, 0xff3a0a],
      min: 2.4, max: 9.5, life: 1500, up: 2.6, grav: -3.0, s0: 0.95, s1: 0.1
    });
    // 하늘로 솟구치는 불티
    for (var i = 0; i < 60; i++) {
      spawnParticle(to.x + rnd(-1.8, 1.8), 0.5, to.z + rnd(-1.4, 1.4), {
        vx: rnd(-1.2, 1.2), vy: rnd(4.5, 10), vz: rnd(-1.2, 1.2),
        life: rnd(900, 1800), grav: -3.8, drag: 0.99,
        s0: rnd(0.18, 0.5), s1: 0.02,
        color: colorPick([0xffd27a, 0xff8a2a, 0xff4a1a])
      });
    }
    // 돌처럼 무거운 연기
    for (var k = 0; k < 12; k++) {
      var smoke = new THREE.Mesh(new THREE.SphereGeometry(rnd(0.4, 0.9), 10, 8), new THREE.MeshBasicMaterial({
        color: 0x2a2028, transparent: true, opacity: 0.4, depthWrite: false
      }));
      smoke.position.set(to.x + rnd(-1.4, 1.4), to.y + rnd(0.1, 0.8), to.z + rnd(-1.0, 1.0));
      fxAdd(smoke, rnd(1200, 2000), function (o, u) {
        o.position.y += 0.008;
        o.scale.setScalar(1 + u * 2.2);
        o.material.opacity = 0.4 * (1 - u);
      });
    }
    sphereFlash(to.x, to.y + 0.2, to.z, 0xffd9a0, 2.8, 520);
    scorchMark(to.x, to.z, 4.2);
    // 남는 불빛 잔상
    var glow = new THREE.PointLight(0xff6a1a, 6, 12, 2);
    glow.position.set(to.x, 0.8, to.z);
    fxAdd(glow, 2600, function (o, u) { o.intensity = 6 * (1 - u) * (1 - u); }, false);
  }

  /* ---------- 화면을 덮는 눈보라 ---------- */

  function snowSwarm(dur) {
    var N = 260;
    var geo = new THREE.BufferGeometry();
    var pos = new Float32Array(N * 3);
    var st = [];
    for (var i = 0; i < N; i++) {
      var s = {
        a: rnd(0, TAU), r: rnd(0.4, 6.4), y: rnd(0, 5.2),
        spin: rnd(0.7, 2.6) * (Math.random() < 0.5 ? 1 : -1),
        fall: rnd(0.7, 2.6), wob: rnd(0.1, 0.5), ph: rnd(0, TAU)
      };
      st.push(s);
      pos[i * 3] = Math.cos(s.a) * s.r;
      pos[i * 3 + 1] = s.y;
      pos[i * 3 + 2] = Math.sin(s.a) * s.r;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    var mat = new THREE.PointsMaterial({
      color: 0xe8f7ff, size: 0.115, transparent: true, opacity: 0.95,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true
    });
    var pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    fxAdd(pts, dur || 2000, function (o, u, dt) {
      var arr = o.geometry.attributes.position.array;
      for (var i = 0; i < N; i++) {
        var s = st[i];
        s.a += s.spin * dt * 1.4;
        s.y -= s.fall * dt;
        s.r += Math.sin(s.y * 1.6 + s.ph) * 0.35 * dt;
        if (s.y < 0.1) { s.y = rnd(4.2, 5.6); s.r = rnd(0.4, 6.4); }
        arr[i * 3] = Math.cos(s.a) * s.r + Math.sin(s.y * 2 + s.ph) * s.wob;
        arr[i * 3 + 1] = s.y;
        arr[i * 3 + 2] = Math.sin(s.a) * s.r;
      }
      o.geometry.attributes.position.needsUpdate = true;
      o.material.opacity = 0.95 * Math.min(1, (1 - u) * 2.2);
    });
  }

  function icePillars(zc, dur) {
    var xs = [-2.3, -1.15, 0, 1.15, 2.3];
    for (var i = 0; i < xs.length; i++) {
      (function (k, x) {
        var h = rnd(1.3, 2.8);
        var m = new THREE.Mesh(
          new THREE.CylinderGeometry(0.09, 0.32, h, 6),
          new THREE.MeshStandardMaterial({
            color: 0xbfeaff, emissive: 0x5fb8e8, emissiveIntensity: 0.55,
            roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.85, flatShading: true
          })
        );
        m.position.set(x, 0.06, zc + rnd(-0.5, 0.5));
        m.rotation.z = rnd(-0.16, 0.16);
        m.scale.setScalar(0.01);
        var delay = k * 70;
        fxAdd(m, (dur || 1500), function (o, u) {
          var t = clamp((u * (dur || 1500) - delay) / 260, 0, 1);   // 뾱 솟아오른다
          var back = clamp((u - 0.78) / 0.22, 0, 1);
          var s = (0.6 + 0.4 * Math.sin(Math.min(1, t) * PI * 0.5)) * (1 - back * 0.75);
          o.scale.set(Math.max(0.01, s), Math.max(0.01, s * (0.6 + t * 0.6)), Math.max(0.01, s));
          o.material.opacity = 0.85 * (1 - back);
        });
        // 바닥에 얼음 부스러기
        for (var q = 0; q < 6; q++) {
          spawnParticle(x + rnd(-0.3, 0.3), 0.2, m.position.z + rnd(-0.3, 0.3), {
            vx: rnd(-1.2, 1.2), vy: rnd(1.2, 3.2), vz: rnd(-1.2, 1.2),
            life: rnd(500, 1100), grav: -3, drag: 0.95, s0: rnd(0.12, 0.3),
            color: colorPick([0xffffff, 0xdff2ff, 0x9fd8ff])
          });
        }
      })(i, xs[i]);
    }
  }

  // 한기가 탁자를 감싼다 — 조명이 청백색으로 식는다
  function coldShift(dur) {
    var amb = api._amb, hemi = api._hemi, key = api._key, fill = api._fill;
    if (!amb || !key) return;
    var amb0 = amb.color.clone(), hemi0 = hemi ? hemi.color.clone() : null, key0 = key.color.clone();
    var fill0 = fill ? fill.color.clone() : null;
    var iced = new THREE.Color(0x9fd8ff);
    var cold = new THREE.Color(0x6fb0ff);
    fxAdd(new THREE.Object3D(), dur || 2000, function (o, u) {
      var rise = clamp(u / 0.14, 0, 1);
      var back = clamp((u - 0.66) / 0.34, 0, 1);
      var k = rise * (1 - back);
      amb.color.copy(amb0).lerp(iced, k * 0.8);
      if (hemi0) hemi.color.copy(hemi0).lerp(iced, k * 0.9);
      key.color.copy(key0).lerp(iced, k * 0.85);
      if (fill0 && fill) fill.color.copy(fill0).lerp(cold, k * 0.9);
    }, false);
  }

  /* ---------- 용의 숭결 ---------- */


  function seatPoint(p) {
    // 연출이 터지는 자리 — 돌에 가리지 않게 돌 위 허공
    return new THREE.Vector3(0, 1.42, (p === viewer ? MY_Z + 0.62 : FOE_Z - 0.62));
  }
  function seatFloor(p) {
    return new THREE.Vector3(0, 0.16, (p === viewer ? MY_Z : FOE_Z));
  }
  // 타격점 — 탁자 가운데와 그 사람 자리 사이의 허공(화면에서 잘 보이는 곳)
  function impactPoint(p) {
    return new THREE.Vector3(0, 1.25, (p === viewer ? 2.0 : -1.7));
  }

  function castFrom(ev) { return ev && ev.player === 1 ? 1 : 0; }

  function wingGeometry() {
    if (geo.wing) return geo.wing;
    var s = new THREE.Shape();
    s.moveTo(0, 0);
    s.quadraticCurveTo(0.45, 0.62, 1.45, 0.86);
    s.quadraticCurveTo(1.18, 0.34, 1.36, 0.02);
    s.quadraticCurveTo(0.98, -0.06, 1.06, -0.44);
    s.quadraticCurveTo(0.62, -0.34, 0.52, -0.66);
    s.quadraticCurveTo(0.26, -0.34, 0, 0);
    geo.wing = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: false, curveSegments: 10 });
    return geo.wing;
  }

  function puffGeo() {
    if (!geo.puff) geo.puff = new THREE.SphereGeometry(1, 10, 8);
    return geo.puff;
  }

  function cloudMesh(color, r, emis, opacity) {
    var g = new THREE.Group();
    var m = new THREE.MeshStandardMaterial({
      color: color, emissive: emis || color, emissiveIntensity: 0.35,
      roughness: 0.95, metalness: 0.0, flatShading: true,
      transparent: true, opacity: opacity === undefined ? 0.8 : opacity
    });
    for (var i = 0; i < 4; i++) {
      var s = new THREE.Mesh(puffGeo(), m);
      s.position.set(rnd(-r * 0.6, r * 0.6), rnd(-r * 0.18, r * 0.2), rnd(-r * 0.3, r * 0.3));
      s.scale.setScalar(r * rnd(0.5, 0.85));
      g.add(s);
    }
    return g;
  }

  function ghostMesh(color) {
    var g = new THREE.Group();
    var m = new THREE.MeshStandardMaterial({
      color: color || 0x5a3ab8, emissive: color || 0x3a1f8a, emissiveIntensity: 0.32,
      roughness: 0.75, metalness: 0.1, transparent: true, opacity: 0.8
    });
    var body = new THREE.Mesh(puffGeo(), m);
    body.scale.set(0.34, 0.4, 0.3);
    g.add(body);
    var skirt = new THREE.Mesh(new THREE.ConeGeometry(0.38, 1.0, 14, 1, true), m);
    skirt.position.y = -0.56;
    skirt.rotation.x = PI;
    g.add(skirt);
    var eyeMat = new THREE.MeshBasicMaterial({ color: 0xefe2ff });
    [-1, 1].forEach(function (s2) {
      var eye = new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 6), eyeMat);
      eye.position.set(s2 * 0.13, 0.07, 0.28);
      g.add(eye);
      var mouth = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), new THREE.MeshBasicMaterial({ color: 0x2a0f4a }));
      mouth.position.set(0, -0.12, 0.3);
      mouth.scale.set(1.4, 1, 0.6);
      g.add(mouth);
    });
    return g;
  }

  function moonMesh() {
    var m = new THREE.Mesh(
      new THREE.TorusGeometry(32, 9, 10, 26, Math.PI * 1.32),
      new THREE.MeshBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.95 })
    );
    m.scale.setScalar(0.012);
    m.rotation.z = -0.5;
    return m;
  }

  function flaskMesh() {
    var g = new THREE.Group();
    var glassMat = new THREE.MeshStandardMaterial({
      color: 0xffd9f0, transparent: true, opacity: 0.34, roughness: 0.06, metalness: 0.15
    });
    var body = new THREE.Mesh(puffGeo(), glassMat);
    body.scale.set(0.55, 0.52, 0.55);
    body.castShadow = true;
    g.add(body);
    var liquid = new THREE.Mesh(puffGeo(), new THREE.MeshBasicMaterial({ color: 0xff4aa8, transparent: true, opacity: 0.95 }));
    liquid.scale.set(0.44, 0.33, 0.44);
    liquid.position.y = -0.08;
    g.add(liquid);
    var neck = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.19, 0.34, 10), glassMat);
    neck.position.y = 0.54;
    g.add(neck);
    var cork = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.13, 10), new THREE.MeshStandardMaterial({ color: 0xb98a5a, roughness: 0.9 }));
    cork.position.y = 0.74;
    g.add(cork);
    g.userData.liquid = liquid;
    return g;
  }

  function dragonHeadMesh() {
    var g = new THREE.Group();
    var skin = new THREE.MeshStandardMaterial({
      color: 0x1a0508, roughness: 0.8, metalness: 0.25,
      emissive: 0x6a0a10, emissiveIntensity: 0.32
    });
    // 머리 — 앞뒤로 긴 타원
    var skull = new THREE.Mesh(puffGeo(), skin);
    skull.scale.set(0.42, 0.36, 0.58);
    g.add(skull);
    // 주둥이 (길게 뻗은 턱)
    var snout = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.28, 1.25, 10), skin);
    snout.rotation.x = PI / 2;
    snout.position.set(0, -0.06, 0.78);
    g.add(snout);
    var jaw = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 1.0), skin);
    jaw.position.set(0, -0.24, 0.72);
    g.add(jaw);
    // 눈두덩과 날카로운 뿔
    var brow = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.14, 0.34), skin);
    brow.position.set(0, 0.2, 0.3);
    g.add(brow);
    [-1, 1].forEach(function (s2) {
      var horn = new THREE.Mesh(new THREE.ConeGeometry(0.085, 1.0, 8), skin);
      horn.position.set(s2 * 0.24, 0.44, -0.14);
      horn.rotation.z = s2 * 0.5;
      horn.rotation.x = -0.55;
      g.add(horn);
      var eye = new THREE.Mesh(new THREE.SphereGeometry(0.072, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffe066 }));
      eye.position.set(s2 * 0.2, 0.12, 0.42);
      g.add(eye);
      var fang = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.18, 6),
        mat.tooth || (mat.tooth = new THREE.MeshBasicMaterial({ color: 0xfff0d0 })));
      fang.position.set(s2 * 0.12, -0.2, 1.16);
      fang.rotation.x = PI;
      g.add(fang);
      // 볼 뿔
      var cheek = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.34, 6), skin);
      cheek.position.set(s2 * 0.34, -0.02, 0.18);
      cheek.rotation.z = s2 * 1.3;
      g.add(cheek);
    });
    // 등줄기 가시
    for (var i = 0; i < 4; i++) {
      var spike = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.26 - i * 0.04, 6), skin);
      spike.position.set(0, 0.3 - i * 0.02, -0.1 - i * 0.16);
      spike.rotation.x = -0.35;
      g.add(spike);
    }
    return g;
  }

  /* ---------- 1. 용용이의 분노 — 용이 솟구쳐 포효하고 불을 뿜는다 ---------- */

  function fxDragon(me, foe) {
    var to = impactPoint(foe);
    var mouth = new THREE.Vector3(0, 2.55, 1.05);
    shake(0.34, 1000);
    // 용의 머리가 탁자 위로 솟아오른다 (돌 위 허공, 화면 가운데)
    var dragon = dragonHeadMesh();
    dragon.position.set(0, -1.5, 1.6);
    dragon.rotation.y = PI - 0.55;   // 상대를 향하되 얼굴이 보이게
    fxAdd(dragon, 1750, function (o, u) {
      var rise = clamp(u / 0.2, 0, 1);
      var sink = clamp((u - 0.84) / 0.16, 0, 1);
      var e = 1 - Math.pow(1 - rise, 2);
      o.position.y = -1.5 + 4.1 * e - sink * 3.0;
      o.position.z = 1.6 - e * 0.5;
      o.rotation.z = Math.sin(u * 36) * 0.05 * (1 - sink);
      o.rotation.x = -0.12 - Math.sin(u * 9) * 0.08;
      o.rotation.y = PI - 0.55 + Math.sin(u * 5) * 0.14;
      var sc = 1.15 * (1 + Math.sin(u * 13) * 0.03);
      o.scale.setScalar(sc);
    });
    // 날개 실루엣이 펼쳐진다
    var wingMat = new THREE.MeshStandardMaterial({
      color: 0x140610, roughness: 0.85, metalness: 0.15,
      emissive: 0x2a0410, emissiveIntensity: 0.3, side: THREE.DoubleSide
    });
    [-1, 1].forEach(function (s) {
      var w = new THREE.Mesh(wingGeometry(), wingMat);
      w.position.set(s * 1.25, 2.3, 1.05);
      w.rotation.y = PI - s * 0.85;
      fxAdd(w, 1750, function (o, u) {
        var rise = clamp(u / 0.22, 0, 1);
        var sink = clamp((u - 0.84) / 0.16, 0, 1);
        var flap = Math.sin(u * 22) * 0.3;
        o.position.y = 1.1 + 1.9 * rise - sink * 2.2;
        o.rotation.z = s * (0.2 + flap * 0.28);
        o.rotation.y = PI - s * (0.85 + flap * 0.2);
        o.scale.set(s * (0.5 + 0.7 * rise), 0.5 + 0.7 * rise, 1);
      });
    });
    // 입에서 뿜어지는 화염 브레스
    var n = 7;
    for (var i = 0; i < n; i++) {
      (function (k) {
        var t = (k + 1) / n;
        var cone = new THREE.Mesh(
          new THREE.ConeGeometry(0.22 + t * 0.5, 0.8 + t * 0.5, 10),
          fxMat(k < 2 ? 0xffd27a : 0xff6a1a, 0.2)
        );
        cone.position.lerpVectors(mouth, to, t);
        cone.rotation.x = PI / 2 + 0.25;
        var delay = 0.26 + k * 0.05;
        fxAdd(cone, 1750, function (o, u) {
          var local = clamp((u - delay) / 0.26, 0, 1);
          var out = clamp((u - 0.78) / 0.22, 0, 1);
          o.scale.setScalar(Math.max(0.01, 0.15 + local * 1.1));
          o.material.opacity = 0.24 * local * (1 - out);
        });
      })(i);
    }
    // 불줄기를 따라 흐르는 불티
    fxAdd(new THREE.Object3D(), 1750, function (o, u) {
      if (u < 0.28 || u > 0.86) return;
      var p = (u - 0.28) / 0.58;
      for (var i = 0; i < 6; i++) {
        var t = Math.min(1, Math.max(0, p + rnd(-0.06, 0.12)));
        var x = mouth.x + (to.x - mouth.x) * t + rnd(-0.3, 0.3);
        var y = mouth.y + (to.y + 0.15 - mouth.y) * t + rnd(-0.25, 0.45);
        var z = mouth.z + (to.z - mouth.z) * t + rnd(-0.3, 0.3);
        spawnParticle(x, y, z, {
          vx: rnd(-0.5, 0.5), vy: rnd(0.4, 1.8), vz: rnd(-2.4, -0.5),
          life: rnd(420, 950), grav: -1.4, drag: 0.95,
          s0: rnd(0.35, 0.95), s1: 0.04,
          color: colorPick([0xffe6a8, 0xffb060, 0xff6a2a, 0xff3a0a])
        });
      }
      if (p > 0.92 && !o.userData.hit) {
        o.userData.hit = true;
        burst(to.x, to.y + 0.2, to.z, {
          n: 70, colors: [0xffe6a8, 0xff8a2a, 0xff3a0a], min: 1.2, max: 5.0,
          life: 1000, up: 1.4, grav: -2.4, s0: 0.7, s1: 0.1
        });
        ringWave(to.x, to.z, 0xff7a3a, 0.3, 5.6, 800);
        lightFlash(0xff8a3a, 14, 700, new THREE.Vector3(to.x, 2.0, to.z));
        shake(0.45, 600);
      }
    }, false);
  }

  /* ---------- 2. 어둠의 방랑자 — 유령들이 안개 속에서 솟아 덮친다 ---------- */

  function fxShadow(me, foe) {
    var from = seatPoint(me), to = impactPoint(foe);
    var col = SPELL_FX[2];
    shake(0.2, 900);
    // 보랏빛 안개가 탁자를 덮는다
    for (var f = 0; f < 5; f++) {
      var fog = cloudMesh(0x2a1050, rnd(0.9, 1.5), 0x4a1f8a, 0.5);
      fog.position.set(rnd(-3, 3), 0.25, rnd(-2.4, 1.6));
      fxAdd(fog, 1600, function (o, u) {
        o.rotation.y += 0.004;
        o.position.y = 0.1 + Math.sin(u * PI) * 0.5;
        o.children.forEach(function (ch) { ch.material.opacity = 0.5 * Math.sin(Math.min(1, u * 1.6) * PI * 0.8); });
        o.scale.setScalar(0.8 + u * 0.9);
      });
    }
    // 유령 셋이 솟아올라 상대에게로 날아간다
    for (var i = 0; i < 3; i++) {
      (function (k) {
        var g = ghostMesh(colorPick([0x9a6aff, 0x7a4be0, 0xc09aff]));
        var start = new THREE.Vector3(rnd(-1.8, 1.8), -0.5, rnd(-1.4, 1.2));
        var end = new THREE.Vector3(to.x + rnd(-1.1, 1.1), to.y + rnd(-0.3, 0.5), to.z + rnd(-0.6, 0.6));
        var delay = k * 0.12;
        fxAdd(g, 1650, function (o, u) {
          var t = clamp((u - delay) / 0.5, 0, 1);
          var out = clamp((u - 0.7) / 0.3, 0, 1);
          var e = 1 - Math.pow(1 - t, 2.2);
          o.position.lerpVectors(start, end, e);
          o.position.y = start.y + (end.y - start.y) * e + Math.sin(t * PI) * 0.9;
          o.position.x += Math.sin(u * 7 + k) * 0.16;
          o.rotation.y = Math.sin(u * 4 + k) * 0.5;
          o.rotation.z = Math.sin(u * 6 + k * 2) * 0.16;
          o.scale.setScalar((0.7 + 0.5 * Math.sin(Math.min(1, t * 1.4) * PI * 0.5)) * (1 - out));
          o.visible = out < 0.99;
          o.children.forEach(function (ch) {
            if (ch.material && ch.material.transparent) ch.material.opacity = 0.85 * (1 - out);
          });
        });
      })(i);
    }
    ringWave(to.x, to.z, 0x9a5cff, 0.4, 3.6, 950);
    burst(to.x, to.y, to.z, { n: 50, colors: [0xb07aff, 0x7a3fe0, 0x2a0f4a], min: 0.5, max: 2.6, life: 1100, up: 0.5, grav: -0.8, s0: 0.5, s1: 0.1 });
    lightFlash(0x7a3fe0, 10, 900, new THREE.Vector3(to.x, 2.2, to.z));
    // 빼앗은 생명이 구슬로 나에게로 흘러온다
    var orb = new THREE.Mesh(new THREE.SphereGeometry(0.3, 18, 14), fxMat(0xc08bff, 1));
    var halo = new THREE.Mesh(new THREE.SphereGeometry(0.75, 14, 10), fxMat(0x9a5cff, 0.28));
    orb.add(halo);
    orb.add(new THREE.PointLight(0xb07aff, 7, 10, 2));
    var a = new THREE.Vector3(to.x, to.y, to.z), b = new THREE.Vector3(from.x, from.y, from.z);
    fxAdd(orb, 1000, function (o, u) {
      var e = u * u * (3 - 2 * u);
      o.position.lerpVectors(a, b, e);
      o.position.y = 1.3 + Math.sin(e * PI) * 1.2;
      burst(o.position.x, o.position.y, o.position.z, { n: 2, colors: [0xb07aff, 0xffffff], min: 0.2, max: 1.0, life: 520, s0: 0.3, grav: -0.6, drag: 0.9 });
      if (u > 0.96) burst(b.x, b.y, b.z, { n: 24, colors: [0xb07aff, 0xffffff], min: 0.5, max: 2.2, life: 600, s0: 0.35 });
    });
  }

  /* ---------- 3. 기분 좋은 바람 — 달콤한 구름·초승달·별이 내려앉는 회복 ---------- */

  function fxHeal(me) {
    var c = seatFloor(me);
    ringWave(c.x, c.z, 0x9ef0c4, 0.3, 3.2, 950);
    ringWave(c.x, c.z, 0xffe0f0, 0.2, 1.9, 700, 0.2);
    lightFlash(0x9cf0c0, 5, 1200, new THREE.Vector3(c.x, 1.8, c.z));
    // 포근한 구름이 천천히 돌며 내려앉는다
    for (var i = 0; i < 5; i++) {
      (function (k) {
        var cl = cloudMesh(colorPick([0xffd9ea, 0xd9f0ff, 0xfff0c8, 0xd7ffe8]), rnd(0.35, 0.6), 0xffc0dd, 0.72);
        var ang = (k / 5) * TAU;
        var rr = rnd(1.0, 2.2);
        cl.position.set(c.x + Math.cos(ang) * rr, rnd(1.5, 2.4), c.z + Math.sin(ang) * rr * 0.7);
        fxAdd(cl, 1700, function (o, u) {
          var a2 = ang + u * 1.5;
          o.position.x = c.x + Math.cos(a2) * rr;
          o.position.z = c.z + Math.sin(a2) * rr * 0.7;
          o.position.y = 2.5 - u * 1.0;
          o.rotation.y += 0.006;
          o.scale.setScalar(0.7 + Math.sin(u * PI) * 0.3);
          o.children.forEach(function (ch) { ch.material.opacity = 0.72 * (1 - Math.pow(u, 3)); });
        });
      })(i);
    }
    // 초승달이 떠오른다
    var moon = moonMesh();
    moon.position.set(0.2, 2.6, -0.6);
    fxAdd(moon, 1700, function (o, u) {
      o.position.y = 1.9 + u * 0.9;
      o.rotation.z = -0.5 + Math.sin(u * 4) * 0.12;
      o.material.opacity = 0.95 * Math.sin(Math.min(1, u * 1.4) * PI * 0.55);
    });
    // 별과 하트가 소용돌이처럼 떠오른다
    for (var s = 0; s < 80; s++) {
      var a = rnd(0, TAU), r = rnd(0.2, 1.9);
      spawnParticle(c.x + Math.cos(a) * r, rnd(0.2, 0.7), c.z + Math.sin(a) * r, {
        vx: Math.cos(a + PI / 2) * 0.8, vy: rnd(0.9, 2.4), vz: Math.sin(a + PI / 2) * 0.8,
        life: rnd(800, 1500), grav: -1.2, drag: 0.99, s0: rnd(0.08, 0.2),
        color: colorPick([0x9ef0c4, 0xffe9f4, 0xfff0b0, 0xffffff])
      });
    }
    for (var h = 0; h < 5; h++) {
      var heart = heartMesh(colorPick([0xff9ecf, 0xffc0dd]));
      heart.position.set(c.x + rnd(-1.3, 1.3), 0.6, c.z + rnd(-0.7, 0.7));
      fxAdd(heart, 1500, function (o, u) {
        o.position.y = 0.6 + u * 2.1;
        o.rotation.y += 0.05;
        o.material.opacity = 0.95 * (1 - u);
      });
    }
  }

  /* ---------- 4. 부엉부엉 통신 — 부엉이가 날아와 비밀의 돌을 비춘다 ---------- */

  function fxOwl(me) {
    var c = new THREE.Vector3(0, 0.16, -0.4);
    shake(0.1, 600);
    // 황금 마법진이 떠오른다
    for (var i = 0; i < 2; i++) {
      var ring = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.06, 64), fxMat(0xffd27a, 0.9));
      ring.rotation.x = -PI / 2;
      ring.position.set(c.x, 0.16 + i * 0.1, c.z);
      fxAdd(ring, 1300, (function (k) {
        return function (o, u) {
          var r = 0.6 + k * 0.5 + u * 1.8;
          o.scale.set(r, r, r);
          o.position.y = 0.2 + u * 2.6;
          o.material.opacity = 0.9 * (1 - u);
        };
      })(i));
    }
    var ring2 = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.03, 8, 64), fxMat(0xffe6a8, 0.8));
    ring2.rotation.x = -PI / 2;
    ring2.position.set(c.x, 0.35, c.z);
    fxAdd(ring2, 1300, function (o, u) {
      o.rotation.z += 0.05;
      o.position.y = 0.35 + u * 2.2;
      o.material.opacity = 0.8 * (1 - u);
    });
    // 부엉이가 비밀의 돌 위로 날아와 앉는다
    var owl = owlMesh();
    owl.scale.setScalar(1.25);
    var secretTop = new THREE.Vector3(SECRET_X[1] || 0, 0.75, SECRET_Z);
    var start = new THREE.Vector3(-5.6, 3.4, -2.6);
    fxAdd(owl, 1700, function (o, u) {
      var arrive = clamp(u / 0.45, 0, 1);
      var leave = clamp((u - 0.82) / 0.18, 0, 1);
      var e = 1 - Math.pow(1 - arrive, 3);
      o.position.lerpVectors(start, secretTop, e);
      o.position.y = 3.4 + (secretTop.y - 3.4) * e + Math.sin(u * 9) * 0.12 * (1 - arrive);
      o.position.x += leave * 4.5;
      o.position.y += leave * 1.2;
      o.rotation.y = -0.4 + Math.sin(u * 6) * 0.12;
      o.children.forEach(function (ch) {
        if (ch.name === 'wing') ch.rotation.z = Math.sin(u * 60) * 0.55 * (1 - arrive * 0.7);
      });
      o.scale.setScalar(1.25 * (1 - leave));
    });
    // 황금빛 투시 광선이 비밀의 돌로 내려온다
    var beamMat = new THREE.MeshBasicMaterial({
      color: 0xffe6a8, transparent: true, opacity: 0.0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
    });
    var beam = new THREE.Mesh(new THREE.ConeGeometry(0.85, 1.5, 18, 1, true), beamMat);
    beam.position.copy(secretTop);
    beam.position.y += 0.75;
    beam.rotation.x = PI;   // 뾰족한 끝이 아래로
    fxAdd(beam, 1500, function (o, u) {
      var on = clamp((u - 0.4) / 0.15, 0, 1) * (1 - clamp((u - 0.8) / 0.2, 0, 1));
      o.material.opacity = 0.34 * on;
      o.scale.set(1 + Math.sin(u * 20) * 0.05, 1, 1 + Math.sin(u * 20) * 0.05);
    });
    burst(secretTop.x, secretTop.y, secretTop.z, { n: 30, colors: [0xffe6a8, 0xffffff, 0xd9b8ff], min: 0.4, max: 2.0, life: 900, up: 0.8, grav: -0.5, s0: 0.3 });
    for (var k = 0; k < 90; k++) {
      var a = rnd(0, TAU), r = rnd(0.3, 3.2);
      spawnParticle(c.x + Math.cos(a) * r, rnd(0.3, 1.8), c.z + Math.sin(a) * r, {
        vx: Math.cos(a + 1.2) * 0.6, vy: rnd(0.5, 2.0), vz: Math.sin(a + 1.2) * 0.6,
        life: rnd(700, 1400), grav: 0.2, drag: 0.99, s0: rnd(0.06, 0.16),
        color: colorPick([0xffe6a8, 0xffffff, 0xffc85a, 0xd9b8ff])
      });
    }
    lightFlash(0xffd27a, 6, 1200, new THREE.Vector3(0, 2.4, 0.2));
  }

  /* ---------- 5. 번개 폭풍 — 먹구름 아래로 번개 기둥이 쏟아진다 ---------- */

  function fxBolt(me, foe) {
    var to = impactPoint(foe);
    var col = SPELL_FX[5];
    shake(0.42, 1000);
    // 소용돌이치는 먹구름
    var clouds = new THREE.Group();
    for (var i = 0; i < 6; i++) {
      var cl = cloudMesh(colorPick([0x2a2440, 0x3a2f58, 0x1e1a30]), rnd(0.9, 1.4), 0x5a4a9a, 0.72);
      var a = (i / 6) * TAU;
      cl.position.set(Math.cos(a) * 2.4, 4.2 + Math.sin(a * 2) * 0.25, Math.sin(a) * 1.8 - 1.0);
      clouds.add(cl);
    }
    fxAdd(clouds, 1600, function (o, u) {
      o.rotation.y += 0.012;
      o.position.y = Math.sin(u * PI) * 0.3;
      o.children.forEach(function (ch) {
        ch.children.forEach(function (p) { p.material.opacity = 0.72 * Math.sin(Math.min(1, u * 1.5) * PI * 0.7); });
      });
      o.scale.setScalar(0.85 + u * 0.35);
    });
    screenTint(0xc8e4ff, 0.5, 260, 0.2);
    // 번개 기둥이 연달아 내리꽂힌다
    var n = 0;
    var marks = [0.03, 0.24, 0.45, 0.65, 0.85];
    fxAdd(new THREE.Object3D(), 1600, function (o, u) {
      while (n < marks.length && u >= marks[n]) {
        n++;
        var bx = to.x + rnd(-1.8, 1.8), bz = to.z + rnd(-0.6, 0.6);
        boltStrike(bx, bz, col, rnd(6.4, 9));
        for (var q = 0; q < 2; q++) {
          var fx2 = RND_SIGN();
          boltStrike(bx + fx2 * rnd(0.4, 1.1), bz + rnd(-0.4, 0.4), col, rnd(5, 7.5));
        }
        if (n === 1) {
          lightFlash(0x8fdcff, 20, 420, new THREE.Vector3(to.x, 2.6, to.z));
          shake(0.55, 520);
        } else {
          lightFlash(0x8fdcff, 12, 260, new THREE.Vector3(to.x, 2.4, to.z));
          shake(0.3, 320);
        }
        ringWave(bx, bz, 0x8fdcff, 0.3, 4.4, 620);
        burst(bx, 0.35, bz, { n: 26, colors: [0xffffff, 0x8fdcff, 0x4aa8ff], min: 0.8, max: 3.6, life: 620, up: 1.2, s0: 0.4, s1: 0.08 });
      }
    }, false);
  }

  function RND_SIGN() { return Math.random() < 0.5 ? -1 : 1; }

  /* ---------- 6. 눈보라 폭풍 — 화면을 덮는 눈보라와 얼음 기둥 ---------- */

  function fxBlizzard(me, foe) {
    var to = impactPoint(foe);
    var col = SPELL_FX[6];
    shake(0.22, 1000);
    coldShift(2400);
    screenTint(0xbfe6ff, 0.3, 2400, 0.3);
    // 온 탁자를 감싸는 눈보라
    snowSwarm(2600);
    ringWave(to.x, to.z, 0xbfeaff, 0.4, 5.0, 1100);
    ringWave(to.x, to.z, 0xe8f7ff, 0.3, 3.2, 800, 0.2);
    lightFlash(0xbfeaff, 14, 1400, new THREE.Vector3(to.x, 2.8, to.z));
    // 상대 돌 주변으로 솟는 얼음 기둥
    icePillars(FOE_Z + 0.35, 2200);
    icePillars(0.6, 2200);
    // 얼음 결정 파편이 화면을 가로질러 휘몰아친다
    for (var i = 0; i < 40; i++) {
      iceShard(rnd(-4.2, 4.2), rnd(0.4, 3.4), rnd(-3.4, 2.4), colorPick([0xbfeaff, 0xffffff, 0x9fd8ff]));
    }
    for (var k = 0; k < 320; k++) {
      spawnParticle(rnd(-5.0, 5.0), rnd(3.0, 5.2), rnd(-4.8, 3.6), {
        vx: rnd(-2.2, 2.2), vy: rnd(-3.4, -1.0), vz: rnd(-2.2, 2.2),
        life: rnd(1000, 1900), grav: -1.0, drag: 0.995, s0: rnd(0.22, 0.46),
        color: colorPick([0xffffff, 0xcdefff, 0x9fd8ff])
      });
    }
    // 휘몰아치는 서리 안개
    for (var q = 0; q < 26; q++) {
      spawnParticle(rnd(-3.4, 3.4), rnd(0.8, 2.4), rnd(-3.0, 2.0), {
        vx: rnd(-1.4, 1.4), vy: rnd(0.1, 0.9), vz: rnd(-1.4, 1.4),
        life: rnd(1000, 1700), grav: 0.1, drag: 0.97, s0: rnd(1.0, 1.8), s1: rnd(1.6, 2.4), a: 0.4,
        color: colorPick([0xdfefff, 0xbfe6ff])
      });
    }
    for (var j = 0; j < 40; j++) {
      var a = rnd(0, TAU), r = rnd(0.6, 2.8);
      spawnParticle(to.x + Math.cos(a) * r, to.y + rnd(-0.6, 0.6), to.z + Math.sin(a) * r, {
        vx: Math.cos(a + PI / 2) * rnd(1.4, 3.0), vy: rnd(0.2, 1.4), vz: Math.sin(a + PI / 2) * rnd(1.4, 3.0),
        life: rnd(700, 1300), grav: -0.6, drag: 0.985, s0: rnd(0.2, 0.38),
        color: colorPick([0xffffff, 0xbfeaff])
      });
    }
  }

  /* ---------- 7. 불덩이 작렬 — 하늘에서 메테오가 내리꽂힌다 ---------- */

  function fxFireball(me, foe) {
    var to = impactPoint(foe);
    to.y = 0.9;
    // 손끝에서 불씨가 모이고, 곧 하늘에서 메테오가 떨어진다
    var from = seatPoint(me);
    ringWave(from.x, from.z + 0.2, 0xffa040, 0.2, 1.9, 420, 0.6);
    burst(from.x, from.y, from.z, { n: 26, colors: [0xffc46a, 0xff8a2a], min: 0.4, max: 2.2, life: 600, s0: 0.4 });
    fxAdd(new THREE.Object3D(), 1900, function (o, u) {
      if (u > 0.16 && !o.userData.go) {
        o.userData.go = true;
        meteorStrike(me, foe, { to: to, dur: 620 });
      }
    }, false);
  }

  /* ---------- 8. magic 물약 — 유리 플라스크가 보글거린다 ---------- */

  function fxPotion(me) {
    var c = seatFloor(me);
    ringWave(c.x, c.z, 0xff8ad8, 0.3, 2.6, 900);
    ringWave(c.x, c.z, 0x9ef0c4, 0.2, 1.5, 650, 0.2);
    lightFlash(0xff9ad8, 6, 1200, new THREE.Vector3(c.x, 1.6, c.z));
    // 플라스크가 나타나 둥실 떠오른다
    var flask = flaskMesh();
    flask.position.set(c.x, 0.35, c.z - 0.1);
    fxAdd(flask, 1700, function (o, u) {
      var pop = clamp(u / 0.12, 0, 1);
      var burstAt = clamp((u - 0.62) / 0.12, 0, 1);
      var e = 1 - Math.pow(1 - pop, 2);
      o.scale.setScalar(Math.max(0.01, e * (1 + burstAt * 0.35)));
      o.position.y = 0.35 + Math.min(0.9, u * 1.6) - burstAt * 0.2;
      o.rotation.y = Math.sin(u * 7) * 0.4;
      o.rotation.z = Math.sin(u * 5) * 0.12;
      o.visible = burstAt < 0.99;
      var liquid = o.userData.liquid;
      if (liquid) liquid.material.opacity = 0.85 * (1 - burstAt) * (0.7 + Math.sin(u * 40) * 0.3);
      if (burstAt > 0 && !o.userData.popped) {
        o.userData.popped = true;
        // 터지며 거품과 회복 오라
        for (var i = 0; i < 40; i++) {
          spawnParticle(o.position.x + rnd(-0.3, 0.3), o.position.y + rnd(-0.1, 0.3), o.position.z + rnd(-0.3, 0.3), {
            vx: rnd(-2.2, 2.2), vy: rnd(0.8, 3.4), vz: rnd(-2.2, 2.2),
            life: rnd(600, 1300), grav: -1.2, drag: 0.95, s0: rnd(0.2, 0.5), s1: 0.1,
            color: colorPick([0xff9ecf, 0xd8ffe8, 0xfff0b0])
          });
        }
        ringWave(c.x, c.z, 0xff8ad8, 0.3, 3.2, 800);
        burst(c.x, 1.0, c.z, { n: 30, colors: [0xff9ecf, 0xd8ffe8], min: 0.6, max: 2.6, life: 900, s0: 0.4 });
      }
    });
    // 보글보글 올라오는 거품
    for (var i = 0; i < 12; i++) {
      (function (k) {
        var b = bubbleMesh(colorPick([0xff8ad8, 0x9ef0c4, 0xd9b8ff]), rnd(0.08, 0.2));
        b.position.set(c.x + rnd(-0.9, 0.9), 0.3, c.z + rnd(-0.5, 0.5));
        var delay = k * 0.05;
        fxAdd(b, 1600, function (o, u) {
          var on = clamp((u - delay) / 0.15, 0, 1);
          o.position.y = 0.3 + u * 2.5;
          o.position.x += Math.sin(u * 9 + k) * 0.004;
          o.rotation.y += 0.06;
          o.material.opacity = 0.45 * on * (1 - u);
          o.scale.setScalar(0.6 + Math.min(1, u * 2) * 0.6);
        });
      })(i);
    }
    // 회복 오라와 하트
    for (var s = 0; s < 70; s++) {
      var a = rnd(0, TAU), r = rnd(0.2, 2.0);
      spawnParticle(c.x + Math.cos(a) * r, rnd(0.2, 0.8), c.z + Math.sin(a) * r, {
        vx: Math.cos(a + PI / 2) * 0.5, vy: rnd(0.8, 2.4), vz: Math.sin(a + PI / 2) * 0.5,
        life: rnd(800, 1500), grav: -1.1, drag: 0.99, s0: rnd(0.06, 0.16),
        color: colorPick([0xff9ecf, 0xd8ffe8, 0xfff0b0])
      });
    }
    for (var h = 0; h < 4; h++) {
      var heart = heartMesh(colorPick([0xff9ecf, 0x9ef0c4]));
      heart.position.set(c.x + rnd(-1.1, 1.1), 0.5, c.z + rnd(-0.6, 0.6));
      fxAdd(heart, 1500, function (o, u) {
        o.position.y = 0.5 + u * 2.3;
        o.rotation.y += 0.04;
        o.material.opacity = 0.95 * (1 - u);
      });
    }
  }

  function fxFail(me) {
    var c = seatFloor(me);
    shake(0.16, 520);
    for (var i = 0; i < 40; i++) {
      spawnParticle(c.x + rnd(-1.4, 1.4), rnd(0.3, 1.2), c.z + rnd(-0.8, 0.8), {
        vx: rnd(-0.9, 0.9), vy: rnd(0.2, 1.2), vz: rnd(-0.9, 0.9),
        life: rnd(600, 1200), grav: 0.25, drag: 0.96, s0: rnd(0.12, 0.3),
        s1: 0.4, color: colorPick([0x8a8496, 0x6a6478, 0xb0aab8])
      });
    }
    ringWave(c.x, c.z, 0x9a94a8, 0.2, 1.8, 620);
  }

  function fxWin() {
    var colors = [0xffe6a8, 0xffc85a, 0xff8ad8, 0x8cf7c4, 0x8fdcff];
    for (var i = 0; i < 6; i++) {
      var x = rnd(-4, 4), z = rnd(-2, 2);
      burst(x, rnd(1.0, 2.4), z, { n: 30, colors: colors, min: 1.4, max: 4.6, life: 1300, up: 1.6, grav: -2.2 });
    }
    lightFlash(0xffd27a, 5, 1400, new THREE.Vector3(0, 3, 0));
  }

  function shake(power, ms) {
    shakePow = Math.max(shakePow, power || 0.3);
    shakeT = Math.max(shakeT, (ms || 600) / 1000);
  }
  api.shake = shake;

  api.cast = function (spell, ev) {
    if (!ready) return false;
    var me = castFrom(ev), foe = 1 - me;
    try {
      switch (spell) {
        case 1: fxDragon(me, foe); break;
        case 2: fxShadow(me, foe); break;
        case 3: fxHeal(me); break;
        case 4: fxOwl(me); break;
        case 5: fxBolt(me, foe); break;
        case 6: fxBlizzard(me, foe); break;
        case 7: fxFireball(me, foe); break;
        case 8: fxPotion(me); break;
        case 'fail': fxFail(me); break;
        case 'win': fxWin(); break;
        default: burst(0, 1, 0, { n: 12, colors: [0xffe6a8], min: 0.4, max: 1.6, life: 600 }); break;
      }
      return true;
    } catch (e) {
      failed = String(e);
      return false;
    }
  };

  api.clear = function () { if (!ready) return; killParticles(); };

  /* ---------- 카메라 ---------- */

  function updateCamera() {
    var sinP = Math.sin(pitch), cosP = Math.cos(pitch);
    var x = Math.sin(yaw) * camDist * cosP;
    var y = sinP * camDist;
    var z = Math.cos(yaw) * camDist * cosP;
    camera.position.set(x + camTarget.x, y + camTarget.y, z + camTarget.z);
    if (shakeT > 0) {
      var k = shakePow * (shakeT > 0 ? Math.min(1, shakeT * 2.2) : 0);
      camera.position.x += (Math.random() - 0.5) * k;
      camera.position.y += (Math.random() - 0.5) * k * 0.7;
      camera.position.z += (Math.random() - 0.5) * k * 0.5;
    }
    camera.lookAt(camTarget);
  }

  function fitCamera() {
    if (!renderer || !slotEl) return;
    var w = Math.max(1, slotEl.clientWidth || 360);
    var h = Math.max(1, slotEl.clientHeight || 420);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    var fov = camera.fov * PI / 180;
    var vTan = Math.tan(fov / 2);
    var hTan = vTan * camera.aspect;
    var needW = 7.7, needH = 8.6;
    var dv = (needH / 2) / vTan;
    var dh = (needW / 2) / hTan;
    // 기울어져 내려다보므로 세로로 긴 화면에서는 조금 더 물러난다
    camDist = Math.max(dv, dh) * 1.06 + 1.2;
    camera.updateProjectionMatrix();
    if (pPoints) {
      var px = pixelScale || Math.min(root.devicePixelRatio || 1, api._soft ? 1 : 1.75);
      pPoints.material.uniforms.uK.value = (h * px) / (2 * vTan);
    }
    updateCamera();
  }

  api.resize = function () { if (ready) fitCamera(); };

  api.tilt = function (dx, dy) {
    yaw = clamp(yaw + dx, -0.55, 0.55);
    pitch = clamp(pitch - dy, 0.42, 1.22);
    updateCamera();
  };
  api.resetView = function () { yaw = 0; pitch = 0.80; updateCamera(); };
  api.view = function () { return { yaw: yaw, pitch: pitch, dist: camDist }; };

  api.setPixelScale = function (n) {
    pixelScale = n || 0;
    if (renderer) { renderer.setPixelRatio(pixelScale || Math.min(root.devicePixelRatio || 1, api._soft ? 1 : 1.75)); fitCamera(); }
  };

  // 그림 품질 — 'high' 면 소프트웨어 렌더러라도 그림자를 켜고 해상도를 올린다
  api.setQuality = function (q) {
    if (!renderer) return false;
    var high = String(q) === 'high' ? true : (String(q) === 'low' ? false : !api._soft);
    renderer.shadowMap.enabled = high;
    renderer.setPixelRatio(pixelScale || Math.min(root.devicePixelRatio || 1, high ? 2 : 1));
    renderer.shadowMap.needsUpdate = true;
    if (scene) {
      scene.traverse(function (o) {
        if (!o.material) return;
        var list = Array.isArray(o.material) ? o.material : [o.material];
        for (var i = 0; i < list.length; i++) if (list[i]) list[i].needsUpdate = true;
      });
    }
    fitCamera();
    return high;
  };

  /* ---------- 붙이기 · 떼기 ---------- */

  api.attach = function (el) {
    if (!el || failedHard || !webglSupported()) return false;
    try {
      if (!booted) init();
      if (!renderer) return false;
      slotEl = el;
      if (canvas.parentNode !== el) el.appendChild(canvas);
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      fitCamera();
      start();
      return true;
    } catch (e) {
      failed = String(e);
      failedHard = true;
      ready = false;
      stop();
      return false;
    }
  };

  api.detach = function () {
    stop();
    slotEl = null;
    if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
  };

  function start() {
    if (running || !renderer) return;
    running = true;
    lastT = now();
    raf = root.requestAnimationFrame(loop);
  }
  function stop() {
    running = false;
    if (raf) { root.cancelAnimationFrame && root.cancelAnimationFrame(raf); raf = 0; }
  }

  var t0 = now();
  var lastRender = 0;
  var IDLE_MS = 140;   // 판이 가만히 있을 때는 이만큼에 한 번만 그린다(발열·배터리)

  function fxBusy() {
    if (fxList.length || flips.length || shakeT > 0) return true;
    if (dieState.rolling) return true;
    for (var i = 0; i < P_MAX; i++) if (plife[i] > 0) return true;
    return false;
  }

  function loop() {
    if (!running) return;
    raf = root.requestAnimationFrame(loop);
    if (root.document && root.document.hidden) return;
    var t = now();
    var dt = clamp((t - lastT) / 1000, 0, 0.1);
    lastT = t;
    var u = t - t0;
    try {
      // 마법진이 아주 느리게 돈다
      if (circleMesh) circleMesh.rotation.z = u * 0.00006;
      if (api._dust) api._dust.rotation.y = u * 0.00002;
      for (var i = 0; i < 4; i++) {
        var f = api['_flame' + i];
        if (f) f.scale.set(0.9 + Math.sin(u * 0.009 + i) * 0.12, 1 + Math.sin(u * 0.013 + i * 2) * 0.18, 0.9);
      }
      if (api._turnRing) {
        api._turnRing.material.opacity = 0.28 + Math.sin(u * 0.003) * 0.18;
      }
      // 세워 둔 돌이 아주 살짝 숨쉬듯
      if (stateRef) {
        for (var b = 0; b < dynBoard.children.length; b++) {
          var m = dynBoard.children[b];
          if (m.userData && m.userData.hot) {
            m.position.y = m.userData.baseY + Math.sin(u * 0.006) * 0.03 + 0.06;
          }
        }
      }
      // 뒤집히는 내 돌
      for (var f2 = flips.length - 1; f2 >= 0; f2--) {
        var it = flips[f2];
        var uu = clamp((now() - it.t0) / it.dur, 0, 1);
        if (uu <= 0) continue;
        var e = 1 - Math.pow(1 - uu, 3);
        it.tile.rotation.y = it.base - TAU * e;
        it.tile.position.y = TILE_H / 2 + 0.06 + Math.sin(uu * PI) * 0.22;
        if (uu >= 1) flips.splice(f2, 1);
      }
      // 주사위
      if (dieState.rolling) {
        var du = (now() - dieState.t0) / 900;
        dieMesh.rotation.x += dieState.spin.x * dt;
        dieMesh.rotation.y += dieState.spin.y * dt;
        dieMesh.rotation.z += dieState.spin.z * dt;
        dieMesh.position.y = Math.abs(Math.sin(du * PI * 3)) * 0.35;
        if (du >= 1) {
          dieState.rolling = false;
          dieMesh.rotation.set(0, 0, 0);
          dieMesh.position.y = 0;
          dieState.target = faceQuat(dieState.face);
          dieMesh.quaternion.copy(dieState.target);
        }
      } else if (dieState.target) {
        dieMesh.quaternion.slerp(dieState.target, Math.min(1, dt * 10));
      }
      // 효과 수명
      for (var k = fxList.length - 1; k >= 0; k--) {
        var fx = fxList[k];
        fx.age += dt * 1000;
        var fu = clamp(fx.age / fx.ttl, 0, 1);
        if (fx.update) { try { fx.update(fx.obj, fu, dt); } catch (e) { failed = String(e); } }
        if (fu >= 1) {
          fxGroup.remove(fx.obj);
          if (fx.dispose) disposeObj(fx.obj);
          fxList.splice(k, 1);
        }
      }
      updateParticles(dt);
      if (shakeT > 0) { shakeT -= dt; if (shakeT <= 0) { shakeT = 0; shakePow = 0; } }
      updateCamera();
      var busy = fxBusy();
      if (busy || t - lastRender > IDLE_MS) {
        renderer.render(scene, camera);
        lastRender = t;
        frames++;
      }
    } catch (err) {
      failed = String(err);
    }
  }

  /* ---------- 손짓 (시점 돌리기 · 돌 누르기) ---------- */

  var drag = null;

  function setRay(x, y) {
    var r = canvas.getBoundingClientRect();
    ndc.x = ((x - r.left) / r.width) * 2 - 1;
    ndc.y = -((y - r.top) / r.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
  }

  function hitAt(x, y) {
    if (!ready || !camera) return null;
    setRay(x, y);
    var hits = raycaster.intersectObjects(pickables, true);
    for (var i = 0; i < hits.length; i++) {
      var o = hits[i].object;
      while (o && !o.userData.slot && o.userData.secret === undefined && o.parent) o = o.parent;
      if (o && o.userData) {
        if (o.userData.slot) return { kind: 'slot', n: o.userData.slot };
        if (o.userData.secret !== undefined) return { kind: 'secret', n: o.userData.secret };
      }
    }
    return null;
  }

  function bindCanvas() {
    if (canvas._bound) return;
    canvas._bound = true;
    canvas.style.touchAction = 'none';
    canvas.addEventListener('pointerdown', function (e) {
      drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: 0, id: e.pointerId };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    });
    canvas.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.moved > 7) api.tilt(dx * 0.004, dy * 0.004);
    });
    function release(e) {
      if (!drag) return;
      var d = drag;
      drag = null;
      try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
      if (d.moved <= 7) {
        var hit = hitAt(e.clientX, e.clientY);
        if (hit && onPick) { try { onPick(hit.kind, hit.n); } catch (err) {} }
      }
    }
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', function () { drag = null; });
  }

  api.onPick = function (fn) { onPick = fn; };
  api.hitTest = function (x, y) { return hitAt(x, y); };

  /* ---------- 바깥에 알려 주는 자리 ---------- */

  function project(v3) {
    var p = v3.clone().project(camera);
    var r = canvas.getBoundingClientRect();
    return {
      x: r.left + (p.x * 0.5 + 0.5) * r.width,
      y: r.top + (-p.y * 0.5 + 0.5) * r.height
    };
  }

  function seatWorld(p) {
    return new THREE.Vector3(0, 1.0, p === viewer ? MY_Z : FOE_Z);
  }

  api.screenPoint = function (p) {
    if (!ready || !camera || !canvas) return null;
    try { return project(seatWorld(p === 1 ? 1 : 0)); } catch (e) { return null; }
  };

  api.tileScreen = function (n) {
    if (!ready || !camera || !canvas) return null;
    n = clamp(n | 0, 1, 8);
    var col = (n - 1) % 4, row = (n - 1) < 4 ? 0 : 1;
    try { return project(new THREE.Vector3(ROW_X[col], 0.4, BOARD_Z[row])); } catch (e) { return null; }
  };

  api.failed = function () { return failedHard; };

  api.stats = function () {
    var meshes = 0;
    if (scene) scene.traverse(function (o) { if (o.isMesh || o.isSprite || o.isPoints) meshes++; });
    return {
      ok: !!ready, webgl: webglSupported(), three: 'r' + (THREE.REVISION || '?'), soft: !!api._soft,
      frames: frames, meshes: meshes, tiles: dynHands ? dynHands.children.length + dynBoard.children.length : 0,
      particles: (function () { var c = 0; for (var i = 0; i < P_MAX; i++) if (plife[i] > 0) c++; return c; })(),
      fx: fxList.length, viewer: viewer,
      uK: (pPoints && pPoints.material.uniforms) ? pPoints.material.uniforms.uK.value : 0,
      pr: renderer ? renderer.getPixelRatio() : 0,
      maxPoint: (renderer && renderer.getContext() && renderer.getContext().getParameter)
        ? Array.prototype.slice.call(renderer.getContext().getParameter(renderer.getContext().ALIASED_POINT_SIZE_RANGE) || [0, 0]) : null,
      canvas: canvas ? { w: canvas.width, h: canvas.height, cw: canvas.clientWidth, ch: canvas.clientHeight } : null,
      camera: { yaw: yaw, pitch: pitch, dist: camDist },
      viewer3d: viewer, error: failed, sig: lastSig,
      parts: (function () { var o = {}; for (var k in parts) o[k] = parts[k]; return o; })()
    };
  };

  // 캔버스에 손짓 연결은 처음 붙일 때 한 번
  var _attach = api.attach;
  api.attach = function (el) {
    var ok = _attach(el);
    if (ok) bindCanvas();
    return ok;
  };

  root.addEventListener && root.addEventListener('resize', function () {
    if (ready && slotEl) fitCamera();
  }, { passive: true });

  root.addEventListener && root.addEventListener('orientationchange', function () {
    if (ready && slotEl) setTimeout(fitCamera, 260);
  }, { passive: true });

  root.document && root.document.addEventListener && root.document.addEventListener('visibilitychange', function () {
    if (!ready) return;
    if (root.document.hidden) stop();
    else if (slotEl) start();
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
