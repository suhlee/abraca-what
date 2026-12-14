/* 아브라카왓 — 풀스크린 캐릭터 마법 연출 (Canvas2D, WebGL 없이 100% 동작)
 *
 * #vfx 는 100vw × 100dvh 로 화면을 통째로 덮는 2D 캔버스다. 주문마다 화면 전체를
 * 쓰는 '캐릭터'가 등장한다 — 거대한 붉은 용이 솟아올라 화염을 뿜고, 유령들이
 * 어둠에서 기어올라 생명 구슬을 빼앗고, 금빛 부엉이가 날아와 투시 광선을 비추고,
 * 먹구름 아래로 번개가 연달아 내리꽂히고, 눈보라가 화면을 얼리고, 하늘에서 불타는
 * 메테오가 떨어져 폭발하고, 유리 물약병이 끓다가 터진다.
 *
 * 길이: 주문 하나에 2.2~2.6초(CHAR_MS). 스스로 사라지므로 게임 진행을 막지 않는다.
 * 캔버스가 없거나 '동작 줄이기' 설정이면 조용히 아무것도 하지 않는다.
 */
(function (root) {
  'use strict';

  var doc = root.document;
  var cv = doc && doc.getElementById ? doc.getElementById('vfx') : null;
  var cx = null;
  var W = 360, H = 640, dpr = 1;
  var items = [];
  var raf = null, lastT = 0;
  var lastError = null;
  var MAX = 900;
  var reduce = false;
  var appNode = doc && doc.getElementById ? doc.getElementById('app') : null;
  var shakeTimer = null;

  var TAU = 6.283185307179586;
  // 지금 연출이 언제 끝나야 하는지(실제 시각) — 느린 기기에서도 길이가 늘어지지 않게
  var endAt = 0;
  /* 주문 하나의 연출 길이 — 8종 캐릭터가 충분히 놀고 사라질 만큼 넉넉하게 */
  var CHAR_MS = 2400;

  try {
    reduce = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (e) { reduce = false; }

  function now() {
    try { return (root.performance && root.performance.now) ? root.performance.now() : Date.now(); }
    catch (e) { return Date.now(); }
  }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function easeOut(t) { return 1 - (1 - t) * (1 - t); }
  function easeIn(t) { return t * t; }
  function rgba(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + clamp(a, 0, 1).toFixed(3) + ')'; }
  function U() { return Math.min(W, H); }

  /* ---------- 캔버스 ---------- */

  function fit() {
    if (!cv || !cv.getContext) return false;
    try { if (!cx) cx = cv.getContext('2d'); } catch (e) { cx = null; }
    if (!cx) return false;
    try {
      dpr = clamp(root.devicePixelRatio || 1, 1, 2);
      W = cv.clientWidth || root.innerWidth || 360;
      H = cv.clientHeight || root.innerHeight || 640;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      if (cx.setTransform) cx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return true;
    } catch (e) { return false; }
  }

  if (root.addEventListener) {
    root.addEventListener('resize', function () { if (items.length) fit(); }, { passive: true });
    root.addEventListener('orientationchange', function () { if (items.length) fit(); }, { passive: true });
  }

  /* ---------- 돌아가는 고리 ---------- */

  function add(it) {
    if (it.age === undefined) it.age = 0;
    it.age = 0;
    if (endAt) {
      var left = endAt - now();
      if (left < 90) left = 90;
      if (!it.ttl || it.ttl > left) it.ttl = left;
    }
    items.push(it);
    if (items.length > MAX) {
      // 화면 전체를 그리는 캐릭터(keep)는 파티클에 밀려 사라지지 않게 남긴다
      for (var i = 0; i < items.length; i++) {
        if (!items[i].keep) { items.splice(i, 1); break; }
      }
      if (items.length > MAX) items.splice(0, items.length - MAX);
    }
    kick();
    return it;
  }

  function kick() {
    if (raf || !root.requestAnimationFrame || !items.length) return;
    if (!fit()) return;
    lastT = now();
    raf = root.requestAnimationFrame(frame);
  }

  function frame() {
    var t = now();
    // 느린 기기에서도 연출 길이가 실제 시간과 맞도록 프레임 간격을 0.2초까지만 쓴다
    var dt = clamp((t - lastT) / 1000, 0, 0.2);
    lastT = t;
    step(dt);
    draw();
    if (items.length && root.requestAnimationFrame) {
      raf = root.requestAnimationFrame(frame);
    } else {
      raf = null;
      try { if (cx) cx.clearRect(0, 0, W, H); } catch (e) {}
    }
  }

  function step(dt) {
    for (var i = items.length - 1; i >= 0; i--) {
      var it = items[i];
      it.age += dt * 1000;
      if (it.age >= it.ttl) { items.splice(i, 1); continue; }
      if (it.spin) it.rot = (it.rot || 0) + it.spin * dt;
      if (it.step) { try { it.step(it, dt); } catch (e) {} continue; }
      if (it.vx || it.vy) {
        var drag = it.drag === undefined ? 0.985 : it.drag;
        var k = Math.pow(drag, dt * 60);
        it.vx *= k; it.vy *= k;
        if (it.grav) it.vy += it.grav * dt;
        it.x += it.vx * dt;
        it.y += it.vy * dt;
      }
    }
  }

  function q(it) { return it.age / it.ttl; }
  function fade(it) { var v = 1 - q(it); return v * v; }

  /* ---------- 그리기 ---------- */

  function draw() {
    if (!cx) return;
    var i;
    try {
      cx.clearRect(0, 0, W, H);
      cx.globalAlpha = 1;
      cx.globalCompositeOperation = 'source-over';
      cx.lineJoin = 'round';
      cx.lineCap = 'round';
      for (i = 0; i < items.length; i++) if (items[i].bg) paint(items[i]);
      for (i = 0; i < items.length; i++) if (!items[i].bg) paint(items[i]);
      cx.globalAlpha = 1;
      cx.globalCompositeOperation = 'source-over';
    } catch (e) { lastError = String(e); }
  }

  function ell(x, y, rx, ry, rot) {
    if (cx.ellipse) cx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot || 0, 0, TAU);
    else { cx.save(); cx.translate(x, y); cx.scale(1, Math.max(0.05, ry / Math.max(0.1, rx))); cx.arc(0, 0, Math.max(0.1, rx), 0, TAU); cx.restore(); }
  }

  function softGlow(x, y, r, c, a) {
    var g = null;
    try {
      g = cx.createRadialGradient(x, y, 0, x, y, Math.max(1, r));
      g.addColorStop(0, rgba(c, a));
      g.addColorStop(0.42, rgba(c, a * 0.42));
      g.addColorStop(1, rgba(c, 0));
    } catch (e) { g = null; }
    if (!g) return;
    cx.globalAlpha = 1;
    cx.globalCompositeOperation = 'lighter';
    cx.fillStyle = g;
    cx.beginPath();
    cx.arc(x, y, Math.max(1, r), 0, TAU);
    cx.fill();
  }

  var SHAPES = {};

  function paint(it) {
    var fn = SHAPES[it.k];
    if (fn) {
      cx.globalAlpha = 1;
      cx.globalCompositeOperation = 'source-over';
      try { fn(it, q(it)); } catch (e) { lastError = String(e); }
      return;
    }
    var k = it.k, a, r, i;
    var qq = q(it);
    if (k === 'flash') {
      a = (it.a || 0.3) * (1 - qq) * (1 - qq);
      cx.globalCompositeOperation = 'lighter';
      cx.globalAlpha = a;
      cx.fillStyle = rgba(it.c || [255, 255, 255], 1);
      cx.fillRect(0, 0, W, H);
      return;
    }
    if (k === 'vignette') {
      a = (it.a || 0.3) * (1 - qq) * (1 - qq * 0.35);
      var g = null;
      try {
        // 화면 가장자리를 물들인다 — 가운데는 조금 덜 가려 결과가 읽힌다
        g = cx.createRadialGradient(W / 2, H * 0.44, Math.min(W, H) * 0.30,
                                    W / 2, H * 0.44, Math.max(W, H) * 0.82);
        g.addColorStop(0, rgba(it.c, 0));
        g.addColorStop(0.55, rgba(it.c, a * 0.28));
        g.addColorStop(1, rgba(it.c, a));
      } catch (e) { g = null; }
      if (g) { cx.globalAlpha = 1; cx.fillStyle = g; cx.fillRect(0, 0, W, H); }
      return;
    }
    if (k === 'heatwave') {
      // 아래에서 끓어오르는 핏빛 열기 — 화면 전체에 물결이 퍼진다
      var pulse = 0.6 + 0.4 * Math.sin(qq * 9.4);
      a = (it.a || 0.5) * (1 - qq * 0.5) * pulse;
      var g2 = null;
      var baseY = H * (0.98 - qq * 0.16);
      try {
        g2 = cx.createRadialGradient(W / 2, baseY, Math.min(W, H) * 0.02,
                                     W / 2, baseY, Math.max(W, H) * (0.55 + qq * 0.6));
        g2.addColorStop(0, rgba(it.c, a * 0.95));
        g2.addColorStop(0.35, rgba(it.c, a * 0.45));
        g2.addColorStop(0.75, rgba([120, 20, 60], a * 0.13));
        g2.addColorStop(1, rgba([40, 4, 24], 0));
      } catch (e) { g2 = null; }
      cx.globalCompositeOperation = 'source-over';
      cx.globalAlpha = 1;
      if (g2) { cx.fillStyle = g2; cx.fillRect(0, 0, W, H); }
      // 위로 흐르는 열기 줄무늬
      cx.globalCompositeOperation = 'lighter';
      for (i = 0; i < 8; i++) {
        var yy = H - ((qq * 1.5 + i * 0.13) % 1) * H;
        cx.globalAlpha = a * 0.18 * (1 - ((qq * 1.5 + i * 0.13) % 1));
        cx.strokeStyle = rgba([255, 160, 90], 1);
        cx.lineWidth = 2 + i * 0.7;
        cx.beginPath();
        cx.moveTo(0, yy);
        cx.bezierCurveTo(W * 0.3, yy - 20, W * 0.65, yy + 18, W, yy - 6);
        cx.stroke();
      }
      return;
    }
    if (k === 'voidfield') {
      // 어둠이 화면을 삼킨다 — 보랏빛 소용돌이
      a = (it.a || 0.55) * (1 - qq * 0.4);
      var g3 = null;
      try {
        g3 = cx.createRadialGradient(W / 2 + Math.sin(qq * 4) * W * 0.06, H * 0.45,
                                     Math.min(W, H) * 0.06, W / 2, H * 0.45, Math.max(W, H) * 0.82);
        g3.addColorStop(0, rgba([46, 12, 88], a * 0.55));
        g3.addColorStop(0.45, rgba(it.c, a * 0.34));
        g3.addColorStop(1, rgba([8, 2, 20], a * 0.92));
      } catch (e) { g3 = null; }
      cx.globalCompositeOperation = 'source-over';
      cx.globalAlpha = 1;
      if (g3) { cx.fillStyle = g3; cx.fillRect(0, 0, W, H); }
      // 소용돌이 팔
      cx.globalCompositeOperation = 'lighter';
      for (i = 0; i < 6; i++) {
        cx.globalAlpha = a * 0.24 * (1 - qq);
        cx.strokeStyle = rgba([150, 100, 255], 1);
        cx.lineWidth = 3;
        cx.beginPath();
        for (var s = 0; s <= 30; s++) {
          var u = s / 30;
          var ang = (it.rot || 0) + u * 3.4 + i * 1.05;
          var rad = Math.min(W, H) * (0.12 + u * 0.55) * (1 + qq * 0.25);
          var px = W / 2 + Math.cos(ang) * rad;
          var py = H * 0.45 + Math.sin(ang) * rad * 0.9;
          if (s === 0) cx.moveTo(px, py); else cx.lineTo(px, py);
        }
        cx.stroke();
      }
      return;
    }
    if (k === 'nightglow') {
      // 깊은 밤하늘 — 별이 총총한 금빛 장막
      a = (it.a || 0.6) * (1 - qq * 0.3);
      var g4 = null;
      try {
        g4 = cx.createRadialGradient(W / 2, H * 0.34, 10, W / 2, H * 0.34, Math.max(W, H) * 0.95);
        g4.addColorStop(0, rgba([70, 52, 130], a * 0.62));
        g4.addColorStop(0.45, rgba([30, 20, 70], a * 0.5));
        g4.addColorStop(1, rgba([6, 3, 18], a * 0.85));
      } catch (e) { g4 = null; }
      cx.globalCompositeOperation = 'source-over';
      cx.globalAlpha = 1;
      if (g4) { cx.fillStyle = g4; cx.fillRect(0, 0, W, H); }
      cx.globalCompositeOperation = 'lighter';
      for (i = 0; i < 40; i++) {
        var sx = ((i * 97.13) % 100) / 100 * W;
        var sy = ((i * 53.71) % 100) / 100 * H * 0.8;
        var tw = 0.4 + 0.6 * Math.abs(Math.sin(qq * 7 + i));
        cx.globalAlpha = a * tw * 0.9;
        cx.fillStyle = rgba([255, 246, 214], 1);
        cx.beginPath();
        cx.arc(sx, sy, 0.9 + (i % 3) * 0.7, 0, TAU);
        cx.fill();
      }
      return;
    }
    if (k === 'pastel') {
      // 포근한 파스텔 하늘 — 분홍·민트 물결이 화면을 감싼다
      a = it.a || 0.9;
      var gp = null;
      try {
        gp = cx.createLinearGradient(0, 0, W * 0.4, H);
        gp.addColorStop(0, rgba([255, 214, 238], a * 0.75));
        gp.addColorStop(0.4, rgba([214, 226, 255], a * 0.55));
        gp.addColorStop(0.72, rgba([206, 250, 226], a * 0.5));
        gp.addColorStop(1, rgba([255, 240, 214], a * 0.42));
      } catch (e) { gp = null; }
      cx.globalCompositeOperation = 'source-over';
      cx.globalAlpha = 1;
      if (gp) { cx.fillStyle = gp; cx.fillRect(0, 0, W, H); }
      // 은은한 빛무리 두 개
      cx.globalCompositeOperation = 'lighter';
      softGlow(W * 0.24, H * 0.26, W * 0.6, [255, 226, 244], 0.22 * (1 - qq * 0.4));
      softGlow(W * 0.78, H * 0.62, W * 0.55, [206, 255, 232], 0.18 * (1 - qq * 0.4));
      return;
    }
    if (k === 'stormsky') {
      // 폭풍의 하늘 — 먹빛 구름이 화면 위쪽을 덮는다
      a = it.a || 0.95;
      var gs = null;
      try {
        gs = cx.createLinearGradient(0, 0, 0, H);
        gs.addColorStop(0, rgba([10, 12, 34], a));
        gs.addColorStop(0.35, rgba([18, 20, 52], a * 0.75));
        gs.addColorStop(0.7, rgba([8, 8, 24], a * 0.4));
        gs.addColorStop(1, rgba([4, 4, 14], 0));
      } catch (e) { gs = null; }
      cx.globalCompositeOperation = 'source-over';
      cx.globalAlpha = 1;
      if (gs) { cx.fillStyle = gs; cx.fillRect(0, 0, W, H); }
      return;
    }
    if (k === 'coldfield') {
      // 차가운 청백색 한기 — 화면 전체가 얼어붙는다
      a = it.a || 0.8;
      var gc = null;
      try {
        gc = cx.createRadialGradient(W / 2, H * 0.44, 20, W / 2, H * 0.44, Math.max(W, H) * 0.9);
        gc.addColorStop(0, rgba([150, 220, 255], a * 0.24));
        gc.addColorStop(0.6, rgba([90, 170, 240], a * 0.28));
        gc.addColorStop(1, rgba([200, 240, 255], a * 0.55));
      } catch (e) { gc = null; }
      cx.globalCompositeOperation = 'source-over';
      cx.globalAlpha = 1;
      if (gc) { cx.fillStyle = gc; cx.fillRect(0, 0, W, H); }
      return;
    }
    if (k === 'emberfield') {
      // 하늘이 붉게 달아오른다 — 메테오가 떨어지기 전의 공기
      a = it.a || 0.8;
      var ge = null;
      try {
        ge = cx.createRadialGradient(W * 0.7, -H * 0.1, 20, W * 0.6, H * 0.3, Math.max(W, H) * 0.95);
        ge.addColorStop(0, rgba([255, 120, 60], a * 0.5));
        ge.addColorStop(0.45, rgba([140, 30, 40], a * 0.34));
        ge.addColorStop(1, rgba([16, 4, 12], a * 0.42));
      } catch (e) { ge = null; }
      cx.globalCompositeOperation = 'source-over';
      cx.globalAlpha = 1;
      if (ge) { cx.fillStyle = ge; cx.fillRect(0, 0, W, H); }
      return;
    }
    if (k === 'shimmer') {
      // 약병이 빛나는 동안의 부드러운 분홍·민트 빛무리
      a = it.a || 0.7;
      cx.globalCompositeOperation = 'lighter';
      softGlow(W / 2, H * 0.5, Math.max(W, H) * 0.7, [255, 170, 220], a * 0.3 * (1 - qq * 0.5));
      softGlow(W * 0.3, H * 0.72, W * 0.5, [150, 250, 210], a * 0.22 * (1 - qq * 0.5));
      return;
    }
    if (k === 'frostborder') {
      // 화면 가장자리부터 얼어붙는 서리
      a = (it.a || 0.7) * (1 - qq * 0.25);
      var edge = Math.min(W, H) * (0.05 + qq * 0.30);
      var g5 = null;
      try {
        g5 = cx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.30,
                                     W / 2, H / 2, Math.max(W, H) * 0.78);
        g5.addColorStop(0, rgba([150, 220, 255], 0));
        g5.addColorStop(0.6, rgba([130, 210, 255], a * 0.28));
        g5.addColorStop(1, rgba([210, 245, 255], a * 0.85));
      } catch (e) { g5 = null; }
      cx.globalCompositeOperation = 'lighter';
      cx.globalAlpha = 1;
      if (g5) { cx.fillStyle = g5; cx.fillRect(0, 0, W, H); }
      // 얼음 결정 테두리
      cx.globalAlpha = a * 0.7;
      cx.strokeStyle = rgba([230, 250, 255], 1);
      cx.lineWidth = 1.4;
      var n = 26;
      for (i = 0; i < n; i++) {
        var t = i / n;
        var ex = t * W, ey = 0;
        cx.beginPath();
        cx.moveTo(ex, 0); cx.lineTo(ex + (i % 2 ? 12 : -12), edge * (0.5 + (i % 3) * 0.3)); cx.stroke();
        cx.beginPath();
        cx.moveTo(ex, H); cx.lineTo(ex + (i % 2 ? -10 : 10), H - edge * (0.5 + (i % 3) * 0.3)); cx.stroke();
        var ey2 = t * H;
        cx.beginPath();
        cx.moveTo(0, ey2); cx.lineTo(edge * (0.4 + (i % 3) * 0.3), ey2 + (i % 2 ? 12 : -12)); cx.stroke();
        cx.beginPath();
        cx.moveTo(W, ey2); cx.lineTo(W - edge * (0.4 + (i % 3) * 0.3), ey2 + (i % 2 ? -12 : 12)); cx.stroke();
      }
      return;
    }
    if (k === 'circle') {
      // 거대한 마법진 — 두 겹 고리와 룬, spokes 가 돈다
      a = (it.a || 0.9) * (1 - qq * 0.9);
      var grow = easeOut(clamp(qq * 1.8, 0, 1));
      var R = it.r * (0.35 + 0.65 * grow);
      cx.globalCompositeOperation = 'lighter';
      cx.globalAlpha = a;
      cx.strokeStyle = rgba(it.c, a);
      cx.lineWidth = 2.6;
      cx.beginPath(); cx.arc(it.x, it.y, R, 0, TAU); cx.stroke();
      cx.lineWidth = 1.4;
      cx.globalAlpha = a * 0.8;
      cx.beginPath(); cx.arc(it.x, it.y, R * 0.84, 0, TAU); cx.stroke();
      cx.beginPath(); cx.arc(it.x, it.y, R * 0.62, 0, TAU); cx.stroke();
      var rot = (it.rot || 0);
      for (i = 0; i < 24; i++) {
        var ang = rot + i / 24 * TAU;
        var inner = R * (i % 2 ? 0.90 : 0.94);
        var outer = R * 0.99;
        cx.globalAlpha = a * 0.7;
        cx.beginPath();
        cx.moveTo(it.x + Math.cos(ang) * inner, it.y + Math.sin(ang) * inner * 0.92);
        cx.lineTo(it.x + Math.cos(ang) * outer, it.y + Math.sin(ang) * outer * 0.92);
        cx.stroke();
      }
      for (i = 0; i < 6; i++) {
        var ang2 = -rot * 1.4 + i / 6 * TAU;
        var rx = it.x + Math.cos(ang2) * R * 0.72;
        var ry = it.y + Math.sin(ang2) * R * 0.72 * 0.92;
        cx.globalAlpha = a * 0.55;
        cx.beginPath(); cx.arc(rx, ry, 3.2, 0, TAU); cx.fillStyle = rgba([255, 246, 214], 1); cx.fill();
      }
      return;
    }
    if (k === 'tendril') {
      // 화면 가장자리에서 뻗어나오는 그림자 촉수
      var grow2 = easeOut(clamp(qq * 1.5, 0, 1));
      a = (it.a || 0.85) * (1 - qq * 0.85);
      cx.globalCompositeOperation = 'lighter';
      cx.strokeStyle = rgba(it.c, a);
      cx.lineCap = 'round';
      cx.lineWidth = it.w || 4;
      cx.beginPath();
      var steps = 22;
      var mx = (it.x0 + it.x1) / 2 + Math.cos(it.ph || 0) * (it.amp || 50);
      var my = (it.y0 + it.y1) / 2 + Math.sin(it.ph || 0) * (it.amp || 50);
      for (i = 0; i <= steps; i++) {
        var u = (i / steps) * grow2;
        var iu = 1 - u;
        var wig = Math.sin(u * 7 + (it.ph || 0) + qq * 6) * (it.amp || 40) * u * 0.35;
        var px2 = iu * iu * it.x0 + 2 * iu * u * mx + u * u * it.x1 + wig * 0.3;
        var py2 = iu * iu * it.y0 + 2 * iu * u * my + u * u * it.y1 + wig;
        if (i === 0) cx.moveTo(px2, py2); else cx.lineTo(px2, py2);
      }
      cx.stroke();
      cx.globalAlpha = a * 0.35;
      cx.lineWidth = (it.w || 4) * 2.6;
      cx.stroke();
      return;
    }
    if (k === 'sweepribbon') {
      // 화면을 왼쪽에서 오른쪽으로 쓸고 지나가는 바람 리본
      a = (it.a || 0.85) * Math.sin(clamp(qq, 0, 1) * Math.PI);
      if (a <= 0) return;
      var dir = it.dir || 1;
      var travel = clamp(qq * 1.6, 0, 1);
      cx.globalCompositeOperation = 'lighter';
      cx.strokeStyle = rgba(it.c, a);
      cx.lineWidth = it.w || 5;
      cx.lineCap = 'round';
      cx.beginPath();
      var steps2 = 34;
      for (i = 0; i <= steps2; i++) {
        var u2 = i / steps2;
        var x2 = (dir > 0 ? -0.15 + u2 * 1.3 : 1.15 - u2 * 1.3) * W;
        var y2 = it.y + Math.sin(u2 * 5.2 + (it.ph || 0) + travel * 4) * (it.amp || 30)
          + (u2 - 0.5) * (it.slant || 0);
        if (i === 0) cx.moveTo(x2, y2); else cx.lineTo(x2, y2);
      }
      cx.stroke();
      cx.globalAlpha = a * 0.3;
      cx.lineWidth = (it.w || 5) * 2.4;
      cx.stroke();
      return;
    }
    if (k === 'flame') {
      // 타오르는 불혀 — 위로 솟구치며 일렁인다 (심지가 밝은 3겹)
      a = (it.a || 0.9) * (1 - qq) * (1 - qq * 0.3);
      var sz = (it.size || 60) * (0.5 + 0.7 * Math.sin(clamp(qq, 0, 1) * Math.PI));
      var wob = Math.sin(qq * 12 + (it.ph || 0)) * sz * 0.12;
      cx.globalCompositeOperation = 'lighter';
      for (var f = 0; f < 2; f++) {
        var fs = sz * (f ? 0.55 : 1);
        cx.globalAlpha = a * (f ? 0.95 : 0.7);
        var g6 = null;
        try {
          g6 = cx.createLinearGradient(it.x, it.y + fs * 0.5, it.x, it.y - fs * 0.95);
          if (f) {
            g6.addColorStop(0, rgba([255, 250, 220], a));
            g6.addColorStop(0.6, rgba([255, 220, 130], a * 0.9));
            g6.addColorStop(1, rgba([255, 150, 60], 0));
          } else {
            g6.addColorStop(0, rgba([255, 210, 130], a * 0.9));
            g6.addColorStop(0.4, rgba(it.c, a * 0.85));
            g6.addColorStop(1, rgba([150, 30, 10], 0));
          }
        } catch (e) { g6 = null; }
        cx.fillStyle = g6 || rgba(it.c, a);
        cx.beginPath();
        cx.moveTo(it.x - fs * 0.36, it.y + fs * 0.42);
        cx.quadraticCurveTo(it.x - fs * 0.46 + wob, it.y - fs * 0.25, it.x + wob * 1.6, it.y - fs * 1.0);
        cx.quadraticCurveTo(it.x + fs * 0.46 + wob, it.y - fs * 0.25, it.x + fs * 0.36, it.y + fs * 0.42);
        cx.quadraticCurveTo(it.x, it.y + fs * 0.66, it.x - fs * 0.36, it.y + fs * 0.42);
        cx.closePath();
        cx.fill();
      }
      return;
    }
    if (k === 'snow') {
      a = fade(it);
      cx.globalCompositeOperation = 'lighter';
      cx.globalAlpha = a * 0.9;
      cx.fillStyle = rgba(it.c, 1);
      r = (it.size || 2.2);
      cx.beginPath();
      cx.arc(it.x, it.y, r, 0, TAU);
      cx.fill();
      if (r > 2.4) {
        cx.globalAlpha = a * 0.5;
        cx.strokeStyle = rgba([255, 255, 255], 1);
        cx.lineWidth = 0.8;
        cx.beginPath();
        for (i = 0; i < 3; i++) {
          var an = (it.rot || 0) + i * Math.PI / 3;
          cx.moveTo(it.x - Math.cos(an) * r * 2, it.y - Math.sin(an) * r * 2);
          cx.lineTo(it.x + Math.cos(an) * r * 2, it.y + Math.sin(an) * r * 2);
        }
        cx.stroke();
      }
      return;
    }
    if (k === 'glow') {
      a = (it.a || 0.5) * Math.sin(clamp(qq, 0, 1) * Math.PI);
      if (a <= 0) return;
      softGlow(it.x, it.y, (it.size || 90) * (0.7 + qq * 0.6), it.c, a);
      return;
    }
    if (k === 'spark' || k === 'streak') {
      a = fade(it);
      cx.globalCompositeOperation = 'lighter';
      if (it.c) cx.strokeStyle = rgba(it.c, a);
      cx.lineCap = 'round';
      cx.lineWidth = Math.max(0.8, (it.size || 2) * (0.4 + (1 - qq)));
      var len = it.len || (k === 'streak' ? 0.05 : 0.022);
      cx.beginPath();
      cx.moveTo(it.x, it.y);
      cx.lineTo(it.x - (it.vx || 0) * len, it.y - (it.vy || 0) * len);
      cx.stroke();
      if (it.size > 2.6) {
        cx.globalAlpha = a * 0.8;
        cx.fillStyle = rgba([255, 255, 255], 1);
        cx.beginPath();
        cx.arc(it.x, it.y, (it.size || 2) * 0.38, 0, TAU);
        cx.fill();
      }
      return;
    }
    if (k === 'ember') {
      a = fade(it);
      var col = qq < 0.45 ? it.c : (it.c2 || it.c);
      cx.globalCompositeOperation = 'lighter';
      r = Math.max(0.7, (it.size || 3) * (1 - qq * 0.75));
      cx.globalAlpha = a;
      cx.fillStyle = rgba(col, a);
      cx.beginPath();
      cx.arc(it.x, it.y, r, 0, TAU);
      cx.fill();
      cx.globalAlpha = a * 0.55;
      cx.fillStyle = rgba([255, 246, 214], 1);
      cx.beginPath();
      cx.arc(it.x, it.y, r * 0.42, 0, TAU);
      cx.fill();
      return;
    }
    if (k === 'smoke') {
      a = (it.a || 0.5) * (1 - qq) * (1 - qq);
      cx.globalCompositeOperation = 'source-over';
      r = (it.size || 12) * (0.5 + easeOut(qq) * 1.6);
      cx.globalAlpha = a;
      cx.fillStyle = rgba(it.c || [150, 150, 165], 1);
      cx.beginPath();
      cx.arc(it.x + Math.sin(qq * 6 + (it.ph || 0)) * 4, it.y - qq * 18, r, 0, TAU);
      cx.fill();
      return;
    }
    if (k === 'crystal') {
      a = fade(it);
      cx.globalCompositeOperation = 'lighter';
      cx.globalAlpha = a;
      var rot = it.rot || 0;
      var s = (it.size || 6) * (0.6 + 0.7 * Math.sin(qq * Math.PI));
      cx.save();
      cx.translate(it.x, it.y);
      cx.rotate(rot);
      cx.fillStyle = rgba(it.c, a * 0.65);
      cx.beginPath();
      cx.moveTo(0, -s); cx.lineTo(s * 0.52, 0); cx.lineTo(0, s); cx.lineTo(-s * 0.52, 0);
      cx.closePath();
      cx.fill();
      cx.strokeStyle = rgba([255, 255, 255], a * 0.9);
      cx.lineWidth = 1;
      cx.stroke();
      cx.restore();
      return;
    }
    if (k === 'star') {
      a = fade(it);
      cx.globalCompositeOperation = 'lighter';
      cx.globalAlpha = a;
      cx.strokeStyle = rgba(it.c, a);
      cx.lineWidth = it.size > 4 ? 2 : 1.4;
      var L = (it.size || 5) * (0.5 + (1 - qq));
      var ro = it.rot || 0;
      cx.save();
      cx.translate(it.x, it.y);
      cx.rotate(ro);
      cx.beginPath();
      cx.moveTo(0, -L); cx.lineTo(0, L);
      cx.moveTo(-L, 0); cx.lineTo(L, 0);
      cx.moveTo(-L * 0.5, -L * 0.5); cx.lineTo(L * 0.5, L * 0.5);
      cx.moveTo(L * 0.5, -L * 0.5); cx.lineTo(-L * 0.5, L * 0.5);
      cx.stroke();
      cx.restore();
      return;
    }
    if (k === 'bubble') {
      a = fade(it);
      cx.globalCompositeOperation = 'lighter';
      r = (it.size || 6) * (0.6 + qq * 0.9);
      var bx = it.x + Math.sin(qq * 8 + (it.ph || 0)) * 8;
      cx.globalAlpha = a * 0.85;
      cx.strokeStyle = rgba(it.c, a);
      cx.lineWidth = 1.6;
      cx.beginPath();
      cx.arc(bx, it.y, r, 0, TAU);
      cx.stroke();
      cx.globalAlpha = a * 0.35;
      cx.fillStyle = rgba(it.c, 1);
      cx.beginPath();
      cx.arc(bx, it.y, r * 0.7, 0, TAU);
      cx.fill();
      cx.globalAlpha = a * 0.9;
      cx.fillStyle = rgba([255, 255, 255], 1);
      cx.beginPath();
      cx.arc(bx - r * 0.35, it.y - r * 0.35, Math.max(0.7, r * 0.16), 0, TAU);
      cx.fill();
      return;
    }
    if (k === 'rune') {
      a = fade(it);
      cx.globalCompositeOperation = 'lighter';
      cx.globalAlpha = a;
      cx.strokeStyle = rgba(it.c, a);
      cx.lineWidth = 1.4;
      var L2 = it.size || 9;
      cx.save();
      cx.translate(it.x, it.y);
      cx.rotate(it.rot || 0);
      cx.strokeRect(-L2 / 2, -L2 / 2, L2, L2);
      cx.beginPath();
      cx.moveTo(0, -L2 * 0.34); cx.lineTo(L2 * 0.34, 0);
      cx.lineTo(0, L2 * 0.34); cx.lineTo(-L2 * 0.34, 0);
      cx.closePath();
      cx.stroke();
      cx.restore();
      return;
    }
    if (k === 'bolt') {
      a = it.flicker ? (0.30 + 0.70 * Math.random()) : 1;
      a *= 1 - qq * qq;
      cx.globalCompositeOperation = 'lighter';
      var bpass = [
        { w: (it.wide || 9) * 2.0, al: 0.10, c: it.c },
        { w: (it.wide || 9) * 1.0, al: 0.26, c: it.c },
        { w: (it.thin || 2.4), al: 1.0, c: [255, 255, 255] }
      ];
      for (i = 0; i < 3; i++) {
        cx.globalAlpha = a * bpass[i].al;
        cx.strokeStyle = rgba(bpass[i].c, a);
        cx.lineWidth = bpass[i].w;
        cx.lineJoin = 'round';
        cx.lineCap = 'round';
        cx.beginPath();
        var pts = it.pts;
        for (var j = 0; j < pts.length; j++) {
          var jx = it.jitter ? (Math.random() - 0.5) * it.jitter : 0;
          var jy = it.jitter ? (Math.random() - 0.5) * it.jitter : 0;
          if (j === 0) cx.moveTo(pts[0][0] + jx, pts[0][1] + jy);
          else cx.lineTo(pts[j][0] + jx, pts[j][1] + jy);
        }
        cx.stroke();
      }
      return;
    }
    if (k === 'ring') {
      a = Math.pow(1 - qq, 1.4);
      cx.globalCompositeOperation = 'lighter';
      cx.globalAlpha = a;
      cx.strokeStyle = rgba(it.c, a);
      var rr = it.r0 + (it.r1 - it.r0) * easeOut(qq);
      cx.lineWidth = Math.max(0.6, (it.w || 3) * (1 - qq));
      cx.beginPath();
      cx.arc(it.x, it.y, rr, 0, TAU);
      cx.stroke();
      if (it.w && it.w > 5) {
        cx.globalAlpha = a * 0.35;
        cx.lineWidth = it.w * 2.2 * (1 - qq);
        cx.stroke();
      }
      return;
    }
    if (k === 'ribbon') {
      a = (it.a || 0.85) * (1 - qq) * (1 - qq * 0.4);
      cx.globalCompositeOperation = 'lighter';
      cx.globalAlpha = a;
      var steps3 = 30;
      var R2 = it.r || 60;
      var turns = it.turns || 1.8;
      cx.strokeStyle = rgba(it.c, a);
      cx.lineWidth = it.w || 3;
      cx.lineCap = 'round';
      cx.beginPath();
      var t0 = it.ph || 0;
      for (i = 0; i <= steps3; i++) {
        var u3 = i / steps3;
        var ang3 = t0 + u3 * TAU * turns + qq * 1.6;
        var rad2 = R2 * (0.30 + 0.70 * u3) * (0.85 + 0.15 * Math.sin(u3 * 9 + t0));
        var px3 = it.x + Math.cos(ang3) * rad2;
        var py3 = it.y + Math.sin(ang3) * rad2 * 0.78 - qq * (it.rise || 26);
        if (i === 0) cx.moveTo(px3, py3); else cx.lineTo(px3, py3);
      }
      cx.stroke();
      return;
    }
    if (k === 'heart') {
      a = 1 - qq;
      cx.globalCompositeOperation = 'source-over';
      cx.globalAlpha = a;
      cx.font = (it.size || 20) + 'px serif';
      cx.textAlign = 'center';
      cx.textBaseline = 'middle';
      cx.fillText(it.ch || '💗', it.x + Math.sin(qq * 7 + (it.ph || 0)) * 10,
        it.y - qq * (it.rise || 70));
      return;
    }
    if (k === 'eye') {
      var blink = Math.abs(Math.sin(qq * Math.PI * 2));
      var open = qq < 0.12 ? qq / 0.12 : (qq > 0.82 ? (1 - qq) / 0.18 : 1);
      var hgt = (it.h || 22) * open * (1 - blink * 0.85);
      cx.globalCompositeOperation = 'lighter';
      softGlow(it.x, it.y, (it.w || 24) * 1.6, [255, 226, 150], 0.32 * open);
      cx.globalAlpha = (it.a || 0.9) * open;
      for (i = -1; i <= 1; i += 2) {
        var ex = it.x + i * (it.dx || 26);
        cx.fillStyle = rgba([255, 246, 214], 0.9);
        cx.beginPath();
        ell(ex, it.y, (it.w || 24) / 2, Math.max(0.5, hgt / 2), 0);
        cx.fill();
        cx.globalCompositeOperation = 'source-over';
        cx.globalAlpha = (it.a || 0.9) * open * 0.95;
        cx.fillStyle = rgba([40, 16, 60], 1);
        cx.beginPath();
        cx.arc(ex, it.y, Math.max(0.8, Math.min(hgt, (it.w || 24)) * 0.24), 0, TAU);
        cx.fill();
        cx.globalCompositeOperation = 'lighter';
        cx.globalAlpha = (it.a || 0.9) * open;
      }
      return;
    }
    if (k === 'proj') {
      cx.globalCompositeOperation = 'lighter';
      var sz3 = it.size || 9;
      var vx = it.vx || 0, vy = it.vy || 0;
      var sp = Math.sqrt(vx * vx + vy * vy) || 1;
      for (i = 1; i <= 5; i++) {
        var td = i * sz3 * 0.9;
        softGlow(it.x - vx / sp * td, it.y - vy / sp * td, sz3 * (1.9 - i * 0.22), it.c, 0.30 - i * 0.045);
      }
      cx.globalAlpha = 0.55;
      cx.fillStyle = rgba(it.c, 1);
      cx.beginPath();
      cx.arc(it.x, it.y, sz3 * 2.1, 0, TAU);
      cx.fill();
      cx.globalAlpha = 1;
      cx.fillStyle = rgba([255, 252, 235], 1);
      cx.beginPath();
      cx.arc(it.x, it.y, sz3 * 0.78, 0, TAU);
      cx.fill();
      return;
    }
    if (k === 'confetti') {
      a = 1 - qq * qq;
      cx.globalCompositeOperation = 'source-over';
      cx.globalAlpha = a;
      cx.save();
      cx.translate(it.x, it.y);
      cx.rotate(it.rot || 0);
      cx.fillStyle = rgba(it.c, 1);
      cx.fillRect(-it.size / 2, -it.size / 4, it.size, it.size / 2);
      cx.restore();
      return;
    }
  }

  /* ================= 캐릭터 (도형) ================= */

  /* --- 1번: 붉은 용 --- */

  function dragonWing(w) {
    cx.beginPath();
    cx.moveTo(0, 0);
    cx.bezierCurveTo(-0.18 * w, -0.58 * w, -0.78 * w, -1.00 * w, -1.42 * w, -0.94 * w);
    cx.bezierCurveTo(-1.12 * w, -0.66 * w, -0.94 * w, -0.46 * w, -0.88 * w, -0.20 * w);
    cx.bezierCurveTo(-0.64 * w, 0.00 * w, -0.46 * w, 0.08 * w, -0.38 * w, 0.02 * w);
    cx.bezierCurveTo(-0.22 * w, 0.14 * w, -0.08 * w, 0.14 * w, 0, 0.06 * w);
    cx.closePath();
  }

  function dragonWingBones(w) {
    cx.beginPath();
    cx.moveTo(-0.06 * w, 0.02 * w); cx.lineTo(-1.34 * w, -0.88 * w);
    cx.moveTo(-0.06 * w, 0.02 * w); cx.lineTo(-0.96 * w, -0.22 * w);
    cx.moveTo(-0.06 * w, 0.02 * w); cx.lineTo(-0.70 * w, 0.10 * w);
    cx.moveTo(-0.06 * w, 0.02 * w); cx.lineTo(-0.34 * w, 0.10 * w);
    cx.stroke();
  }

  function dragonHeadShape(jaw) {
    // 머리통 (+x 쪽이 주둥이)
    cx.beginPath();
    cx.moveTo(-0.62, 0.06);
    cx.bezierCurveTo(-0.76, -0.34, -0.34, -0.72, 0.10, -0.66);
    cx.bezierCurveTo(0.56, -0.60, 0.94, -0.46, 1.26, -0.30);
    cx.bezierCurveTo(1.42, -0.22, 1.46, -0.09, 1.30, -0.02);
    cx.lineTo(1.02, 0.00);
    cx.lineTo(1.14, 0.09);
    cx.bezierCurveTo(0.72, 0.14, 0.30, 0.16, -0.04, 0.19);
    cx.bezierCurveTo(-0.26, 0.21, -0.50, 0.17, -0.62, 0.06);
    cx.closePath();
    var g = null;
    try {
      g = cx.createLinearGradient(-0.2, -0.7, 0.5, 0.5);
      g.addColorStop(0, '#9c1626');
      g.addColorStop(0.45, '#6a0c1b');
      g.addColorStop(1, '#2c0410');
    } catch (e) { g = null; }
    cx.fillStyle = g || '#5c0a18';
    cx.fill();
    cx.strokeStyle = 'rgba(255,168,104,.62)';
    cx.lineWidth = 0.05;
    cx.stroke();
    // 테두리에서 새어 나오는 불빛
    cx.save();
    cx.globalCompositeOperation = 'lighter';
    cx.strokeStyle = 'rgba(255,120,50,.20)';
    cx.lineWidth = 0.16;
    cx.stroke();
    cx.restore();

    // 뿔 두 개
    for (var h = 0; h < 2; h++) {
      cx.save();
      cx.translate(-0.34 - h * 0.14, -0.58 + h * 0.12);
      cx.beginPath();
      cx.moveTo(0, 0.06);
      cx.bezierCurveTo(-0.26, -0.30, -0.56, -0.62, -0.94, -0.80);
      cx.bezierCurveTo(-0.64, -0.44, -0.36, -0.18, -0.12, 0.12);
      cx.closePath();
      cx.fillStyle = h ? '#3c0a14' : '#5a0d1b';
      cx.fill();
      cx.strokeStyle = 'rgba(255,160,110,.3)';
      cx.lineWidth = 0.03;
      cx.stroke();
      cx.restore();
    }

    // 볼 가시
    cx.fillStyle = '#45080f';
    for (var sp = 0; sp < 3; sp++) {
      cx.beginPath();
      cx.moveTo(-0.58 + sp * 0.10, 0.02 - sp * 0.14);
      cx.lineTo(-0.92 + sp * 0.12, -0.10 - sp * 0.14);
      cx.lineTo(-0.56 + sp * 0.10, 0.14 - sp * 0.14);
      cx.closePath();
      cx.fill();
    }

    // 눈 — 노랗게 타오르는 세로 동공
    var ex = 0.26, ey = -0.29;
    var ge = null;
    try {
      ge = cx.createRadialGradient(ex, ey, 0, ex, ey, 0.26);
      ge.addColorStop(0, 'rgba(255,244,190,.9)');
      ge.addColorStop(0.45, 'rgba(255,196,60,.55)');
      ge.addColorStop(1, 'rgba(255,120,20,0)');
    } catch (e) { ge = null; }
    cx.save();
    cx.globalCompositeOperation = 'lighter';
    cx.fillStyle = ge || 'rgba(255,214,110,.9)';
    cx.beginPath();
    cx.arc(ex, ey, 0.26, 0, TAU);
    cx.fill();
    cx.fillStyle = 'rgba(255,232,140,.98)';
    cx.beginPath();
    ell(ex, ey, 0.10, 0.030, -0.30);
    cx.fill();
    cx.fillStyle = 'rgba(255,252,236,.98)';
    cx.beginPath();
    ell(ex, ey, 0.088, 0.016, -0.30);
    cx.fill();
    cx.fillStyle = 'rgba(70,4,8,.98)';
    cx.beginPath();
    ell(ex, ey, 0.018, 0.030, -0.30);
    cx.fill();
    cx.restore();

    // 눈썹 능선 — 눈 위를 덮는 얇은 그늘
    cx.fillStyle = 'rgba(40,4,10,.7)';
    cx.beginPath();
    cx.moveTo(0.06, -0.36); cx.lineTo(0.46, -0.42); cx.lineTo(0.44, -0.48); cx.lineTo(0.08, -0.43);
    cx.closePath(); cx.fill();

    // 아래턱
    cx.save();
    cx.translate(-0.16, 0.17);
    cx.rotate(jaw);
    cx.beginPath();
    cx.moveTo(0, 0);
    cx.bezierCurveTo(0.36, 0.05, 0.94, 0.02, 1.20, -0.06);
    cx.bezierCurveTo(1.30, 0.05, 1.26, 0.19, 1.10, 0.24);
    cx.bezierCurveTo(0.70, 0.36, 0.22, 0.36, -0.04, 0.25);
    cx.closePath();
    cx.fillStyle = '#4c0813';
    cx.fill();
    cx.strokeStyle = 'rgba(255,140,80,.34)';
    cx.lineWidth = 0.035;
    cx.stroke();
    // 아래 이빨
    cx.fillStyle = 'rgba(255,244,224,.92)';
    for (var i2 = 0; i2 < 5; i2++) {
      var tx = 0.26 + i2 * 0.20;
      cx.beginPath();
      cx.moveTo(tx, 0.03); cx.lineTo(tx + 0.075, 0.03); cx.lineTo(tx + 0.038, -0.11);
      cx.closePath(); cx.fill();
    }
    cx.restore();

    // 입 안의 화염 광
    if (jaw > 0.03) {
      cx.save();
      cx.globalCompositeOperation = 'lighter';
      var gm = null;
      try {
        gm = cx.createRadialGradient(1.02, 0.06, 0, 1.02, 0.06, 0.55);
        gm.addColorStop(0, 'rgba(255,250,220,' + (0.55 + jaw) + ')');
        gm.addColorStop(0.5, 'rgba(255,170,60,' + (0.4 + jaw * 0.6) + ')');
        gm.addColorStop(1, 'rgba(255,90,20,0)');
      } catch (e) { gm = null; }
      cx.fillStyle = gm || 'rgba(255,180,80,.6)';
      cx.beginPath();
      cx.arc(1.02, 0.06, 0.55, 0, TAU);
      cx.fill();
      cx.restore();
    }
  }

  // 주둥이에서 상대까지 뿜어지는 화염 줄기 — 작은 불꽃 덩이가 연달아 터지며 흐른다
  function dragonBreath(mx, my, to, amt, t) {
    if (amt <= 0.01) return;
    var dx = to.x - mx, dy = to.y - my;
    var ang = Math.atan2(dy, dx);
    var len = Math.max(50, Math.sqrt(dx * dx + dy * dy));
    var wEnd = Math.min(W * 0.19, len * 0.24);
    cx.save();
    cx.translate(mx, my);
    cx.rotate(ang);
    cx.globalCompositeOperation = 'lighter';

    var passes = [
      { c: [255, 88, 28], a: 0.30, k: 1.00 },
      { c: [255, 158, 54], a: 0.28, k: 0.62 },
      { c: [255, 236, 170], a: 0.22, k: 0.30 }
    ];
    for (var pi = 0; pi < passes.length; pi++) {
      var pass = passes[pi];
      var grad = null;
      try {
        grad = cx.createRadialGradient(0, 0, 0, 0, 0, 1);
        grad.addColorStop(0, rgba(pass.c, pass.a * amt));
        grad.addColorStop(0.55, rgba(pass.c, pass.a * amt * 0.55));
        grad.addColorStop(1, rgba(pass.c, 0));
      } catch (e) { grad = null; }
      cx.fillStyle = grad || rgba(pass.c, pass.a * amt);
      var n = 11;
      for (var i = 0; i <= n; i++) {
        var u = i / n;
        var w = (5 + wEnd * Math.pow(u, 0.8)) * pass.k;
        var wob = Math.sin(u * 8.4 + t / 85 + pi * 1.7) * w * 0.55;
        var life = 0.55 + 0.45 * Math.sin(u * 11 + t / 60 + pi * 2.3);
        var bx = u * len;
        var by = wob;
        var rx = w * (0.80 + 0.40 * Math.sin(t / 70 + i));
        var ry = w * (0.52 + 0.22 * Math.cos(t / 90 + i * 1.3)) * life;
        cx.save();
        cx.translate(bx, by);
        cx.scale(Math.max(1, rx), Math.max(1, ry));
        cx.beginPath();
        cx.arc(0, 0, 1, 0, TAU);
        cx.fill();
        cx.restore();
      }
    }
    // 줄기 안쪽의 밝은 심 — 짧고 가늘게
    var core = null;
    try {
      core = cx.createLinearGradient(0, 0, len * 0.72, 0);
      core.addColorStop(0, 'rgba(255,255,240,' + (0.5 * amt) + ')');
      core.addColorStop(0.5, 'rgba(255,236,170,' + (0.22 * amt) + ')');
      core.addColorStop(1, 'rgba(255,200,110,0)');
    } catch (e) { core = null; }
    cx.fillStyle = core || 'rgba(255,250,220,' + (0.5 * amt) + ')';
    cx.beginPath();
    cx.moveTo(0, -5);
    cx.quadraticCurveTo(len * 0.30, -10, len * 0.66, -1);
    cx.quadraticCurveTo(len * 0.30, 10, 0, 5);
    cx.closePath();
    cx.fill();
    cx.restore();
  }

  SHAPES.dragon = function (it, qq) {
    var t = it.age;
    var s0 = U() * 0.126;
    var rise = easeOut(clamp(t / 820, 0, 1));
    var sink = clamp((t - 2120) / 280, 0, 1);
    var x = lerp(W * 0.00, W * 0.20, rise);
    var y = lerp(H * 1.02, H * 0.47, rise) + easeIn(sink) * H * 0.22;
    var s = s0 * (0.58 + 0.50 * rise);
    var to = it.to;
    var ang = Math.atan2(to.y - y, to.x - (x + s * 0.5));
    ang = clamp(ang, -1.05, 0.25);
    var jaw = clamp((t - 620) / 420, 0, 1) * 0.34;
    jaw += Math.max(0, Math.sin(Math.max(0, t - 950) / 240)) * 0.10 * clamp((t - 950) / 300, 0, 1);
    var fadeOut = 1 - clamp((t - 2180) / 220, 0, 1);

    cx.globalAlpha = fadeOut;

    // 목과 어깨 — 머리 뒤에서 아래로 굵게, 아래로 갈수록 어둡게 사라진다
    cx.save();
    cx.translate(x - s * 0.1, y + s * 0.05);
    cx.rotate(ang * 0.30);
    var gn = null;
    try {
      gn = cx.createLinearGradient(0, 0, -s * 0.2, s * 1.6);
      gn.addColorStop(0, 'rgba(126,16,32,.98)');
      gn.addColorStop(0.45, 'rgba(84,10,22,.98)');
      gn.addColorStop(1, 'rgba(20,2,8,.45)');
    } catch (e) { gn = null; }
    cx.fillStyle = gn || '#4e0a17';
    cx.beginPath();
    cx.moveTo(-s * 0.34, -s * 0.06);
    cx.bezierCurveTo(-s * 0.70, s * 0.36, -s * 0.66, s * 0.92, -s * 0.44, s * 1.70);
    cx.lineTo(s * 0.34, s * 1.70);
    cx.bezierCurveTo(s * 0.24, s * 1.02, s * 0.12, s * 0.42, -s * 0.02, -s * 0.06);
    cx.closePath();
    cx.fill();
    cx.strokeStyle = 'rgba(255,140,80,.28)';
    cx.lineWidth = 2;
    cx.stroke();
    // 목 비늘 — 등줄기를 따라
    cx.strokeStyle = 'rgba(255,120,70,.18)';
    cx.lineWidth = 1.6;
    for (var sc = 0; sc < 4; sc++) {
      var sy = s * (0.20 + sc * 0.30);
      var sw = s * (0.32 - sc * 0.03);
      cx.beginPath();
      cx.moveTo(-sw, sy);
      cx.quadraticCurveTo(0, sy + s * 0.08, sw, sy);
      cx.stroke();
    }
    cx.restore();

    // 두 날개 — 화면 왼쪽으로 크게 펼친 실루엣
    for (var side = 1; side >= -1; side -= 2) {
      cx.save();
      cx.translate(x - s * 0.08, y - s * 0.18);
      cx.rotate(ang * 0.20 + Math.sin(t / 340) * 0.07 * side);
      cx.scale(1, side);
      var w = s * 1.9;
      dragonWing(w);
      var gw = null;
      try {
        gw = cx.createLinearGradient(0, 0, -w * 1.2, -w * 0.9);
        gw.addColorStop(0, 'rgba(104,14,28,.96)');
        gw.addColorStop(0.62, 'rgba(54,6,16,.92)');
        gw.addColorStop(1, 'rgba(22,2,8,.8)');
      } catch (e) { gw = null; }
      cx.fillStyle = gw || 'rgba(70,8,20,.9)';
      cx.fill();
      cx.strokeStyle = 'rgba(255,132,72,.34)';
      cx.lineWidth = 1.8;
      cx.stroke();
      cx.strokeStyle = 'rgba(255,150,90,.22)';
      cx.lineWidth = 2.4;
      dragonWingBones(w);
      cx.restore();
    }

    // 머리
    cx.save();
    cx.translate(x, y);
    cx.rotate(ang);
    cx.scale(s, s);
    dragonHeadShape(jaw);
    cx.restore();

    // 주둥이 위치 → 화염
    var mx = x + Math.cos(ang) * 1.02 * s - Math.sin(ang) * 0.10 * s;
    var my = y + Math.sin(ang) * 1.02 * s + Math.cos(ang) * 0.10 * s;
    it.mouth = { x: mx, y: my };
    var breathAmt = 0;
    if (t > 1000) breathAmt = clamp((t - 1000) / 260, 0, 1) * (1 - clamp((t - 2020) / 300, 0, 1));
    dragonBreath(mx, my, to, breathAmt, t);
    if (breathAmt > 0.2) {
      cx.save();
      cx.globalAlpha = 1;
      cx.globalCompositeOperation = 'lighter';
      softGlow(mx, my, s * 0.85, [255, 190, 90], 0.5 * breathAmt);
      cx.restore();
    }
    cx.globalAlpha = 1;
  };

  /* --- 2번: 유령 --- */

  SHAPES.ghost = function (it, qq) {
    var t = it.age;
    var u = clamp((t - it.delay) / it.rise, 0, 1);
    var e = easeOut(u);
    var x, y, s, a;
    if (!it.arrived) {
      var mx = (it.x0 + it.x1) / 2 + it.sway;
      var my = Math.min(it.y0, it.y1) - it.lift;
      var iu = 1 - e;
      x = iu * iu * it.x0 + 2 * iu * e * mx + e * e * it.x1;
      y = iu * iu * it.y0 + 2 * iu * e * my + e * e * it.y1;
      if (u >= 1) { it.arrived = true; it.ax = x; it.ay = y; }
    } else {
      var k = t - it.delay - it.rise;
      x = it.ax + Math.cos(k / 420 + it.seed) * it.size * 0.7;
      y = it.ay + Math.sin(k / 380 + it.seed) * it.size * 0.5;
    }
    s = it.size * (0.5 + 0.6 * Math.min(1, u * 1.8));
    a = (1 - Math.pow(qq, 2.2)) * it.alpha;
    var wob = Math.sin(t / 240 + it.seed) * 0.10;

    cx.save();
    cx.globalAlpha = 1;
    cx.globalCompositeOperation = 'lighter';
    softGlow(x, y, s * 2.1, [168, 130, 255], 0.24 * a);
    cx.restore();

    cx.save();
    cx.translate(x, y);
    cx.rotate(wob);
    cx.scale(s, s);
    cx.globalAlpha = a;
    cx.globalCompositeOperation = 'source-over';
    var g = null;
    try {
      g = cx.createLinearGradient(0, -0.9, 0, 1.1);
      g.addColorStop(0, 'rgba(252,250,255,1)');
      g.addColorStop(0.42, 'rgba(216,200,255,.92)');
      g.addColorStop(0.8, 'rgba(168,138,248,.5)');
      g.addColorStop(1, 'rgba(120,86,210,0)');
    } catch (e) { g = null; }
    cx.fillStyle = g || 'rgba(224,212,255,.8)';
    cx.beginPath();
    cx.moveTo(-0.66, 0.52);
    cx.bezierCurveTo(-0.72, -0.28, -0.38, -0.78, 0, -0.78);
    cx.bezierCurveTo(0.38, -0.78, 0.72, -0.28, 0.66, 0.52);
    cx.bezierCurveTo(0.46, 0.40, 0.34, 0.74, 0.12, 0.90);
    cx.bezierCurveTo(-0.06, 1.02, -0.20, 0.72, -0.32, 0.84);
    cx.bezierCurveTo(-0.48, 0.96, -0.56, 0.62, -0.66, 0.52);
    cx.closePath();
    cx.fill();
    cx.strokeStyle = 'rgba(240,236,255,.8)';
    cx.lineWidth = 0.05;
    cx.stroke();

    // 눈 — 새까만 두 구멍 + 보랏빛 윤슬
    cx.fillStyle = 'rgba(26,8,44,.98)';
    cx.beginPath(); ell(-0.23, -0.30, 0.10, 0.15, 0); cx.fill();
    cx.beginPath(); ell(0.23, -0.30, 0.10, 0.15, 0); cx.fill();
    cx.globalCompositeOperation = 'lighter';
    cx.fillStyle = 'rgba(206,150,255,.85)';
    cx.beginPath(); cx.arc(-0.20, -0.34, 0.035, 0, TAU); cx.fill();
    cx.beginPath(); cx.arc(0.26, -0.34, 0.035, 0, TAU); cx.fill();
    cx.globalCompositeOperation = 'source-over';
    // 입
    cx.fillStyle = 'rgba(26,8,44,.95)';
    cx.beginPath(); ell(0, 0.04, 0.11, 0.15, 0); cx.fill();
    // 볼 홍조
    cx.globalCompositeOperation = 'lighter';
    cx.fillStyle = 'rgba(190,140,255,.35)';
    cx.beginPath(); ell(-0.33, -0.06, 0.10, 0.07, 0); cx.fill();
    cx.beginPath(); ell(0.33, -0.06, 0.10, 0.07, 0); cx.fill();
    cx.restore();
    cx.globalAlpha = 1;
    cx.globalCompositeOperation = 'source-over';
  };

  /* --- 3번: 파스텔 구름 · 초승달 --- */

  SHAPES.cloud = function (it, qq) {
    var t = it.age;
    var x = it.x + t * it.vx / 1000;
    var y = it.y + Math.sin(t / 900 + it.ph) * it.h * 0.10;
    var a = it.alpha * Math.sin(clamp(qq, 0, 1) * Math.PI);
    if (a <= 0.005) return;
    var w = it.w, h = it.h;
    cx.globalCompositeOperation = 'source-over';
    cx.globalAlpha = 1;
    var puffs = it.puffs || 5;
    for (var i = 0; i < puffs; i++) {
      var fx = x + (i - (puffs - 1) / 2) * w * 0.26;
      var fy = y - Math.sin((i / (puffs - 1)) * Math.PI) * h * 0.26;
      var r = h * (0.62 + 0.34 * Math.sin((i + 1) / (puffs + 1) * Math.PI));
      var g = null;
      try {
        g = cx.createRadialGradient(fx - r * 0.25, fy - r * 0.35, r * 0.1, fx, fy, r);
        g.addColorStop(0, rgba(it.c, a * 0.95));
        g.addColorStop(0.55, rgba(it.c, a * 0.72));
        g.addColorStop(1, rgba(it.c2 || it.c, 0));
      } catch (e) { g = null; }
      cx.fillStyle = g || rgba(it.c, a * 0.7);
      cx.beginPath();
      cx.arc(fx, fy, r, 0, TAU);
      cx.fill();
    }
    // 바닥 그림자
    cx.globalAlpha = a * 0.25;
    cx.fillStyle = rgba(it.c2 || [200, 190, 240], 1);
    cx.beginPath();
    ell(x, y + h * 0.42, w * 0.55, h * 0.22, 0);
    cx.fill();
  };

  SHAPES.moon = function (it, qq) {
    var a = it.alpha * Math.sin(clamp(qq, 0, 1) * Math.PI) * 1.0;
    if (a <= 0.005) return;
    var x = it.x, y = it.y, r = it.r;
    cx.globalCompositeOperation = 'lighter';
    softGlow(x, y, r * 3.1, [255, 240, 200], 0.30 * a);
    cx.globalAlpha = a;
    cx.fillStyle = 'rgba(255,246,214,.95)';
    cx.beginPath();
    cx.arc(x, y, r, Math.PI * 0.42, Math.PI * 1.58, false);
    cx.arc(x + r * 0.46, y, r * 0.94, Math.PI * 1.52, Math.PI * 0.48, true);
    cx.closePath();
    cx.fill();
    cx.globalAlpha = 1;
    cx.globalCompositeOperation = 'source-over';
  };

  /* --- 4번: 금빛 부엉이 --- */

  function owlBody(a, flap) {
    // 날개 (뒤)
    for (var side = -1; side <= 1; side += 2) {
      cx.save();
      cx.scale(side, 1);
      cx.rotate(-flap * 0.5);
      cx.beginPath();
      cx.moveTo(0.10, -0.20);
      cx.bezierCurveTo(0.62, -0.86, 1.30, -1.02, 1.86, -0.70);
      cx.bezierCurveTo(1.58, -0.50, 1.40, -0.30, 1.30, -0.06);
      cx.bezierCurveTo(1.16, 0.16, 1.00, 0.26, 0.86, 0.22);
      cx.bezierCurveTo(0.62, 0.40, 0.34, 0.44, 0.12, 0.30);
      cx.closePath();
      var gw = null;
      try {
        gw = cx.createLinearGradient(0.2, -1, 1.7, 0.2);
        gw.addColorStop(0, 'rgba(255,224,150,' + a + ')');
        gw.addColorStop(0.6, 'rgba(232,178,74,' + a + ')');
        gw.addColorStop(1, 'rgba(150,96,20,' + a * 0.9 + ')');
      } catch (e) { gw = null; }
      cx.fillStyle = gw || 'rgba(240,196,110,' + a + ')';
      cx.fill();
      cx.strokeStyle = 'rgba(255,248,215,' + (a * 0.65) + ')';
      cx.lineWidth = 0.035;
      cx.stroke();
      // 깃 선
      cx.globalAlpha = a * 0.5;
      cx.beginPath();
      cx.moveTo(0.30, -0.10); cx.lineTo(1.30, -0.52);
      cx.moveTo(0.30, 0.02); cx.lineTo(1.20, -0.18);
      cx.moveTo(0.28, 0.12); cx.lineTo(0.98, 0.16);
      cx.stroke();
      cx.globalAlpha = 1;
      cx.restore();
    }
    // 몸통
    var gb = null;
    try {
      gb = cx.createLinearGradient(0, -0.9, 0, 0.9);
      gb.addColorStop(0, 'rgba(255,236,176,' + a + ')');
      gb.addColorStop(0.55, 'rgba(236,182,80,' + a + ')');
      gb.addColorStop(1, 'rgba(146,90,18,' + a + ')');
    } catch (e) { gb = null; }
    cx.fillStyle = gb || 'rgba(238,192,104,' + a + ')';
    cx.beginPath();
    cx.moveTo(0, -0.62);
    cx.bezierCurveTo(0.42, -0.56, 0.52, -0.10, 0.40, 0.36);
    cx.bezierCurveTo(0.30, 0.72, -0.30, 0.72, -0.40, 0.36);
    cx.bezierCurveTo(-0.52, -0.10, -0.42, -0.56, 0, -0.62);
    cx.closePath();
    cx.fill();
    // 가슴 깃
    cx.strokeStyle = 'rgba(120,72,10,' + (a * 0.5) + ')';
    cx.lineWidth = 0.03;
    for (var f = 0; f < 3; f++) {
      cx.beginPath();
      cx.arc(0, 0.02 + f * 0.18, 0.20 - f * 0.03, 0.15, Math.PI - 0.15);
      cx.stroke();
    }
    // 머리
    cx.fillStyle = gb || 'rgba(238,192,104,' + a + ')';
    cx.beginPath();
    cx.moveTo(0, -1.22);
    cx.bezierCurveTo(0.44, -1.22, 0.50, -0.86, 0.44, -0.60);
    cx.bezierCurveTo(0.38, -0.44, -0.38, -0.44, -0.44, -0.60);
    cx.bezierCurveTo(-0.50, -0.86, -0.44, -1.22, 0, -1.22);
    cx.closePath();
    cx.fill();
    // 귀깃
    cx.beginPath();
    cx.moveTo(-0.40, -1.10); cx.lineTo(-0.62, -1.44); cx.lineTo(-0.16, -1.22); cx.closePath(); cx.fill();
    cx.beginPath();
    cx.moveTo(0.40, -1.10); cx.lineTo(0.62, -1.44); cx.lineTo(0.16, -1.22); cx.closePath(); cx.fill();
    // 얼굴 원판
    cx.fillStyle = 'rgba(255,248,222,' + (a * 0.92) + ')';
    cx.beginPath(); ell(-0.20, -0.88, 0.22, 0.22, 0); cx.fill();
    cx.beginPath(); ell(0.20, -0.88, 0.22, 0.22, 0); cx.fill();
    // 눈동자
    cx.fillStyle = 'rgba(40,22,6,' + a + ')';
    cx.beginPath(); cx.arc(-0.20, -0.88, 0.13, 0, TAU); cx.fill();
    cx.beginPath(); cx.arc(0.20, -0.88, 0.13, 0, TAU); cx.fill();
    // 눈 반짝임
    cx.fillStyle = 'rgba(255,255,255,' + (a * 0.95) + ')';
    cx.beginPath(); cx.arc(-0.24, -0.92, 0.05, 0, TAU); cx.fill();
    cx.beginPath(); cx.arc(0.16, -0.92, 0.05, 0, TAU); cx.fill();
    // 부리
    cx.fillStyle = 'rgba(255,186,70,' + a + ')';
    cx.beginPath();
    cx.moveTo(0, -0.80); cx.lineTo(-0.08, -0.62); cx.lineTo(0.08, -0.62);
    cx.closePath(); cx.fill();
    // 발
    cx.strokeStyle = 'rgba(255,206,120,' + a + ')';
    cx.lineWidth = 0.05;
    cx.beginPath();
    cx.moveTo(-0.12, 0.66); cx.lineTo(-0.14, 0.82);
    cx.moveTo(0.12, 0.66); cx.lineTo(0.14, 0.82);
    cx.stroke();
  }

  SHAPES.owl = function (it, qq) {
    var t = it.age;
    var u = clamp((t - it.delay) / it.fly, 0, 1);
    var e = easeOut(u);
    var x = lerp(it.x0, it.x1, e);
    var y = lerp(it.y0, it.y1, e) + Math.sin(t / 260) * it.size * 0.10;
    var s = it.size * (0.55 + 0.55 * Math.min(1, u * 2));
    var a = Math.min(1, u * 2.4) * (1 - clamp((t - 2100) / 280, 0, 1));
    if (a <= 0.005) return;
    var flap = Math.sin(t / 150) * 0.55;
    cx.save();
    cx.globalCompositeOperation = 'lighter';
    softGlow(x, y, s * 2.6, [255, 214, 130], 0.26 * a);
    cx.restore();
    cx.save();
    cx.translate(x, y);
    cx.rotate(Math.sin(t / 420) * 0.08 - 0.06);
    cx.scale(s, s);
    owlBody(a, flap);
    cx.restore();
    cx.globalAlpha = 1;
  };

  /* --- 5번: 먹구름 --- */

  SHAPES.stormcloud = function (it, qq) {
    var t = it.age;
    var a = it.alpha * (1 - clamp((t - 2150) / 250, 0, 1));
    var lit = 0;
    for (var i = 0; i < it.strikes.length; i++) {
      var d = t - it.strikes[i];
      if (d >= 0 && d < 260) lit = Math.max(lit, 1 - d / 260);
    }
    var bank = it.bank;
    cx.globalCompositeOperation = 'source-over';
    cx.globalAlpha = 1;
    for (var b = 0; b < bank.length; b++) {
      var p = bank[b];
      var cxp = p.x * W + Math.sin(t / 1400 + b) * W * 0.012;
      var cyp = p.y * H + Math.sin(t / 900 + b * 2) * H * 0.006;
      var rw = p.w * W, rh = p.h * H;
      var g = null;
      try {
        g = cx.createRadialGradient(cxp - rw * 0.2, cyp - rh * 0.4, rh * 0.1, cxp, cyp, Math.max(rw, rh));
        g.addColorStop(0, 'rgba(' + (46 + lit * 150) + ',' + (48 + lit * 160) + ',' + (82 + lit * 170) + ',' + (a * 0.98) + ')');
        g.addColorStop(0.55, 'rgba(' + (24 + lit * 90) + ',' + (24 + lit * 96) + ',' + (48 + lit * 110) + ',' + (a * 0.92) + ')');
        g.addColorStop(1, 'rgba(8,8,20,0)');
      } catch (e) { g = null; }
      cx.fillStyle = g || 'rgba(20,20,44,' + a + ')';
      cx.beginPath();
      ell(cxp, cyp, rw, rh, 0);
      cx.fill();
    }
    if (lit > 0) {
      cx.globalCompositeOperation = 'lighter';
      cx.globalAlpha = 1;
      softGlow(W * 0.5, H * 0.10, W * 0.9, [190, 220, 255], 0.22 * lit);
      cx.globalAlpha = 1;
      cx.globalCompositeOperation = 'source-over';
    }
  };

  /* --- 6번: 눈보라 소용돌이 --- */

  SHAPES.vortex = function (it, qq) {
    var t = it.age;
    var a = (1 - Math.pow(qq, 3)) * 0.9;
    var cxp = it.x, cyp = it.y;
    var spin = it.rot || 0;
    cx.globalCompositeOperation = 'lighter';
    var arms = 6;
    // 소용돌이 팔 — 화면을 크게 감아 도는 기류
    for (var i = 0; i < arms; i++) {
      cx.globalAlpha = a * 0.13;
      cx.strokeStyle = 'rgba(214,246,255,1)';
      cx.lineWidth = 2.6;
      cx.beginPath();
      for (var s = 0; s <= 30; s++) {
        var u = s / 30;
        var ang = spin * (1.5 - u) + i * TAU / arms + u * 3.8;
        var rad = U() * (0.05 + u * 0.60);
        var px = cxp + Math.cos(ang) * rad;
        var py = cyp + Math.sin(ang) * rad * 0.94;
        if (s === 0) cx.moveTo(px, py); else cx.lineTo(px, py);
      }
      cx.stroke();
    }
    // 가운데를 감싸 도는 눈보라 고리
    for (var r = 0; r < 3; r++) {
      var rr = U() * (0.16 + r * 0.16) * (0.9 + 0.1 * Math.sin(t / 400 + r));
      cx.globalAlpha = a * 0.16;
      cx.lineWidth = 1.6;
      cx.beginPath();
      cx.arc(cxp, cyp, rr, spin * (r % 2 ? -1.4 : 1.4) + r, spin * (r % 2 ? -1.4 : 1.4) + r + 4.2);
      cx.stroke();
    }
    cx.globalAlpha = 1;
  };

  /* --- 7번: 불타는 메테오 --- */

  SHAPES.meteor = function (it, qq) {
    var t = it.age;
    var u = clamp((t - it.t0) / (it.t1 - it.t0), 0, 1);
    var x = lerp(it.x0, it.x1, u);
    var y = lerp(it.y0, it.y1, u);
    var sp = it.size * (0.5 + 0.75 * u);
    var ang = Math.atan2(it.y1 - it.y0, it.x1 - it.x0);
    var a = 1;
    cx.save();
    cx.translate(x, y);
    cx.rotate(ang);
    cx.globalCompositeOperation = 'lighter';
    // 꼬리 — 뒤로 갈수록 사라지는 긴 불꽃
    var tail = sp * 7;
    var grd = null;
    try {
      grd = cx.createLinearGradient(0, 0, -tail, 0);
      grd.addColorStop(0, 'rgba(255,250,220,.95)');
      grd.addColorStop(0.12, 'rgba(255,206,110,.85)');
      grd.addColorStop(0.45, 'rgba(255,110,40,.55)');
      grd.addColorStop(1, 'rgba(140,20,4,0)');
    } catch (e) { grd = null; }
    for (var layer = 0; layer < 2; layer++) {
      var wdt = sp * (layer ? 0.7 : 1.25);
      cx.fillStyle = layer ? 'rgba(255,236,170,.85)' : (grd || 'rgba(255,140,50,.7)');
      cx.beginPath();
      cx.moveTo(sp * 0.6, 0);
      cx.bezierCurveTo(-tail * 0.2, -wdt, -tail * 0.7, -wdt * 0.5, -tail, 0);
      cx.bezierCurveTo(-tail * 0.7, wdt * 0.5, -tail * 0.2, wdt, sp * 0.6, 0);
      cx.fill();
    }
    cx.restore();

    // 핵 — 하얀 심 + 주황 테두리
    cx.globalCompositeOperation = 'lighter';
    var gc = null;
    try {
      gc = cx.createRadialGradient(x, y, 0, x, y, sp * 1.9);
      gc.addColorStop(0, 'rgba(255,255,246,1)');
      gc.addColorStop(0.32, 'rgba(255,232,150,.98)');
      gc.addColorStop(0.62, 'rgba(255,140,50,.72)');
      gc.addColorStop(1, 'rgba(180,30,10,0)');
    } catch (e) { gc = null; }
    cx.globalAlpha = a;
    cx.fillStyle = gc || 'rgba(255,200,110,.9)';
    cx.beginPath();
    cx.arc(x, y, sp * 1.9, 0, TAU);
    cx.fill();
    cx.globalAlpha = 1;
    cx.globalCompositeOperation = 'source-over';
  };

  /* --- 8번: 유리 물약병 --- */

  SHAPES.flask = function (it, qq) {
    var t = it.age;
    var rise = easeOut(clamp(t / 700, 0, 1));
    var burst = clamp((t - it.burstAt) / 100, 0, 1);
    if (burst >= 1) return;
    var x = it.x, y = lerp(H * 1.08, H * 0.42, rise);
    var s = it.size * (0.42 + 0.58 * rise) * (1 + burst * 0.30);
    var wob = Math.sin(t / 95) * 0.13 * (1 - rise * 0.45) + Math.sin(t / 260) * 0.04;
    var a = 1 - burst;
    cx.save();
    cx.translate(x, y);
    cx.rotate(wob);
    cx.scale(s, s);
    cx.globalAlpha = a;

    // 병 뒤 광
    cx.globalCompositeOperation = 'lighter';
    softGlow(0, 0.15, 1.9, [255, 170, 220], 0.30 * a);
    cx.globalCompositeOperation = 'source-over';

    // 목
    cx.fillStyle = 'rgba(214,240,255,.26)';
    cx.strokeStyle = 'rgba(238,252,255,.95)';
    cx.lineWidth = 0.055;
    cx.beginPath();
    cx.moveTo(-0.30, -1.44);
    cx.lineTo(-0.30, -0.62);
    cx.bezierCurveTo(-0.30, -0.30, -0.98, -0.20, -0.98, 0.30);
    cx.bezierCurveTo(-0.98, 0.86, -0.54, 1.02, 0, 1.02);
    cx.bezierCurveTo(0.54, 1.02, 0.98, 0.86, 0.98, 0.30);
    cx.bezierCurveTo(0.98, -0.20, 0.30, -0.30, 0.30, -0.62);
    cx.lineTo(0.30, -1.44);
    cx.closePath();
    cx.fill();
    cx.stroke();

    // 액체 — 아래쪽을 채운다
    cx.save();
    cx.beginPath();
    cx.moveTo(-0.30, -0.62);
    cx.bezierCurveTo(-0.30, -0.30, -0.98, -0.20, -0.98, 0.30);
    cx.bezierCurveTo(-0.98, 0.86, -0.54, 1.02, 0, 1.02);
    cx.bezierCurveTo(0.54, 1.02, 0.98, 0.86, 0.98, 0.30);
    cx.bezierCurveTo(0.98, -0.20, 0.30, -0.30, 0.30, -0.62);
    cx.closePath();
    cx.clip();
    var gl = null;
    try {
      gl = cx.createLinearGradient(0, -0.1, 0, 1.0);
      gl.addColorStop(0, 'rgba(255,140,214,.92)');
      gl.addColorStop(0.55, 'rgba(206,110,240,.92)');
      gl.addColorStop(1, 'rgba(120,240,196,.95)');
    } catch (e) { gl = null; }
    cx.fillStyle = gl || 'rgba(240,140,220,.9)';
    cx.fillRect(-1.1, 0.02, 2.2, 1.2);
    // 액체 표면
    cx.fillStyle = 'rgba(255,230,250,.75)';
    cx.beginPath();
    ell(0, 0.03 + Math.sin(t / 120) * 0.02, 0.86, 0.10, 0);
    cx.fill();
    // 보글보글 — 병 안에서 올라오는 방울
    cx.globalCompositeOperation = 'lighter';
    for (var i = 0; i < 7; i++) {
      var ph = (t / 620 + i * 0.37) % 1;
      var bx = Math.sin(t / 300 + i * 2.1) * 0.55;
      var by = 0.95 - ph * 0.95;
      var br = (0.05 + (i % 3) * 0.035) * (0.4 + ph);
      cx.fillStyle = 'rgba(255,255,255,' + (0.55 * (1 - ph)) + ')';
      cx.beginPath();
      cx.arc(bx, by, br, 0, TAU);
      cx.fill();
    }
    cx.restore();

    // 코르크와 입구
    cx.fillStyle = 'rgba(168,116,66,1)';
    cx.beginPath();
    cx.moveTo(-0.34, -1.44); cx.lineTo(0.34, -1.44);
    cx.lineTo(0.30, -1.80); cx.lineTo(-0.30, -1.80);
    cx.closePath(); cx.fill();
    cx.strokeStyle = 'rgba(255,214,150,.6)';
    cx.lineWidth = 0.04;
    cx.stroke();
    cx.strokeStyle = 'rgba(234,250,255,.9)';
    cx.lineWidth = 0.06;
    cx.beginPath();
    cx.moveTo(-0.34, -1.44); cx.lineTo(0.34, -1.44);
    cx.stroke();

    // 유리 하이라이트
    cx.strokeStyle = 'rgba(255,255,255,.7)';
    cx.lineWidth = 0.07;
    cx.beginPath();
    cx.arc(-0.30, 0.20, 0.44, Math.PI * 0.72, Math.PI * 1.18);
    cx.stroke();

    cx.restore();

    // 나팔꽃처럼 피어오르는 빛
    cx.globalCompositeOperation = 'lighter';
    cx.globalAlpha = 1;
    softGlow(x, y, s * 1.7, [255, 190, 240], 0.22 * a);
    cx.globalAlpha = 1;
    cx.globalCompositeOperation = 'source-over';
  };

  /* --- 부엉이 투시 광선 --- */

  SHAPES.beam = function (it, qq) {
    var t = it.age;
    var grow = clamp((t - it.t0) / 260, 0, 1);
    var fade = 1 - clamp((t - it.t1) / 260, 0, 1);
    var a = (it.alpha || 0.8) * grow * fade;
    if (a <= 0.01) return;
    var x0 = it.x0, y0 = it.y0, x1 = it.x1, y1 = it.y1;
    var wide = it.width * grow;
    cx.globalCompositeOperation = 'lighter';
    var g = null;
    try {
      g = cx.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, 'rgba(255,246,206,' + (a * 0.92) + ')');
      g.addColorStop(0.5, 'rgba(255,214,120,' + (a * 0.5) + ')');
      g.addColorStop(1, 'rgba(255,196,80,' + (a * 0.14) + ')');
    } catch (e) { g = null; }
    cx.fillStyle = g || 'rgba(255,226,150,' + a + ')';
    cx.beginPath();
    cx.moveTo(x0 - 6, y0);
    cx.lineTo(x0 + 6, y0);
    cx.lineTo(x1 + wide, y1);
    cx.lineTo(x1 - wide, y1);
    cx.closePath();
    cx.fill();
    // 훑고 지나가는 고리
    for (var i = 0; i < 3; i++) {
      var u = ((t / 520) + i * 0.33) % 1;
      var cy2 = lerp(y0, y1, u);
      var cw = lerp(8, wide, u);
      cx.globalAlpha = a * 0.7 * (1 - Math.abs(u - 0.5) * 1.2);
      cx.strokeStyle = 'rgba(255,250,220,1)';
      cx.lineWidth = 2;
      cx.beginPath();
      ell((x0 + x1) / 2, cy2, cw * 0.55, cw * 0.20, 0);
      cx.stroke();
    }
    cx.globalAlpha = 1;
    cx.globalCompositeOperation = 'source-over';
  };

  /* ---------- 화면 효과 ---------- */

  function flash(c, a, ms) { add({ k: 'flash', c: c, a: a, ttl: ms || 260, bg: true, keep: true }); }
  function vignette(c, a, ms) { add({ k: 'vignette', c: c, a: a, ttl: ms || 1200, bg: true, keep: true }); }

  function ring(x, y, r0, r1, c, ms, w) {
    add({ k: 'ring', x: x, y: y, r0: r0, r1: r1, c: c, ttl: ms || 700, w: w || 3 });
  }

  function sparks(x, y, n, o) {
    o = o || {};
    for (var i = 0; i < n; i++) {
      var ang = o.ang === undefined ? rand(0, TAU) : rand(o.ang - (o.spread || 0.6), o.ang + (o.spread || 0.6));
      var sp = rand(o.min || 60, o.max || 240);
      add({
        k: o.kind || 'spark', x: x + rand(-6, 6), y: y + rand(-6, 6),
        vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp + (o.up || 0),
        ttl: rand(o.life ? o.life * 0.7 : 420, o.life || 720),
        size: rand(o.size ? o.size * 0.7 : 1.6, o.size || 3.2),
        c: pick(o.pal || [[255, 255, 255]]), grav: o.grav === undefined ? 220 : o.grav,
        drag: o.drag === undefined ? 0.965 : o.drag
      });
    }
  }

  function embers(x, y, n, o) {
    o = o || {};
    for (var i = 0; i < n; i++) {
      var ang = o.ang === undefined ? rand(0, TAU) : rand(o.ang - (o.spread || 0.9), o.ang + (o.spread || 0.9));
      var sp = rand(o.min || 70, o.max || 300);
      add({
        k: 'ember', x: x + rand(-10, 10), y: y + rand(-10, 10),
        vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - rand(10, 70),
        ttl: rand(420, o.life || 900), size: rand(o.size ? o.size * 0.6 : 2.2, o.size || 5),
        c: pick(o.pal), c2: o.c2 || [120, 24, 8], grav: o.grav === undefined ? -40 : o.grav,
        drag: 0.955
      });
    }
  }

  // 여러 번에 나눠 무언가를 터뜨리는 예약 장치
  function cue(marks, ttl) {
    var it = {
      k: 'none', x: W / 2, y: H / 2, ttl: ttl || CHAR_MS, keep: true,
      marks: marks, next: 0
    };
    it.step = function (self) {
      while (self.next < self.marks.length && self.age >= self.marks[self.next][0]) {
        var fn = self.marks[self.next][1];
        self.next++;
        try { fn(); } catch (e) { lastError = String(e); }
      }
    };
    return add(it);
  }

  // 매 프레임 일정 비율로 파티클을 뿜는 장치
  function emit(rateMs, fn, ttl) {
    var it = { k: 'none', x: W / 2, y: H / 2, ttl: ttl || CHAR_MS, keep: true, acc: 0, rate: rateMs };
    // 서자마자 화면이 비어 보이지 않게 몇 개는 곧바로 뿌린다
    for (var i0 = 0; i0 < 5; i0++) { try { fn(0); } catch (e0) {} }
    it.step = function (self, dt) {
      self.acc += dt * 1000;
      var guard = 0;
      while (self.acc >= self.rate && guard++ < 12) {
        self.acc -= self.rate;
        try { fn(self.age); } catch (e) { lastError = String(e); }
      }
    };
    return add(it);
  }

  function shake(level) {
    if (reduce || !appNode || !appNode.classList) return;
    var strong = level === 'strong';
    try {
      appNode.classList.remove('vshake', 'vshake-strong');
      void appNode.offsetWidth;
      appNode.classList.add(strong ? 'vshake-strong' : 'vshake');
      if (shakeTimer) clearTimeout(shakeTimer);
      shakeTimer = setTimeout(function () {
        try { appNode.classList.remove('vshake', 'vshake-strong'); } catch (e) {}
      }, strong ? 620 : 480);
    } catch (e) {}
  }

  /* ---------- 주문별 그림 ---------- */

  var PAL = {
    fire: [[255, 214, 120], [255, 138, 61], [255, 90, 46], [255, 243, 196]],
    shadow: [[176, 123, 255], [122, 59, 255], [224, 179, 255], [96, 33, 170]],
    heal: [[142, 247, 193], [79, 214, 160], [255, 233, 168], [255, 255, 255]],
    owl: [[255, 217, 138], [247, 194, 87], [255, 246, 216], [199, 155, 255]],
    bolt: [[191, 233, 255], [111, 211, 255], [255, 255, 255], [138, 168, 255]],
    frost: [[191, 234, 255], [127, 216, 255], [255, 255, 255], [154, 212, 255]],
    potion: [[255, 158, 216], [142, 247, 193], [255, 208, 234], [199, 255, 232]],
    smoke: [[150, 150, 165], [110, 110, 125], [190, 190, 200]],
    gold: [[255, 226, 150], [255, 190, 80], [255, 255, 220]]
  };

  /* ---------- 1번 용용이의 분노 ---------- */

  function blast(x, y, opts) {
    opts = opts || {};
    var i;
    flash([255, 180, 110], 0.26, 260);
    embers(x, y, opts.embers || 70, { pal: PAL.fire, min: 120, max: 620, life: 1050, size: 7.5, grav: 110 });
    sparks(x, y, opts.sparks || 40, { pal: PAL.fire, min: 260, max: 860, size: 3.2, life: 760, grav: 460 });
    ring(x, y, 8, Math.max(W, H) * 0.85, [255, 150, 70], 820, 9);
    ring(x, y, 5, Math.max(W, H) * 0.55, [255, 240, 190], 620, 5);
    ring(x, y, 4, Math.max(W, H) * 0.3, [255, 255, 255], 420, 3);
    add({ k: 'glow', x: x, y: y, size: Math.max(W, H) * 0.34, c: [255, 172, 84], a: 0.42, ttl: 820 });
    for (i = 0; i < (opts.smoke || 14); i++) {
      add({
        k: 'smoke', x: x + rand(-W * 0.14, W * 0.14), y: y + rand(-20, 40),
        vx: rand(-60, 60), vy: rand(-140, -40), ttl: rand(700, 1100),
        size: rand(14, 30), c: [70, 62, 74], a: 0.4, grav: -40, drag: 0.95, ph: rand(0, TAU)
      });
    }
    for (i = 0; i < (opts.flames || 12); i++) {
      add({
        k: 'flame', x: x + rand(-W * 0.22, W * 0.22), y: y + rand(-10, 60),
        vy: rand(-H * 0.30, -H * 0.10), vx: rand(-40, 40),
        ttl: rand(600, 950), size: rand(W * 0.07, W * 0.17), c: pick(PAL.fire),
        ph: rand(0, TAU), drag: 0.99
      });
    }
    vignette([120, 30, 10], 0.15, 1100);
  }

  function dragon(from, to) {
    var i;
    add({ k: 'heatwave', ttl: CHAR_MS, bg: true, c: [255, 74, 36], a: 0.40, keep: true });
    add({ k: 'vignette', ttl: CHAR_MS, bg: true, c: [130, 16, 26], a: 0.32, keep: true });
    flash([255, 140, 60], 0.30, 420);
    shake('strong');

    // 용 — 화면 아래에서 솟아오른다
    var drag = add({ k: 'dragon', ttl: CHAR_MS, keep: true, to: to, from: from, mouth: { x: W * 0.4, y: H * 0.5 } });

    // 주둥이 앞에서 터지는 첫 불티
    embers(W * 0.42, H * 0.46, 18, { pal: PAL.fire, min: 100, max: 340, life: 700, size: 4, grav: 60 });

    // 아래에서 끓어오르는 불티 폭풍
    emit(46, function (age) {
      var m = drag.mouth || { x: W * 0.35, y: H * 0.5 };
      // 절반은 화면 아래에서, 절반은 주둥이 앞에서
      if (age < 900 || Math.random() < 0.5) {
        add({
          k: 'ember', x: rand(-10, W + 10), y: rand(H * 0.55, H * 1.04),
          vx: rand(-80, 80), vy: rand(-H * 0.5, -H * 0.16),
          ttl: rand(600, 1200), size: rand(2, 6.5), c: pick(PAL.fire), c2: [130, 26, 8],
          grav: -80, drag: 0.99
        });
      } else {
        var ang = Math.atan2(to.y - m.y, to.x - m.x) + rand(-0.34, 0.34);
        var sp = rand(300, 900);
        var uu = Math.pow(Math.random(), 0.6);
        var fx = m.x + (to.x - m.x) * uu + rand(-16, 16);
        var fy = m.y + (to.y - m.y) * uu + rand(-16, 16);
        if (Math.random() < 0.42) {
          add({
            k: 'flame', x: fx, y: fy, vx: rand(-30, 30), vy: rand(-60, 20),
            ttl: rand(200, 420), size: rand(16, 44), c: pick(PAL.fire),
            ph: rand(0, TAU), drag: 0.95, grav: -20
          });
        } else {
          add({
            k: 'spark', x: fx, y: fy,
            vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
            ttl: rand(240, 520), size: rand(1.8, 4.6), c: pick(PAL.fire), c2: [140, 30, 8],
            grav: -30, drag: 0.94, ph: rand(0, TAU)
          });
        }
      }
    }, 2050);

    cue([
      [900, function () { shake('strong'); ring(to.x, to.y, 6, Math.max(W, H) * 0.34, [255, 220, 160], 420, 3); }],
      [1130, function () { blast(to.x, to.y, { embers: 76, sparks: 44, flames: 14, smoke: 14 }); shake('strong'); }],
      [1560, function () {
        embers(to.x, to.y, 34, { pal: PAL.fire, min: 100, max: 420, life: 900, size: 6, grav: 40 });
        ring(to.x, to.y, 10, Math.max(W, H) * 0.5, [255, 170, 90], 620, 5);
      }],
      [1980, function () {
        flash([255, 120, 50], 0.18, 260);
        embers(to.x, to.y, 26, { pal: PAL.fire, min: 80, max: 320, life: 520, size: 5, grav: 60 });
      }]
    ], CHAR_MS);

    // 주둥이 앞 잔불
    for (i = 0; i < 16; i++) {
      add({
        k: 'flame', x: rand(W * 0.10, W * 0.62), y: H * rand(0.62, 0.96),
        vx: rand(-40, 40), vy: rand(-H * 0.30, -H * 0.10),
        ttl: rand(900, 1500), size: rand(W * 0.08, W * 0.20), c: pick(PAL.fire),
        ph: rand(0, TAU), drag: 0.995
      });
    }
  }

  /* ---------- 2번 어둠의 방랑자 ---------- */

  function shadow(from, to) {
    var i;
    add({ k: 'voidfield', ttl: CHAR_MS, bg: true, c: [96, 40, 170], a: 0.68, rot: 0, spin: 0.4, keep: true });
    vignette([70, 16, 130], 0.58, CHAR_MS);
    flash([120, 80, 200], 0.16, 300);
    shake('soft');

    // 사방 가장자리에서 뻗어나오는 그림자 촉수
    for (i = 0; i < 18; i++) {
      var edge = i % 4;
      var x0, y0;
      if (edge === 0) { x0 = rand(0, W); y0 = -24; }
      else if (edge === 1) { x0 = W + 24; y0 = rand(0, H); }
      else if (edge === 2) { x0 = rand(0, W); y0 = H + 24; }
      else { x0 = -24; y0 = rand(0, H); }
      add({
        k: 'tendril', x0: x0, y0: y0,
        x1: to.x + rand(-34, 34), y1: to.y + rand(-26, 26),
        ttl: rand(1500, CHAR_MS), w: rand(3, 10), c: pick(PAL.shadow),
        ph: rand(0, TAU), amp: rand(30, 100), a: 0.85
      });
    }

    // 유령 4마리 — 아래에서 기어올라 상대를 덮친다
    for (i = 0; i < 4; i++) {
      add({
        k: 'ghost', keep: true, ttl: CHAR_MS - 120,
        delay: 120 + i * 160, rise: 900,
        x0: W * (0.18 + i * 0.24) + rand(-20, 20), y0: H * 1.05,
        x1: to.x + rand(-W * 0.28, W * 0.28), y1: to.y + rand(-H * 0.10, H * 0.12),
        sway: rand(-W * 0.14, W * 0.14), lift: rand(H * 0.16, H * 0.34),
        size: rand(U() * 0.10, U() * 0.15), alpha: rand(0.7, 0.95), seed: rand(0, TAU)
      });
    }

    // 상대를 감싸는 소용돌이
    for (i = 0; i < 12; i++) {
      add({
        k: 'ribbon', x: to.x + rand(-28, 28), y: to.y + rand(-10, 20), r: rand(W * 0.14, W * 0.42),
        turns: rand(1.0, 2.0), ttl: rand(1400, CHAR_MS), w: rand(2.5, 5.5),
        c: pick(PAL.shadow), a: 0.85, ph: rand(0, TAU), rise: 40
      });
    }

    cue([
      [900, function () {
        embers(to.x, to.y, 30, { pal: PAL.shadow, min: 70, max: 320, life: 1000, size: 5, grav: -80 });
        ring(to.x, to.y, 6, Math.max(W, H) * 0.42, [150, 90, 255], 700, 4);
        shake('soft');
      }]
    ], CHAR_MS);

    // 생명 구슬이 화면을 가로질러 상대 → 나에게로
    var f0 = { x: to.x, y: to.y }, f1 = { x: from.x, y: from.y };
    var mx = (f0.x + f1.x) / 2 + rand(-W * 0.12, W * 0.12);
    var my = (f0.y + f1.y) / 2 + rand(-H * 0.16, H * 0.16);
    var lifeTtl = 900;
    var orb = { k: 'proj', x: f0.x, y: f0.y, size: 15, c: [190, 130, 255], ttl: 2500 };
    var started = false;
    orb.step = function (it) {
      var t = it.age - 1150;
      if (t < 0) { it.x = f0.x; it.y = f0.y; return; }
      if (!started) { started = true; it.ttl = it.age + lifeTtl; }
      var u = clamp(t / lifeTtl, 0, 1);
      var e = easeOut(u), iu = 1 - e;
      var px = iu * iu * f0.x + 2 * iu * e * mx + e * e * f1.x;
      var py = iu * iu * f0.y + 2 * iu * e * my + e * e * f1.y;
      it.vx = (px - it.x) * 60; it.vy = (py - it.y) * 60;
      it.x = px; it.y = py;
      it.size = 16 - 4 * u;
      if (Math.random() < 0.85) {
        add({
          k: 'ember', x: it.x, y: it.y, vx: rand(-40, 40), vy: rand(-40, 40),
          ttl: rand(300, 620), size: rand(1.6, 4), c: pick(PAL.shadow), c2: [40, 12, 70],
          grav: -30, drag: 0.92
        });
      }
      if (u >= 1) {
        sparks(f1.x, f1.y, 20, { pal: PAL.shadow, min: 60, max: 220, life: 700, size: 2.8, grav: -90 });
        ring(f1.x, f1.y, 2, Math.max(W, H) * 0.28, [190, 140, 255], 700, 4);
      }
    };
    add(orb);
    add({ k: 'glow', x: to.x, y: to.y, size: Math.max(W, H) * 0.22, c: [120, 60, 220], a: 0.35, ttl: 1600 });
  }

  /* ---------- 3번 기분 좋은 바람 ---------- */

  function heal(from) {
    var i;
    add({ k: 'pastel', ttl: CHAR_MS, bg: true, a: 0.46, keep: true });
    flash([200, 255, 230], 0.16, 340);

    // 초승달과 별
    add({ k: 'moon', x: W * 0.80, y: H * 0.12, r: U() * 0.085, alpha: 0.95, ttl: CHAR_MS, keep: true });
    for (i = 0; i < 44; i++) {
      add({
        k: 'star', x: rand(0, W), y: rand(0, H * 0.72), vx: rand(-14, 14), vy: rand(-20, 10),
        ttl: rand(1200, CHAR_MS), size: rand(1.6, 4.4), c: pick(PAL.heal), grav: 0, drag: 0.999,
        rot: rand(0, 3), spin: rand(-2.2, 2.2)
      });
    }

    // 포근한 구름 5덩이
    for (i = 0; i < 5; i++) {
      var cyy = H * (0.10 + i * 0.17) + rand(-16, 16);
      add({
        k: 'cloud', ttl: CHAR_MS, keep: true,
        x: W * rand(-0.15, 0.25), y: cyy, w: W * rand(0.50, 0.78), h: U() * rand(0.09, 0.14),
        vx: rand(30, 66), ph: rand(0, TAU), puffs: 7,
        c: i % 2 ? [255, 200, 230] : [190, 210, 255], c2: [198, 240, 222], alpha: 0.62
      });
    }

    // 화면을 쓸고 가는 바람 리본
    for (i = 0; i < 10; i++) {
      add({
        k: 'sweepribbon', y: H * rand(0.14, 0.92), ttl: rand(1500, CHAR_MS),
        amp: rand(22, 76), w: rand(3, 10), dir: i % 2 ? 1 : -1, slant: rand(-90, 90),
        c: i % 2 ? PAL.heal[0] : PAL.heal[2], a: 0.9, ph: rand(0, TAU)
      });
    }
    for (i = 0; i < 6; i++) {
      add({
        k: 'ribbon', x: from.x + rand(-16, 16), y: from.y + rand(-10, 14), r: rand(W * 0.22, W * 0.55),
        turns: rand(1.2, 2.2), ttl: rand(1400, CHAR_MS), w: rand(2.4, 5.5),
        c: i % 2 ? PAL.heal[0] : PAL.heal[2], a: 0.9, ph: rand(0, TAU), rise: 50
      });
    }

    // 하트와 반짝임이 화면 가득 떠오른다
    for (i = 0; i < 12; i++) {
      add({
        k: 'heart', ch: i % 2 ? '💗' : '💚', x: rand(16, W - 16), y: H + rand(10, 80),
        ttl: rand(1600, CHAR_MS), size: rand(16, 30), ph: rand(0, TAU),
        vx: rand(-20, 20), vy: rand(-H * 0.42, -H * 0.24), grav: -30, drag: 0.995, rise: H * 0.7
      });
    }
    emit(80, function () {
      add({
        k: Math.random() < 0.6 ? 'star' : 'ember', x: rand(0, W), y: H * rand(0.6, 1.02),
        vx: rand(-60, 60), vy: rand(-H * 0.34, -H * 0.10),
        ttl: rand(900, 1500), size: rand(2, 5.6), c: pick(PAL.heal),
        grav: -30, drag: 0.985, rot: rand(0, 3), spin: rand(-2.4, 2.4)
      });
    }, 2100);

    cue([
      [300, function () {
        ring(from.x, from.y, 6, Math.max(W, H) * 0.42, [110, 232, 178], 900, 3);
        ring(from.x, from.y, 4, Math.max(W, H) * 0.22, [255, 236, 176], 700, 2);
      }],
      [1200, function () {
        ring(from.x, from.y, 10, Math.max(W, H) * 0.55, [168, 244, 214], 900, 3);
        add({ k: 'glow', x: from.x, y: from.y, size: Math.max(W, H) * 0.34, c: [180, 255, 220], a: 0.38, ttl: 900 });
      }]
    ], CHAR_MS);
    add({ k: 'glow', x: from.x, y: from.y, size: Math.max(W, H) * 0.3, c: [150, 250, 200], a: 0.34, ttl: 1500 });
  }

  /* ---------- 4번 부엉부엉 통신 ---------- */

  function owl(from, to) {
    var i;
    add({ k: 'nightglow', ttl: CHAR_MS, bg: true, a: 0.74, keep: true });
    flash([255, 226, 150], 0.20, 340);
    shake('soft');

    var R = Math.min(W, H) * 0.46;
    var cxo = clamp(to.x, W * 0.3, W * 0.7);
    var cyo = clamp(to.y + H * 0.02, H * 0.30, H * 0.54);
    add({ k: 'circle', x: cxo, y: cyo, r: R, ttl: CHAR_MS, c: [255, 217, 138], a: 0.95, rot: 0, spin: 1.1, keep: true });
    add({ k: 'circle', x: cxo, y: cyo, r: R * 0.62, ttl: CHAR_MS - 100, c: [255, 246, 216], a: 0.7, rot: 2, spin: -1.7, keep: true });

    for (i = 0; i < 16; i++) {
      var ang = (i / 16) * TAU;
      add({
        k: 'rune', x: cxo + Math.cos(ang) * R * 0.94, y: cyo + Math.sin(ang) * R * 0.86,
        size: rand(11, 20), ttl: rand(1200, CHAR_MS), c: pick(PAL.owl), rot: rand(0, 3), spin: rand(-3, 3)
      });
    }

    // 금빛 부엉이가 날아온다
    var owlX = cxo + R * 0.34;
    var owlY = cyo - R * 0.82;
    add({
      k: 'owl', keep: true, ttl: CHAR_MS - 140, delay: 100, fly: 860,
      x0: W + U() * 0.34, y0: H * 0.04, x1: owlX, y1: owlY,
      size: U() * 0.125
    });

    // 부엉이 눈 → 비밀의 돌로 내리쬐는 투시 광선
    add({
      k: 'beam', keep: true, ttl: CHAR_MS - 120, t0: 1060, t1: 2160,
      x0: owlX, y0: owlY + U() * 0.055,
      x1: to.x, y1: to.y + H * 0.13,
      width: W * 0.20, alpha: 0.9
    });

    for (i = 0; i < 64; i++) {
      add({
        k: 'star', x: rand(0, W), y: rand(0, H), vx: rand(-40, 40), vy: rand(-H * 0.16, -20),
        ttl: rand(900, CHAR_MS), size: rand(1.8, 5), c: pick(PAL.owl), grav: 10, drag: 0.99,
        rot: rand(0, 3), spin: rand(-3, 3)
      });
    }
    embers(cxo, cyo, 26, { pal: PAL.gold, min: 60, max: 260, life: 1000, size: 4, grav: -50 });
    ring(cxo, cyo, 8, Math.max(W, H) * 0.55, [255, 217, 138], 900, 4);
    add({ k: 'glow', x: cxo, y: cyo, size: Math.max(W, H) * 0.34, c: [255, 226, 150], a: 0.4, ttl: 1600 });

    cue([
      [1100, function () {
        flash([255, 236, 170], 0.22, 300);
        ring(to.x, to.y, 4, Math.max(W, H) * 0.26, [255, 246, 214], 620, 3);
      }],
      [1600, function () {
        sparks(to.x, to.y, 24, { pal: PAL.gold, min: 60, max: 260, size: 2.6, life: 800, grav: -40 });
      }]
    ], CHAR_MS);
  }

  /* ---------- 5번 번개 폭풍 ---------- */

  function boltStrike(to, big) {
    var b, i;
    var n = big ? 3 : 2;
    for (b = 0; b < n; b++) {
      var sx = W * (0.06 + 0.88 * Math.random()) + rand(-W * 0.04, W * 0.04);
      var ex = to.x + rand(-W * 0.26, W * 0.26);
      var pts = [[sx, -30]];
      var steps = 17;
      for (i = 1; i <= steps; i++) {
        var u = i / steps;
        pts.push([
          sx + (ex - sx) * u + (i === steps ? 0 : rand(-W * 0.055, W * 0.055)),
          -30 + (H + 60) * u + (i === steps ? 0 : rand(-12, 12))
        ]);
      }
      add({
        k: 'bolt', pts: pts, c: PAL.bolt[1], ttl: big && b === 0 ? 620 : rand(280, 480),
        jitter: W * 0.012, flicker: true, wide: big && b === 0 ? 16 : 10, thin: big && b === 0 ? 4.4 : 2.8
      });
      for (i = 0; i < 3; i++) {
        var bi = 2 + Math.floor(Math.random() * (steps - 3));
        var bx = pts[bi][0], by = pts[bi][1];
        add({
          k: 'bolt', c: PAL.bolt[3], ttl: rand(200, 380), jitter: W * 0.01, wide: 6, thin: 1.8,
          pts: [[bx, by], [bx + rand(-W * 0.10, W * 0.10), by + rand(30, 90)],
                [bx + rand(-W * 0.16, W * 0.16), by + rand(80, 190)]]
        });
      }
    }
    for (i = 0; i < (big ? 44 : 24); i++) {
      add({
        k: 'spark', x: rand(0, W), y: rand(0, H * 0.9),
        vx: rand(-260, 260), vy: rand(-120, 420), ttl: rand(320, big ? 900 : 700),
        size: rand(1.4, 3.4), c: pick(PAL.bolt), grav: 320, drag: 0.96
      });
    }
    ring(to.x, to.y, 6, Math.max(W, H) * (big ? 0.55 : 0.36), [170, 220, 255], big ? 620 : 460, big ? 4 : 3);
    add({ k: 'glow', x: to.x, y: to.y, size: Math.max(W, H) * (big ? 0.34 : 0.22), c: [180, 230, 255], a: 0.5, ttl: big ? 700 : 480 });
  }

  function bolt(from, to) {
    var strikes = [140, 520, 980, 1480, 1980];
    add({ k: 'stormsky', ttl: CHAR_MS, bg: true, a: 0.95, keep: true });
    add({
      k: 'stormcloud', ttl: CHAR_MS - 100, keep: true, alpha: 0.92, strikes: strikes,
      bank: [
        { x: 0.05, y: 0.02, w: 0.55, h: 0.13 }, { x: 0.42, y: -0.02, w: 0.62, h: 0.14 },
        { x: 0.82, y: 0.04, w: 0.58, h: 0.12 }, { x: 0.24, y: 0.10, w: 0.46, h: 0.09 },
        { x: 0.64, y: 0.11, w: 0.50, h: 0.10 }, { x: 0.95, y: 0.16, w: 0.42, h: 0.08 }
      ]
    });
    flash([225, 245, 255], 0.42, 180);
    shake('strong');
    boltStrike(to, false);

    // 빗줄기
    emit(38, function () {
      add({
        k: 'streak', x: rand(-40, W + 40), y: rand(-40, H * 0.8),
        vx: rand(-260, 120), vy: rand(900, 1500), ttl: rand(220, 420),
        size: rand(0.9, 2.0), len: 0.018, c: [190, 226, 255], grav: 0, drag: 1
      });
    }, 2100);

    var k = 1;
    cue([
      [520, function () { flash([200, 235, 255], 0.22, 220); boltStrike(to, false); shake('soft'); }],
      [980, function () { flash([210, 240, 255], 0.28, 260); boltStrike(to, true); shake('strong'); }],
      [1480, function () { flash([205, 238, 255], 0.24, 220); boltStrike(to, false); shake('soft'); }],
      [1980, function () { flash([220, 244, 255], 0.30, 240); boltStrike(to, true); shake('strong'); }]
    ], CHAR_MS);
    void k;

    ring(to.x, to.y, 4, Math.max(W, H) * 0.26, [255, 255, 255], 520, 3);
    vignette([80, 150, 255], 0.34, CHAR_MS);
  }

  /* ---------- 6번 눈보라 폭풍 ---------- */

  function blizzard(to) {
    var i, x, y;
    add({ k: 'coldfield', ttl: CHAR_MS, bg: true, a: 0.60, keep: true });
    add({ k: 'frostborder', ttl: CHAR_MS, bg: true, a: 0.85, keep: true });
    vignette([110, 200, 255], 0.34, CHAR_MS);
    flash([190, 236, 255], 0.24, 300);
    shake('soft');

    var cxp = W / 2, cyp = H * 0.45;
    // 화면 전체를 휘도는 소용돌이 기류
    add({ k: 'vortex', ttl: CHAR_MS, keep: true, x: cxp, y: cyp, rot: rand(0, TAU), spin: 2.6 });
    var vx = add({ k: 'vortex', ttl: CHAR_MS - 200, keep: true, x: cxp, y: cyp * 1.02, rot: rand(0, TAU), spin: -1.9 });
    vx.rot = rand(0, TAU);

    // 소용돌이에 휘말려 도는 눈송이·얼음 결정
    for (i = 0; i < 150; i++) {
      var ang = rand(0, TAU);
      var rad = rand(U() * 0.04, Math.max(W, H) * 0.66);
      x = cxp + Math.cos(ang) * rad;
      y = cyp + Math.sin(ang) * rad * 0.95;
      var tang = ang + Math.PI / 2;
      var sp = rand(120, 320);
      add({
        k: Math.random() < 0.55 ? 'snow' : 'crystal',
        x: x, y: y, vx: Math.cos(tang) * sp, vy: Math.sin(tang) * sp,
        ttl: rand(1200, CHAR_MS), size: rand(2.2, 11), c: pick(PAL.frost),
        rot: rand(0, 3), spin: rand(-5, 5), grav: -30, drag: 0.99
      });
    }
    // 위에서 쏟아지는 눈
    for (i = 0; i < 110; i++) {
      add({
        k: 'snow', x: rand(-20, W + 20), y: rand(-H * 0.5, H * 0.4),
        vx: rand(-140, 90), vy: rand(H * 0.30, H * 0.60), ttl: rand(1100, CHAR_MS),
        size: rand(1.1, 3.4), c: pick(PAL.frost), rot: rand(0, 3), spin: rand(-3, 3),
        grav: 40, drag: 0.999
      });
    }
    // 가로지르는 눈보라 줄기
    emit(34, function () {
      add({
        k: 'streak', x: rand(-60, W + 60), y: rand(-20, H + 20),
        vx: rand(-700, 700), vy: rand(-240, 240), ttl: rand(220, 460),
        size: rand(0.8, 1.8), len: 0.016, c: [235, 250, 255], grav: 0, drag: 1
      });
    }, 2100);

    cue([
      [420, function () {
        flash([215, 245, 255], 0.20, 260);
        ring(to.x, to.y, 6, Math.max(W, H) * 0.4, [180, 235, 255], 700, 5);
      }],
      [1120, function () {
        // 상대가 얼어붙는다 — 얼음 파편이 사방으로
        flash([235, 250, 255], 0.34, 300);
        sparks(to.x, to.y, 40, { pal: PAL.frost, min: 160, max: 560, size: 4, life: 900, grav: 120, kind: 'crystal' });
        ring(to.x, to.y, 8, Math.max(W, H) * 0.62, [150, 220, 255], 820, 7);
        ring(to.x, to.y, 4, Math.max(W, H) * 0.32, [255, 255, 255], 560, 4);
        add({ k: 'glow', x: to.x, y: to.y, size: Math.max(W, H) * 0.34, c: [170, 230, 255], a: 0.5, ttl: 900 });
        shake('soft');
      }],
      [1700, function () {
        sparks(to.x, to.y, 20, { pal: PAL.frost, min: 60, max: 260, size: 3, life: 700, grav: -40 });
      }]
    ], CHAR_MS);
    ring(to.x, to.y, 8, Math.max(W, H) * 0.55, [150, 220, 255], 800, 5);
  }

  /* ---------- 7번 불덩이 작렬 (메테오) ---------- */

  function fireball(from, to) {
    var i;
    add({ k: 'emberfield', ttl: CHAR_MS, bg: true, a: 0.40, keep: true });
    add({ k: 'heatwave', ttl: CHAR_MS, bg: true, c: [255, 90, 40], a: 0.30, keep: true });
    // 하늘이 메테오의 열로 달아오른다
    flash([255, 150, 70], 0.16, 240);
    add({ k: 'glow', x: W * 0.82, y: -H * 0.06, size: Math.max(W, H) * 0.5, c: [255, 150, 70], a: 0.5, ttl: 900 });
    ring(W * 0.82, H * 0.04, 6, Math.max(W, H) * 0.22, [255, 190, 110], 620, 3);

    // 하늘에서 대각선으로 떨어지는 메테오
    var x0 = clamp(W * 1.16, 0, W * 1.3), y0 = -H * 0.16;
    var t0 = 120, t1 = 1180;
    var met = add({
      k: 'meteor', keep: true, ttl: t1 + 40, t0: t0, t1: t1,
      x0: x0, y0: y0, x1: to.x, y1: to.y, size: U() * 0.075
    });
    // 밝은 심 — 메테오와 함께 날아간다
    var core = { k: 'proj', x: x0, y: y0, size: 26, c: [255, 170, 70], ttl: t1 + 40, keep: true };
    core.step = function (it) {
      var u = clamp((it.age - t0) / (t1 - t0), 0, 1);
      it.x = lerp(x0, to.x, u);
      it.y = lerp(y0, to.y, u);
      it.vx = (to.x - x0) / ((t1 - t0) / 1000);
      it.vy = (to.y - y0) / ((t1 - t0) / 1000);
      it.size = 22 + 16 * u;
    };
    add(core);

    // 메테오 꼬리에서 떨어지는 불씨·연기
    emit(40, function (age) {
      if (age < t0 || age > t1) return;
      var u = clamp((age - t0) / (t1 - t0), 0, 1);
      var px = lerp(x0, to.x, u) + rand(-14, 14);
      var py = lerp(y0, to.y, u) + rand(-14, 14);
      add({
        k: Math.random() < 0.62 ? 'ember' : 'smoke',
        x: px, y: py, vx: rand(-90, 90), vy: rand(-90, 40),
        ttl: rand(340, 760), size: Math.random() < 0.62 ? rand(2.4, 7) : rand(10, 24),
        c: pick(PAL.fire), c2: [140, 30, 8], a: 0.34, grav: 40, drag: 0.96, ph: rand(0, TAU)
      });
    }, 1900);
    void met;

    cue([
      [1180, function () {
        // 착탄 — 대폭발
        flash([255, 246, 210], 0.72, 260);
        flash([255, 170, 80], 0.5, 460);
        shake('strong');
        blast(to.x, to.y, { embers: 96, sparks: 60, flames: 20, smoke: 20 });
        ring(to.x, to.y, 10, Math.max(W, H) * 1.05, [255, 236, 190], 760, 7);
        // 하늘로 솟는 불기둥
        for (i = 0; i < 10; i++) {
          add({
            k: 'flame', x: to.x + rand(-W * 0.10, W * 0.10), y: to.y + rand(-10, 20),
            vy: rand(-H * 0.55, -H * 0.28), vx: rand(-30, 30),
            ttl: rand(700, 1100), size: rand(W * 0.10, W * 0.24), c: pick(PAL.fire),
            ph: rand(0, TAU), drag: 0.99
          });
        }
      }],
      [1560, function () {
        shake('soft');
        embers(to.x, to.y, 46, { pal: PAL.fire, min: 120, max: 520, life: 900, size: 6.5, grav: 120 });
        ring(to.x, to.y, 20, Math.max(W, H) * 0.8, [255, 150, 70], 700, 6);
      }],
      [2000, function () {
        flash([255, 130, 60], 0.20, 260);
        embers(to.x + rand(-40, 40), to.y + rand(-20, 20), 30, { pal: PAL.fire, min: 80, max: 360, life: 460, size: 5, grav: 160 });
      }]
    ], CHAR_MS);
  }

  /* ---------- 8번 마법 물약 ---------- */

  function potion(from, to) {
    var i;
    add({ k: 'shimmer', ttl: CHAR_MS, bg: true, a: 0.8, keep: true });
    flash([255, 200, 230], 0.18, 320);

    // 병이 떠올라 보글보글 끓는다
    add({
      k: 'flask', keep: true, ttl: CHAR_MS - 60, burstAt: 1250,
      x: clamp((from.x + to.x) / 2, W * 0.28, W * 0.72), y: H * 0.44, size: U() * 0.13
    });

    // 병 안에서 새어 나오는 향기
    for (i = 0; i < 46; i++) {
      add({
        k: 'bubble', x: rand(0, W), y: H * rand(0.55, 1.05),
        vx: rand(-24, 24), vy: rand(-H * 0.75, -H * 0.34),
        ttl: rand(1200, CHAR_MS), size: rand(2.6, 12), c: pick(PAL.potion),
        grav: -50, drag: 0.995, ph: rand(0, TAU)
      });
    }
    for (i = 0; i < 40; i++) {
      add({
        k: 'star', x: rand(0, W), y: rand(H * 0.3, H), vx: rand(-60, 60), vy: rand(-H * 0.24, -60),
        ttl: rand(1000, CHAR_MS), size: rand(1.8, 4.6), c: pick(PAL.potion), grav: -20, drag: 0.99,
        rot: rand(0, 3), spin: rand(-3, 3)
      });
    }

    cue([
      [1250, function () {
        // 병이 터진다 — 유리 파편 + 회복 오라
        flash([255, 240, 250], 0.42, 300);
        shake('soft');
        var fx0 = clamp((from.x + to.x) / 2, W * 0.28, W * 0.72), fy0 = H * 0.44;
        sparks(fx0, fy0, 40, { pal: [[255, 255, 255], [200, 240, 255], [255, 220, 250]], min: 120, max: 520, size: 3.4, life: 800, grav: 420, kind: 'crystal' });
        for (i = 0; i < 60; i++) {
          add({
            k: 'bubble', x: fx0 + rand(-30, 30), y: fy0 + rand(-30, 30),
            vx: rand(-260, 260), vy: rand(-320, 60), ttl: rand(700, 1400),
            size: rand(3, 14), c: pick(PAL.potion), grav: -40, drag: 0.97, ph: rand(0, TAU)
          });
        }
        for (i = 0; i < 16; i++) {
          add({
            k: 'heart', ch: i % 2 ? '💗' : '💚', x: fx0 + rand(-W * 0.3, W * 0.3), y: fy0 + rand(-20, 60),
            ttl: rand(900, 1500), size: rand(18, 34), ph: rand(0, TAU),
            vx: rand(-60, 60), vy: rand(-H * 0.5, -H * 0.24), grav: -40, drag: 0.995, rise: H * 0.6
          });
        }
        ring(fx0, fy0, 6, Math.max(W, H) * 0.72, [255, 180, 230], 900, 7);
        ring(fx0, fy0, 4, Math.max(W, H) * 0.44, [170, 255, 216], 700, 4);
        add({ k: 'glow', x: fx0, y: fy0, size: Math.max(W, H) * 0.45, c: [255, 200, 240], a: 0.5, ttl: 900 });
      }],
      [1750, function () {
        ring(from.x, from.y, 4, Math.max(W, H) * 0.4, [255, 160, 210], 700, 4);
        ring(from.x, from.y, 3, Math.max(W, H) * 0.2, [160, 250, 210], 560, 2);
        add({ k: 'glow', x: from.x, y: from.y, size: Math.max(W, H) * 0.3, c: [255, 180, 220], a: 0.34, ttl: 700 });
      }]
    ], CHAR_MS);
  }

  /* ---------- 실패 · 우승 ---------- */

  function fail(from) {
    // 주문 실패: 화면 전체에 번지는 회색 연기와 휘청
    shake('soft');
    var i;
    vignette([120, 120, 140], 0.26, 900);
    add({ k: 'flash', c: [190, 190, 210], a: 0.18, ttl: 260, bg: true });
    for (i = 0; i < 30; i++) {
      add({
        k: 'smoke', x: from.x + rand(-W * 0.18, W * 0.18), y: from.y + rand(-30, 50),
        vx: rand(-70, 70), vy: rand(-160, -30), ttl: rand(800, 1400),
        size: rand(14, 32), c: pick(PAL.smoke), a: 0.5, grav: -30, drag: 0.95, ph: rand(0, TAU)
      });
    }
    for (i = 0; i < 22; i++) {
      add({
        k: 'spark', x: from.x + rand(-40, 40), y: from.y + rand(-20, 30),
        vx: rand(-140, 140), vy: rand(-100, 100), ttl: rand(300, 600),
        size: rand(1.2, 2.8), c: pick(PAL.smoke), grav: 300, drag: 0.95
      });
    }
    ring(from.x, from.y, 4, Math.max(W, H) * 0.22, [170, 170, 185], 520, 3);
  }

  function victory() {
    // 우승: 화면 전체 금빛 폭죽 + 색종이
    var cx0 = W / 2, cy0 = H * 0.34;
    var i;
    flash([255, 226, 150], 0.24, 420);
    for (i = 0; i < 4; i++) {
      (function (k) {
        setTimeout(function () {
          var bx = rand(W * 0.15, W * 0.85), by = rand(H * 0.12, H * 0.6);
          ring(bx, by, 6, rand(W * 0.2, W * 0.4), pick(PAL.gold), 760, 5);
          sparks(bx, by, 30, { pal: PAL.gold, min: 100, max: 420, size: 2.8, life: 1000, grav: 190 });
        }, k * 210);
      })(i);
    }
    void cx0; void cy0;
    for (i = 0; i < 64; i++) {
      add({
        k: 'confetti', x: rand(0, W), y: rand(-H * 0.1, H * 0.5),
        vx: rand(-160, 160), vy: rand(-260, -60), ttl: rand(1100, 1900),
        size: rand(5, 11), c: pick(PAL.gold.concat(PAL.potion, PAL.frost)),
        grav: 520, drag: 0.99, rot: rand(0, 3), spin: rand(-6, 6)
      });
    }
  }

  function safePoint(p2) {
    return (p2 && typeof p2.x === 'number' && typeof p2.y === 'number') ? p2 : null;
  }

  /* ---------- 공개 ---------- */

  function cast(spell, opt) {
    opt = opt || {};
    var from = safePoint(opt.from) || { x: W / 2, y: H * 0.74 };
    var to = safePoint(opt.to) || { x: W / 2, y: H * 0.26 };
    // 화면 밖 좌표가 와도 연출이 잘리지 않게 안쪽으로 당긴다
    from = { x: clamp(from.x, -W * 0.1, W * 1.1), y: clamp(from.y, -H * 0.1, H * 1.1) };
    to = { x: clamp(to.x, -W * 0.1, W * 1.1), y: clamp(to.y, -H * 0.1, H * 1.1) };
    if (reduce) {
      if (spell !== 'fail' && spell !== 'win') flash([220, 220, 255], 0.08, 150);
      return;
    }
    endAt = now() + CHAR_MS + 40;
    try {
      switch (spell) {
        case 1: dragon(from, to); break;
        case 2: shadow(from, to); break;
        case 3: heal(from); break;
        case 4: owl(from, to); break;
        case 5: bolt(from, to); break;
        case 6: blizzard(to); break;
        case 7: fireball(from, to); break;
        case 8: potion(from, to); break;
        case 'fail': endAt = now() + 1500; fail(from); break;
        case 'win': endAt = now() + 2100; victory(); break;
        default: sparks(to.x, to.y, 12, { pal: PAL.gold, size: 2, life: 600 });
      }
    } catch (e) { lastError = String(e); }
  }

  root.AbracaVfx = {
    cast: cast,
    hit: function (n, opt) {
      opt = opt || {};
      var to = safePoint(opt.to) || { x: W / 2, y: H * 0.26 };
      if (reduce) return;
      try { if (n === 7 || n === 1) blast(to.x, to.y, {}); else cast(n, opt); } catch (e) {}
    },
    shake: shake,
    flash: flash,
    clear: function () { items.length = 0; endAt = 0; },
    stats: function () {
      var kinds = {};
      var bg = 0;
      var age = 0;
      for (var i = 0; i < items.length; i++) {
        kinds[items[i].k] = (kinds[items[i].k] || 0) + 1;
        if (items[i].bg) bg++;
        if (items[i].age > age) age = items[i].age;
      }
      // age: 지금 이 순간 연출이 시작된 지 몇 ms 지났는지(가장 오래된 조각 기준)
      return { count: items.length, kinds: kinds, bg: bg, age: Math.round(age), width: W, height: H, error: lastError };
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
