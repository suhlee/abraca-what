/* 진짜 페이지를 jsdom에 올려 한 판 끝까지 눌러 보는 검사 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const FILE = path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(FILE, 'utf8');

const fails = [];
function ok(cond, msg) { if (!cond) fails.push(msg); }

const virtualConsole = new VirtualConsole();
const consoleErrors = [];
virtualConsole.on('jsdomError', (e) => consoleErrors.push('jsdomError: ' + e.message));
virtualConsole.on('error', (...args) => consoleErrors.push('console.error: ' + args.map(String).join(' ')));

const dom = new JSDOM(html, {
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  url: 'https://abraca.test/',
  virtualConsole
});
const win = dom.window;
const doc = win.document;

// 페이지의 setTimeout 을 즉시 실행으로 바꿔 애니메이션을 건너뛴다
const realSetTimeout = setTimeout;
win.setTimeout = (fn, ms) => realSetTimeout(fn, 0);
win.clearTimeout = (id) => clearTimeout(id);

const pageErrors = [];
win.addEventListener('error', (e) => pageErrors.push(String(e.message)));
win.addEventListener('unhandledrejection', (e) => pageErrors.push('unhandled: ' + String(e.reason)));

const tick = (ms = 0) => new Promise((r) => realSetTimeout(r, ms));

function $(sel) { return doc.querySelector(sel); }
function all(sel) { return Array.from(doc.querySelectorAll(sel)); }
function click(sel) {
  const el = typeof sel === 'string' ? $(sel) : sel;
  if (!el) throw new Error('no element: ' + sel);
  el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
}
function clickAct(act) {
  const el = $(`[data-act="${act}"]`);
  if (!el) throw new Error('no action: ' + act);
  click(el);
}
const app = () => win.AbracaApp;
const appText = () => doc.getElementById('app').textContent;
const state = () => app().state();

async function waitIdle(limit = 400) {
  for (let i = 0; i < limit; i++) {
    if (!app().busyState()) return;
    await tick(2);
  }
  throw new Error('flow stuck (busy)');
}

function panelHTML(cls) {
  const sec = $(`.panel.${cls}`);
  return sec ? sec.outerHTML : '';
}

(async function run() {
  await tick(30); // DOMContentLoaded
  /* ---- 시작 화면 ---- */
  if (!doc.getElementById('app').innerHTML) {
    throw new Error('앱이 그려지지 않음. errors=' + pageErrors.join('|') + ' console=' + consoleErrors.join('|'));
  }
  ok(appText().indexOf('아브라카왓') >= 0, 'start: 제목');
  ok(all('[data-act="mode"]').length === 3, 'start: 모드 카드 3개(원격 포함)');

  // 이름 입력
  const name0 = $('input[data-name="0"]');
  name0.value = '수형';
  name0.dispatchEvent(new win.Event('input', { bubbles: true }));
  const name1 = $('input[data-name="1"]');
  name1.value = '승민';
  name1.dispatchEvent(new win.Event('input', { bubbles: true }));
  ok(win.localStorage.getItem('abq.name0') === '수형', 'start: 이름 저장');

  /* ---- 2인 게임 시작 ---- */
  clickAct('start');
  await tick(5);
  const veil = doc.getElementById('veil');
  ok(!veil.hidden, 'game: 시작하면 가림막');
  ok(veil.textContent.indexOf('수형 차례') >= 0, 'game: 가림막에 첫 차례 이름');
  ok(veil.textContent.indexOf('상대방은 화면을 보지 마세요') >= 0, 'game: 가림막 경고');

  clickAct('begin');
  await tick(5);
  ok(veil.hidden, 'game: 시작 누르면 가림막 닫힘');
  ok(state().phase === 'cast', 'game: 차례 시작');

  const mePanel = panelHTML('mepanel');
  const foePanel = panelHTML('foe');
  ok((mePanel.match(/class="gem/g) || []).length === 0, 'game: 내 패널에 보석 없음');
  ok((mePanel.match(/class="back/g) || []).length === 5, 'game: 내 돌 5개 뒷면');
  ok((foePanel.match(/class="gem/g) || []).length === 5, 'game: 상대 돌 5개 공개');

  /* ---- 주문 한 번: 고르고 외치기 ---- */
  const before = JSON.parse(JSON.stringify({
    hp: state().hp, board: Object.keys(state().board).map((k) => state().board[k].length)
  }));
  const myHand = state().hand[0].map((s) => s.n);
  const target = myHand[0];
  click(`[data-act="pick"][data-n="${target}"]`);
  await tick(2);
  ok($('[data-act="go"]') !== null, 'cast: 외치기 버튼 나타남');
  ok(appText().indexOf(target + '번') >= 0, 'cast: 고른 주문 표시');
  clickAct('go');
  await waitIdle();
  ok(state().roundResult !== null || state().hp[0] + state().hp[1] !== before.hp[0] + before.hp[1] ||
     state().board[target].length > 0, 'cast: 결과가 반영됨');
  ok(doc.getElementById('stage').hidden, 'cast: 연출이 닫힘');

  // 성공했다면 이어 외치기 시트가 떠 있다 (연출 뒤 한 박자 기다림)
  const sheet = doc.getElementById('sheet');
  for (let i = 0; i < 30 && sheet.hidden && state().phase === 'cast'; i++) await tick(3);
  if (!sheet.hidden) {
    const txt = sheet.textContent;
    ok(txt.indexOf('한 번 더') >= 0, 'cast: 이어 외치기 시트');
    const stopBtn = $('[data-act="stop"]');
    const contBtn = $('[data-act="continue"]');
    ok(stopBtn !== null && contBtn !== null, 'cast: 시트 버튼 2개');
    click(stopBtn);
    await tick(5);
    ok(sheet.hidden, 'cast: 멈추면 시트 닫힘');
  }
  await waitIdle();
  ok(state().turn === 1 || state().phase === 'roundEnd', 'turn: 상대에게 넘어감');

  /* ---- 한 판 끝까지 자동 플레이 ---- */
  async function autoplay(maxSteps) {
    let steps = 0;
    let idleWait = 0;
    while (steps++ < maxSteps) {
      await tick(2);
      const s = state();
      if (!s) break;
      if (s.phase === 'gameEnd') return 'end';

      if (!doc.getElementById('veil').hidden) {
        clickAct('begin');
        await tick(3);
        continue;
      }
      if (s.phase === 'handoff') {
        // 연출 타이머가 아직 veil 을 띄우지 않은 순간
        if (idleWait++ > 40) throw new Error('가림막이 뜨지 않음');
        await tick(4);
        continue;
      }
      idleWait = 0;
      const sh = doc.getElementById('sheet');
      if (!sh.hidden) {
        if ($('[data-act="next"]')) { clickAct('next'); await tick(4); continue; }
        if ($('[data-act="stop"]')) {
          if (s.hand[s.turn].length > 2 && Math.random() < 0.5) clickAct('continue');
          else clickAct('stop');
          await tick(4);
          await waitIdle();
          continue;
        }
        throw new Error('알 수 없는 시트: ' + sh.textContent.slice(0, 60));
      }
      if (s.phase === 'cast') {
        const picks = all('[data-act="pick"]').filter((el) => el.className.indexOf('blocked') < 0);
        if (!picks.length) throw new Error('고를 주문이 없음');
        const pick = picks[Math.floor(Math.random() * picks.length)];
        click(pick);
        await tick(2);
        clickAct('go');
        await waitIdle();
        guardContinue = 0;
        continue;
      }
      throw new Error('멈춘 상태: ' + s.phase);
    }
    return 'timeout';
  }

  const result2p = await autoplay(1500);
  ok(result2p === 'end', '2p: 한 판이 끝까지 진행됨 (' + result2p + ')');
  ok(appText().indexOf('우승') >= 0, '2p: 우승 화면');
  ok($('[data-act="again"]') !== null, '2p: 다시 하기 버튼');

  /* ---- 다시 하기 ---- */
  clickAct('again');
  await tick(5);
  ok(state().round === 1 && state().vp[0] === 0, 'again: 새 게임');

  /* ---- 그만두기 ---- */
  clickAct('rules');
  await tick(3);
  clickAct('homeConfirm');
  await tick(3);
  ok(doc.getElementById('sheet').textContent.indexOf('판을 그만둘까요') >= 0, 'home: 확인 시트');
  clickAct('home');
  await tick(5);
  ok(state() === null, 'home: 처음 화면으로');
  ok(all('[data-act="mode"]').length === 3, 'home: 시작 화면 복귀');

  /* ---- AI 모드 ---- */
  const aiCard = $('[data-act="mode"][data-mode="ai"]');
  click(aiCard);
  await tick(3);
  ok(appText().indexOf('내 이름') >= 0, 'ai: 이름 칸 하나');
  clickAct('start');
  await tick(10);
  ok(state().mode === 'ai', 'ai: 모드');
  ok(state().names[1] === '피클', 'ai: 상대는 피클');
  ok(!doc.getElementById('veil').hidden === false, 'ai: 가림막 없이 시작');

  const humanTurn = state().turn;
  const humanHand = state().hand[0].map((s) => s.n);
  click(`[data-act="pick"][data-n="${humanHand[0]}"]`);
  await tick(2);
  clickAct('go');
  await waitIdle();
  await tick(10);
  // 시트가 뜨면 처리하며 사람 차례로 돌아오거나 판이 끝날 때까지
  for (let i = 0; i < 60; i++) {
    const sh = doc.getElementById('sheet');
    if (!sh.hidden) {
      if ($('[data-act="next"]')) { clickAct('next'); await tick(5); continue; }
      if ($('[data-act="stop"]')) { clickAct('stop'); await tick(5); await waitIdle(); continue; }
    }
    if (state().phase === 'gameEnd' || (state().phase === 'cast' && state().turn === 0)) break;
    await tick(10);
  }
  ok(state().phase === 'gameEnd' || state().turn === 0, 'ai: AI가 두고 사람 차례로 돌아옴 (phase ' + state().phase + ', turn ' + state().turn + ')');
  ok(appText().indexOf('피클') >= 0, 'ai: 화면에 피클 등장');

  /* ---- 오류 없음 ---- */
  ok(pageErrors.length === 0, 'page errors: ' + pageErrors.join(' | '));
  ok(consoleErrors.length === 0, 'console errors: ' + consoleErrors.join(' | '));
  ok(appText().indexOf('화면을 그리다 문제가 생겼어요') < 0, 'render fallback 없음');

  const out = { ok: fails.length === 0, failCount: fails.length, fails };
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.ok ? 0 : 1);
})().catch((err) => {
  console.log(JSON.stringify({ ok: false, failCount: fails.length + 1, fails: fails.concat(['EXCEPTION: ' + err.message + '\n' + (err.stack || '').split('\n').slice(0, 4).join('\n')]) }, null, 2));
  process.exit(1);
});
