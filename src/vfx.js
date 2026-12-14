/* 아브라카왓 — 마법 연출 (화면 전체를 덮는 캔버스 파티클 + 화면 흔들림/번쩍임)
 *
 * #vfx 는 100vw × 100dvh 로 화면을 통째로 덮는다. 주문마다 화면 전체를 쓰는
 * 그림을 그린다: 핏빛 열기와 용의 불길, 화면을 가로지르는 그림자 손아귀와 생명
 * 구슬, 온 화면을 쓸고 지나가는 바람 리본, 별밤 위의 거대한 황금 마법진과
 * 부엉이, 하늘을 찢는 번개, 화면을 얼리는 눈보라, 마법진을 가로지르는 불덩이의
 * 대폭발, 아래에서 위로 솟는 물약 방울과 하트.
 *
 * 놀이가 끊기지 않도록 연출은 게임 진행을 막지 않고 스스로 사라진다(1.2~1.4초).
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
  var MAX = 460;
  var reduce = false;
  var appNode = doc && doc.getElementById ? doc.getElementById('app') : null;
  var shakeTimer = null;

  var TAU = 6.283185307179586;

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
  function easeOut(t) { return 1 - (1 - t) * (1 - t); }
  function rgba(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + clamp(a, 0, 1).toFixed(3) + ')'; }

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
    if (items.length > MAX) items.splice(0, items.length - MAX);
    it.age = 0;
    items.push(it);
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
    // 느린 기기(또는 3D 장면과 함께 돌 때)에도 연출 길이가 실제 시간과 맞도록
    // 프레임 간격을 0.2초까지만 잘라 쓴다. 60fps 에서는 0.016초라 그대로다.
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
      for (i = 0; i < items.length; i++) if (items[i].bg) paint(items[i]);
      for (i = 0; i < items.length; i++) if (!items[i].bg) paint(items[i]);
      cx.globalAlpha = 1;
      cx.globalCompositeOperation = 'source-over';
    } catch (e) { lastError = String(e); }
  }

  function softGlow(x, y, r, c, a) {
    var g = null;
    try {
      g = cx.createRadialGradient(x, y, 0, x, y, Math.max(1, r));
      g.addColorStop(0, rgba(c, a));
      g.addColorStop(0.45, rgba(c, a * 0.45));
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

  function paint(it) {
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
        // 화면 가장자리를 물들인다 — 가운데는 조금 덜 가려 결과 카드가 읽힌다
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
      var pulse = 0.55 + 0.45 * Math.sin(qq * 9.4);
      a = (it.a || 0.5) * (1 - qq * 0.55) * pulse;
      var g2 = null;
      var baseY = H * (0.98 - qq * 0.18);
      try {
        g2 = cx.createRadialGradient(W / 2, baseY, Math.min(W, H) * 0.02,
                                     W / 2, baseY, Math.max(W, H) * (0.55 + qq * 0.6));
        g2.addColorStop(0, rgba(it.c, a * 0.95));
        g2.addColorStop(0.35, rgba(it.c, a * 0.45));
        g2.addColorStop(0.75, rgba([120, 20, 60], a * 0.22));
        g2.addColorStop(1, rgba([40, 4, 24], 0));
      } catch (e) { g2 = null; }
      cx.globalCompositeOperation = 'source-over';
      cx.globalAlpha = 1;
      if (g2) { cx.fillStyle = g2; cx.fillRect(0, 0, W, H); }
      // 위로 흐르는 열기 줄무늬
      cx.globalCompositeOperation = 'lighter';
      for (i = 0; i < 7; i++) {
        var yy = H - ((qq * 1.35 + i * 0.14) % 1) * H;
        cx.globalAlpha = a * 0.16 * (1 - ((qq * 1.35 + i * 0.14) % 1));
        cx.strokeStyle = rgba([255, 160, 90], 1);
        cx.lineWidth = 2 + i * 0.6;
        cx.beginPath();
        cx.moveTo(0, yy);
        cx.bezierCurveTo(W * 0.3, yy - 18, W * 0.65, yy + 16, W, yy - 6);
        cx.stroke();
      }
      return;
    }
    if (k === 'voidfield') {
      // 어둠이 화면을 삼킨다 — 보랏빛 소용돌이
      a = (it.a || 0.55) * (1 - qq * 0.45);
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
      for (i = 0; i < 5; i++) {
        cx.globalAlpha = a * 0.22 * (1 - qq);
        cx.strokeStyle = rgba([150, 100, 255], 1);
        cx.lineWidth = 3;
        cx.beginPath();
        for (var s = 0; s <= 30; s++) {
          var u = s / 30;
          var ang = (it.rot || 0) + u * 3.4 + i * 1.25;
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
      for (i = 0; i < 34; i++) {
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
      var n = 22;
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
      // 룬 반짝임 자리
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
      // 타오르는 불혀 — 위로 솟구치며 일렁인다
      a = (it.a || 0.9) * (1 - qq) * (1 - qq * 0.3);
      var sz = (it.size || 60) * (0.5 + 0.7 * Math.sin(clamp(qq, 0, 1) * Math.PI));
      var wob = Math.sin(qq * 12 + (it.ph || 0)) * sz * 0.12;
      cx.globalCompositeOperation = 'lighter';
      cx.globalAlpha = a * 0.85;
      var g6 = null;
      try {
        g6 = cx.createLinearGradient(it.x, it.y + sz * 0.5, it.x, it.y - sz * 0.9);
        g6.addColorStop(0, rgba([255, 240, 180], a));
        g6.addColorStop(0.35, rgba(it.c, a * 0.95));
        g6.addColorStop(1, rgba([150, 30, 10], 0));
      } catch (e) { g6 = null; }
      cx.fillStyle = g6 || rgba(it.c, a);
      cx.beginPath();
      cx.moveTo(it.x - sz * 0.34, it.y + sz * 0.4);
      cx.quadraticCurveTo(it.x - sz * 0.42 + wob, it.y - sz * 0.2, it.x + wob * 1.6, it.y - sz * 0.95);
      cx.quadraticCurveTo(it.x + sz * 0.42 + wob, it.y - sz * 0.2, it.x + sz * 0.34, it.y + sz * 0.4);
      cx.quadraticCurveTo(it.x, it.y + sz * 0.62, it.x - sz * 0.34, it.y + sz * 0.4);
      cx.fill();
      return;
    }
    if (k === 'owlsil') {
      // 밤하늘을 가로지르는 부엉이 실루엣
      a = (1 - qq * 0.15);
      var dir2 = it.dir || 1;
      var ox = it.dir === -1 ? W + it.size * 0.6 - (W + it.size * 1.2) * easeOut(clamp(qq * 1.15, 0, 1))
        : -it.size * 0.6 + (W + it.size * 1.2) * easeOut(clamp(qq * 1.15, 0, 1));
      var oy = H * (it.yf || 0.26) + Math.sin(qq * 5.4) * H * 0.03;
      var sz2 = it.size * 0.42;
      var flap = Math.sin(qq * 16) * 0.55;
      cx.globalCompositeOperation = 'source-over';
      cx.globalAlpha = a * 0.92;
      // 날개
      cx.fillStyle = rgba([22, 12, 44], 1);
      for (i = -1; i <= 1; i += 2) {
        cx.beginPath();
        cx.moveTo(ox, oy);
        cx.quadraticCurveTo(ox + i * sz2 * 0.9, oy - sz2 * (0.5 + flap * 0.5),
                            ox + i * sz2 * 1.5, oy + sz2 * (0.15 - flap * 0.35));
        cx.quadraticCurveTo(ox + i * sz2 * 0.8, oy + sz2 * 0.38, ox, oy + sz2 * 0.22);
        cx.fill();
      }
      // 몸통
      cx.beginPath();
      if (cx.ellipse) cx.ellipse(ox, oy + sz2 * 0.2, sz2 * 0.42, sz2 * 0.6, 0, 0, TAU);
      else cx.arc(ox, oy + sz2 * 0.2, sz2 * 0.5, 0, TAU);
      cx.fill();
      // 눈과 부리
      cx.globalCompositeOperation = 'lighter';
      cx.fillStyle = rgba([255, 226, 150], 0.95);
      cx.beginPath(); cx.arc(ox - sz2 * 0.17, oy - sz2 * 0.12, sz2 * 0.12, 0, TAU); cx.fill();
      cx.beginPath(); cx.arc(ox + sz2 * 0.17, oy - sz2 * 0.12, sz2 * 0.12, 0, TAU); cx.fill();
      cx.fillStyle = rgba([255, 190, 90], 0.9);
      cx.beginPath();
      cx.moveTo(ox, oy + sz2 * 0.02);
      cx.lineTo(ox - sz2 * 0.1, oy + sz2 * 0.16);
      cx.lineTo(ox + sz2 * 0.1, oy + sz2 * 0.16);
      cx.fill();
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
      if (r > 2.2) {
        cx.globalAlpha = a * 0.45;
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
      var len = k === 'streak' ? 0.05 : 0.022;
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
      for (i = 0; i < 3; i++) {
        cx.globalAlpha = a * (i === 0 ? 1 : 0.35);
        cx.strokeStyle = i === 0 ? rgba([255, 255, 255], a) : rgba(it.c, a);
        cx.lineWidth = i === 0 ? (it.thin || 2.4) : (it.wide || 9);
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
        if (cx.ellipse) cx.ellipse(ex, it.y, (it.w || 24) / 2, Math.max(0.5, hgt / 2), 0, 0, TAU);
        else cx.arc(ex, it.y, (it.w || 24) / 2, 0, TAU);
        cx.fill();
        // 눈동자는 어두운 색이라 'lighter'로는 안 보인다 — 여기만 덮어 그린다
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
      // 꼬리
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

  /* ---------- 화면 효과 ---------- */

  function flash(c, a, ms) { add({ k: 'flash', c: c, a: a, ttl: ms || 240, bg: true }); }
  function vignette(c, a, ms) { add({ k: 'vignette', c: c, a: a, ttl: ms || 900, bg: true }); }

  function ring(x, y, r0, r1, c, ms, w) {
    add({ k: 'ring', x: x, y: y, r0: r0, r1: r1, c: c, ttl: ms || 640, w: w || 3 });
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

  // 1번 용용이의 분노 — 화면을 뒤덮는 핏빛 열기, 거대한 불길, 솟는 불티, 강한 흔들림
  function dragon(from, to) {
    var i;
    add({ k: 'heatwave', ttl: 1400, bg: true, c: [255, 74, 36], a: 0.62 });
    flash([255, 120, 52], 0.30, 380);
    shake('strong');

    // 아래에서 위로 솟는 거대한 불혀
    for (i = 0; i < 20; i++) {
      add({
        k: 'flame', x: from.x + rand(-W * 0.34, W * 0.34), y: H * rand(0.70, 1.04),
        vx: rand(-40, 40), vy: rand(-H * 0.62, -H * 0.30),
        ttl: rand(1000, 1400), size: rand(W * 0.10, W * 0.28),
        c: pick(PAL.fire), ph: rand(0, TAU), drag: 0.995
      });
    }
    // 착탄 지점의 대폭발
    embers(to.x, to.y, 54, { pal: PAL.fire, min: 120, max: 520, life: 1150, size: 7, grav: 70 });
    sparks(to.x, to.y, 26, { pal: PAL.fire, min: 240, max: 760, size: 3, life: 700, grav: 420 });
    ring(to.x, to.y, 10, Math.max(W, H) * 0.62, [255, 140, 60], 760, 7);
    ring(to.x, to.y, 6, Math.max(W, H) * 0.34, [255, 240, 190], 560, 4);
    add({ k: 'glow', x: to.x, y: to.y, size: Math.max(W, H) * 0.36, c: [255, 170, 90], a: 0.5, ttl: 900 });

    // 화면 아래에서 끓어오르는 불티
    for (i = 0; i < 90; i++) {
      add({
        k: 'ember', x: rand(-10, W + 10), y: rand(H * 0.6, H * 1.05),
        vx: rand(-70, 70), vy: rand(-H * 0.42, -H * 0.14),
        ttl: rand(700, 1400), size: rand(2, 6.5), c: pick(PAL.fire), c2: [130, 26, 8],
        grav: -70, drag: 0.99
      });
    }
    // 불티 파열
    sparks(from.x, from.y, 24, { pal: PAL.fire, min: 120, max: 420, life: 760, size: 2.6, grav: 160 });
    vignette([120, 20, 40], 0.34, 1200);
  }

  // 2번 어둠의 방랑자 — 화면을 삼키는 어둠, 사방에서 뻗는 촉수, 가로지르는 생명 구슬
  function shadow(from, to) {
    var i;
    add({ k: 'voidfield', ttl: 1400, bg: true, c: [96, 40, 170], a: 0.68, rot: 0, spin: 0.4 });
    vignette([70, 16, 130], 0.56, 1400);
    shake('soft');

    // 사방 가장자리에서 뻗어나오는 그림자 촉수
    for (i = 0; i < 20; i++) {
      var edge = i % 4;
      var x0, y0;
      if (edge === 0) { x0 = rand(0, W); y0 = -24; }
      else if (edge === 1) { x0 = W + 24; y0 = rand(0, H); }
      else if (edge === 2) { x0 = rand(0, W); y0 = H + 24; }
      else { x0 = -24; y0 = rand(0, H); }
      add({
        k: 'tendril', x0: x0, y0: y0,
        x1: to.x + rand(-34, 34), y1: to.y + rand(-26, 26),
        ttl: rand(950, 1400), w: rand(3, 10), c: pick(PAL.shadow),
        ph: rand(0, TAU), amp: rand(30, 100), a: 0.85
      });
    }
    // 상대를 감싸는 소용돌이
    for (i = 0; i < 12; i++) {
      add({
        k: 'ribbon', x: to.x + rand(-28, 28), y: to.y + rand(-10, 20), r: rand(W * 0.14, W * 0.42),
        turns: rand(1.0, 2.0), ttl: rand(900, 1400), w: rand(2.5, 5.5),
        c: pick(PAL.shadow), a: 0.85, ph: rand(0, TAU), rise: 40
      });
    }
    embers(to.x, to.y, 40, { pal: PAL.shadow, min: 70, max: 320, life: 1100, size: 5, grav: -80 });
    ring(to.x, to.y, 6, Math.max(W, H) * 0.5, [150, 90, 255], 900, 5);

    // 생명 구슬이 화면을 가로질러 상대 → 나에게로
    var f0 = { x: to.x, y: to.y }, f1 = { x: from.x, y: from.y };
    var mx = (f0.x + f1.x) / 2 + rand(-W * 0.12, W * 0.12);
    var my = (f0.y + f1.y) / 2 + rand(-H * 0.16, H * 0.16);
    var orb = { k: 'proj', x: f0.x, y: f0.y, size: 15, c: [190, 130, 255], ttl: 1050 };
    orb.step = function (it) {
      var u = clamp(it.age / it.ttl, 0, 1);
      var e = easeOut(u), iu = 1 - e;
      var px = iu * iu * f0.x + 2 * iu * e * mx + e * e * f1.x;
      var py = iu * iu * f0.y + 2 * iu * e * my + e * e * f1.y;
      it.vx = (px - it.x) * 60; it.vy = (py - it.y) * 60;
      it.x = px; it.y = py;
      it.size = 16 - 4 * u;
      if (Math.random() < 0.8) {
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
    add({ k: 'glow', x: to.x, y: to.y, size: Math.max(W, H) * 0.22, c: [120, 60, 220], a: 0.35, ttl: 1200 });
  }

  // 3번 기분 좋은 바람 — 온 화면을 쓸고 가는 바람 리본과 떠오르는 반짝임
  function heal(from) {
    var i;
    flash([120, 240, 180], 0.16, 300);
    for (i = 0; i < 9; i++) {
      add({
        k: 'sweepribbon', y: H * rand(0.14, 0.92), ttl: rand(1000, 1400),
        amp: rand(20, 74), w: rand(3, 10), dir: i % 2 ? 1 : -1, slant: rand(-90, 90),
        c: i % 2 ? PAL.heal[0] : PAL.heal[2], a: 0.9, ph: rand(0, TAU)
      });
    }
    for (i = 0; i < 5; i++) {
      add({
        k: 'ribbon', x: from.x + rand(-16, 16), y: from.y + rand(-10, 14), r: rand(W * 0.22, W * 0.55),
        turns: rand(1.2, 2.2), ttl: rand(900, 1300), w: rand(2.4, 5.5),
        c: i % 2 ? PAL.heal[0] : PAL.heal[2], a: 0.9, ph: rand(0, TAU), rise: 50
      });
    }
    for (i = 0; i < 70; i++) {
      add({
        k: Math.random() < 0.6 ? 'star' : 'ember', x: rand(0, W), y: rand(H * 0.35, H * 1.02),
        vx: rand(-70, 70), vy: rand(-H * 0.34, -H * 0.10),
        ttl: rand(800, 1400), size: rand(2, 5.6), c: pick(PAL.heal),
        grav: -30, drag: 0.985, rot: rand(0, 3), spin: rand(-2.4, 2.4)
      });
    }
    ring(from.x, from.y, 6, Math.max(W, H) * 0.42, [120, 240, 180], 800, 4);
    ring(from.x, from.y, 4, Math.max(W, H) * 0.22, [255, 240, 190], 600, 2);
    add({ k: 'glow', x: from.x, y: from.y, size: Math.max(W, H) * 0.3, c: [150, 250, 200], a: 0.4, ttl: 1100 });
  }

  // 4번 부엉부엉 통신 — 별밤, 거대한 황금 마법진, 부엉이 실루엣과 눈
  function owl(from) {
    var i;
    add({ k: 'nightglow', ttl: 1400, bg: true, a: 0.72 });
    flash([255, 226, 150], 0.20, 320);
    shake('soft');

    var R = Math.min(W, H) * 0.44;
    // 마법진은 화면 가운데쪽에 크게 그린다(외치는 사람 쪽으로 살짝 치우침)
    var cxo = from.x * 0.35 + W * 0.5 * 0.65;
    var cyo = clamp(from.y, H * 0.34, H * 0.56);
    add({ k: 'circle', x: cxo, y: cyo, r: R, ttl: 1400, c: [255, 217, 138], a: 0.95, rot: 0, spin: 1.1 });
    add({ k: 'circle', x: cxo, y: cyo, r: R * 0.62, ttl: 1300, c: [255, 246, 216], a: 0.7, rot: 2, spin: -1.7 });

    for (i = 0; i < 14; i++) {
      var ang = (i / 14) * TAU;
      add({
        k: 'rune', x: cxo + Math.cos(ang) * R * 0.94, y: cyo + Math.sin(ang) * R * 0.86,
        size: rand(11, 20), ttl: rand(900, 1400), c: pick(PAL.owl), rot: rand(0, 3), spin: rand(-3, 3)
      });
    }
    add({ k: 'owlsil', ttl: 1300, size: Math.min(W, H), dir: 1, yf: 0.22 });
    // 부엉이의 두 눈 — 사이가 떨어져야 눈으로 보인다
    add({ k: 'eye', x: cxo, y: cyo, w: W * 0.17, h: H * 0.05, dx: W * 0.105, ttl: 1150, a: 0.95 });

    for (i = 0; i < 60; i++) {
      add({
        k: 'star', x: rand(0, W), y: rand(0, H), vx: rand(-40, 40), vy: rand(-H * 0.16, -20),
        ttl: rand(700, 1400), size: rand(1.8, 5), c: pick(PAL.owl), grav: 10, drag: 0.99,
        rot: rand(0, 3), spin: rand(-3, 3)
      });
    }
    embers(cxo, cyo, 26, { pal: PAL.gold, min: 60, max: 260, life: 1100, size: 4, grav: -50 });
    ring(cxo, cyo, 8, Math.max(W, H) * 0.55, [255, 217, 138], 900, 4);
    add({ k: 'glow', x: cxo, y: cyo, size: Math.max(W, H) * 0.34, c: [255, 226, 150], a: 0.4, ttl: 1200 });
  }


  // 5번 번개 폭풍 — 하늘을 찢는 섬광과 화면 끝까지 내리꽂는 번개가 연달아 친다
  function boltStrike(to, big) {
    var b, i;
    var n = big ? 5 : 3;
    for (b = 0; b < n; b++) {
      var sx = W * (0.06 + 0.88 * Math.random()) + rand(-W * 0.04, W * 0.04);
      var ex = to.x + rand(-W * 0.26, W * 0.26);
      var pts = [[sx, -30]];
      var steps = 11;
      for (i = 1; i <= steps; i++) {
        var u = i / steps;
        pts.push([
          sx + (ex - sx) * u + (i === steps ? 0 : rand(-W * 0.07, W * 0.07)),
          -30 + (H + 60) * u
        ]);
      }
      add({
        k: 'bolt', pts: pts, c: PAL.bolt[1], ttl: big && b === 0 ? 620 : rand(300, 520),
        jitter: W * 0.018, flicker: true, wide: big && b === 0 ? 14 : 9, thin: big && b === 0 ? 3.4 : 2.2
      });
      // 곁가지
      for (i = 0; i < 3; i++) {
        var bi = 2 + Math.floor(Math.random() * (steps - 3));
        var bx = pts[bi][0], by = pts[bi][1];
        add({
          k: 'bolt', c: PAL.bolt[3], ttl: rand(220, 400), jitter: W * 0.01, wide: 6, thin: 1.8,
          pts: [[bx, by], [bx + rand(-W * 0.10, W * 0.10), by + rand(30, 90)],
                [bx + rand(-W * 0.16, W * 0.16), by + rand(80, 190)]]
        });
      }
    }
    // 화면을 뒤덮는 전기 불꽃
    for (i = 0; i < (big ? 40 : 24); i++) {
      add({
        k: 'spark', x: rand(0, W), y: rand(0, H * 0.9),
        vx: rand(-260, 260), vy: rand(-120, 420), ttl: rand(320, big ? 1000 : 700),
        size: rand(1.4, 3.4), c: pick(PAL.bolt), grav: 320, drag: 0.96
      });
    }
    ring(to.x, to.y, 6, Math.max(W, H) * (big ? 0.55 : 0.36), [180, 230, 255], big ? 760 : 560, big ? 7 : 5);
    add({ k: 'glow', x: to.x, y: to.y, size: Math.max(W, H) * (big ? 0.34 : 0.22), c: [180, 230, 255], a: 0.5, ttl: big ? 700 : 480 });
  }

  function bolt(from, to) {
    flash([225, 245, 255], 0.42, 180);
    add({ k: 'flash', c: [150, 205, 255], a: 0.26, ttl: 560, bg: true });
    add({ k: 'flash', c: [255, 255, 255], a: 0.16, ttl: 900, bg: true });
    shake('strong');
    boltStrike(to, false);

    // 폭풍이 잇달아 몰아친다 — 0.36초·0.78초에 다시 번갯불
    var storm = { k: 'none', ttl: 1350, x: W / 2, y: H / 2 };
    var marks = [360, 780];
    var next = 0;
    storm.step = function (it) {
      while (next < marks.length && it.age >= marks[next]) {
        next++;
        add({ k: 'flash', c: [200, 235, 255], a: 0.20, ttl: 220, bg: true });
        boltStrike(to, next === marks.length);
        shake('soft');
      }
    };
    add(storm);

    ring(to.x, to.y, 4, Math.max(W, H) * 0.26, [255, 255, 255], 520, 3);
    vignette([80, 150, 255], 0.30, 1100);
  }

  // 6번 눈보라 폭풍 — 화면 가장자리부터 얼어붙고 결정이 온 화면을 휘돈다
  function blizzard(to) {
    var i;
    add({ k: 'frostborder', ttl: 1400, bg: true, a: 0.8 });
    vignette([110, 200, 255], 0.44, 1300);
    flash([170, 230, 255], 0.22, 280);
    shake('soft');

    var cxp = W / 2, cyp = H * 0.45;
    for (i = 0; i < 80; i++) {
      var ang = rand(0, TAU);
      var rad = rand(Math.min(W, H) * 0.04, Math.max(W, H) * 0.62);
      var px = cxp + Math.cos(ang) * rad;
      var py = cyp + Math.sin(ang) * rad * 0.95;
      var tang = ang + Math.PI / 2;
      var sp = rand(90, 260);
      add({
        k: 'crystal', x: px, y: py, vx: Math.cos(tang) * sp, vy: Math.sin(tang) * sp,
        ttl: rand(800, 1400), size: rand(3.5, 12), c: pick(PAL.frost),
        rot: rand(0, 3), spin: rand(-5, 5), grav: -30, drag: 0.985
      });
    }
    // 위에서 쏟아지는 눈송이
    for (i = 0; i < 70; i++) {
      add({
        k: 'snow', x: rand(-20, W + 20), y: rand(-H * 0.3, H * 0.4),
        vx: rand(-90, 90), vy: rand(H * 0.30, H * 0.55), ttl: rand(900, 1400),
        size: rand(1.2, 3.4), c: pick(PAL.frost), rot: rand(0, 3), spin: rand(-3, 3),
        grav: 30, drag: 0.999
      });
    }
    // 가로지르는 눈보라 줄기
    for (i = 0; i < 34; i++) {
      add({
        k: 'streak', x: rand(-40, W + 40), y: rand(0, H),
        vx: rand(-760, 760), vy: rand(-260, 260), ttl: rand(300, 700),
        size: rand(1.2, 3), c: [235, 250, 255], grav: 0, drag: 0.999
      });
    }
    ring(to.x, to.y, 8, Math.max(W, H) * 0.55, [150, 220, 255], 800, 5);
    sparks(to.x, to.y, 22, { pal: PAL.frost, min: 60, max: 260, size: 2.6, life: 800, grav: -40 });
    add({ k: 'glow', x: to.x, y: to.y, size: Math.max(W, H) * 0.3, c: [170, 230, 255], a: 0.4, ttl: 900 });
  }

  // 7번 불덩이 작렬 — 마법진을 가로질러 날아가는 거대한 불덩이와 대폭발
  function fireballHit2(to) {
    flash([255, 176, 90], 0.34, 320);
    shake('strong');
    embers(to.x, to.y, 70, { pal: PAL.fire, min: 120, max: 620, life: 1250, size: 7.5, grav: 110 });
    sparks(to.x, to.y, 40, { pal: PAL.fire, min: 260, max: 860, size: 3.2, life: 760, grav: 460 });
    ring(to.x, to.y, 8, Math.max(W, H) * 0.85, [255, 150, 70], 820, 9);
    ring(to.x, to.y, 5, Math.max(W, H) * 0.55, [255, 240, 190], 620, 5);
    ring(to.x, to.y, 4, Math.max(W, H) * 0.3, [255, 255, 255], 420, 3);
    add({ k: 'glow', x: to.x, y: to.y, size: Math.max(W, H) * 0.42, c: [255, 180, 90], a: 0.6, ttl: 900 });
    for (var i = 0; i < 16; i++) {
      add({
        k: 'smoke', x: to.x + rand(-W * 0.14, W * 0.14), y: to.y + rand(-20, 40),
        vx: rand(-60, 60), vy: rand(-140, -40), ttl: rand(700, 1200),
        size: rand(14, 30), c: [70, 62, 74], a: 0.4, grav: -40, drag: 0.95, ph: rand(0, TAU)
      });
    }
    // 폭발의 불혀
    for (var j = 0; j < 12; j++) {
      add({
        k: 'flame', x: to.x + rand(-W * 0.24, W * 0.24), y: to.y + rand(-10, 60),
        vy: rand(-H * 0.34, -H * 0.12), vx: rand(-40, 40),
        ttl: rand(700, 1100), size: rand(W * 0.08, W * 0.20), c: pick(PAL.fire),
        ph: rand(0, TAU), drag: 0.99
      });
    }
    vignette([120, 30, 10], 0.4, 1100);
  }

  function fireball(from, to) {
    // 손끝에서 불덩이가 뭉친다
    flash([255, 170, 80], 0.18, 220);
    ring(from.x, from.y, 4, W * 0.18, [255, 190, 110], 420, 3);
    add({ k: 'glow', x: from.x, y: from.y, size: W * 0.2, c: [255, 170, 90], a: 0.5, ttl: 500 });
    sparks(from.x, from.y, 22, { pal: PAL.fire, min: 50, max: 200, life: 480, size: 2.6, grav: -30 });

    var o = { k: 'proj', x: from.x, y: from.y, size: 26, c: [255, 150, 60], ttl: 680, vx: 0, vy: -1 };
    var cx1 = (from.x + to.x) / 2 + rand(-W * 0.18, W * 0.18);
    var cy1 = Math.min(from.y, to.y) - Math.abs(from.y - to.y) * 0.35 - H * 0.06;
    var flight = o.ttl;
    o.step = function (it, dt) {
      var u = clamp(it.age / flight, 0, 1);
      var e = u * u * 0.22 + u * 0.78;
      var iu = 1 - e;
      var nx = iu * iu * from.x + 2 * iu * e * cx1 + e * e * to.x;
      var ny = iu * iu * from.y + 2 * iu * e * cy1 + e * e * to.y;
      it.vx = (nx - it.x) * 40; it.vy = (ny - it.y) * 40;
      it.x = nx; it.y = ny;
      it.size = 26 - 8 * u;
      if (Math.random() < 0.95) {
        add({
          k: Math.random() < 0.45 ? 'flame' : 'ember', x: it.x + rand(-10, 10), y: it.y + rand(-10, 10),
          vx: rand(-90, 90), vy: rand(-70, 60),
          ttl: rand(360, 720), size: Math.random() < 0.45 ? rand(18, 44) : rand(2.4, 6),
          c: pick(PAL.fire), c2: [140, 30, 8], grav: -40, drag: 0.96, ph: rand(0, TAU)
        });
      }
      if (!it.boomed && u >= 0.995) { it.boomed = true; fireballHit2(to); }
    };
    add(o);
  }

  // 8번 마법 물약 — 아래에서 위로 솟는 방울과 하트, 온 화면의 반짝임
  function potion(from) {
    var i;
    flash([255, 190, 225], 0.18, 300);
    for (i = 0; i < 74; i++) {
      add({
        k: 'bubble', x: rand(0, W), y: H + rand(0, 80),
        vx: rand(-24, 24), vy: rand(-H * 0.75, -H * 0.34),
        ttl: rand(900, 1400), size: rand(2.6, 12), c: pick(PAL.potion),
        grav: -50, drag: 0.995, ph: rand(0, TAU)
      });
    }
    for (i = 0; i < 14; i++) {
      add({
        k: 'heart', ch: i % 2 ? '💗' : '💚', x: rand(20, W - 20), y: H + rand(0, 50),
        ttl: rand(1000, 1400), size: rand(18, 34), ph: rand(0, TAU),
        vx: rand(-30, 30), vy: rand(-H * 0.55, -H * 0.30), grav: -40, drag: 0.995, rise: H * 0.75
      });
    }
    for (i = 0; i < 44; i++) {
      add({
        k: 'star', x: rand(0, W), y: rand(H * 0.3, H), vx: rand(-60, 60), vy: rand(-H * 0.24, -60),
        ttl: rand(700, 1300), size: rand(1.8, 4.6), c: pick(PAL.potion), grav: -20, drag: 0.99,
        rot: rand(0, 3), spin: rand(-3, 3)
      });
    }
    ring(from.x, from.y, 4, Math.max(W, H) * 0.4, [255, 160, 210], 700, 4);
    ring(from.x, from.y, 3, Math.max(W, H) * 0.2, [160, 250, 210], 520, 2);
    add({ k: 'glow', x: from.x, y: from.y, size: Math.max(W, H) * 0.3, c: [255, 180, 220], a: 0.35, ttl: 1000 });
  }

  function fail(from) {
    // 주문 실패: 화면 전체에 번지는 회색 연기와 휘청
    shake('soft');
    var i;
    vignette([120, 120, 140], 0.24, 900);
    for (i = 0; i < 24; i++) {
      add({
        k: 'smoke', x: from.x + rand(-W * 0.16, W * 0.16), y: from.y + rand(-30, 50),
        vx: rand(-70, 70), vy: rand(-160, -30), ttl: rand(700, 1200),
        size: rand(14, 30), c: pick(PAL.smoke), a: 0.5, grav: -30, drag: 0.95, ph: rand(0, TAU)
      });
    }
    for (i = 0; i < 20; i++) {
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
    try {
      switch (spell) {
        case 1: dragon(from, to); break;
        case 2: shadow(from, to); break;
        case 3: heal(from); break;
        case 4: owl(from); break;
        case 5: bolt(from, to); break;
        case 6: blizzard(to); break;
        case 7: fireball(from, to); break;
        case 8: potion(from); break;
        case 'fail': fail(from); break;
        case 'win': victory(); break;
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
      try { if (n === 7 || n === 1) fireballHit2(to); else cast(n, opt); } catch (e) {}
    },
    shake: shake,
    flash: flash,
    clear: function () { items.length = 0; },
    stats: function () {
      var kinds = {};
      var bg = 0;
      for (var i = 0; i < items.length; i++) {
        kinds[items[i].k] = (kinds[items[i].k] || 0) + 1;
        if (items[i].bg) bg++;
      }
      return { count: items.length, kinds: kinds, bg: bg, width: W, height: H, error: lastError };
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
