/* 3가지 모드(AI · 같이하기 · 원격) × 8종 마법 · 돌 가시성 · 상태 유지 검사
 *
 * 이 검사가 지키는 약속
 *  1. 내 돌은 어느 모드에서도 내 화면에 숫자로 나오지 않는다(뒷면 5개).
 *  2. 상대 돌은 어느 모드에서도 앞면 숫자로 다 보인다(3D HUD 띠 포함).
 *  3. 8종 마법의 성공·실패 효과(상대 생명 감소 · 내 생명 회복 · 비밀 돌 · 추가 턴)가
 *     엔진과 화면에 그대로 반영되고, 차례가 넘어가거나 판이 바뀌어도 유지된다.
 */
(function () {
  var fails = [];
  var checks = 0;
  function ok(c, m) { checks++; if (!c) fails.push(m); }
  function eq(a, b, m) {
    checks++;
    if (a !== b) fails.push(m + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')');
  }
  function has(h, s, m) { checks++; if (h.indexOf(s) < 0) fails.push(m + ' — "' + s + '" 없음'); }
  function notHas(h, s, m) { checks++; if (h.indexOf(s) >= 0) fails.push(m + ' — "' + s + '" 가 있으면 안 됨'); }
  function clean(h, m) {
    if (h.indexOf('undefined') >= 0) fails.push(m + ': "undefined" 들어감');
    if (h.indexOf('NaN') >= 0) fails.push(m + ': "NaN" 들어감');
    if (h.indexOf('[object Object]') >= 0) fails.push(m + ': object 문자열화');
  }
  function section(h, cls) {
    var start = h.indexOf('class="panel ' + cls);
    if (start < 0) start = h.indexOf('class="hud hud-' + cls);
    if (start < 0) return '';
    var end = h.indexOf('</section>', start);
    return h.slice(start, end);
  }
  function count(h, needle) {
    var n = 0, i = 0;
    while ((i = h.indexOf(needle, i)) >= 0) { n++; i += needle.length; }
    return n;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 화면에 그려진 하트(생명) 개수 — 상태와 화면이 같이 움직이는지
  function heartsOf(html, p) {
    var i = html.indexOf('data-hp="' + p + '"');
    if (i < 0) return -1;
    var seg = html.slice(i, html.indexOf('</span>', i));
    var filled = 0, off = 0, k = 0;
    while ((k = seg.indexOf('<i ', k)) >= 0) {
      var e = seg.indexOf('>', k);
      var cls = seg.slice(k, e);
      if (cls.indexOf('off') >= 0) off++; else filled++;
      k = e;
    }
    return { on: filled, off: off };
  }

  var A = window.AbracaApp;
  var D3 = window.Abraca3D;

  /* ---------- 도우미 ---------- */

  // 손을 정해진 숫자로 바꾼다 (엔진 상태만 손대고 화면은 다시 그린다)
  function setHand(s, p, nums) {
    s.hand[p] = [];
    for (var i = 0; i < nums.length; i++) s.hand[p].push({ id: 'h' + p + '-' + i + '-' + nums[i], n: nums[i], owner: null });
  }

  function newGame(mode, opts) {
    opts = opts || {};
    var s = Abraca.createGame({
      names: mode === 'ai' ? ['나', '피클'] : ['아빠', '승민'],
      easy: opts.easy !== false,
      mode: mode,
      rnd: mulberry32(opts.seed || 7)
    });
    Abraca.beginTurn(s);
    return s;
  }

  function boardCounts(s) {
    var out = [];
    for (var n = 1; n <= 8; n++) out.push(s.board[n].length);
    return out;
  }

  // 이 모드에서 "화면을 보는 사람"의 자리
  function viewerOf(s) {
    if (s.mode === 'ai') return 0;
    if (s.mode === 'remote') return s.you;
    return s.turn;
  }

  // 3D HUD 띠처럼 3D 화면에서 상대 숫자를 보여 주는 자리도 함께 검사한다
  function renderBoth(s) {
    var out = {};
    A.setState(s);
    A.options.d3 = false;
    out.flat = A.render();                 // 2.5D 판
    var realAvail = D3.available, realAttach = D3.attach;
    D3.available = function () { return true; };
    D3.attach = function () { return true; };   // 대역 DOM 에는 캔버스가 없다
    A.options.d3 = true;
    out.deep = A.render();                 // 3D 무대(WebGL 이 되는 기기)
    D3.available = realAvail;
    D3.attach = realAttach;
    A.options.d3 = true;
    A.setState(s);
    return out;
  }

  /* ========== 1. 8종 마법 — 성공 효과가 엔진에 정확히 반영되는가 ========== */
  var SPELLS = [1, 2, 3, 4, 5, 6, 7, 8];
  for (var si = 0; si < SPELLS.length; si++) {
    var n = SPELLS[si];
    var me = 0, opp = 1;
    var s = newGame('2p', { seed: 100 + n });
    s.hp = (n === 1) ? [3, 5] : [3, 3];   // 1번은 주사위(최대 3) 피해 — 판이 끝나지 않게
    s.vp = [0, 0];
    setHand(s, me, [n, 8, 7, 6, 5]);
    setHand(s, opp, [1, 2, 3, 4, 5]);
    var before = { board: boardCounts(s), hand: s.hand[me].length, stones: s.stonesUsed };
    var ev = Abraca.cast(s, n);

    ok(ev.success === true, '주문 ' + n + ': 성공으로 처리');
    eq(ev.spell, n, '주문 ' + n + ': 사건에 주문 번호');
    eq(s.board[n].length, before.board[n - 1] + 1, '주문 ' + n + ': 쓴 돌이 마법진 ' + n + '번에 공개');
    eq(s.hand[me].length, before.hand - 1, '주문 ' + n + ': 내 손에서 돌 하나 소모');
    eq(s.stonesUsed, before.stones + 1, '주문 ' + n + ': 쓴 돌 수 증가');
    eq(s.hp[opp], ev.hpAfter[opp], '주문 ' + n + ': hpAfter[상대] == 실제 생명');
    eq(s.hp[me], ev.hpAfter[me], '주문 ' + n + ': hpAfter[나] == 실제 생명');

    if (n === 1) {
      ok(ev.roll === 1 || ev.roll === 2 || ev.roll === 3, '주문 1: 주사위 1~3 (' + ev.roll + ')');
      eq(s.hp[opp], 5 - ev.roll, '주문 1: 상대 생명이 주사위만큼 줄어듦');
      eq(s.hp[me], 3, '주문 1: 내 생명은 그대로');
      eq(ev.hpDelta[opp], -ev.roll, '주문 1: hpDelta[상대] = -주사위');
    } else if (n === 2) {
      eq(s.hp[opp], 2, '주문 2: 상대 -1');
      eq(s.hp[me], 4, '주문 2: 나 +1');
      eq(ev.hpDelta[opp], -1, '주문 2: hpDelta[상대] -1');
      eq(ev.hpDelta[me], 1, '주문 2: hpDelta[나] +1');
    } else if (n === 3) {
      ok(ev.roll >= 1 && ev.roll <= 3, '주문 3: 주사위 1~3');
      eq(s.hp[me], Math.min(6, 3 + ev.roll), '주문 3: 주사위만큼 회복(최대 6)');
      eq(s.hp[opp], 3, '주문 3: 상대 생명은 그대로');
    } else if (n === 4) {
      ok(typeof ev.secret === 'number' && ev.secret >= 1 && ev.secret <= 8, '주문 4: 비밀 돌 숫자를 봤다 (' + ev.secret + ')');
      eq(s.secretsOwned[me].length, 1, '주문 4: 내가 비밀 돌 1개 획득');
      eq(s.hp[0], 3, '주문 4: 생명 변화 없음');
      eq(s.hp[1], 3, '주문 4: 상대 생명 변화 없음');
    } else if (n === 5 || n === 6 || n === 7) {
      eq(s.hp[opp], 2, '주문 ' + n + ': 둘이서 하면 상대만 -1');
      eq(s.hp[me], 3, '주문 ' + n + ': 내 생명은 그대로');
    } else if (n === 8) {
      eq(s.hp[me], 4, '주문 8: 나 +1');
      eq(s.hp[opp], 3, '주문 8: 상대 그대로');
    }
    // 화면(2.5D)의 하트가 실제 생명과 같다 — 상대가 닳고 내가 회복되는 것이 눈에 보인다
    var hv = renderBoth(s).flat;
    var h0 = heartsOf(hv, 0), h1 = heartsOf(hv, 1);
    eq(h0.on, s.hp[0], '주문 ' + n + ': 내 하트 ' + s.hp[0] + '개');
    eq(h1.on, s.hp[1], '주문 ' + n + ': 상대 하트 ' + s.hp[1] + '개');
    eq(h0.off, 6 - s.hp[0], '주문 ' + n + ': 꺼진 내 하트');
    eq(h1.off, 6 - s.hp[1], '주문 ' + n + ': 꺼진 상대 하트');

    eq(ev.next, 'continue', '주문 ' + n + ': 성공하면 한 번 더');
    eq(s.canContinue, true, '주문 ' + n + ': 이어서 외칠 수 있음');
    eq(s.lastCast, n, '주문 ' + n + ': 직전 숫자 기록');

    // ── 차례를 넘겨도 상태가 유지되는가
    var hpAfter = [s.hp[0], s.hp[1]];
    var boardAfter = boardCounts(s);
    var secretsAfter = s.secretsOwned[0].length;
    var stopEv = Abraca.stopTurn(s);
    eq(stopEv.kind, 'stop', '주문 ' + n + ': 멈추기 사건');
    eq(s.turn, 1, '주문 ' + n + ': 차례가 상대로 넘어감');
    eq(s.phase, 'handoff', '주문 ' + n + ': 넘길 준비 단계');
    eq(s.hp[0] + ',' + s.hp[1], hpAfter.join(','), '주문 ' + n + ': 넘긴 뒤에도 생명 그대로');
    eq(boardCounts(s).join(','), boardAfter.join(','), '주문 ' + n + ': 넘긴 뒤에도 마법진 그대로');
    eq(s.secretsOwned[0].length, secretsAfter, '주문 ' + n + ': 넘긴 뒤에도 비밀 돌 그대로');
    var refilled = s.hand[0].length;
    ok(refilled === 4 || refilled === 5, '주문 ' + n + ': 내 손을 더미에서 채움 (' + refilled + ')');

    // ── 다음 사람도 같은 주문을 쓸 수 있고, 그 효과가 반대편에 걸린다
    Abraca.beginTurn(s);
    eq(s.turn, 1, '주문 ' + n + ': 이제 상대 차례');
    setHand(s, 1, [n, 1, 2, 3, 4]);
    var hpBefore2 = [s.hp[0], s.hp[1]];
    var ev2 = Abraca.cast(s, n);
    ok(ev2.success === true, '주문 ' + n + ': 상대도 성공');
    if (n === 1) eq(s.hp[0], Math.max(0, hpBefore2[0] - ev2.roll), '주문 ' + n + ': 상대가 쓰면 내 생명이 줄어듦');
    else if (n === 2) {
      eq(s.hp[0], Math.max(0, hpBefore2[0] - 1), '주문 2: 상대가 쓰면 내 -1');
      eq(s.hp[1], Math.min(6, hpBefore2[1] + 1), '주문 2: 상대가 쓰면 상대 +1');
    } else if (n === 3) eq(s.hp[1], Math.min(6, hpBefore2[1] + ev2.roll), '주문 3: 상대가 쓰면 상대 회복');
    else if (n === 4) eq(s.secretsOwned[1].length, 1, '주문 4: 상대가 비밀 돌 획득');
    else if (n === 5 || n === 6 || n === 7) eq(s.hp[0], Math.max(0, hpBefore2[0] - 1), '주문 ' + n + ': 상대가 쓰면 내 -1');
    else eq(s.hp[1], Math.min(6, hpBefore2[1] + 1), '주문 8: 상대가 쓰면 상대 +1');
  }

  /* ========== 2. 빗나감 · 순서 위반 — 본인 피해와 차례 종료 ========== */
  for (var mi = 0; mi < 8; mi++) {
    var mn = mi + 1;
    var ms = newGame('2p', { seed: 200 + mn });
    ms.hp = [5, 5];
    setHand(ms, 0, [5, 6, 7, 8, 5]);        // 1~4번이 없는 손
    if (mn > 4) setHand(ms, 0, [1, 2, 3, 4, 8]);
    var missEv = Abraca.cast(ms, mn);
    if (mn === 1 || mn === 2 || mn === 3 || mn === 4) {
      eq(missEv.kind, 'miss', '빗나감 ' + mn + ': 실패로 처리');
      if (mn === 1) {
        ok(missEv.roll >= 1 && missEv.roll <= 3, '빗나감 1: 주사위를 굴린다');
        eq(ms.hp[0], 5 - missEv.roll, '빗나감 1: 주사위만큼 내가 다침');
      } else {
        eq(ms.hp[0], 4, '빗나감 ' + mn + ': 내 생명 -1');
      }
      eq(ms.hp[1], 5, '빗나감 ' + mn + ': 상대는 그대로');
      eq(ms.turn, 1, '빗나감 ' + mn + ': 차례가 넘어감');
      ok(ms.excluded[0].indexOf(mn) >= 0, '빗나감 ' + mn + ': 빗나간 숫자를 기억');
      eq(ms.canContinue, false, '빗나감 ' + mn + ': 이어서 외칠 수 없음');
      A.setState(ms);
      has(A._t.effectText(missEv), '생명', '빗나감 ' + mn + ': 안내 문구에 생명 피해');
    }
  }

  // 순서 위반(어려운 규칙)
  var cs = newGame('2p', { seed: 301, easy: false });
  cs.hp = [5, 5];
  setHand(cs, 0, [7, 1, 2, 3, 4]);
  var okEv = Abraca.cast(cs, 7);
  ok(okEv.success, '순서: 7번 성공');
  var badEv = Abraca.cast(cs, 1);
  eq(badEv.kind, 'chainFail', '순서: 작은 숫자는 순서 위반');
  eq(cs.hp[0], 4, '순서: 위반하면 내 생명 -1');
  eq(cs.turn, 1, '순서: 위반하면 차례 종료');

  /* ========== 3. 판 전체를 돌려도 상태가 어긋나지 않는가 (모드별) ========== */
  function invariants(s, tag) {
    var total = Abraca.totalStones(s);
    eq(total, 36, tag + ': 돌 36개가 유지');
    var hpOk = s.hp[0] >= 0 && s.hp[0] <= 6 && s.hp[1] >= 0 && s.hp[1] <= 6;
    ok(hpOk, tag + ': 생명 0~6');
    var sec = s.secretsOwned[0].length + s.secretsOwned[1].length;
    var left = 0;
    for (var i = 0; i < s.secrets.length; i++) if (s.secrets[i].owner === null) left++;
    eq(sec + left, s.secrets.length, tag + ': 비밀 돌 소유/남은 수 합이 맞음');
    var sumHands = s.hand[0].length + s.hand[1].length;
    var sumBoard = 0;
    for (var b = 1; b <= 8; b++) sumBoard += s.board[b].length;
    eq(sumHands + sumBoard + s.draw.length + s.secrets.length, 36, tag + ': 손+마법진+더미+비밀 = 36');
  }

  for (var modeI = 0; modeI < 2; modeI++) {
    var mode = modeI === 0 ? '2p' : 'ai';
    var g = newGame(mode, { seed: 400 + modeI });
    var spins = 0;
    while (g.phase !== 'gameEnd' && spins++ < 400) {
      invariants(g, mode + ' 진행');
      if (g.phase === 'handoff') { Abraca.beginTurn(g); continue; }
      if (g.phase === 'roundEnd') {
        var res = Abraca.nextRound(g);
        if (!res) break;
        continue;
      }
      if (g.phase !== 'cast') break;
      // 그 사람 손에 있는 숫자 하나를 골라 외친다
      var who = g.turn;
      var pick = g.hand[who][0] ? g.hand[who][0].n : 1;
      var e = Abraca.cast(g, pick);
      if (e.next === 'continue' && g.hand[who].length && g.turn === who) Abraca.stopTurn(g);
      else if (e.next === 'turnEnd') { /* 다음 차례 */ }
    }
    ok(g.phase === 'gameEnd' || spins < 400, mode + ': 400수 안에 정상 진행');
    ok(g.vp[0] >= 0 && g.vp[1] >= 0, mode + ': 점수 누적');
  }

  /* ========== 4. 모드별 돌 가시성 — 내 돌은 숨고 상대 돌은 보인다 ========== */
  function checkVisibility(s, tag) {
    var v = viewerOf(s);
    var mine = s.hand[v] || [];
    var foeN = [];
    for (var i = 0; i < (s.hand[1 - v] || []).length; i++) foeN.push(s.hand[1 - v][i].n);
    var html = renderBoth(s);

    // 내 패널: 뒷면만, 숫자 보석 없음
    var mePanel = section(html.flat, 'mepanel');
    eq(count(mePanel, 'class="back'), 5, tag + ': 내 돌 자리 5칸이 모두 뒷면');
    eq(count(mePanel, 'class="back"'), mine.length, tag + ': 내 돌 ' + mine.length + '개가 앞면 없이 뒷면');
    eq(count(mePanel, 'class="back empty"'), 5 - mine.length, tag + ': 빈 자리 ' + (5 - mine.length) + '칸');
    eq(count(mePanel, 'class="gem'), s.secretsOwned[v].length, tag + ': 내 패널의 숫자 보석은 내 비밀 돌뿐');
    // 상대 패널(2.5D): 숫자 그대로
    var foePanel = section(html.flat, 'foe');
    for (var f = 0; f < foeN.length; f++) {
      has(foePanel, 'class="gem s c' + foeN[f] + '">' + foeN[f] + '<', tag + ': 상대 돌 ' + foeN[f] + '이 2.5D 판에 보임');
    }
    eq(count(foePanel, 'class="gem'), foeN.length, tag + ': 상대 돌 ' + foeN.length + '개가 모두 공개');

    // 3D 화면: 상대 숫자 띠(HUD) 에도 그대로
    var strip = '';
    var ri = html.deep.indexOf('class="foe-strip"');
    if (ri >= 0) strip = html.deep.slice(ri, html.deep.indexOf('</div>', ri));
    for (var d = 0; d < foeN.length; d++) {
      has(strip, 'class="fstone c' + foeN[d] + '">' + foeN[d] + '<', tag + ': 상대 돌 ' + foeN[d] + '이 3D 화면 띠에 보임');
    }
    has(html.deep, 'hud hud-me', tag + ': 내 HUD');
    has(html.deep, '🙈', tag + ': 내 돌은 가려졌다는 표시');
    clean(html.flat, tag + ' 2.5D 판');
    clean(html.deep, tag + ' 3D 화면');
  }

  // (1) AI 대전
  var ai = newGame('ai', { seed: 501 });
  setHand(ai, 1, [6, 3, 8, 1, 5]);
  setHand(ai, 0, [7, 7, 2, 4, 2]);
  checkVisibility(ai, 'AI 대전');

  // (2) 같이하기 — 0번 차례
  var p2a = newGame('2p', { seed: 502 });
  setHand(p2a, 0, [7, 7, 2, 4, 2]);
  setHand(p2a, 1, [6, 3, 8, 1, 5]);
  checkVisibility(p2a, '같이하기(0번 차례)');

  // (3) 같이하기 — 1번 차례 (가림막을 넘긴 뒤 시점이 뒤집힌다)
  var p2b = newGame('2p', { seed: 503 });
  setHand(p2b, 0, [6, 3, 8, 1, 5]);
  setHand(p2b, 1, [7, 7, 2, 4, 2]);
  Abraca.cast(p2b, 8);          // 성공/실패와 무관하게 차례를 넘긴다
  p2b.turn = 1; p2b.phase = 'cast';
  Abraca.beginTurn(p2b);
  checkVisibility(p2b, '같이하기(1번 차례)');

  // (4) 같이하기 — 마법진에 돌이 쌓이고 비밀 돌을 가진 상태
  var p2c = newGame('2p', { seed: 504 });
  p2c.hp = [4, 2];
  setHand(p2c, 0, [4, 4, 3, 2, 1]);
  setHand(p2c, 1, [8, 8, 6, 5, 3]);
  Abraca.cast(p2c, 4);
  checkVisibility(p2c, '같이하기(비밀 돌 보유)');
  eq(p2c.secretsOwned[0].length, 1, '같이하기: 4번 성공으로 비밀 돌 1개');

  // (5) 원격 대전 — 이 사람 눈에 맞춰 서버가 준 방
  function roomFor(you, oppHand, meCount, extra) {
    var r = {
      exists: true, you: you, phase: 'cast', round: 2, turn: you,
      names: ['아빠', '승민'],
      seats: [{ name: '아빠', joined: true }, { name: '승민', joined: true }],
      hp: [4, 3], vp: [2, 1], easy: true,
      lastCast: null, canContinue: false,
      me_hand_count: meCount, opp_hand: oppHand,
      board: { 1: 1, 2: 0, 3: 0, 4: 1, 5: 2, 6: 1, 7: 0, 8: 0 },
      draw: 9,
      secrets: { mine: [4], opp: 0, left: 3 },
      excluded: [[], []], roundResult: null, winner: null, notice: ''
    };
    for (var k in (extra || {})) r[k] = extra[k];
    return r;
  }

  var r0 = A.remote.build(roomFor(0, [6, 3, 8, 1, 5], 5));
  eq(r0.you, 0, '원격: 내 자리 0');
  eq(r0.hand[0].length, 5, '원격: 내 손은 개수만');
  eq(r0.hand[0][0].n, null, '원격: 내 손 숫자는 null');
  eq(r0.hand[1].map(function (x) { return x.n; }).join(','), '6,3,8,1,5', '원격: 상대 손 숫자는 그대로');
  checkVisibility(r0, '원격(0번 자리)');

  var r1 = A.remote.build(roomFor(1, [7, 7, 2, 4, 2], 5));
  eq(r1.hand[1][0].n, null, '원격(1번): 내 손 숫자는 null');
  eq(r1.hand[0].map(function (x) { return x.n; }).join(','), '7,7,2,4,2', '원격(1번): 상대 손 숫자는 그대로');
  checkVisibility(r1, '원격(1번 자리)');

  // 원격 화면에는 내 손 숫자가 어떤 형태로도 없다
  var htmlR = renderBoth(r0);
  var myNums = [6, 3, 8, 1, 5];   // 0번과 1번이 서로 다른 숫자를 들고 있다
  var meHtml = section(htmlR.flat, 'mepanel');
  for (var q = 0; q < myNums.length; q++) {
    notHas(meHtml, '>' + myNums[q] + '<', '원격: 내 패널에 ' + myNums[q] + ' 숫자 없음');
  }

  /* ========== 5. /api/room 이 준 방으로 그린 화면 — 폴링·재접속에도 유지 ========== */
  var live = A.remote.build(roomFor(0, [5, 5, 2, 2, 1], 5, { phase: 'cast', turn: 0 }));
  A.setState(live);
  A.paint();
  var after = A.remote.build(roomFor(0, [5, 5, 2, 2, 1], 4, {
    phase: 'cast', turn: 0, hp: [4, 1], canContinue: true, lastCast: 7,
    board: { 1: 1, 2: 0, 3: 0, 4: 1, 5: 2, 6: 1, 7: 1, 8: 0 }
  }));
  var h2 = renderBoth(after).flat;
  has(h2, '내 돌', '원격: 같은 방을 다시 받아도 화면이 그려진다');
  eq(after.hand[0].length, 4, '원격: 돌을 쓰면 내 손 개수가 줄어든다');
  eq(after.hp[1], 1, '원격: 상대 생명이 1로 반영');
  var strip2 = renderBoth(after).deep;
  has(strip2, 'class="fstone c5">5<', '원격: 상대 돌 숫자는 계속 보인다');

  window.__RESULT = JSON.stringify({ ok: fails.length === 0, checks: checks, failCount: fails.length, fails: fails.slice(0, 40) }, null, 2);
})();
