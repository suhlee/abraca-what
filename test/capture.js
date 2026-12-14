/* 화면 캡처: 실제 페이지를 jsdom에 올려 각 화면의 HTML을 뽑는다 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://abraca.test/' });
const win = dom.window;
const doc = win.document;
const out = path.join('/workspace/tmp/preview');

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

setTimeout(() => {
  const Abraca = win.Abraca;
  const A = win.AbracaApp;

  // 시작 화면
  fs.writeFileSync(path.join(out, 'start.html'), A.render());

  // 게임 화면
  const s = Abraca.createGame({ names: ['수형', '승민'], easy: false, rnd: mulberry32(777) });
  Abraca.beginTurn(s);
  s.hand[0][0] = { id: '4-a', n: 4, owner: null };
  Abraca.cast(s, 4);
  Abraca.stopTurn(s);
  for (let i = 0; i < 3; i++) {
    if (s.phase === 'handoff') Abraca.beginTurn(s);
    if (s.phase === 'cast') {
      const ev = Abraca.cast(s, s.hand[s.turn][0].n);
      if (ev.next === 'continue') Abraca.stopTurn(s);
      if (ev.next === 'roundEnd') break;
    }
  }
  s.vp = [5, 2];
  s.round = 3;
  if (s.phase === 'handoff') Abraca.beginTurn(s);
  A.setState(s);
  fs.writeFileSync(path.join(out, 'game.html'), A.render());

  // 힌트를 켠 화면
  A.handle('hint');
  fs.writeFileSync(path.join(out, 'game-hint.html'), A.render());
  A.handle('hint');

  // 판 종료 시트
  const s2 = Abraca.createGame({ names: ['수형', '승민'], rnd: mulberry32(99) });
  Abraca.beginTurn(s2);
  s2.vp = [5, 2];
  s2.round = 3;
  s2.hand[0] = [{ id: '7-a', n: 7, owner: null }, { id: '8-a', n: 8, owner: null }];
  s2.secretsOwned[0] = [{ id: 'x', n: 6, owner: 0 }, { id: 'y', n: 2, owner: 0 }];
  Abraca.cast(s2, 7);
  Abraca.cast(s2, 8);
  A.setState(s2);
  A.paint();
  fs.writeFileSync(path.join(out, 'roundend.html'), A.html.roundEndSheet());

  // 가림막
  const s3 = Abraca.createGame({ names: ['수형', '승민'], rnd: mulberry32(5) });
  s3.turn = 1;
  A.setState(s3);
  fs.writeFileSync(path.join(out, 'veil.html'), A.html.veil());

  // 규칙 시트
  fs.writeFileSync(path.join(out, 'rules.html'), A.html.rulesSheet());

  // 대기 화면들 (연출 카드)
  const T = A._t;
  const sp = Abraca.spellOf(5);
  A.setState(s);
  fs.writeFileSync(path.join(out, 'stage-cast.html'), T.stageCast(0, sp));
  const ev = { kind: 'cast', player: 0, spell: 5, success: true, roll: null, stone: 5, secret: null, hpDelta: [0, -1], hits: [{ target: 1, amount: 1 }], heals: [], chainFrom: null };
  fs.writeFileSync(path.join(out, 'stage-result.html'), T.stageResult(ev));
  const ev2 = { kind: 'miss', player: 0, spell: 1, success: false, roll: 3, stone: null, secret: null, hpDelta: [-3, 0], hits: [{ target: 0, amount: 3 }], heals: [], chainFrom: null };
  fs.writeFileSync(path.join(out, 'stage-miss.html'), T.stageResult(ev2));
  fs.writeFileSync(path.join(out, 'die.html'), T.dieHTML(3, false));

  console.log('captured');
}, 60);
