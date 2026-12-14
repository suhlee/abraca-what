/* 아브라카왓 엔진 테스트 — quickjs에서 실행 */
(function () {
  var fails = [];
  function ok(cond, msg) {
    if (!cond) fails.push(msg);
  }
  function eq(a, b, msg) {
    if (a !== b) fails.push(msg + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')');
  }

  // 결정론적 난수
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function checkInvariants(s, tag) {
    ok(Abraca.totalStones(s) === 36, tag + ': 36 stones (got ' + Abraca.totalStones(s) + ')');
    for (var p = 0; p < 2; p++) {
      ok(s.hp[p] >= 0 && s.hp[p] <= 6, tag + ': hp range ' + s.hp[p]);
      ok(s.hand[p].length <= 5, tag + ': hand <=5 ' + s.hand[p].length);
      ok(s.vp[p] >= 0, tag + ': vp >=0');
    }
    for (var n = 1; n <= 8; n++) {
      for (var i = 0; i < s.board[n].length; i++) {
        ok(s.board[n][i].n === n, tag + ': board slot ' + n + ' holds ' + s.board[n][i].n);
      }
    }
    // 비밀 돌 중 소유 표시된 것은 소유자 목록에 있어야 함
    var owned = 0;
    for (var j = 0; j < s.secrets.length; j++) {
      var st = s.secrets[j];
      if (st.owner !== null) {
        owned++;
        ok(s.secretsOwned[st.owner].indexOf(st) !== -1, tag + ': owned secret listed');
      }
    }
    ok(owned === s.secretsOwned[0].length + s.secretsOwned[1].length, tag + ': secret ownership count');
  }

  /* ---- 1. 세팅 ---- */
  var s = Abraca.createGame({ names: ['아빠', '승민'], easy: false, rnd: mulberry32(7) });
  eq(s.hand[0].length, 5, 'setup: p0 hand 5');
  eq(s.hand[1].length, 5, 'setup: p1 hand 5');
  eq(s.secrets.length, 4, 'setup: 4 secrets');
  eq(s.draw.length, 10, 'setup: draw 10');
  var boardCount = 0;
  for (var n = 1; n <= 8; n++) boardCount += s.board[n].length;
  eq(boardCount, 12, 'setup: board 12');
  eq(s.hp[0], 6, 'setup: hp 6');
  eq(s.phase, 'handoff', 'setup: handoff');
  checkInvariants(s, 'setup');

  /* ---- 2. 주문 성공/실패 기본 ---- */
  s = Abraca.createGame({ rnd: mulberry32(11) });
  Abraca.beginTurn(s);
  var hand0 = s.hand[0].map(function (x) { return x.n; });
  var firstNum = hand0[0];
  var ev = Abraca.cast(s, firstNum);
  ok(ev.success, 'cast: known stone succeeds');
  eq(ev.stone, firstNum, 'cast: revealed stone number');
  eq(s.board[firstNum].length >= 1, true, 'cast: stone moved to board');
  eq(s.hand[0].length, 4, 'cast: hand shrunk');
  eq(ev.next, 'continue', 'cast: can continue');
  ok(s.lastCast === firstNum, 'cast: lastCast set');

  /* ---- 3. 공식 규칙: 작은 숫자 이어 외치기 → 생명 1 잃고 턴 종료 ---- */
  var probe = Abraca.createGame({ rnd: mulberry32(3) });
  Abraca.beginTurn(probe);
  // 손에 8이 있도록 강제로 세팅
  probe.hand[0][0] = { id: '8-x', n: 8, owner: null };
  var e1 = Abraca.cast(probe, 8);
  ok(e1.success, 'chain: 8 cast ok');
  eq(probe.hp[0], 6, 'chain: hp untouched');
  var hpBefore = probe.hp[0];
  var e2 = Abraca.cast(probe, 2);
  eq(e2.kind, 'chainFail', 'chain: smaller number blocked');
  eq(probe.hp[0], hpBefore - 1, 'chain: lose 1 hp');
  eq(e2.next, 'turnEnd', 'chain: turn ends');
  eq(probe.turn, 1, 'chain: other player turn');

  /* ---- 4. 쉬운 규칙에서는 이어 외치기 자유 ---- */
  var easy = Abraca.createGame({ rnd: mulberry32(4), easy: true });
  Abraca.beginTurn(easy);
  easy.hand[0][0] = { id: '8-x', n: 8, owner: null };
  easy.hand[0][1] = { id: '2-x', n: 2, owner: null };
  var ee1 = Abraca.cast(easy, 8);
  ok(ee1.success, 'easy: 8 ok');
  var ee2 = Abraca.cast(easy, 2);
  ok(ee2.success, 'easy: smaller after bigger ok');
  eq(ee2.kind, 'cast', 'easy: not chainFail');

  /* ---- 5. 빗나감: 2~8은 1 피해, 1번은 주사위 피해 ---- */
  var miss = Abraca.createGame({ rnd: mulberry32(5) });
  Abraca.beginTurn(miss);
  for (var i = 0; i < miss.hand[0].length; i++) miss.hand[0][i] = { id: '8-' + i, n: 8, owner: null };
  var m1 = Abraca.cast(miss, 3);
  eq(m1.kind, 'miss', 'miss: no 3 in hand');
  eq(miss.hp[0], 5, 'miss: -1 hp');
  eq(m1.next, 'turnEnd', 'miss: turn ends');
  ok(miss.excluded[0].indexOf(3) !== -1, 'miss: remembered 3 absent');

  /* ---- 6. 1번 실패는 주사위만큼 자해 ---- */
  var risky = Abraca.createGame({ rnd: mulberry32(6) });
  Abraca.beginTurn(risky);
  for (var i2 = 0; i2 < risky.hand[0].length; i2++) risky.hand[0][i2] = { id: '8-' + i2, n: 8, owner: null };
  var r1 = Abraca.cast(risky, 1);
  eq(r1.kind, 'miss', 'miss1: kind');
  ok(r1.roll >= 1 && r1.roll <= 3, 'miss1: die 1..3 got ' + r1.roll);
  eq(risky.hp[0], 6 - r1.roll, 'miss1: damage = die');

  /* ---- 7. 손을 다 비우면 판 종료 +3점 ---- */
  var empty = Abraca.createGame({ rnd: mulberry32(8) });
  Abraca.beginTurn(empty);
  empty.hand[0] = [{ id: '8-a', n: 8, owner: null }];
  var eo = Abraca.cast(empty, 8);
  eq(eo.next, 'roundEnd', 'empty: round ends');
  eq(eo.roundEnd.reason, 'empty', 'empty: reason');
  eq(empty.vp[0], 3, 'empty: +3 vp');

  /* ---- 8. 상대 생명 0 → +3 + 비밀 돌 보너스 ---- */
  var kill = Abraca.createGame({ rnd: mulberry32(9) });
  Abraca.beginTurn(kill);
  kill.hp[1] = 1;
  kill.secretsOwned[0] = [{ id: 'x', n: 4, owner: 0 }];
  kill.hand[0] = [{ id: '8-a', n: 8, owner: null }];
  var ke = Abraca.cast(kill, 8);
  // 8번은 회복이므로 상대가 죽지 않는다 → 6번(상대 피해)로 검증
  kill = Abraca.createGame({ rnd: mulberry32(9) });
  Abraca.beginTurn(kill);
  kill.hp[1] = 1;
  kill.secretsOwned[0] = [{ id: 'x', n: 4, owner: 0 }];
  kill.hand[0] = [{ id: '6-a', n: 6, owner: null }];
  var ke2 = Abraca.cast(kill, 6);
  eq(ke2.next, 'roundEnd', 'kill: round ends');
  eq(ke2.roundEnd.reason, 'oppDown', 'kill: reason');
  eq(kill.vp[0], 4, 'kill: 3 + 1 secret');

  /* ---- 9. 자해로 내 생명 0 → 상대 +1 + 상대 비밀 보너스 ---- */
  var selfdead = Abraca.createGame({ rnd: mulberry32(10) });
  Abraca.beginTurn(selfdead);
  selfdead.hp[0] = 1;
  selfdead.secretsOwned[1] = [{ id: 'y', n: 5, owner: 1 }, { id: 'z', n: 6, owner: 1 }];
  for (var i3 = 0; i3 < selfdead.hand[0].length; i3++) selfdead.hand[0][i3] = { id: '8-' + i3, n: 8, owner: null };
  var se = Abraca.cast(selfdead, 4);
  eq(se.next, 'roundEnd', 'selfdead: round ends');
  eq(se.roundEnd.reason, 'selfDown', 'selfdead: reason');
  eq(selfdead.vp[1], 3, 'selfdead: opp +1+2 secrets');

  /* ---- 10. 턴 종료 시 5개까지 보충 ---- */
  var refillS = Abraca.createGame({ rnd: mulberry32(12) });
  Abraca.beginTurn(refillS);
  refillS.hand[0][0] = { id: '8-x', n: 8, owner: null };
  refillS.hand[0] = [refillS.hand[0][0]];
  refillS.hand[0].push({ id: '7-x', n: 7, owner: null });
  var rr = Abraca.cast(refillS, 8);
  ok(rr.success, 'refill: success');
  Abraca.stopTurn(refillS);
  eq(refillS.hand[0].length, 5, 'refill: back to 5');
  eq(refillS.turn, 1, 'refill: turn passes');

  /* ---- 11. 4번 주문: 비밀 돌 획득 ---- */
  var owl = Abraca.createGame({ rnd: mulberry32(13) });
  Abraca.beginTurn(owl);
  owl.hand[0] = [{ id: '4-a', n: 4, owner: null }];
  var oe = Abraca.cast(owl, 4);
  ok(oe.secret >= 1 && oe.secret <= 8, 'owl: secret number');
  eq(owl.secretsOwned[0].length, 1, 'owl: owned secret');
  eq(owl.secrets.filter(function (x) { return x.owner === null; }).length, 3, 'owl: 3 left');

  /* ---- 12. 확률: 후보가 확정이면 확률 1 ---- */
  var prob = Abraca.createGame({ rnd: mulberry32(14) });
  prob.hand[0] = [{ id: 'a', n: 1, owner: null }, { id: 'b', n: 2, owner: null }, { id: 'c', n: 3, owner: null }, { id: 'd', n: 4, owner: null }, { id: 'e', n: 5, owner: null }];
  prob.hand[1] = [];
  prob.secrets = [];
  prob.secretsOwned = [[], []];
  prob.draw = [];
  for (var n2 = 1; n2 <= 8; n2++) {
    prob.board[n2] = [];
    var inHand = n2 <= 5 ? 1 : 0;
    for (var c2 = 0; c2 < Abraca.TOTAL[n2] - inHand; c2++) prob.board[n2].push({ id: 'b' + n2 + c2, n: n2, from: null });
  }
  var pr = Abraca.handProbs(prob, 0);
  ok(pr[1] > 0.99, 'prob: certain 1, got ' + pr[1]);
  ok(pr[5] > 0.99, 'prob: certain 5, got ' + pr[5]);
  ok(pr[6] < 0.01, 'prob: impossible 6, got ' + pr[6]);
  eq(Abraca.totalStones(prob), 36, 'prob: 36 stones');

  /* ---- 13. 무작위 전체 대국 시뮬레이션 ---- */
  var gamesDone = 0, rounds = 0;
  for (var g = 0; g < 220; g++) {
    var rnd = mulberry32(1000 + g);
    var st = Abraca.createGame({ names: ['A', 'B'], easy: g % 3 === 0, rnd: rnd });
    var guard = 0;
    while (st.phase !== 'gameEnd' && guard < 4000) {
      guard++;
      if (st.phase === 'handoff') { Abraca.beginTurn(st); continue; }
      if (st.phase === 'roundEnd') { rounds++; Abraca.nextRound(st); continue; }
      if (st.phase === 'cast') {
        var allowed = g % 2 === 0 ? Abraca.allowedNumbers(st) : [1, 2, 3, 4, 5, 6, 7, 8];
        var pick;
        if (g % 4 === 1) {
          var plan = Abraca.aiPlan(st);
          pick = plan ? plan.n : allowed[0];
        } else {
          pick = allowed[Math.floor(rnd() * allowed.length)];
        }
        var evx = Abraca.cast(st, pick);
        if (evx.next === 'continue') {
          var go = g % 3 === 1 ? Abraca.aiWantsContinue(st) : rnd() < 0.5;
          if (!go) Abraca.stopTurn(st);
        }
        checkInvariants(st, 'sim g' + g);
      }
    }
    ok(st.phase === 'gameEnd', 'sim g' + g + ': game finished (phase ' + st.phase + ', guard ' + guard + ')');
    ok(Math.max(st.vp[0], st.vp[1]) >= 8, 'sim g' + g + ': winner reached 8 vp');
    gamesDone++;
  }
  ok(gamesDone === 220, 'sim: all games ran');

  /* ---- 14. AI는 손에 없는 숫자를 거의 외치지 않는다 ---- */
  var aiHits = 0, aiCasts = 0;
  for (var g2 = 0; g2 < 60; g2++) {
    var rnd2 = mulberry32(5000 + g2);
    var st2 = Abraca.createGame({ names: ['A', 'B'], easy: false, rnd: rnd2 });
    st2.turn = 1;
    var guard2 = 0;
    while (st2.phase !== 'gameEnd' && guard2 < 2000) {
      guard2++;
      if (st2.phase === 'handoff') { Abraca.beginTurn(st2); continue; }
      if (st2.phase === 'roundEnd') { Abraca.nextRound(st2); continue; }
      if (st2.phase === 'cast' && st2.turn === 1) {
        var plan2 = Abraca.aiPlan(st2);
        var num = plan2 ? plan2.n : 1;
        var ev2 = Abraca.cast(st2, num);
        if (ev2.kind === 'cast' || ev2.kind === 'miss') aiCasts++;
        if (ev2.success) aiHits++;
        if (ev2.next === 'continue' && !Abraca.aiWantsContinue(st2)) Abraca.stopTurn(st2);
      } else if (st2.phase === 'cast' && st2.turn === 0) {
        // 상대(0번)는 아무 숫자나
        var nums = [1, 2, 3, 4, 5, 6, 7, 8];
        var ev3 = Abraca.cast(st2, nums[Math.floor(st2._rnd() * 8)]);
        if (ev3.next === 'continue') Abraca.stopTurn(st2);
      }
    }
  }
  ok(aiCasts > 100, 'ai: enough casts ' + aiCasts);
  ok(aiHits / aiCasts > 0.35, 'ai: hit rate > 35% (got ' + (aiHits / aiCasts).toFixed(2) + ')');

  return JSON.stringify({
    ok: fails.length === 0,
    fails: fails.slice(0, 25),
    failCount: fails.length,
    simulations: gamesDone,
    roundsPlayed: rounds,
    aiHitRate: +(aiHits / Math.max(1, aiCasts)).toFixed(3)
  }, null, 2);
})();
