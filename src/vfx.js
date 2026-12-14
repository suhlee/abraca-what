/* 아브라카왓 — 마법 연출 (캔버스 파티클 + 화면 흔들림/번쩍임)
 *
 * 주문마다 다른 그림을 그린다: 불티, 그림자 손아귀, 회복 리본, 룬, 번개,
 * 눈보라 결정, 날아가는 불덩이, 물약 방울. 놀이가 끊기지 않도록 연출은
 * 게임 진행을 막지 않고 스스로 사라진다. 캔버스가 없거나 '동작 줄이기'
 * 설정이면 조용히 아무것도 하지 않는다.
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
  var MAX = 320;
  var reduce = false;
  var appNode = doc && doc.getElementById ? doc.getElementById('app') : null;
  var shakeTimer = null;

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
    var dt = clamp((t - lastT) / 1000, 0, 0.05);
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
      if (it.step) { try { it.step(it, dt); } catch (e) {} continue; }
      if (it.vx || it.vy) {
        var drag = it.drag === undefined ? 0.985 : it.drag;
        var k = Math.pow(drag, dt * 60);
        it.vx *= k; it.vy *= k;
        if (it.grav) it.vy += it.grav * dt;
        it.x += it.vx * dt;
        it.y += it.vy * dt;
      }
      if (it.spin) it.rot = (it.rot || 0) + it.spin * dt;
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
      a = (it.a || 0.3) * (1 - qq);
      var g = null;
      try {
        // 화면 가장자리만 물들인다 — 가운데(카드와 마법진)는 그대로 보여야 한다
        g = cx.createRadialGradient(W / 2, H * 0.44, Math.min(W, H) * 0.42,
                                    W / 2, H * 0.44, Math.max(W, H) * 0.78);
        g.addColorStop(0, rgba(it.c, 0));
        g.addColorStop(0.65, rgba(it.c, a * 0.30));
        g.addColorStop(1, rgba(it.c, a));
      } catch (e) { g = null; }
      if (g) { cx.globalAlpha = 1; cx.fillStyle = g; cx.fillRect(0, 0, W, H); }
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
        cx.arc(it.x, it.y, (it.size || 2) * 0.38, 0, 6.2832);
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
      cx.arc(it.x, it.y, r, 0, 6.2832);
      cx.fill();
      cx.globalAlpha = a * 0.55;
      cx.fillStyle = rgba([255, 246, 214], 1);
      cx.beginPath();
      cx.arc(it.x, it.y, r * 0.42, 0, 6.2832);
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
      cx.arc(it.x + Math.sin(qq * 6 + (it.ph || 0)) * 4, it.y - qq * 18, r, 0, 6.2832);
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
      cx.globalAlpha = a * 0.85;
      cx.strokeStyle = rgba(it.c, a);
      cx.lineWidth = 1.6;
      cx.beginPath();
      cx.arc(it.x + Math.sin(qq * 8 + (it.ph || 0)) * 6, it.y, r, 0, 6.2832);
      cx.stroke();
      cx.globalAlpha = a * 0.35;
      cx.fillStyle = rgba(it.c, 1);
      cx.beginPath();
      cx.arc(it.x + Math.sin(qq * 8 + (it.ph || 0)) * 6, it.y, r * 0.7, 0, 6.2832);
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
      a = it.flicker ? (0.35 + 0.65 * Math.random()) : 1;
      a *= 1 - qq * qq;
      cx.globalCompositeOperation = 'lighter';
      for (i = 0; i < 3; i++) {
        cx.globalAlpha = a * (i === 0 ? 1 : 0.35);
        cx.strokeStyle = i === 0 ? rgba([255, 255, 255], a) : rgba(it.c, a);
        cx.lineWidth = i === 0 ? 2.4 : 7;
        cx.lineJoin = 'round';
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
      cx.arc(it.x, it.y, rr, 0, 6.2832);
      cx.stroke();
      return;
    }
    if (k === 'ribbon') {
      a = (it.a || 0.85) * (1 - qq) * (1 - qq * 0.4);
      cx.globalCompositeOperation = 'lighter';
      cx.globalAlpha = a;
      var steps = 26;
      var R = it.r || 60;
      var turns = it.turns || 1.8;
      cx.strokeStyle = rgba(it.c, a);
      cx.lineWidth = it.w || 3;
      cx.lineCap = 'round';
      cx.beginPath();
      var t0 = it.ph || 0;
      for (i = 0; i <= steps; i++) {
        var u = i / steps;
        var ang = t0 + u * 6.2832 * turns + qq * 1.4;
        var rad = R * (0.30 + 0.70 * u) * (0.85 + 0.15 * Math.sin(u * 9 + t0));
        var px = it.x + Math.cos(ang) * rad;
        var py = it.y + Math.sin(ang) * rad * 0.72 - qq * 26;
        if (i === 0) cx.moveTo(px, py); else cx.lineTo(px, py);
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
      cx.fillText(it.ch || '💗', it.x + Math.sin(qq * 7 + (it.ph || 0)) * 8, it.y - qq * 70);
      return;
    }
    if (k === 'eye') {
      var blink = Math.abs(Math.sin(qq * Math.PI * 2));
      var open = qq < 0.12 ? qq / 0.12 : (qq > 0.82 ? (1 - qq) / 0.18 : 1);
      var hgt = (it.h || 22) * open * (1 - blink * 0.85);
      cx.globalCompositeOperation = 'lighter';
      cx.globalAlpha = (it.a || 0.9) * open;
      for (i = -1; i <= 1; i += 2) {
        var ex = it.x + i * (it.dx || 26);
        cx.fillStyle = rgba([255, 246, 214], 0.85);
        cx.beginPath();
        cx.ellipse ? cx.ellipse(ex, it.y, (it.w || 24) / 2, Math.max(0.5, hgt / 2), 0, 0, 6.2832)
          : cx.arc(ex, it.y, (it.w || 24) / 2, 0, 6.2832);
        cx.fill();
        cx.globalAlpha = (it.a || 0.9) * open * 0.95;
        cx.fillStyle = rgba([40, 16, 60], 1);
        cx.beginPath();
        cx.arc(ex, it.y, Math.max(0.8, Math.min(hgt, (it.w || 24)) * 0.22), 0, 6.2832);
        cx.fill();
        cx.globalAlpha = (it.a || 0.9) * open;
      }
      return;
    }
    if (k === 'proj') {
      a = 1;
      cx.globalCompositeOperation = 'lighter';
      var sz = it.size || 9;
      cx.globalAlpha = 0.55;
      cx.fillStyle = rgba(it.c, 1);
      cx.beginPath();
      cx.arc(it.x, it.y, sz * 1.9, 0, 6.2832);
      cx.fill();
      cx.globalAlpha = 0.95;
      cx.fillStyle = rgba([255, 252, 235], 1);
      cx.beginPath();
      cx.arc(it.x, it.y, sz * 0.72, 0, 6.2832);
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
  function vignette(c, a, ms) { add({ k: 'vignette', c: c, a: a, ttl: ms || 700, bg: true }); }

  function ring(x, y, r0, r1, c, ms, w) {
    add({ k: 'ring', x: x, y: y, r0: r0, r1: r1, c: c, ttl: ms || 520, w: w || 3 });
  }

  function sparks(x, y, n, o) {
    o = o || {};
    for (var i = 0; i < n; i++) {
      var ang = o.ang === undefined ? rand(0, 6.2832) : rand(o.ang - (o.spread || 0.6), o.ang + (o.spread || 0.6));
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
      var ang = o.ang === undefined ? rand(0, 6.2832) : rand(o.ang - (o.spread || 0.9), o.ang + (o.spread || 0.9));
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
      }, strong ? 560 : 440);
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

  function dragon(from, to) {
    // 1번 용용이의 분노: 입에서 뿜는 불길 + 착탄 폭발 + 크게 흔들림
    flash([255, 160, 60], 0.18, 280);
    shake('strong');
    var dx = to.x - from.x, dy = to.y - from.y;
    var ang = Math.atan2(dy, dx);
    var dist = Math.sqrt(dx * dx + dy * dy) || 1;
    var i, u;
    for (i = 0; i < 46; i++) {
      u = Math.pow(Math.random(), 0.7);
      var mx = from.x + dx * u + rand(-16, 16) * (0.4 + u);
      var my = from.y + dy * u + rand(-16, 16) * (0.4 + u);
      add({
        k: 'ember', x: mx, y: my,
        vx: Math.cos(ang) * rand(60, 260) + rand(-40, 40),
        vy: Math.sin(ang) * rand(60, 260) + rand(-40, 40),
        ttl: rand(320, 760), size: rand(2.4, 6.5),
        c: pick(PAL.fire), c2: [130, 26, 8], grav: -30, drag: 0.94
      });
    }
    embers(to.x, to.y, 40, { pal: PAL.fire, min: 90, max: 380, life: 980, size: 6 });
    sparks(to.x, to.y, 18, { pal: PAL.fire, min: 160, max: 460, size: 2.6, life: 560, grav: 320 });
    ring(to.x, to.y, 10, Math.max(80, dist * 0.42), [255, 140, 60], 460, 5);
    ring(to.x, to.y, 6, Math.max(50, dist * 0.26), [255, 232, 170], 380, 3);
    flash([255, 120, 40], 0.12, 360);
  }

  function fireball(from, to) {
    // 7번 불덩이 작렬: 마법진을 가로질러 날아가 터진다
    var o = { from: from, to: to, age: 0, ttl: 360, k: 'proj', x: from.x, y: from.y, size: 10, c: [255, 150, 60] };
    var cx1 = (from.x + to.x) / 2 + rand(-40, 40);
    var cy1 = (from.y + to.y) / 2 - rand(30, 90);
    var flight = o.ttl;
    o.step = function (it, dt) {
      var u = clamp(it.age / flight, 0, 1);
      var e = u * u * 0.25 + u * 0.75;
      var iu = 1 - e;
      it.x = iu * iu * from.x + 2 * iu * e * cx1 + e * e * to.x;
      it.y = iu * iu * from.y + 2 * iu * e * cy1 + e * e * to.y;
      if (!it.boomed && u >= 0.995) { it.boomed = true; fireballHit(to); }
      if (Math.random() < 0.9) {
        add({
          k: 'ember', x: it.x, y: it.y, vx: rand(-40, 40), vy: rand(-30, 40),
          ttl: rand(240, 480), size: rand(1.8, 4), c: pick(PAL.fire), c2: [140, 30, 8],
          grav: -20, drag: 0.93
        });
      }
    };
    add(o);
    // 손끝에서 모이는 불씨
    sparks(from.x, from.y, 12, { pal: PAL.fire, min: 40, max: 140, life: 380, size: 2.4, grav: -20 });
    ring(from.x, from.y, 4, 34, [255, 190, 110], 320, 2);
  }

  function fireballHit(to) {
    flash([255, 170, 80], 0.20, 260);
    shake('strong');
    embers(to.x, to.y, 44, { pal: PAL.fire, min: 100, max: 420, life: 950, size: 6.4, grav: 90 });
    sparks(to.x, to.y, 20, { pal: PAL.fire, min: 200, max: 520, size: 2.8, life: 540, grav: 380 });
    ring(to.x, to.y, 8, 120, [255, 150, 70], 500, 6);
    ring(to.x, to.y, 4, 72, [255, 240, 190], 360, 3);
    for (var i = 0; i < 10; i++) {
      add({
        k: 'smoke', x: to.x + rand(-24, 24), y: to.y + rand(-10, 24),
        vx: rand(-30, 30), vy: rand(-60, -20), ttl: rand(500, 900),
        size: rand(10, 20), c: [70, 62, 74], a: 0.35, grav: -30, drag: 0.94
      });
    }
  }

  function shadow(from, to) {
    // 2번 어둠의 방랑자: 상대를 감싸는 그림자 + 생명 구슬이 나에게로
    vignette([80, 30, 150], 0.30, 820);
    shake('soft');
    var i;
    for (i = 0; i < 9; i++) {
      add({
        k: 'ribbon', x: to.x + rand(-26, 26), y: to.y + rand(-6, 18), r: rand(26, 62),
        turns: rand(0.8, 1.7), ttl: rand(620, 950), w: rand(2, 4.4),
        c: pick(PAL.shadow), a: 0.85, ph: rand(0, 6.28)
      });
    }
    for (i = 0; i < 26; i++) {
      add({
        k: 'ember', x: to.x + rand(-40, 40), y: to.y + rand(-30, 40),
        vx: rand(-60, 60), vy: rand(-150, -30), ttl: rand(500, 900),
        size: rand(2, 5), c: pick(PAL.shadow), c2: [40, 10, 70], grav: -60, drag: 0.96
      });
    }
    ring(to.x, to.y, 6, 86, [150, 90, 255], 620, 4);

    // 빨아들인 생명 구슬: 상대 → 나
    var orb = { k: 'proj', x: to.x, y: to.y, size: 9, c: [190, 130, 255], ttl: 520 };
    var f0 = { x: to.x, y: to.y }, f1 = { x: from.x, y: from.y };
    var mx = (f0.x + f1.x) / 2 + rand(-50, 50), my = (f0.y + f1.y) / 2 + rand(-40, 40);
    orb.step = function (it) {
      var u = clamp(it.age / it.ttl, 0, 1);
      var e = easeOut(u), iu = 1 - e;
      it.x = iu * iu * f0.x + 2 * iu * e * mx + e * e * f1.x;
      it.y = iu * iu * f0.y + 2 * iu * e * my + e * e * f1.y;
      it.size = 9 - 3 * u;
      if (Math.random() < 0.7) {
        add({
          k: 'ember', x: it.x, y: it.y, vx: rand(-30, 30), vy: rand(-30, 30),
          ttl: rand(260, 460), size: rand(1.6, 3.4), c: pick(PAL.shadow), c2: [40, 12, 70],
          grav: -20, drag: 0.92
        });
      }
      if (u >= 1) {
        sparks(f1.x, f1.y, 14, { pal: PAL.shadow, min: 40, max: 160, life: 480, size: 2.4, grav: -60 });
        ring(f1.x, f1.y, 2, 46, [190, 140, 255], 420, 2);
      }
    };
    add(orb);
  }

  function heal(from) {
    // 3번 기분 좋은 바람: 감도는 바람 리본 + 떠오르는 반짝임
    flash([120, 240, 180], 0.10, 240);
    var i;
    for (i = 0; i < 5; i++) {
      add({
        k: 'ribbon', x: from.x + rand(-10, 10), y: from.y + rand(-6, 10), r: rand(38, 76),
        turns: rand(1.2, 2.2), ttl: rand(700, 1000), w: rand(2.4, 5),
        c: i % 2 ? PAL.heal[0] : PAL.heal[2], a: 0.9, ph: rand(0, 6.28)
      });
    }
    for (i = 0; i < 34; i++) {
      var ang = rand(-Math.PI, 0);
      add({
        k: Math.random() < 0.55 ? 'star' : 'ember', x: from.x + rand(-64, 64), y: from.y + rand(-20, 26),
        vx: Math.cos(ang) * rand(10, 60) + rand(-20, 20), vy: rand(-130, -30),
        ttl: rand(600, 1100), size: rand(2.2, 5.4), c: pick(PAL.heal),
        grav: -20, drag: 0.97, rot: rand(0, 3), spin: rand(-2, 2)
      });
    }
    ring(from.x, from.y, 6, 92, [120, 240, 180], 620, 3);
    ring(from.x, from.y, 4, 56, [255, 240, 190], 460, 2);
  }

  function owl(from) {
    // 4번 부엉부엉 통신: 황금 룬 고리 + 부엉이 눈 + 비밀 돌이 날아온다
    flash([255, 226, 150], 0.12, 260);
    var i;
    add({ k: 'eye', x: from.x, y: from.y - 4, w: 26, h: 22, dx: 27, ttl: 820, a: 0.95 });
    ring(from.x, from.y, 8, 96, [255, 217, 138], 700, 3);
    ring(from.x, from.y, 6, 62, [255, 246, 216], 520, 2);
    for (i = 0; i < 10; i++) {
      var ang = (i / 10) * 6.2832;
      var rr = rand(46, 78);
      add({
        k: 'rune', x: from.x + Math.cos(ang) * rr, y: from.y + Math.sin(ang) * rr * 0.8,
        size: rand(9, 15), ttl: rand(520, 900), c: pick(PAL.owl), rot: rand(0, 3), spin: rand(-3, 3)
      });
    }
    for (i = 0; i < 26; i++) {
      add({
        k: 'star', x: from.x + rand(-70, 70), y: from.y + rand(-30, 30),
        vx: rand(-40, 40), vy: rand(-120, -10), ttl: rand(500, 1000),
        size: rand(1.8, 4.6), c: pick(PAL.owl), grav: 10, drag: 0.97,
        rot: rand(0, 3), spin: rand(-3, 3)
      });
    }
  }

  function bolt(from, to) {
    // 5번 번개 폭풍: 위에서 내리꽂는 번개 줄기 + 파란 불꽃
    flash([210, 240, 255], 0.26, 220);
    shake('strong');
    for (var b = 0; b < 3; b++) {
      var sx = to.x + rand(-70, 70);
      var pts = [[sx, -20]];
      var steps = 7;
      for (var i = 1; i <= steps; i++) {
        var u = i / steps;
        pts.push([
          sx + (to.x - sx) * u + (i === steps ? 0 : rand(-34, 34)),
          -20 + (to.y + 20) * u
        ]);
      }
      add({ k: 'bolt', pts: pts, c: PAL.bolt[1], ttl: b === 0 ? 320 : rand(180, 260), jitter: 11, flicker: true });
    }
    // 곁가지
    var bx = to.x + rand(-50, 50), by = to.y - rand(60, 120);
    add({
      k: 'bolt', c: PAL.bolt[3], ttl: 220, jitter: 7,
      pts: [[bx, by], [bx + rand(-40, 40), by + 26], [bx + rand(-60, 60), by + 54]]
    });
    sparks(to.x, to.y, 26, { pal: PAL.bolt, min: 140, max: 460, size: 2.6, life: 620, grav: 320 });
    ring(to.x, to.y, 6, 110, [180, 230, 255], 460, 5);
    ring(to.x, to.y, 4, 60, [255, 255, 255], 320, 2);
  }

  function blizzard(to) {
    // 6번 눈보라 폭풍: 얼음 결정이 소용돌이치고 푸른 냉기
    flash([150, 225, 255], 0.14, 260);
    vignette([90, 190, 255], 0.26, 900);
    shake('soft');
    var i;
    for (i = 0; i < 40; i++) {
      var ang = rand(0, 6.2832);
      var rad = rand(20, 130);
      var life = rand(650, 1150);
      add({
        k: 'crystal', x: to.x + Math.cos(ang) * rad, y: to.y + Math.sin(ang) * rad * 0.8,
        vx: rand(-30, 30), vy: rand(-40, 40), ttl: life,
        size: rand(3, 9), c: pick(PAL.frost), rot: rand(0, 3), spin: rand(-4, 4),
        grav: -16, drag: 0.97
      });
    }
    for (i = 0; i < 22; i++) {
      add({
        k: 'streak', x: to.x + rand(-120, 120), y: to.y + rand(-90, 90),
        vx: rand(-420, 420), vy: rand(-260, 260), ttl: rand(260, 520),
        size: rand(1, 2.4), c: [235, 250, 255], grav: 0, drag: 0.99
      });
    }
    ring(to.x, to.y, 8, 128, [150, 220, 255], 700, 4);
    sparks(to.x, to.y, 14, { pal: PAL.frost, min: 40, max: 180, size: 2, life: 700, grav: -30 });
  }

  function potion(from) {
    // 8번 마법 물약: 보글거리는 방울 + 둥실둥실 하트
    flash([255, 190, 225], 0.12, 240);
    var i;
    for (i = 0; i < 26; i++) {
      add({
        k: 'bubble', x: from.x + rand(-46, 46), y: from.y + rand(-8, 34),
        vx: rand(-16, 16), vy: rand(-140, -50), ttl: rand(560, 1000),
        size: rand(2.4, 7), c: pick(PAL.potion), grav: -30, drag: 0.97, ph: rand(0, 6.28)
      });
    }
    for (i = 0; i < 7; i++) {
      add({
        k: 'heart', ch: i % 2 ? '💗' : '💚', x: from.x + rand(-52, 52), y: from.y + rand(-4, 24),
        ttl: rand(700, 1000), size: rand(11, 17), ph: rand(0, 6.28)
      });
    }
    for (i = 0; i < 16; i++) {
      add({
        k: 'star', x: from.x + rand(-60, 60), y: from.y + rand(-16, 26),
        vx: rand(-24, 24), vy: rand(-110, -40), ttl: rand(500, 900),
        size: rand(1.8, 4), c: pick(PAL.potion), grav: -20, drag: 0.97, rot: rand(0, 3), spin: rand(-3, 3)
      });
    }
    ring(from.x, from.y, 4, 78, [255, 160, 210], 560, 3);
  }

  function fail(from) {
    // 주문 실패: 회색 연기와 휘청
    shake('soft');
    var i;
    for (i = 0; i < 12; i++) {
      add({
        k: 'smoke', x: from.x + rand(-26, 26), y: from.y + rand(-8, 20),
        vx: rand(-46, 46), vy: rand(-90, -20), ttl: rand(520, 900),
        size: rand(9, 19), c: pick(PAL.smoke), a: 0.5, grav: -20, drag: 0.95, ph: rand(0, 6.28)
      });
    }
    for (i = 0; i < 12; i++) {
      add({
        k: 'spark', x: from.x + rand(-24, 24), y: from.y + rand(-6, 18),
        vx: rand(-90, 90), vy: rand(-60, 60), ttl: rand(280, 520),
        size: rand(1.2, 2.6), c: pick(PAL.smoke), grav: 260, drag: 0.95
      });
    }
    ring(from.x, from.y, 4, 40, [170, 170, 185], 380, 2);
  }

  function victory() {
    // 우승: 금빛 폭죽 + 색종이
    var cx0 = W / 2, cy0 = H * 0.36;
    var i;
    flash([255, 226, 150], 0.22, 380);
    for (i = 0; i < 3; i++) {
      (function (k) {
        setTimeout(function () {
          ring(cx0 + rand(-70, 70), cy0 + rand(-40, 40), 6, rand(90, 160), pick(PAL.gold), 700, 5);
          sparks(cx0 + rand(-70, 70), cy0 + rand(-40, 40), 26,
            { pal: PAL.gold, min: 80, max: 340, size: 2.6, life: 900, grav: 180 });
        }, k * 190);
      })(i);
    }
    for (i = 0; i < 54; i++) {
      add({
        k: 'confetti', x: cx0 + rand(-120, 120), y: cy0 + rand(-60, 60),
        vx: rand(-140, 140), vy: rand(-240, -60), ttl: rand(1100, 1900),
        size: rand(5, 10), c: pick(PAL.gold.concat(PAL.potion, PAL.frost)),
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
        default: sparks(to.x, to.y, 10, { pal: PAL.gold, size: 2, life: 500 });
      }
    } catch (e) {}
  }

  root.AbracaVfx = {
    cast: cast,
    hit: function (n, opt) {
      opt = opt || {};
      var to = safePoint(opt.to) || { x: W / 2, y: H * 0.26 };
      if (reduce) return;
      try { if (n === 7 || n === 1) fireballHit(to); else cast(n, opt); } catch (e) {}
    },
    shake: shake,
    flash: flash,
    clear: function () { items.length = 0; },
    stats: function () {
      var kinds = {};
      for (var i = 0; i < items.length; i++) kinds[items[i].k] = (kinds[items[i].k] || 0) + 1;
      return { count: items.length, kinds: kinds, width: W, height: H, error: lastError };
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
