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
  eq(count(h, 'data-act="mode"'), 3, 'start: 모드 카드 3개(원격 포함)');
  has(h, '원격 대전', 'start: 원격 대전 카드');
  A.handle('mode', { mode: 'remote' });
  h = A.render();
  has(h, '공유', 'start: 원격 모드에 초대 안내');
  has(h, '방 들어가기', 'start: 원격 모드 시작 버튼');
  ok(count(h, 'data-name=\"1\"') === 0, 'start: 원격 모드는 내 이름 하나만');
  A.handle('mode', { mode: '2p' });
  h = A.render();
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
  ok(T.dieHTML(2, false).indexOf('data-face="2"') >= 0, 'die: 3D 큐브가 나온 눈을 보여 준다');
  eq(count(T.dieHTML(2, false), 'class="cface'), 6, 'die: 육면체 여섯 면');
  ok(T.dieHTML(2, true).indexOf('data-roll="1"') >= 0, 'die: 굴러가는 중 표시');

  /* ---- 3D 탁자: 상대 패·마법진·내 패가 입체로 그려진다 ---- */
  var t3 = Abraca.createGame({ names: ['아빠', '승민'], rnd: mulberry32(71) });
  Abraca.beginTurn(t3);
  A.setState(t3);
  var h3 = A.render();
  has(h3, 'class="tabletop"', '3d: 탁자(원근) 틀');
  has(h3, 'class="seat foe-seat"', '3d: 상대 자리');
  has(h3, 'class="seat my-seat"', '3d: 내 자리');
  has(h3, 'class="surface"', '3d: 기울인 마법진 판');
  ok(count(h3, 'class="rack"') >= 2, '3d: 양쪽 받침대');
  ok(count(h3, 'class="stone3d') >= 10, '3d: 입체 마법석 (' + count(h3, 'class="stone3d') + '개)');
  eq(count(section(h3, 'foe'), 's-top'), 5, '3d: 상대 돌 5개에 윗면');
  eq(count(section(h3, 'foe'), 's-side'), 5, '3d: 상대 돌 5개에 옆면');
  eq(count(section(h3, 'foe'), 's-shadow'), 5, '3d: 상대 돌 5개에 그림자');
  eq(count(section(h3, 'mepanel'), 's-top'), 5, '3d: 내 돌 5개에 윗면');
  eq(count(section(h3, 'mepanel'), 's-shadow'), 5, '3d: 내 돌 5개에 그림자');
  has(h3, 'class="recess"', '3d: 파인 홈');
  has(h3, 'class="carve"', '3d: 홈에 새긴 숫자');
  eq(count(h3, 'class="pod'), 4, '3d: 비밀 돌 4개 자리');
  has(h3, 'class="die tdie"', '3d: 탁자 위 주사위');
  eq(count(h3, 'class="cface'), 6, '3d: 주사위 육면체');

  // 4번 성공 → 비밀 돌이 뒤집혀 숫자가 보인다
  var pk = Abraca.createGame({ names: ['아빠', '승민'], rnd: mulberry32(72) });
  Abraca.beginTurn(pk);
  for (var z2 = 0; z2 < pk.hand[0].length; z2++) pk.hand[0][z2] = { id: '4-' + z2, n: 4, owner: null };
  var pkEv = Abraca.cast(pk, 4);
  A.setState(pk);
  A.paint();
  A._t.react(pkEv);
  var hp2 = A.render();
  has(hp2, 'flip reveal', '3d: 엿본 비밀 돌이 뒤집혀 보인다');
  has(hp2, 'data-n="' + pkEv.secret + '"', '3d: 비밀 돌 숫자 ' + pkEv.secret);
  clean(hp2, 'peek');

  /* ---- 15b. 진짜 3D 모듈: WebGL 이 없으면 2D 판, 있으면 HUD + 3D 무대 ---- */
  var D3 = window.Abraca3D;
  ok(D3 && typeof D3.available === 'function' && typeof D3.setGame === 'function', '3d: Abraca3D 모듈 있음');
  ok(!!D3 && D3.available() === false, '3d: 대역 DOM(WebGL 없음)에서는 2D 판');
  ok(A.options.d3 !== false, '3d: 기본은 3D 켜짐');
  ok(D3.stats().ok === false, '3d: WebGL 없으면 준비 안 됨');
  ok(D3.screenPoint(0) === null, '3d: WebGL 없으면 화면 좌표 없음');
  ok(D3.setGame(t3, { viewer: 0 }) === false, '3d: WebGL 없으면 판을 안 넘긴다');
  D3.attach(document.getElementById('app'));
  ok(true, '3d: attach 는 조용히 넘어간다');

  // WebGL 이 되는 것처럼 흉내내면 3D 화면 구성이 나온다
  var realAvail = D3.available;
  D3.available = function () { return true; };
  A.setState(t3);
  var hd = A.render();
  has(hd, 'class="scene-slot"', '3d: 3D 무대 자리');
  has(hd, 'class="hud hud-foe"', '3d: 상대 HUD');
  has(hd, 'class="hud hud-me"', '3d: 내 HUD');
  has(hd, 'class="board-strip"', '3d: 마법진 띠');
  has(hd, 'board2d hidden2d', '3d: 2.5D 판은 화면 밖');
  has(hd, 'data-act="view"', '3d: 2D↔3D 전환 버튼');
  eq(count(hd, 'data-act="slot"'), 16, '3d: 띠 8칸 + 2.5D 판 8칸');
  eq(count(hd, 'class="bchip'), 8, '3d: 띠에 숫자 8개');
  clean(hd, '3d 화면');
  ok(hd.indexOf('피클') < 0, '3d: 2인 화면에 피클 없음');
  var ded3 = Abraca.deduction(t3, 0);
  for (var dz = 0; dz < ded3.length; dz++) {
    has(hd, '<i>' + ded3[dz].onBoard + '/' + ded3[dz].total, '3d: ' + ded3[dz].n + '번 띠 개수');
  }
  has(hd, 'data-hp="0"', '3d: 내 생명 HUD');
  has(hd, 'data-hp="1"', '3d: 상대 생명 HUD');

  // 2D 로 바꾸면 3D 무대·HUD·띠가 사라지고 2.5D 판이 돌아온다
  A.handle('view');
  var h2d = A.render();
  ok(h2d.indexOf('class="scene-slot"') < 0, '3d: 끄면 3D 무대 없음');
  ok(h2d.indexOf('hidden2d') < 0, '3d: 끄면 2.5D 판이 화면에');
  has(h2d, 'class="tabletop"', '3d: 끄면 2.5D 탁자');
  ok(h2d.indexOf('class="bchip') < 0, '3d: 끄면 마법진 띠 없음');
  A.handle('view');
  ok(A.options.d3 === true, '3d: 다시 켜기');
  D3.available = realAvail;
  A.setState(t3);
  A.paint();

  /* ---- 16. 효과음: 주문 8개가 저마다 다른 파일 + 동작별 소리 ---- */
  var files = A.audio.files();
  var NAMES = ['spell1', 'spell2', 'spell3', 'spell4', 'spell5', 'spell6', 'spell7', 'spell8',
    'fail', 'damage', 'heal', 'win', 'lose', 'victory', 'turn', 'stone', 'dice', 'click', 'start'];
  for (var q1 = 0; q1 < NAMES.length; q1++) {
    var nm = NAMES[q1];
    ok(!!files[nm], 'sound: ' + nm + ' <audio> 있음');
    ok((files[nm] && files[nm].src || '').indexOf('sounds/' + nm + '.mp3') >= 0,
      'sound: ' + nm + ' 경로 (' + (files[nm] && files[nm].src) + ')');
  }
  eq(Object.keys(files).length, 19, 'sound: <audio> 19개(주문 8 + 동작 11)');
  ok(A.audio.play('spell1') === true, 'sound: spell1 재생')
  ok(A.audio.play('없는소리') === false, 'sound: 없는 파일은 false');
  ok(window.__played[window.__played.length - 1] === 'spell1.mp3', 'sound: 실제로 spell1.mp3 재생');

  var SPELL_SOUND_WANT = { 1: 'spell1', 2: 'spell2', 3: 'spell3', 4: 'spell4', 5: 'spell5', 6: 'spell6', 7: 'spell7', 8: 'spell8' };
  for (var q2 = 1; q2 <= 8; q2++) {
    window.__played.length = 0;
    A._t.spellSfx(q2);
    ok(window.__played.indexOf(SPELL_SOUND_WANT[q2] + '.mp3') >= 0,
      'sound: ' + q2 + '번 주문 → ' + SPELL_SOUND_WANT[q2] + '.mp3 (재생: ' + window.__played.join(',') + ')');
  }
  // #1/#7, #3/#8 처럼 파일을 돌려 쓰는 주문이 하나도 없어야 한다
  var used = {};
  for (var q5 = 1; q5 <= 8; q5++) {
    var key = SPELL_SOUND_WANT[q5];
    ok(!used[key], 'sound: ' + key + ' 를 두 주문이 같이 쓰지 않는다');
    used[key] = 1;
  }
  A.options.sound = false;
  window.__played.length = 0;
  A._t.spellSfx(5);
  ok(window.__played.length === 0, 'sound: 끄면 소리 없음');
  A.options.sound = true;

  /* ---- 16b. 사용자 동작마다 다른 소리 (돌 고르기·턴 넘기기·승패) ---- */
  A.options.sound = true;
  A.options.bgm = false;
  var g3 = Abraca.createGame({ names: ['아빠', '승민'], easy: true, rnd: mulberry32(77) });
  Abraca.beginTurn(g3);
  A.setState(g3);
  var firstN = g3.hand[0][0].n;
  window.__played.length = 0;
  A.handle('pick', { n: String(firstN) });
  ok(window.__played.indexOf('stone.mp3') >= 0,
    'sound: 돌 선택 → stone.mp3 (' + window.__played.join(',') + ')');
  window.__played.length = 0;
  A.handle('pick', { n: String(firstN) });      // 같은 돌을 다시 누르면 해제
  ok(window.__played.indexOf('click.mp3') >= 0,
    'sound: 선택 해제 → click.mp3 (' + window.__played.join(',') + ')');
  window.__played.length = 0;
  Abraca.beginTurn(g3);
  A.setState(g3);
  A.handle('stop');                              // 멈추고 다음 사람에게
  ok(window.__played.indexOf('turn.mp3') >= 0,
    'sound: 턴 넘기기 → turn.mp3 (' + window.__played.join(',') + ')');

  // 게임이 끝났을 때 — 이기면 win, 지면 lose (AI 모드는 자리로 가른다)
  var g4 = Abraca.createGame({ names: ['나', '피클'], easy: true, mode: 'ai', rnd: mulberry32(5) });
  g4.phase = 'gameEnd';
  g4.winner = 0;
  A.setState(g4);
  window.__played.length = 0;
  A._t.endSfx();
  ok(window.__played.indexOf('win.mp3') >= 0,
    'sound: 게임 승리 → win.mp3 (' + window.__played.join(',') + ')');
  g4.winner = 1;
  window.__played.length = 0;
  A._t.endSfx();
  ok(window.__played.indexOf('lose.mp3') >= 0,
    'sound: 게임 패배 → lose.mp3 (' + window.__played.join(',') + ')');

  // 주문을 외치면 배경 음악이 잡시 죽 들어간다 (효과음이 또렷하게)
  A.options.sound = true;
  A.options.bgm = true;
  var bgmTest = A.audio.bgm();
  bgmTest.paused = false;
  bgmTest.volume = 0.42;
  window.__played.length = 0;
  A._t.spellSfx(2);
  ok(window.__played.indexOf('spell2.mp3') >= 0, 'sound: 주문 소리 재생');
  ok(bgmTest.volume < 0.42, 'sound: 주문 중 배경 음악 낮춤 (' + bgmTest.volume + ')');
  A.audio.stopBgm();
  A.options.bgm = false;
  A.options.sound = true;

  /* ---- 17. 마법 연출: 주문마다 다른 파티클이 터진다 ---- */
  var V = window.AbracaVfx;
  ok(V && typeof V.cast === 'function', 'vfx: AbracaVfx 있음');
  var WANT = { 1: 'ember', 2: 'ribbon', 3: 'ribbon', 4: 'rune', 5: 'bolt', 6: 'crystal', 7: 'proj', 8: 'bubble' };
  var A2 = { x: 100, y: 500 }, B2 = { x: 100, y: 150 };
  for (var q3 = 1; q3 <= 8; q3++) {
    V.clear();
    V.cast(q3, { from: A2, to: B2 });
    var st = V.stats();
    ok(st.count > 8, 'vfx: ' + q3 + '번 파티클 수 ' + st.count);
    ok((st.kinds[WANT[q3]] || 0) > 0, 'vfx: ' + q3 + '번 ' + WANT[q3] + ' 있음 (' + JSON.stringify(st.kinds) + ')');
    ok(st.kinds.flash > 0 || st.kinds.ring > 0, 'vfx: ' + q3 + '번 번쩍임/고리');
    ok(st.bg > 0, 'vfx: ' + q3 + '번 화면 전체를 덮는 배경 연출(' + st.bg + ')');
  }
  // 화면 전체를 쓰는 연출이 주문마다 있는가
  var FULL = { 1: 'heatwave', 2: 'voidfield', 3: 'sweepribbon', 4: 'circle', 5: 'bolt', 6: 'frostborder', 7: 'proj', 8: 'bubble' };
  for (var q6 = 1; q6 <= 8; q6++) {
    V.clear();
    V.cast(q6, { from: A2, to: B2 });
    var sk = V.stats().kinds;
    ok((sk[FULL[q6]] || 0) > 0, 'vfx: ' + q6 + '번 화면 전체 연출 ' + FULL[q6] + ' (' + JSON.stringify(sk) + ')');
  }
  V.clear();
  V.cast('fail', { from: A2, to: B2 });
  ok((V.stats().kinds.smoke || 0) > 0, 'vfx: 실패는 회색 연기');
  V.clear();
  V.cast('win', { from: A2, to: B2 });
  ok((V.stats().kinds.confetti || 0) > 0, 'vfx: 우승은 색종이');
  V.clear();
  ok(V.stats().count === 0, 'vfx: clear 후 비움');

  /* ---- 18. 이벤트 → 연출 연결 ---- */
  var evProbe = Abraca.createGame({ names: ['아빠', '승민'], rnd: mulberry32(61) });
  Abraca.beginTurn(evProbe);
  for (var q4 = 0; q4 < evProbe.hand[0].length; q4++) evProbe.hand[0][q4] = { id: '5-' + q4, n: 5, owner: null };
  var evBolt = Abraca.cast(evProbe, 5);
  A.setState(evProbe);
  A.paint();
  V.clear();
  var vst = A.vfxOf(evBolt);
  ok(vst && vst.count > 0, 'vfx: 이벤트에서 연출이 터짐');
  ok((vst.kinds.bolt || 0) > 0, 'vfx: 5번 이벤트 → 번개');
  V.clear();
  var evMiss = Abraca.cast(evProbe, 1);
  A.setState(evProbe);
  A.paint();
  A.vfxOf(evMiss);
  ok((V.stats().kinds.smoke || 0) > 0, 'vfx: 빗나가면 연기');
  V.clear();

  /* ---- 19. 화면 흔들림 ---- */
  V.shake('strong');
  ok(document.getElementById('app').classList.contains('vshake-strong'), 'vfx: 강한 흔들림 클래스');
  V.shake();
  ok(document.getElementById('app').classList.contains('vshake'), 'vfx: 흔들림 클래스');
  document.getElementById('app').classList.remove('vshake', 'vshake-strong');

  /* ---- 20. 화면 흔들림을 다 켠 뒤에도 화면은 멀쩡 ---- */
  A.handle('mode', { mode: '2p' });
  A.setState(g);
  h = A.render();
  clean(h, 'game after vfx');
  ok(h.indexOf('id="vfx"') < 0, 'vfx: 캔버스는 화면(innerHTML) 밖에 있다');

  /* ---- 21. 배경 음악(bgm) — 첫 손짓에 시작하고, 따로 끌 수 있다 ---- */
  A.handle('mode', { mode: '2p' });
  A.options.sound = true;
  A.options.bgm = true;
  h = A.render();
  has(h, 'data-act="bgm"', 'bgm: 시작 화면에 음악 토글');
  has(h, '배경 음악', 'bgm: 설명 글');
  var bgmEl = A.audio.bgm();
  ok(!!bgmEl, 'bgm: <audio> 있음');
  ok((bgmEl.src || '').indexOf('sounds/bgm.mp3') >= 0, 'bgm: 경로 (' + (bgmEl && bgmEl.src) + ')');
  ok(bgmEl.loop === true, 'bgm: 반복 재생(loop)');

  window.__played.length = 0;
  A.handle('bgm');                        // 끄기
  ok(window.__store['abq.bgm'] === '0', 'bgm: 끄면 저장');
  ok(bgmEl.paused === true, 'bgm: 끄면 멈춤');
  ok(A.options.bgm === false, 'bgm: 옵션 false');
  h = A.render();
  ok(h.indexOf('data-act="bgm"') >= 0, 'bgm: 끈 뒤에도 토글 남음');

  window.__played.length = 0;
  A.handle('bgm');                        // 다시 켜기
  ok(window.__store['abq.bgm'] === '1', 'bgm: 켜면 저장');
  ok(bgmEl.paused !== true, 'bgm: 켜면 재생');
  ok(window.__played.indexOf('bgm.mp3') >= 0, 'bgm: bgm.mp3 재생 (' + window.__played.join(',') + ')');

  // 소리를 끄면 음악도 함께 멈춘다
  A.handle('sound');
  ok(bgmEl.paused === true, 'bgm: 소리 끄면 음악도 멈춤');
  A.handle('sound');
  ok(bgmEl.paused !== true, 'bgm: 소리 켜면 음악도 다시');

  // 게임 화면 턴바에도 음악 버튼 — 실제로 눌리면 옵션이 뒤집힌다
  A.setState(g);
  A.paint();
  h = A.render();
  has(h, 'data-act="bgm"', 'bgm: 게임 화면 턴바에 음악 버튼');
  has(h, 'data-act="sound"', 'bgm: 게임 화면 턴바에 소리 버튼');
  A.handle('bgm');
  ok(A.options.bgm === false, 'bgm: 게임 화면에서 끄기');
  A.handle('bgm');
  ok(A.options.bgm === true, 'bgm: 게임 화면에서 켜기');

  /* ---- 22. 원격 대전: 서버가 준 방 → 화면(내 손은 개수만) ---- */
  var room = {
    exists: true, you: 0, phase: 'cast', turn: 0, round: 2, hp: [5, 4], vp: [2, 1],
    seats: [{ name: '아빠', joined: true }, { name: '승민', joined: true }],
    me_hand_count: 5, opp_hand: [3, 3, 7, 8, 1],
    board: { '1': 1, '2': 0, '3': 2, '4': 0, '5': 0, '6': 0, '7': 0, '8': 1 },
    draw: 6, secrets: { mine: [4], opp: 1, left: 2 }, excluded: [[2], []], easy: true,
    lastCast: null, canContinue: false, roundResult: null, winner: null
  };
  var rs = A.remote.build(room);
  eq(rs.hand[0].length, 5, 'remote: 내 손 5개');
  ok(rs.hand[0].every(function (st) { return st.n === null; }), 'remote: 내 손 숫자는 null');
  eq(rs.hand[1].map(function (st) { return st.n; }).join(','), '3,3,7,8,1', 'remote: 상대 손 숫자는 보임');
  eq(rs.board[3].length, 2, 'remote: 마법진 3번 2개');
  eq(rs.secretsOwned[0].length, 1, 'remote: 내 비밀 돌 1개');
  ok(rs.secretsOwned[0][0].n === 4, 'remote: 내 비밀 돌 숫자 4');
  A.setState(rs);
  A.paint();
  h = A.render();
  clean(h, 'remote');
  eq(count(section(h, 'mepanel'), 'class="back'), 5, 'remote: 내 돌 5개 뒷면');
  eq(count(section(h, 'foe'), 'class="gem'), 5, 'remote: 상대 돌 5개 공개');
  has(h, '🌐 원격', 'remote: 원격 표시');
  has(h, '승민', 'remote: 상대 이름');
  A.handle('hint');
  h = A.render();
  eq(count(h, 'class="pct"'), 8, 'remote: 힌트 확률 8개');
  clean(h, 'remote hint');
  A.handle('hint');

  /* ---- 23. 원격 대전: 상대를 기다리는 화면 ---- */
  var waitRoom = {
    exists: true, you: 0, phase: 'waiting', round: 1, turn: 0, hp: [6, 6], vp: [0, 0],
    seats: [{ name: '아빠', joined: true }, { name: '승민', joined: false }],
    notice: '상대가 들어오면 시작돼요.',
    me_hand_count: 0, opp_hand: [], board: {}, draw: 0,
    secrets: { mine: [], opp: 0, left: 0 }, excluded: [[], []], easy: true
  };
  A.setState(A.remote.build(waitRoom));
  h = A.render();
  has(h, '상대가 들어오면', 'remote: 대기 안내');
  has(h, 'data-act="rrefresh"', 'remote: 지금 확인 버튼');
  has(h, 'data-act="home"', 'remote: 나가기 버튼');
  clean(h, 'remote waiting');
  ok(count(h, 'data-act="pick"') === 0, 'remote: 대기 중엔 주문 카드 없음');

  window.__RESULT = JSON.stringify({ ok: fails.length === 0, failCount: fails.length, fails: fails.slice(0, 30) }, null, 2);
})();
