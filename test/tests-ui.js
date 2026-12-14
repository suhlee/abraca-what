/* ui.js 화면 검사 — stub-dom 위에서 모든 화면을 그려 본다 */
(function () {
  var fails = [];
  function ok(c, m) { if (!c) fails.push(m); }
  function eq(a, b, m) { if (a !== b) fails.push(m + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')'); }
  function has(h, s, m) { if (h.indexOf(s) < 0) fails.push(m + ' — "' + s + '" 없음'); }
  function clean(h, m) {
    if (h.indexOf('undefined') >= 0) fails.push(m + ': "undefined" 들어감');
    if (h.indexOf('NaN') >= 0) fails.push(m + ': "NaN" 들어감');
    if (h.indexOf('[object Object]') >= 0) fails.push(m + ': object 문자열화');
  }
  function section(h, cls) {
    var start = h.indexOf('class="panel ' + cls);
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

  var A = window.AbracaApp;

  /* ---- 1. 시작 화면 ---- */
  var h = A.render();
  has(h, '아브라카왓', 'start: 제목');
  has(h, '게임 시작', 'start: 시작 버튼');
  has(h, '둘이서 한 폰으로', 'start: 2인 모드');
  has(h, '피클 AI와 대결', 'start: AI 모드');
  has(h, '7살도 쉬운 규칙', 'start: 쉬운 규칙');
  eq(count(h, 'data-act="mode"'), 2, 'start: 모드 카드 2개');
  clean(h, 'start');

  /* ---- 2. 2인 게임 화면 (0번 차례) ---- */
  var g = Abraca.createGame({ names: ['아빠', '승민'], easy: false, rnd: mulberry32(42) });
  Abraca.beginTurn(g);
  A.setState(g);
  h = A.render();
  clean(h, 'game');
  eq(count(h, 'data-act="pick"'), 8, 'game: 주문 8개');
  eq(count(h, 'data-act="slot"'), 8, 'game: 마법진 8칸');
  has(h, '아빠', 'game: 내 이름');
  has(h, '승민', 'game: 상대 이름');
  has(h, '🙈', 'game: 내 돌 가림 표시');
  eq(count(section(h, 'mepanel'), 'class="back'), 5, 'game: 내 돌 5개 뒷면');
  eq(count(section(h, 'mepanel'), 'class="gem'), g.secretsOwned[0].length, 'game: 내 패널엔 비밀 돌만 보인다');
  var foe = section(h, 'foe');
  eq(count(foe, 'class="gem'), 5, 'game: 상대 돌 5개 공개');
  var foeNums = g.hand[1].map(function (s) { return s.n; });
  for (var i = 0; i < foeNums.length; i++) has(foe, 'c' + foeNums[i] + '">' + foeNums[i] + '<', 'game: 상대 돌 ' + foeNums[i] + ' 보임');
  // 마법진 카운터가 실제 상태와 맞는가
  var ded = Abraca.deduction(g, 0);
  for (var k = 0; k < ded.length; k++) {
    var d = ded[k];
    has(h, '<b>' + d.onBoard + '</b>/' + d.total, 'board: ' + d.n + '번 카운터');
  }
  has(h, '🃏', 'game: 더미 표시');

  /* ---- 3. 내 손 숫자는 화면에 없다 ---- */
  var meSec = section(h, 'mepanel');
  for (var m = 0; m < g.hand[0].length; m++) {
    var own = g.hand[0][m].n;
    // 내 패널 안에 보석이 없어야 한다 (비밀 돌 제외)
    ok(meSec.indexOf('>' + own + '</span>') < 0, 'privacy: 내 돌 ' + own + ' 숫자 노출');
  }

  /* ---- 4. 순서 규칙: 5번 이후 1~4번은 잠긴다 ---- */
  var chain = Abraca.createGame({ names: ['아빠', '승민'], easy: false, rnd: mulberry32(43) });
  Abraca.beginTurn(chain);
  chain.lastCast = 5;
  chain.canContinue = true;
  A.setState(chain);
  h = A.render();
  for (var s2 = 1; s2 <= 4; s2++) has(h, 'spell c' + s2 + ' blocked', 'chain: ' + s2 + '번 잠김');
  for (var s3 = 5; s3 <= 8; s3++) ok(h.indexOf('spell c' + s3 + ' blocked') < 0, 'chain: ' + s3 + '번 열림');
  has(h, '5~8번', 'chain: 안내 문구');

  /* ---- 5. 빗나간 숫자 표시 ---- */
  var missG = Abraca.createGame({ names: ['아빠', '승민'], easy: false, rnd: mulberry32(44) });
  Abraca.beginTurn(missG);
  for (var q = 0; q < missG.hand[0].length; q++) missG.hand[0][q] = { id: '8-' + q, n: 8, owner: null };
  Abraca.cast(missG, 3);
  missG.turn = 0; missG.phase = 'cast'; // 다시 0번 차례가 된 상황
  A.setState(missG);
  h = A.render();
  has(h, 'miss-known', 'miss: 빗나간 숫자 표시');

  /* ---- 6. 1번(승민) 차례 화면: 시점이 바뀐다 ---- */
  var g2 = Abraca.createGame({ names: ['아빠', '승민'], rnd: mulberry32(45) });
  Abraca.beginTurn(g2);
  Abraca.cast(g2, g2.hand[0][0].n);
  Abraca.stopTurn(g2);
  ok(g2.turn === 1, 'view: 1번 차례');
  Abraca.beginTurn(g2);
  A.setState(g2);
  h = A.render();
  var meSec2 = section(h, 'mepanel');
  has(meSec2, '승민', 'view: 내 이름이 승민');
  eq(count(section(h, 'foe'), 'class="gem'), 5, 'view: 상대(아빠) 돌 5개 보임');
  eq(count(meSec2, 'class="back'), 5, 'view: 내 돌 5개 가림');

  /* ---- 7. 가림막 ---- */
  A.setState(g2);
  var veil = A.html.veil();
  has(veil, '승민 차례', 'veil: 이름');
  has(veil, '상대방은 화면을 보지 마세요', 'veil: 경고');
  has(veil, 'data-act="begin"', 'veil: 시작 버튼');
  clean(veil, 'veil');

  /* ---- 8. 판 종료 시트 ---- */
  var endG = Abraca.createGame({ names: ['아빠', '승민'], rnd: mulberry32(46) });
  Abraca.beginTurn(endG);
  endG.hand[0] = [{ id: '8-a', n: 8, owner: null }];
  Abraca.cast(endG, 8);
  eq(endG.phase, 'roundEnd', 'roundEnd: 상태');
  A.setState(endG);
  var rse = A.html.roundEndSheet();
  has(rse, '판 끝', 'roundEnd: 제목');
  has(rse, '+3', 'roundEnd: +3점');
  has(rse, 'data-act="next"', 'roundEnd: 다음 판 버튼');
  clean(rse, 'roundEnd');

  /* ---- 9. 최종 우승 화면 ---- */
  endG.phase = 'gameEnd';
  endG.winner = 0;
  endG.vp = [8, 4];
  A.setState(endG);
  h = A.render();
  has(h, '아빠 우승', 'end: 우승자');
  has(h, '8점', 'end: 점수');
  has(h, 'data-act="again"', 'end: 다시 하기');
  clean(h, 'end');

  /* ---- 10. 규칙 시트 ---- */
  A.setState(g);
  var rs = A.html.rulesSheet();
  for (var si = 0; si < Abraca.SPELLS.length; si++) has(rs, Abraca.SPELLS[si].name, 'rules: ' + Abraca.SPELLS[si].name);
  has(rs, '8점', 'rules: 점수 설명');
  clean(rs, 'rules');

  /* ---- 11. 슬롯 상세 ---- */
  var sl = A.html.slotSheet(6);
  has(sl, '6번 돌은 몇 개', 'slot: 제목');
  has(sl, '%', 'slot: 확률');
  clean(sl, 'slot');

  /* ---- 12. AI 모드 화면 ---- */
  var ai = Abraca.createGame({ names: ['수형', '피클'], mode: 'ai', rnd: mulberry32(47) });
  Abraca.beginTurn(ai);
  A.setState(ai);
  h = A.render();
  has(h, '피클', 'ai: AI 이름');
  has(h, 'AI 상대', 'ai: AI 배지');
  has(h, '수형', 'ai: 내 이름');
  has(h, '🥒', 'ai: AI 얼굴');
  clean(h, 'ai');

  /* ---- 13. 힌트 토글 ---- */
  A.handle('hint');
  h = A.render();
  eq(count(h, 'class="pct"'), 8, 'hint: 숫자별 확률 8개');
  has(h, '%', 'hint: 퍼센트 표시');
  A.handle('hint');

  /* ---- 14. 2인 모드에서 AI 이름이 새지 않는가 ---- */
  A.handle('mode', { mode: '2p' });
  A.setState(g);
  h = A.render();
  ok(h.indexOf('피클') < 0, 'mode: 2인 화면에 피클 없음');

  /* ---- 15. 스테이지/효과 문구 ---- */
  var probe = Abraca.createGame({ names: ['아빠', '승민'], rnd: mulberry32(48) });
  Abraca.beginTurn(probe);
  probe.hand[0][0] = { id: '6-x', n: 6, owner: null };
  var ev = Abraca.cast(probe, 6);
  var T = window.AbracaApp._t;
  var txt = T.effectText(ev);
  has(txt, '승민', 'effect: 대상 이름');
  clean(txt, 'effect');
  var res = T.stageResult(ev);
  has(res, '성공', 'stage: 성공 표시');
  clean(res, 'stageResult');
  var mc = Abraca.createGame({ names: ['아빠', '승민'], rnd: mulberry32(49) });
  Abraca.beginTurn(mc);
  for (var z = 0; z < mc.hand[0].length; z++) mc.hand[0][z] = { id: '8-' + z, n: 8, owner: null };
  var mev = Abraca.cast(mc, 1);
  clean(T.effectText(mev), 'effect miss');
  clean(T.stageResult(mev), 'stageResult miss');
  ok(T.dieHTML(2, false).indexOf('class="die"') >= 0, 'die: 렌더');

  window.__RESULT = JSON.stringify({ ok: fails.length === 0, failCount: fails.length, fails: fails.slice(0, 30) }, null, 2);
})();
