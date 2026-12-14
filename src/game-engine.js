/*!
 * 아브라카왓 (Abraca...what?) — 게임 엔진
 * 화면(DOM)과 완전히 분리된 순수 상태 기계. 2인 규칙 기준.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.Abraca = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DIE = [1, 1, 2, 2, 3, 3];
  var TOTAL = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8 };
  var MAX_HP = 6;
  var WIN_VP = 8;
  var HAND_SIZE = 5;
  var BOARD_DEAL = 12;
  var SECRET_DEAL = 4;

  var SPELLS = [
    {
      n: 1, name: '용용이의 분노', emoji: '🐲', tag: '주사위 피해',
      short: '주사위만큼 상대 피해',
      desc: '주사위(1·1·2·2·3·3)를 굴려 나온 만큼 상대 생명을 뺏어요. 실패하면 나온 만큼 내가 다쳐요!'
    },
    {
      n: 2, name: '어둠의 방랑자', emoji: '🌑', tag: '상대 -1 / 나 +1',
      short: '상대 1 뺏어 나 1 회복',
      desc: '상대의 생명 1을 뺏어서 내 생명으로 가져와요.'
    },
    {
      n: 3, name: '기분 좋은 바람', emoji: '🍃', tag: '주사위 회복',
      short: '주사위만큼 내 회복',
      desc: '주사위를 굴려 나온 만큼 내 생명을 회복해요(최대 6).'
    },
    {
      n: 4, name: '부엉부엉 통신', emoji: '🦉', tag: '비밀 돌 엿보기',
      short: '비밀 돌 1개 엿보기',
      desc: '비밀 돌 1개를 몰래 보고 내 앞에 가져와요. 이번 판에 살아남으면 +1점!'
    },
    {
      n: 5, name: '번개 폭풍', emoji: '⚡', tag: '상대 -1',
      short: '상대 1 피해',
      desc: '양옆 사람의 생명을 1씩 뺏어요. 둘이서 하면 상대만 다쳐요.'
    },
    {
      n: 6, name: '눈보라 폭풍', emoji: '🌀', tag: '상대 -1',
      short: '상대 1 피해',
      desc: '왼쪽 사람의 생명을 1 뺏어요. 둘이서 하면 상대만 다쳐요.'
    },
    {
      n: 7, name: '불덩이 작렬', emoji: '🔥', tag: '상대 -1',
      short: '상대 1 피해',
      desc: '오른쪽 사람의 생명을 1 뺏어요. 둘이서 하면 상대만 다쳐요.'
    },
    {
      n: 8, name: '마법 물약', emoji: '🧪', tag: '나 +1',
      short: '내 1 회복',
      desc: '내 생명을 1 회복해요(최대 6).'
    }
  ];

  function spellOf(n) {
    for (var i = 0; i < SPELLS.length; i++) if (SPELLS[i].n === n) return SPELLS[i];
    return null;
  }

  /* ---------- 기본 도구 ---------- */

  function shuffle(arr, rnd) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  function buildDeck() {
    var deck = [];
    for (var n = 1; n <= 8; n++) {
      for (var i = 0; i < TOTAL[n]; i++) deck.push({ id: n + '-' + i, n: n, owner: null });
    }
    return deck;
  }

  function rollDie(s) {
    return DIE[Math.floor(s._rnd() * DIE.length)];
  }

  function countInHand(s, p, n) {
    var c = 0;
    for (var i = 0; i < s.hand[p].length; i++) if (s.hand[p][i].n === n) c++;
    return c;
  }

  /* ---------- 새 판 ---------- */

  function newRound(s, starter) {
    s.round += 1;
    var deck = shuffle(buildDeck(), s._rnd);

    s.hand = [[], []];
    s.board = {};
    for (var n = 1; n <= 8; n++) s.board[n] = [];
    s.secrets = [];
    s.secretsOwned = [[], []];
    s.draw = [];

    s.hp = [MAX_HP, MAX_HP];
    s.lastCast = null;
    s.canContinue = false;
    s.excluded = [[], []];
    s.turn = starter;
    s.roundStarter = starter;
    s.stonesUsed = 0;
    s.roundResult = null;
    s.turnCount = 0;

    for (var i = 0; i < HAND_SIZE; i++) {
      s.hand[0].push(deck.pop());
      s.hand[1].push(deck.pop());
    }
    for (var b = 0; b < BOARD_DEAL; b++) {
      var st = deck.pop();
      s.board[st.n].push({ id: st.id, n: st.n, from: null });
    }
    for (var c = 0; c < SECRET_DEAL; c++) {
      var sec = deck.pop();
      sec.owner = null;
      s.secrets.push(sec);
    }
    s.draw = deck;

    s.phase = 'handoff';
    return s;
  }

  function createGame(opts) {
    opts = opts || {};
    var names = ['아빠', '승민'];
    if (opts.names && opts.names.length === 2) {
      names = [String(opts.names[0] || '플레이어 1').slice(0, 8), String(opts.names[1] || '플레이어 2').slice(0, 8)];
    }
    var s = {
      mode: opts.mode === 'ai' ? 'ai' : '2p',
      easy: !!opts.easy,
      names: names,
      _rnd: opts.rnd || Math.random,
      round: 0,
      hp: [MAX_HP, MAX_HP],
      vp: [0, 0],
      hand: [[], []],
      board: {},
      secrets: [],
      secretsOwned: [[], []],
      draw: [],
      turn: 0,
      phase: 'handoff',
      lastCast: null,
      canContinue: false,
      excluded: [[], []],
      roundStarter: 0,
      roundResult: null,
      winner: null,
      history: [],
      turnCount: 0,
      log: []
    };
    newRound(s, opts.startPlayer === 1 ? 1 : 0);
    return s;
  }

  function beginTurn(s) {
    if (s.phase !== 'handoff') return false;
    s.phase = 'cast';
    s.lastCast = null;
    s.canContinue = false;
    return true;
  }

  /* ---------- 생명 변화 ---------- */

  function damage(s, p, amount, ev) {
    var dmg = Math.max(0, amount | 0);
    var before = s.hp[p];
    s.hp[p] = Math.max(0, s.hp[p] - dmg);
    var real = before - s.hp[p];
    ev.hpDelta[p] -= real;
    if (real > 0) ev.hits.push({ target: p, amount: real });
    return real;
  }

  function heal(s, p, amount, ev) {
    var up = Math.max(0, amount | 0);
    var before = s.hp[p];
    s.hp[p] = Math.min(MAX_HP, s.hp[p] + up);
    var real = s.hp[p] - before;
    ev.hpDelta[p] += real;
    if (real > 0) ev.heals.push({ target: p, amount: real });
    return real;
  }

  /* ---------- 주문 ---------- */

  function blankEvent(s) {
    return {
      kind: 'cast',
      phase: s.phase,
      player: s.turn,
      spell: null,
      success: false,
      reason: null,
      roll: null,
      stone: null,
      secret: null,
      secretOwner: null,
      hpDelta: [0, 0],
      hits: [],
      heals: [],
      hpAfter: [s.hp[0], s.hp[1]],
      chainFrom: s.lastCast,
      next: 'continue',
      roundEnd: null
    };
  }

  function applySpell(s, me, n, ev) {
    var opp = 1 - me;
    switch (n) {
      case 1: {
        var r1 = rollDie(s);
        ev.roll = r1;
        damage(s, opp, r1, ev);
        break;
      }
      case 2:
        damage(s, opp, 1, ev);
        heal(s, me, 1, ev);
        break;
      case 3: {
        var r3 = rollDie(s);
        ev.roll = r3;
        heal(s, me, r3, ev);
        break;
      }
      case 4: {
        for (var i = 0; i < s.secrets.length; i++) {
          if (s.secrets[i].owner === null) {
            s.secrets[i].owner = me;
            s.secretsOwned[me].push(s.secrets[i]);
            ev.secret = s.secrets[i].n;
            ev.secretIndex = i;
            break;
          }
        }
        break;
      }
      case 5:
      case 6:
      case 7:
        damage(s, opp, 1, ev);
        break;
      case 8:
        heal(s, me, 1, ev);
        break;
    }
  }

  function endRound(s, ev, reason, winner) {
    var award = [0, 0];
    if (reason === 'empty') award[winner] = 3;
    else if (reason === 'oppDown') award[winner] = 3 + s.secretsOwned[winner].length;
    else if (reason === 'selfDown') award[winner] = 1 + s.secretsOwned[winner].length;

    s.vp[0] += award[0];
    s.vp[1] += award[1];
    s.phase = 'roundEnd';
    s.lastCast = null;
    s.canContinue = false;

    var res = {
      round: s.round,
      reason: reason,
      winner: winner,
      award: award,
      vp: [s.vp[0], s.vp[1]],
      secrets: [s.secretsOwned[0].length, s.secretsOwned[1].length],
      hp: [s.hp[0], s.hp[1]],
      hand: [s.hand[0].length, s.hand[1].length],
      draw: s.draw.length
    };
    s.roundResult = res;
    s.history.push(res);
    ev.next = 'roundEnd';
    ev.roundEnd = res;
    ev.hpAfter = [s.hp[0], s.hp[1]];
    return res;
  }

  function refill(s, p) {
    var added = 0;
    while (s.hand[p].length < HAND_SIZE && s.draw.length > 0) {
      s.hand[p].push(s.draw.pop());
      added++;
    }
    if (added > 0) s.excluded[p] = [];
    return added;
  }

  function finishTurn(s, ev, me) {
    var opp = 1 - me;
    ev.hpAfter = [s.hp[0], s.hp[1]];
    if (s.hp[me] <= 0) { endRound(s, ev, 'selfDown', opp); return ev; }
    if (s.hp[opp] <= 0) { endRound(s, ev, 'oppDown', me); return ev; }
    refill(s, me);
    s.lastCast = null;
    s.canContinue = false;
    s.turn = opp;
    s.phase = 'handoff';
    s.turnCount += 1;
    ev.next = 'turnEnd';
    return ev;
  }

  function cast(s, n) {
    var ev = blankEvent(s);
    n = n | 0;
    if (s.phase !== 'cast' || n < 1 || n > 8) {
      ev.kind = 'blocked';
      ev.next = 'blocked';
      return ev;
    }
    ev.spell = n;
    var me = s.turn;
    var opp = 1 - me;

    // 공식 규칙: 이어서 외칠 때는 직전 숫자 이상만
    if (!s.easy && s.lastCast !== null && n < s.lastCast) {
      ev.kind = 'chainFail';
      ev.reason = 'chain';
      damage(s, me, 1, ev);
      finishTurn(s, ev, me);
      return ev;
    }

    var idx = -1;
    for (var i = 0; i < s.hand[me].length; i++) {
      if (s.hand[me][i].n === n) { idx = i; break; }
    }

    if (idx === -1) {
      // 빗나감
      ev.kind = 'miss';
      ev.reason = 'miss';
      if (s.excluded[me].indexOf(n) === -1) s.excluded[me].push(n);
      if (n === 1) {
        ev.roll = rollDie(s);
        damage(s, me, ev.roll, ev);
      } else {
        damage(s, me, 1, ev);
      }
      finishTurn(s, ev, me);
      return ev;
    }

    // 성공: 그 돌은 마법진으로 공개된다
    ev.success = true;
    var stone = s.hand[me].splice(idx, 1)[0];
    s.board[stone.n].push({ id: stone.id, n: stone.n, from: me });
    s.stonesUsed += 1;
    ev.stone = stone.n;
    ev.stoneId = stone.id;

    applySpell(s, me, n, ev);
    ev.hpAfter = [s.hp[0], s.hp[1]];

    if (s.hp[opp] <= 0) { endRound(s, ev, 'oppDown', me); return ev; }
    if (s.hp[me] <= 0) { endRound(s, ev, 'selfDown', opp); return ev; }
    if (s.hand[me].length === 0) { endRound(s, ev, 'empty', me); return ev; }

    s.lastCast = n;
    s.canContinue = true;
    ev.next = 'continue';
    return ev;
  }

  function stopTurn(s) {
    var ev = blankEvent(s);
    if (s.phase !== 'cast') { ev.kind = 'blocked'; ev.next = 'blocked'; return ev; }
    ev.kind = 'stop';
    ev.next = 'turnEnd';
    var me = s.turn;
    var opp = 1 - me;
    ev.refilled = refill(s, me);
    s.lastCast = null;
    s.canContinue = false;
    s.turn = opp;
    s.phase = 'handoff';
    s.turnCount += 1;
    ev.hpAfter = [s.hp[0], s.hp[1]];
    return ev;
  }

  function nextRound(s) {
    if (s.phase !== 'roundEnd') return null;
    if (s.vp[0] >= WIN_VP || s.vp[1] >= WIN_VP) {
      var w = s.vp[0] === s.vp[1] ? (s.roundResult ? s.roundResult.winner : 0) : (s.vp[0] > s.vp[1] ? 0 : 1);
      s.winner = w;
      s.phase = 'gameEnd';
      return { kind: 'gameEnd', winner: w, vp: [s.vp[0], s.vp[1]] };
    }
    var starter = s.roundStarter === 0 ? 1 : 0;
    newRound(s, starter);
    return { kind: 'roundStart', round: s.round, starter: starter };
  }

  /* ---------- 추리 도우미 ---------- */

  // 그 플레이어가 아직 모르는 돌(내 손 + 더미 + 아직 안 본 비밀 돌)의 숫자별 개수
  function unknownPool(s, viewer) {
    var counts = {};
    for (var n = 1; n <= 8; n++) counts[n] = TOTAL[n] - s.board[n].length;
    var opp = 1 - viewer;
    for (var i = 0; i < s.hand[opp].length; i++) counts[s.hand[opp][i].n]--;
    var unknownSecrets = 0;
    for (var j = 0; j < s.secrets.length; j++) {
      var st = s.secrets[j];
      if (st.owner === viewer) counts[st.n]--;
      else unknownSecrets++;
    }
    var size = s.hand[viewer].length + s.draw.length + unknownSecrets;
    return { counts: counts, size: size };
  }

  // 숫자별 "내 손에 있을 확률" — 내 손은 아직 모르는 돌들에서 균등하게 뽑힌 5개
  function handProbs(s, viewer) {
    var pool = unknownPool(s, viewer);
    var P = pool.size;
    var h = s.hand[viewer].length;
    var out = {};
    for (var n = 1; n <= 8; n++) {
      if (s.excluded[viewer].indexOf(n) !== -1) { out[n] = 0; continue; }
      var c = Math.max(0, pool.counts[n]);
      if (c === 0 || P <= 0) { out[n] = 0; continue; }
      var noHit = 1;
      for (var i = 0; i < h; i++) {
        var num = P - c - i;
        var den = P - i;
        noHit *= den > 0 ? Math.max(0, num / den) : 0;
      }
      out[n] = Math.max(0, Math.min(1, 1 - noHit));
    }
    return out;
  }

  // 숫자별 공개 정보: 전체 개수 / 마법진에 나온 수 / 상대 손에 있는 수 / 나머지
  function deduction(s, viewer) {
    var pool = unknownPool(s, viewer);
    var opp = 1 - viewer;
    var rows = [];
    for (var n = 1; n <= 8; n++) {
      rows.push({
        n: n,
        total: TOTAL[n],
        onBoard: s.board[n].length,
        inOpp: countInHand(s, opp, n),
        unknown: Math.max(0, pool.counts[n]),
        excluded: s.excluded[viewer].indexOf(n) !== -1
      });
    }
    return rows;
  }

  /* ---------- AI ---------- */

  function aiPlan(s) {
    var me = s.turn;
    var opp = 1 - me;
    var pr = handProbs(s, me);
    var myHp = s.hp[me];
    var oppHp = s.hp[opp];
    var best = null;
    for (var n = 1; n <= 8; n++) {
      if (!s.easy && s.lastCast !== null && n < s.lastCast) continue;
      var p = pr[n];
      if (p < 0.04) continue;
      var gain;
      if (n === 1) gain = p * 1.5 - (1 - p) * 1.65;
      else if (n === 2) gain = p * (myHp < MAX_HP ? 2 : 1.15) - (1 - p) * 1.1;
      else if (n === 3) gain = p * Math.min(1.5, MAX_HP - myHp) - (1 - p) * 1.1;
      else if (n === 4) gain = p * 1.3 - (1 - p) * 1.1;
      else if (n >= 5 && n <= 7) gain = p * (oppHp <= 1 ? 2.3 : 1.2) - (1 - p) * 1.1;
      else gain = p * (myHp < MAX_HP ? 1.1 : 0.2) - (1 - p) * 1.1;

      if (n === 1) {
        if (myHp <= 1) gain -= 0.9;
        else if (myHp <= 2) gain -= 0.35;
      }
      gain += (s._rnd() - 0.5) * 0.12; // 사람처럼 살짝 흔들리게
      if (!best || gain > best.gain) best = { n: n, gain: gain, prob: p };
    }
    // 가끔은 사람처럼 실수한다 (아이와 재미있게 놀 수 있도록)
    if (best && s._rnd() < 0.12) {
      var allowed = allowedNumbers(s);
      if (allowed.length > 1) {
        var alt = allowed[Math.floor(s._rnd() * allowed.length)];
        if (alt !== best.n) return { n: alt, gain: 0, prob: handProbs(s, me)[alt], slip: true };
      }
    }
    return best;
  }

  function aiWantsContinue(s) {
    if (s.hand[s.turn].length === 0) return false;
    var plan = aiPlan(s);
    if (!plan) return false;
    var myHp = s.hp[s.turn];
    if (myHp <= 1) return plan.prob > 0.75 && plan.gain > 0.25;
    if (myHp === 2) return plan.prob > 0.55 && plan.gain > 0.35;
    return plan.gain > 0.25 && plan.prob > 0.3;
  }

  function allowedNumbers(s) {
    var out = [];
    for (var n = 1; n <= 8; n++) {
      if (!s.easy && s.lastCast !== null && n < s.lastCast) continue;
      out.push(n);
    }
    return out;
  }

  function totalStones(s) {
    var c = s.draw.length + s.secrets.length; // 비밀 돌은 엿봐도 목록에 그대로 남는다
    for (var p = 0; p < 2; p++) c += s.hand[p].length;
    for (var n = 1; n <= 8; n++) c += s.board[n].length;
    return c;
  }

  return {
    DIE: DIE,
    TOTAL: TOTAL,
    MAX_HP: MAX_HP,
    WIN_VP: WIN_VP,
    HAND_SIZE: HAND_SIZE,
    SPELLS: SPELLS,
    spellOf: spellOf,
    createGame: createGame,
    beginTurn: beginTurn,
    cast: cast,
    stopTurn: stopTurn,
    nextRound: nextRound,
    handProbs: handProbs,
    deduction: deduction,
    unknownPool: unknownPool,
    allowedNumbers: allowedNumbers,
    aiPlan: aiPlan,
    aiWantsContinue: aiWantsContinue,
    totalStones: totalStones
  };
});
