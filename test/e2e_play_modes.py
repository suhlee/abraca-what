#!/usr/bin/env python3
"""세 가지 모드를 진짜 브라우저로 **한 판씩 끝까지** 눌러 보는 검사.

  --modes ai        피클 AI 대전 한 판 (공식 규칙: 이어서 외칠 때 직전 숫자 이상)
  --modes local     같이하기(한 폰 2인) 한 판 — 가림막을 넘기며, 일부러 1번·다른 숫자도 빗나가 본다
  --modes remote    피클 대전(원격) 한 판 — 브라우저 두 대(수형/승민)가 같은 방에서 주고받는다
  --modes all       셋 다 (10분쯤 걸린다)

확인하는 것
  · 원작 규칙: 돌 36개(1×1 … 8×8) · 마법진 12 · 비밀 4 · 더미 10 · 손 5 · 생명 6 · 8점 선취
  · 내 돌은 뒷면(숫자 없음), 상대 돌은 앞면 숫자 — 세 모드 모두, 매 차례
  · 연속 주문: 공식 규칙에서 직전 숫자보다 낮은 주문은 버튼이 막히고(blocked) 눌러도 선택되지 않는다.
    서버(원격)도 같은 규칙을 지킨다(낮은 숫자를 밀어 넣으면 chainFail → 생명 -1 · 차례 종료).
    '쉬운 규칙'을 켜면 그 제한이 풀린다(원격도 방 규칙으로 따라간다).
  · 8가지 주문의 효과(1 주사위 피해 · 2 상대-1/나+1 · 3 주사위 회복 · 4 비밀 돌 · 5·6·7 상대-1 · 8 나+1),
    실패 시 생명 -1(1번은 주사위)과 차례 종료·5개까지 보충, 판 점수(손 비움 +3 · 처치 +3+비밀 · 자멸 상대 +1+비밀)
  · 화면: 390×844 에서 세로 스크롤 없이 내 돌·상대 돌·마법진·더미·비밀 돌·하트·점수·턴 표시가 모두 보이고,
    하트·점수·마법진 개수·손 개수가 매 단계 상태와 일치한다. 원격은 두 화면이 같은 판을 보여 준다.

    LD_LIBRARY_PATH=... python3 test/e2e_play_modes.py --modes all
    (브라우저를 못 열면 skipped 로 끝난다. 스크린샷·기록은 SHOTS 폴더(기본 downloads/)에 남는다)
"""
import argparse
import json
import os
import pathlib
import sys
import threading
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "test"))
SHOTS = pathlib.Path(os.environ.get("SHOTS", "/workspace/downloads"))
PORT = int(os.environ.get("PORT", "5137"))

NO_WEBGL = """
(() => {
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    if (typeof type === 'string' && type.toLowerCase().indexOf('webgl') !== -1) return null;
    return orig.call(this, type, ...rest);
  };
})();
"""

IPHONE_UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 "
             "(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")

DOM = """() => {
  const q = (s) => Array.from(document.querySelectorAll(s));
  const txt = (e) => e ? e.textContent.trim() : null;
  const hearts = (p) => q('[data-hp="' + p + '"] i').map(i => i.className.indexOf('off') === -1);
  const stones = (sel) => q(sel + ' .gem').map(e => e.textContent.trim());
  const slots = q('.slot').map(s => ({
    n: txt(s.querySelector('.carve')),
    onBoard: Number(txt(s.querySelector('.cnt b'))),
    opp: txt(s.querySelector('.mini'))
  }));
  return {
    screen: (document.querySelector('#app > div') || {}).className || null,
    turntag: txt(document.querySelector('.turntag')),
    roundtag: txt(document.querySelector('.roundtag')),
    hp: [hearts(0).filter(Boolean).length, hearts(1).filter(Boolean).length],
    vpFoe: Number(txt(document.querySelector('.foe .vp .num'))),
    vpMe: Number(txt(document.querySelector('.mepanel .vp .num'))),
    names: q('.pname b').map(e => e.textContent.trim()),
    meGems: stones('.mepanel .stones'),
    meBacks: q('.mepanel .stones .back').filter(e => e.className.indexOf('empty') === -1).map(e => e.textContent.trim()),
    foeGems: stones('.foe .stones'),
    board: slots,
    draw: Number(txt(document.querySelector('.piles b'))),
    secretLeft: Number((document.querySelectorAll('.piles b')[1] || {}).textContent || -1),
    pods: q('.pod').map(p => p.className),
    meSecrets: q('.mepanel .secrets .gem').map(e => e.textContent.trim()),
    spells: q('.spellgrid .spell').map(b => ({
      n: Number(b.dataset.n), cls: b.className, disabled: !!b.disabled
    })),
    guideline: txt(document.querySelector('.guideline p')),
    lastline: txt(document.querySelector('.lastline')),
    sheetOpen: !document.getElementById('sheet').hidden,
    sheetTitle: txt(document.querySelector('#sheet h3')),
    sheetActs: q('#sheet [data-act]').map(e => e.getAttribute('data-act')),
    sheetText: document.getElementById('sheet').hidden ? null : txt(document.getElementById('sheet')),
    veilOpen: !document.getElementById('veil').hidden,
    veilTitle: txt(document.querySelector('#veil h2')),
    veilBox: (() => {
      const v = document.getElementById('veil');
      if (!v || v.hidden) return null;
      const r = v.getBoundingClientRect();
      return {x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
              bg: getComputedStyle(v).backgroundImage.slice(0, 60)};
    })(),
    stageOpen: !document.getElementById('stage').hidden,
    sel: !!document.querySelector('.spellgrid .spell.sel'),
    scroll: [document.documentElement.scrollHeight, window.innerHeight],
    wide: [document.documentElement.scrollWidth, window.innerWidth]
  };
}"""


OVERFLOW = """() => {
  const out = [];
  document.querySelectorAll('#app *, body, html').forEach(e => {
    const r = e.getBoundingClientRect();
    if (r.height && r.bottom > window.innerHeight + 0.2) {
      const cs = getComputedStyle(e);
      out.push({tag: e.tagName, cls: (e.className || '').toString().slice(0, 36),
                bottom: Math.round(r.bottom * 10) / 10, h: Math.round(r.height * 10) / 10,
                pos: cs.position, anim: cs.animationName, tr: cs.transform.slice(0, 30)});
    }
  });
  return out.slice(0, 8);
}"""


class Run:
    """스크린샷·기록·실패 모으기."""

    def __init__(self, name):
        self.name = name
        self.log = []
        self.fails = []
        self.shots = []

    def add(self, **kw):
        self.log.append(kw)

    def bad(self, why, extra=None):
        self.fails.append({"why": why, "extra": extra})

    def shot(self, page, name):
        p = SHOTS / name
        try:
            page.screenshot(path=str(p))
            self.shots.append(str(p))
        except Exception as e:  # 스크린샷을 못 남겨도 검사는 이어간다
            self.log.append({"step": "shot-failed", "name": name, "why": str(e)})

    def save(self):
        SHOTS.mkdir(parents=True, exist_ok=True)
        path = SHOTS / ("play-log-%s.json" % self.name)
        path.write_text(json.dumps({"log": self.log, "fails": self.fails, "shots": self.shots},
                                   ensure_ascii=False, indent=1), encoding="utf-8")
        return str(path)


# ---------------------------------------------------------------- 도구
def state(page):
    return page.evaluate("() => window.AbracaApp.state()")


def dom(page):
    return page.evaluate(DOM)


def busy(page):
    return page.evaluate("() => window.AbracaApp.busyState()")


def wait_idle(page, limit_s=30):
    t0 = time.time()
    while time.time() - t0 < limit_s:
        if not busy(page) and not dom(page)['stageOpen']:
            break
        page.wait_for_timeout(100)
    page.wait_for_timeout(450)
    return dom(page)


def tap(page, sel, force=False, tries=4):
    """버튼이 다시 그려지는 사이 사라질 수 있다 — 몇 번 다시 눌러 본다."""
    for _ in range(tries):
        try:
            page.click(sel, timeout=4000, force=force)
            return True
        except Exception:
            page.wait_for_timeout(300)
    return False


def hand_numbers(s, p):
    return [x['n'] for x in s['hand'][p]]


def pick_spell(s, viewer, wanted):
    """이번 차례에 외칠 숫자 — 공식 규칙이면 직전 숫자 이상만."""
    hand = hand_numbers(s, viewer)
    ok = sorted(set(n for n in hand if s['easy'] or s['lastCast'] is None or n >= s['lastCast']))
    if not ok:
        return None
    rest = [n for n in ok if n not in wanted]
    return max(rest) if rest else max(ok)


def serve():
    import remote_harness as H
    threading.Thread(target=lambda: H.harness.run(host="127.0.0.1", port=PORT, debug=False,
                                                 use_reloader=False, threaded=True), daemon=True).start()
    time.sleep(1.3)
    return "http://127.0.0.1:%d" % PORT, H.A


def new_page(browser, base, user):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                              is_mobile=True, has_touch=True, user_agent=IPHONE_UA)
    page = ctx.new_page()
    page.add_init_script(NO_WEBGL)
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(base + "/?as=" + user, wait_until="load")
    page.wait_for_timeout(500)
    page._abq_errs = errs
    return page


def check_opening(run, s, d, mode):
    """시작 배치·가시성 확인 (모드 공통)."""
    board = {k: len(v) for k, v in s['board'].items()}
    if sum(board.values()) != 12:
        run.bad("시작 마법진이 12개가 아니다", board)
    if len(s['draw']) != 10:
        run.bad("시작 더미가 10개가 아니다", len(s['draw']))
    if len(s['secrets']) != 4:
        run.bad("비밀 돌이 4개가 아니다", len(s['secrets']))
    if [len(s['hand'][0]), len(s['hand'][1])] != [5, 5]:
        run.bad("손이 5개씩이 아니다", [len(s['hand'][0]), len(s['hand'][1])])
    if s['hp'] != [6, 6] or s['vp'] != [0, 0]:
        run.bad("생명 6·점수 0 으로 시작하지 않는다", [s['hp'], s['vp']])
    if d['meGems']:
        run.bad("내 돌에 숫자가 보인다(%s)" % mode, d['meGems'])
    if len(d['meBacks']) != 5:
        run.bad("내 돌 뒷면이 5개가 아니다(%s)" % mode, d['meBacks'])
    if sorted(int(x) for x in d['foeGems']) != sorted(hand_numbers(s, 1)):
        run.bad("상대 돌 숫자가 화면과 다르다(%s)" % mode, [hand_numbers(s, 1), d['foeGems']])
    if d['draw'] != len(s['draw']):
        run.bad("더미 개수가 화면과 다르다", [d['draw'], len(s['draw'])])
    if len(d['pods']) != 4:
        run.bad("비밀 돌 자리가 4개가 아니다", d['pods'])
    if d['hp'] != s['hp']:
        run.bad("하트가 상태와 다르다", [d['hp'], s['hp']])
    if d['scroll'][0] > d['scroll'][1] + 3:
        run.bad("세로 스크롤이 생겼다(%s)" % mode, d['scroll'])
    if d['wide'][0] > d['wide'][1]:
        run.bad("가로로 넘친다(%s)" % mode, d['wide'])


def check_cast(run, tag, s_before, s_after, d_after, n, viewer, extra=None):
    """한 번의 주문이 규칙대로 처리됐는지."""
    info = {"tag": tag, "spell": n, "viewer": viewer}
    if extra:
        info.update(extra)
    if d_after['hp'] != s_after['hp']:
        run.bad("하트 화면이 상태와 다르다", {"tag": tag, "dom": d_after['hp'], "state": s_after['hp']})
    if len(s_after['board'][str(n)]) != len(s_before['board'][str(n)]) + 1:
        run.bad("성공했는데 마법진 돌이 1개 늘지 않았다", {"tag": tag, "n": n,
                                                       "before": len(s_before['board'][str(n)]),
                                                       "after": len(s_after['board'][str(n)])})
    dh = [s_after['hp'][0] - s_before['hp'][0], s_after['hp'][1] - s_before['hp'][1]]
    if n == 1 and not (-3 <= dh[1 - viewer] <= -1):
        run.bad("1번 피해가 주사위(1~3) 범위 밖", dh)
    if n == 2:
        if dh[1 - viewer] != -(s_before['hp'][1 - viewer] > 0):
            run.bad("2번 상대 -1 아님", dh)
        if s_before['hp'][viewer] < 6 and dh[viewer] != 1:
            run.bad("2번 내 +1 아님", dh)
    if n == 3 and dh[viewer] < 0:
        run.bad("3번인데 내 생명이 줄었다", dh)
    if n in (5, 6, 7) and dh[1 - viewer] != -(s_before['hp'][1 - viewer] > 0):
        run.bad("%d번 상대 -1 아님" % n, dh)
    if n == 8:
        if s_before['hp'][viewer] < 6 and dh[viewer] != 1:
            run.bad("8번 내 +1 아님", dh)
        if s_before['hp'][viewer] == 6 and dh[viewer] != 0:
            run.bad("8번이 최대 생명 6을 넘었다", dh)
    if s_after['phase'] == 'cast' and s_after['turn'] != viewer:
        run.bad("성공했는데 차례가 넘어갔다", {"tag": tag, "turn": s_after['turn']})
    return info


def check_round_end(run, s, d):
    r = s['roundResult']
    exp = [0, 0]
    if r['reason'] == 'empty':
        exp[r['winner']] = 3
    elif r['reason'] == 'oppDown':
        exp[r['winner']] = 3 + r['secrets'][r['winner']]
    else:
        exp[r['winner']] = 1 + r['secrets'][r['winner']]
    if exp != r['award']:
        run.bad("판 점수가 규칙과 다르다", {"exp": exp, "got": r['award'], "result": r})
    if '판 끝' not in (d['sheetTitle'] or ''):
        run.bad("판 끝 시트가 없다", d['sheetTitle'])
    return r


# ---------------------------------------------------------------- AI 대전
def play_ai(browser, base, run):
    page = new_page(browser, base, "alice")
    page.click('[data-act="mode"][data-mode="ai"]')
    page.fill('[data-name="0"]', "수형")
    if page.get_attribute('[data-act="easy"]', 'aria-pressed') == 'true':
        page.click('[data-act="easy"]')
    page.wait_for_timeout(250)
    d = dom(page)
    run.add(step="start-screen", easy=page.get_attribute('[data-act="easy"]', 'aria-pressed'),
            mode=page.evaluate("() => window.AbracaApp.options.mode"), scroll=d['scroll'])
    run.shot(page, "play-ai-start.png")

    page.evaluate("() => { window.AbracaApp.slowFactor = 0.12; }")
    page.click('[data-act="start"]')
    page.wait_for_timeout(700)
    s = state(page)
    d = dom(page)
    run.add(step="game-start", phase=s['phase'], easy=s['easy'], names=s['names'],
            hand=[len(s['hand'][0]), len(s['hand'][1])],
            board=sum(len(v) for v in s['board'].values()), draw=len(s['draw']), secrets=len(s['secrets']),
            hp=s['hp'], vp=s['vp'], dom_hp=d['hp'], dom_vp=[d['vpFoe'], d['vpMe']],
            meBacks=len(d['meBacks']), foeGems=d['foeGems'], scroll=d['scroll'])
    run.shot(page, "play-ai-board.png")
    check_opening(run, s, d, "ai")

    wanted, casts, first = [], 0, True
    for _ in range(400):
        s = state(page)
        if s is None:
            run.bad("판이 사라졌다(ai)")
            break
        if s['phase'] == 'gameEnd':
            break
        d = dom(page)
        if d['sheetOpen']:
            if 'next' in d['sheetActs']:
                run.add(step="round-end", round=s['round'], result=s['roundResult'], text=d['sheetTitle'],
                        vp=s['vp'])
                check_round_end(run, s, d)
                run.shot(page, "play-ai-roundend-%d.png" % s['round'])
                tap(page, '[data-act="next"]')
                page.wait_for_timeout(800)
                continue
            if 'continue' in d['sheetActs']:
                s2 = state(page)
                hand = [n for n in hand_numbers(s2, 0)
                        if s2['easy'] or s2['lastCast'] is None or n >= s2['lastCast']]
                run.add(step="continue-sheet", lastCast=s2['lastCast'], hand=hand_numbers(s2, 0),
                        choice='continue' if hand else 'stop')
                page.click('[data-act="%s"]' % ('continue' if hand else 'stop'))
                page.wait_for_timeout(500)
                continue
            page.wait_for_timeout(300)
            continue
        if s['phase'] != 'cast' or s['turn'] != 0:
            page.wait_for_timeout(350)
            continue
        n = pick_spell(s, 0, wanted)
        if n is None:
            if '멈추' in (d['guideline'] or ''):
                tap(page, '[data-act="stop"]')
                page.wait_for_timeout(380)
                continue
            run.bad("외칠 숫자가 없는데 멈추기도 없다(ai)", {"lastCast": s['lastCast'],
                                                       "hand": hand_numbers(s, 0)})
            break
        # 공식 규칙: 직전 숫자보다 낮은 주문은 막혀 있어야 한다
        if (not s['easy']) and s['lastCast']:
            lows = [x for x in d['spells'] if x['n'] < s['lastCast']]
            if lows and any('blocked' not in x['cls'] for x in lows):
                run.bad("직전 숫자보다 낮은 버튼이 막혀 있지 않다(ai)", {"lastCast": s['lastCast'], "lows": lows})
            if lows:
                page.click('[data-act="pick"][data-n="%d"]' % lows[0]['n'], force=True)
                page.wait_for_timeout(150)
                sel = page.evaluate("() => !!document.querySelector('.spellgrid .spell.sel')")
                run.add(step="blocked-probe", lastCast=s['lastCast'], low=lows[0]['n'],
                        cls=lows[0]['cls'], selected=sel, guideline=dom(page)['guideline'])
                if sel:
                    run.bad("막힌 낮은 숫자가 선택됐다(ai)", lows[0]['n'])
        before, bd = s, d
        page.click('[data-act="pick"][data-n="%d"]' % n, force=True)
        page.wait_for_timeout(150)
        if not page.query_selector('[data-act="go"]'):
            run.bad("외치기 버튼이 없다(ai)", n)
            break
        if first:
            page.evaluate("() => { window.AbracaApp.slowFactor = 1; }")
        page.click('[data-act="go"]')
        if first:
            page.wait_for_timeout(1000)
            run.shot(page, "play-ai-effect.png")
            page.evaluate("() => { window.AbracaApp.slowFactor = 0.12; }")
            first = False
        d2 = wait_idle(page)
        after = state(page)
        casts += 1
        wanted.append(n)
        info = check_cast(run, "ai-%d" % casts, before, after, d2, n, 0)
        info.update({"step": "cast", "casts": casts, "lastCastBefore": before['lastCast'],
                     "hpBefore": before['hp'], "hpAfter": after['hp'], "hpDom": d2['hp'],
                     "boardBefore": {k: len(v) for k, v in before['board'].items()},
                     "boardAfter": {k: len(v) for k, v in after['board'].items()},
                     "handBefore": [len(before['hand'][0]), len(before['hand'][1])],
                     "handAfter": [len(after['hand'][0]), len(after['hand'][1])],
                     "phaseAfter": after['phase'], "turnAfter": after['turn'],
                     "secretsOwned": [[x['n'] for x in after['secretsOwned'][0]],
                                      [x['n'] for x in after['secretsOwned'][1]]],
                     "lastline": d2['lastline'], "vp": after['vp']})
        run.add(**info)
    s = state(page)
    d = dom(page)
    run.add(step="final", phase=s and s['phase'], vp=s and s['vp'], round=s and s['round'],
            screen=d['screen'], casts=casts, scroll=d['scroll'])
    run.shot(page, "play-ai-end.png")
    if s and s['phase'] != 'gameEnd':
        run.bad("AI 대전 한 판이 끝나지 않았다", {"phase": s['phase'], "casts": casts})
    if s and s['phase'] == 'gameEnd' and max(s['vp']) < 8:
        run.bad("8점 전에 끝났다(ai)", s['vp'])
    run.add(step="page-errors", errors=page._abq_errs)


# ---------------------------------------------------------------- 같이하기(한 폰 2인)
def play_local(browser, base, run):
    page = new_page(browser, base, "alice")
    page.click('[data-act="mode"][data-mode="2p"]')
    page.fill('[data-name="0"]', "수형")
    page.fill('[data-name="1"]', "승민")
    if page.get_attribute('[data-act="easy"]', 'aria-pressed') == 'true':
        page.click('[data-act="easy"]')
    page.wait_for_timeout(200)
    run.add(step="start-screen", easy=page.get_attribute('[data-act="easy"]', 'aria-pressed'),
            names=page.evaluate("() => window.AbracaApp.options.names"))
    page.evaluate("() => { window.AbracaApp.slowFactor = 0.12; }")
    page.click('[data-act="start"]')
    page.wait_for_timeout(500)
    d = dom(page)
    run.add(step="veil-first", veil=d['veilTitle'], box=d['veilBox'])
    run.shot(page, "play-local-turn.png")
    if not d['veilOpen']:
        run.bad("첫 차례 가림막이 없다(local)")
    vb = d['veilBox'] or {}
    if vb.get('w', 0) < 390 or vb.get('h', 0) < 844:
        run.bad("가림막이 화면을 다 덮지 않는다", vb)
    if 'gradient' not in str(vb.get('bg', '')):
        run.bad("가림막이 불투명하지 않다", vb)

    wanted = {0: [], 1: []}
    casts = 0
    miss_done = die_miss_done = False
    misses = 0
    shots = {0: False, 1: False}
    effect_shot = False
    for _ in range(600):
        s = state(page)
        if s is None:
            run.bad("판이 사라졌다(local)")
            break
        if s['phase'] == 'gameEnd':
            break
        d = dom(page)
        if d['veilOpen']:
            vb_before = d['veilBox']
            page.click('[data-act="begin"]')
            page.wait_for_timeout(350)
            d2 = dom(page)
            s2 = state(page)
            v = s2['turn']
            run.add(step="veil-pass", to=s2['names'][v], phase=s2['phase'], viewer=v,
                    meBacks=len(d2['meBacks']), meGems=d2['meGems'], foeGems=d2['foeGems'],
                    names=d2['names'], hp=d2['hp'], vp=[d2['vpFoe'], d2['vpMe']], draw=d2['draw'],
                    turntag=d2['turntag'], veilBox=vb_before)
            if len(d2['meBacks']) != len(s2['hand'][v]):
                run.bad("내 돌 뒷면 개수가 그 사람 손과 다르다(local)",
                        [len(d2['meBacks']), len(s2['hand'][v])])
            if d2['meGems']:
                run.bad("지금 차례인 사람의 돌에 숫자가 보인다(local)", d2['meGems'])
            if sorted(int(x) for x in d2['foeGems']) != sorted(hand_numbers(s2, 1 - v)):
                run.bad("상대 돌 숫자가 화면과 다르다(local)", [hand_numbers(s2, 1 - v), d2['foeGems']])
            if d2['hp'] != s2['hp']:
                run.bad("하트가 상태와 다르다(local)", [d2['hp'], s2['hp']])
            if [d2['vpFoe'], d2['vpMe']] != [s2['vp'][1 - v], s2['vp'][v]]:
                run.bad("점수가 상태와 다르다(local)", {"dom": [d2['vpFoe'], d2['vpMe']],
                                                    "state": s2['vp'], "viewer": v})
            if d2['scroll'][0] > d2['scroll'][1] + 3:
                run.bad("세로 스크롤(local)", {"scroll": d2['scroll'],
                                              "over": page.evaluate(OVERFLOW)})
            if not shots.get(v):
                shots[v] = True
                run.shot(page, "play-local-p%d.png" % (v + 1))
            continue
        if d['sheetOpen']:
            if 'next' in d['sheetActs']:
                s2 = state(page)
                run.add(step="round-end", round=s2['round'], text=d['sheetText'], result=s2['roundResult'],
                        vp=s2['vp'])
                check_round_end(run, s2, d)
                page.wait_for_timeout(900)
                run.shot(page, "play-local-roundend-%d.png" % s2['round'])
                page.click('[data-act="next"]')
                page.wait_for_timeout(700)
                continue
            if 'continue' in d['sheetActs']:
                s2 = state(page)
                v = s2['turn']
                hand = [n for n in hand_numbers(s2, v)
                        if s2['easy'] or s2['lastCast'] is None or n >= s2['lastCast']]
                tap(page, '[data-act="%s"]' % ('continue' if hand else 'stop'))
                page.wait_for_timeout(420)
                continue
            page.wait_for_timeout(300)
            continue
        if s['phase'] != 'cast':
            page.wait_for_timeout(300)
            continue
        v = s['turn']
        hand = hand_numbers(s, v)
        n = pick_spell(s, v, wanted[v])
        # 1번 실패(주사위 피해)도 한 번 확인한다
        if (not die_miss_done) and misses >= 1 and 1 not in hand and \
                (s['easy'] or s['lastCast'] is None or 1 >= s['lastCast']):
            n = 1
            die_miss_done = True
            run.add(step="deliberate-miss-1", player=v, hand=hand)
        elif (not miss_done) and casts >= 4:
            cand = [x for x in range(2, 9) if x not in hand
                    and (s['easy'] or s['lastCast'] is None or x >= s['lastCast'])]
            if cand:
                n = cand[0]
                miss_done = True
                misses += 1
                run.add(step="deliberate-miss", player=v, spell=n, hand=hand, lastCast=s['lastCast'])
        if n is None:
            run.bad("외칠 숫자가 없다(local)", {"viewer": v, "hand": hand, "lastCast": s['lastCast']})
            break
        before = s
        page.click('[data-act="pick"][data-n="%d"]' % n, force=True)
        page.wait_for_timeout(120)
        if not effect_shot:
            page.evaluate("() => { window.AbracaApp.slowFactor = 1; }")
        page.click('[data-act="go"]')
        if not effect_shot:
            page.wait_for_timeout(1000)
            run.shot(page, "play-local-effect.png")
            page.evaluate("() => { window.AbracaApp.slowFactor = 0.12; }")
            effect_shot = True
        d2 = wait_idle(page)
        after = state(page)
        casts += 1
        wanted[v].append(n)
        hit = len(after['board'][str(n)]) == len(before['board'][str(n)]) + 1
        if hit:
            info = check_cast(run, "local-%d" % casts, before, after, d2, n, v)
            if (not after['easy']) and after['lastCast'] is not None:
                lows = [x for x in d2['spells'] if x['n'] < after['lastCast']]
                if lows and any('blocked' not in x['cls'] for x in lows):
                    run.bad("연속 주문에서 낮은 숫자가 막히지 않았다(local)",
                            {"lastCast": after['lastCast'], "lows": lows})
        else:
            info = {"tag": "local-%d" % casts, "spell": n, "miss": True}
            dmg = before['hp'][v] - after['hp'][v]
            if n == 1:
                if not (1 <= dmg <= 3):
                    run.bad("1번 실패 피해가 주사위(1~3)가 아니다(local)", dmg)
                info["missRoll"] = dmg
            elif dmg != 1:
                run.bad("빗나갔는데 생명이 1 줄지 않았다(local)", {"n": n, "dmg": dmg})
            else:
                info["missRoll"] = 1
            if after['lastCast'] is not None:
                run.bad("빗나갔는데 lastCast 가 남아 있다(local)", after['lastCast'])
            if after['phase'] == 'cast':
                if after['turn'] == v:
                    run.bad("빗나갔는데 차례가 끝나지 않았다(local)", after['phase'])
                want_hand = min(5, len(after['hand'][v]) + len(after['draw']))
                if len(after['draw']) and len(after['hand'][v]) != want_hand:
                    run.bad("빗나간 뒤 5개까지 채우지 않았다(local)",
                            {"hand": len(after['hand'][v]), "want": want_hand})
            # 빗나간 숫자는 그 차례의 '이미 빗나간 숫자'로 남는다
            if n not in after['excluded'][v]:
                run.bad("빗나간 숫자가 excluded 에 남지 않았다(local)", after['excluded'][v])
        if d2['hp'] != after['hp']:
            run.bad("하트 화면이 상태와 다르다(local)", {"dom": d2['hp'], "state": after['hp']})
        info.update({"step": "cast", "casts": casts, "player": after['names'][v], "seat": v,
                     "lastCastBefore": before['lastCast'],
                     "hpBefore": before['hp'], "hpAfter": after['hp'], "hpDom": d2['hp'],
                     "boardBefore": {k: len(x) for k, x in before['board'].items()},
                     "boardAfter": {k: len(x) for k, x in after['board'].items()},
                     "handBefore": [len(before['hand'][0]), len(before['hand'][1])],
                     "handAfter": [len(after['hand'][0]), len(after['hand'][1])],
                     "phaseAfter": after['phase'], "turnAfter": after['turn'],
                     "lastline": d2['lastline'], "vp": after['vp'],
                     "secretsOwned": [[x['n'] for x in after['secretsOwned'][0]],
                                      [x['n'] for x in after['secretsOwned'][1]]]})
        run.add(**info)
    s = state(page)
    d = dom(page)
    run.add(step="final", phase=s and s['phase'], vp=s and s['vp'], round=s and s['round'],
            screen=d['screen'], casts=casts, scroll=d['scroll'])
    run.shot(page, "play-local-end.png")
    if s and s['phase'] != 'gameEnd':
        run.bad("같이하기 한 판이 끝나지 않았다", {"phase": s['phase'], "casts": casts})
    if s and s['phase'] == 'gameEnd' and max(s['vp']) < 8:
        run.bad("8점 전에 끝났다(local)", s['vp'])
    run.add(step="page-errors", errors=page._abq_errs)


# ---------------------------------------------------------------- 피클 대전(원격)
def play_remote(browser, base, run, A, max_moves=200):
    import sqlite3

    def srv():
        """서버가 든 판 — 검사가 읽는 것뿐이라 가볍게 읽는다(스키마 만들기·WAL 설정 없이)."""
        try:
            conn = sqlite3.connect(A.DB_PATH, timeout=8)
            try:
                row = conn.execute("SELECT state, seq FROM room WHERE id = 1").fetchone()
            finally:
                conn.close()
        except Exception:
            return None, 0
        if not row:
            return None, 0
        return json.loads(row[0]), int(row[1])

    def synced(page, st):
        d = dom(page)
        if busy(page) or d['stageOpen']:
            return False
        mine = (state(page) or {}).get('you')
        if mine is None:
            return False
        if {int(x['n']): x['onBoard'] for x in d['board']} != {int(k): len(v) for k, v in st['board'].items()}:
            return False
        if d['hp'] != st['hp'] or d['draw'] != len(st['draw']):
            return False
        if len(d['meBacks']) != len(st['hand'][mine]):
            return False
        if sorted(int(x) for x in d['foeGems']) != sorted(x['n'] for x in st['hand'][1 - mine]):
            return False
        return True

    pa = new_page(browser, base, "alice")
    pb = new_page(browser, base, "bob")
    pages = [pa, pb]

    pa.click('[data-act="mode"][data-mode="remote"]')
    pa.fill('[data-name="0"]', "수형")
    if pa.get_attribute('[data-act="easy"]', 'aria-pressed') == 'true':
        pa.click('[data-act="easy"]')
    run.shot(pa, "play-remote-invite.png")
    pa.evaluate("() => { window.AbracaApp.slowFactor = 0.08; }")
    pa.click('[data-act="start"]')
    pa.wait_for_timeout(1500)
    d = dom(pa)
    run.add(step="waiting", screen=d['screen'], state={k: (state(pa) or {}).get(k)
                                                       for k in ('phase', 'you', 'notice')})
    run.shot(pa, "play-remote-wait.png")

    pb.click('[data-act="mode"][data-mode="remote"]')
    pb.fill('[data-name="0"]', "승민")
    pb.evaluate("() => { window.AbracaApp.slowFactor = 0.08; }")
    pb.click('[data-act="start"]')
    pb.wait_for_timeout(2000)
    st, seq = srv()
    run.add(step="joined", round=st and st['round'], phase=st and st['phase'], easy=st and st['easy'],
            names=st and st['names'], hp=st and st['hp'],
            hand=st and [len(st['hand'][0]), len(st['hand'][1])],
            board=st and {k: len(v) for k, v in st['board'].items()},
            pageA={k: (state(pa) or {}).get(k) for k in ('phase', 'you', 'turn')},
            pageB={k: (state(pb) or {}).get(k) for k in ('phase', 'you', 'turn')})
    if st is None or st['phase'] != 'cast':
        run.bad("두 사람이 들어왔는데 판이 시작되지 않았다(remote)", st and st['phase'])
    else:
        if [len(st['hand'][0]), len(st['hand'][1])] != [5, 5]:
            run.bad("손 5개씩 아님(remote)", [len(st['hand'][0]), len(st['hand'][1])])
        if sum(len(v) for v in st['board'].values()) != 12 or len(st['draw']) != 10 or len(st['secrets']) != 4:
            run.bad("시작 배치가 규칙과 다르다(remote)",
                    [sum(len(v) for v in st['board'].values()), len(st['draw']), len(st['secrets'])])
    # 시작 화면에서 고른 '쉬운 규칙'이 방에도 적용되는지
    if st and st['easy'] is not False:
        run.bad("쉬운 규칙을 껐는데 방은 쉬운 규칙이다(remote)", st['easy'])
    for i, pg in enumerate(pages):
        if pg.evaluate("() => window.AbracaApp.options.easy") is not False:
            run.bad("쉬운 규칙 스위치가 방 규칙을 따라가지 않는다(remote, 화면%d)" % i,
                    pg.evaluate("() => window.AbracaApp.options.easy"))

    def privacy(i):
        st2, _ = srv()
        me = i
        r = pages[i].evaluate("() => fetch('api/room', {cache:'no-store'}).then(r => r.json())")
        room = (r or {}).get('room') or {}
        mine = [x['n'] for x in st2['hand'][me]]
        opp = [x['n'] for x in st2['hand'][1 - me]]
        if room.get('you') != me:
            run.bad("자리 번호가 다르다(remote)", {"you": room.get('you'), "seat": me})
        if room.get('me_hand_count') != len(mine):
            run.bad("내 손 개수가 다르다(remote)", {"got": room.get('me_hand_count'), "want": len(mine)})
        if sorted(room.get('opp_hand') or []) != sorted(opp):
            run.bad("상대 손이 다르다(remote)", {"got": room.get('opp_hand'), "want": opp})
        if 'hand' in room or 'me_hand' in room:
            run.bad("내 손 배열이 응답에 들어 있다(remote)", list(room.keys()))
        return {"seat": me, "me_hand_count": room.get('me_hand_count'), "opp_hand": room.get('opp_hand'),
                "mine": mine, "opp": opp, "secrets": room.get('secrets'), "phase": room.get('phase')}

    run.add(step="privacy", alice=privacy(0), bob=privacy(1))

    moves = []
    shots = {"p1": False, "p2": False, "cast": False}
    t_move = time.time()
    poll_stopped = [False]
    beats = [0]
    for _ in range(max_moves):
        beats[0] += 1
        if beats[0] % 12 == 1:
            st_b, _ = srv()
            run.add(step="beat", beat=beats[0], srv={"phase": st_b and st_b['phase'], "turn": st_b and st_b['turn']},
                    a={k: (state(pa) or {}).get(k) for k in ('phase', 'turn', 'canContinue')},
                    b={k: (state(pb) or {}).get(k) for k in ('phase', 'turn', 'canContinue')},
                    sheetA=dom(pa)['sheetActs'], sheetB=dom(pb)['sheetActs'],
                    stageA=dom(pa)['stageOpen'], stageB=dom(pb)['stageOpen'],
                    busyA=busy(pa), busyB=busy(pb))
        st, seq = srv()
        if st['phase'] == 'gameEnd':
            break
        turn = int(st['turn'])
        pg = pages[turn]
        s = state(pg)
        if s is None:
            pg.wait_for_timeout(500)
            continue
        d = dom(pg)
        if d['sheetOpen']:
            if 'next' in d['sheetActs'] and st['phase'] == 'roundEnd':
                run.add(step="round-end", round=st['round'], result=st['roundResult'],
                        text=d['sheetTitle'], vp=st['vp'])
                check_round_end(run, dict(st, roundResult=st['roundResult']), d)
                if not shots['p2']:
                    run.shot(pg, "play-remote-roundend.png")
                    shots['p2'] = True
                tap(pg, '[data-act="next"]')
                pg.wait_for_timeout(800)
                continue
            if 'continue' in d['sheetActs']:
                hand = [x['n'] for x in st['hand'][turn]
                        if st['easy'] or st['lastCast'] is None or x['n'] >= st['lastCast']]
                tap(pg, '[data-act="%s"]' % ('continue' if hand else 'stop'))
                pg.wait_for_timeout(350)
                continue
            pg.wait_for_timeout(400)
            continue
        if len(moves) == 3 and not poll_stopped[0]:
            for p in pages:
                p.evaluate("() => window.AbracaApp.remote.stop()")
            poll_stopped[0] = True
            run.add(step="poll-stopped", after_moves=3)
        if s['phase'] != 'cast' or s['turn'] != turn:
            # 이 폰이 아직 새 차례를 모른다 — 앱의 '지금 확인'과 같은 요청으로 받아 온다
            pg.evaluate("() => window.AbracaApp.remote.sync()")
            pg.wait_for_timeout(300)
            continue
        if d['stageOpen'] or busy(pg):
            # 상대 주문 연출이 아직 화면을 덮고 있다 — 끝나야 버튼이 눌린다
            pg.wait_for_timeout(200)
            continue
        hand = [x['n'] for x in st['hand'][turn]]
        ok = sorted(set(n for n in hand if st['easy'] or st['lastCast'] is None or n >= st['lastCast']))
        if not ok:
            pg.wait_for_timeout(700)
            dd = dom(pg)
            if 'stop' in dd['sheetActs']:
                tap(pg, '[data-act="stop"]')
                pg.wait_for_timeout(500)
                continue
            if not st.get('canContinue'):
                pg.evaluate("() => fetch('api/room/end_turn', {method:'POST'})")
                pg.wait_for_timeout(700)
                continue
            run.bad("외칠 숫자가 없다(remote)", {"hand": hand, "lastCast": st['lastCast']})
            break
        opp_hp = st['hp'][1 - turn]
        hurt = [x for x in ok if x in (7, 6, 5, 2, 1)]
        if opp_hp <= 3 and hurt:
            n = min(hurt, key=lambda x: {7: 0, 6: 1, 5: 2, 2: 3, 1: 4}.get(x, 9))
        elif hurt and opp_hp <= 5:
            n = hurt[0]
        else:
            n = max(ok)
        before = st
        before_board = {k: len(v) for k, v in st['board'].items()}
        if not shots['p1'] and turn == 0:
            run.shot(pg, "play-remote-p1.png")
            shots['p1'] = True
        if not shots['cast'] and turn == 0:
            run.shot(pages[1], "play-remote-p2.png")
            shots['cast'] = True
        tries = 0
        while tries < 4:
            tries += 1
            tap(pg, '[data-act="pick"][data-n="%d"]' % n, force=True)
            pg.wait_for_timeout(220)
            if pg.query_selector('[data-act="go"]'):
                break
            run.add(step="pick-retry", n=n, tryNo=tries,
                    info=pg.evaluate("""() => ({
                      busy: window.AbracaApp.busyState(), playing: window.AbracaApp.remote.playing(),
                      turn: (window.AbracaApp.state()||{}).turn, phase: (window.AbracaApp.state()||{}).phase,
                      sheet: !document.getElementById('sheet').hidden})"""))
            pg.wait_for_timeout(600)
        if not pg.query_selector('[data-act="go"]'):
            run.bad("고른 주문의 외치기 버튼이 없다(remote)", {"n": n})
            break
        seq0 = seq2 if False else srv()[1]
        sent = False
        for attempt in range(3):
            if not pg.query_selector('[data-act="go"]'):
                tap(pg, '[data-act="pick"][data-n="%d"]' % n, force=True)
                pg.wait_for_timeout(220)
            tap(pg, '[data-act="go"]')
            t1 = time.time()
            while time.time() - t1 < 3:
                if srv()[1] > seq0:
                    sent = True
                    break
                pg.wait_for_timeout(120)
            if sent:
                break
            run.add(step="cast-retry", move=len(moves) + 1, spell=n, attempt=attempt + 1,
                    info=pg.evaluate("""() => ({sel: document.querySelectorAll('.spell.sel').length,
                      busy: window.AbracaApp.busyState(), notice: window.AbracaApp.remote.notice(),
                      turn: (window.AbracaApp.state()||{}).turn,
                      phase: (window.AbracaApp.state()||{}).phase})"""))
            pg.wait_for_timeout(500)
        if not sent:
            # 앱이 알린 오류(내 차례 아님 등)면 진짜 문제, 그냥 클릭이 안 먹힌 것이면 다시 시도
            notice = pg.evaluate("() => window.AbracaApp.remote.notice()")
            if notice:
                run.bad("원격 주문이 서버에 닿지 않았다 — 앱이 알린 이유: " + str(notice),
                        {"move": len(moves) + 1, "spell": n})
            else:
                run.add(step="cast-skip", move=len(moves) + 1, spell=n,
                        why="버튼 클릭이 화면에 닿지 않았다(다시 시도)")
            pg.wait_for_timeout(600)
            continue
        if len(moves) == 1:
            pg.wait_for_timeout(500)
            run.shot(pages[1 - turn], "play-remote-opponent-cast.png")
        t0 = time.time()
        while time.time() - t0 < 15:
            dd = dom(pg)
            if not busy(pg) and not dd['stageOpen']:
                break
            pg.wait_for_timeout(120)

        t0, last_nudge = time.time(), 0.0
        while time.time() - t0 < 16:
            st_now, _ = srv()
            ok_a, ok_b = synced(pages[turn], st_now), synced(pages[1 - turn], st_now)
            if ok_a and ok_b:
                break
            if (len(moves) >= 2) and (time.time() - last_nudge > 0.15):
                # 상대 폰의 2.5초 폴링을 앞당긴다(앱의 '지금 확인'과 같은 요청).
                # 연출 중인 폰에 밀어 넣으면 앱이 다음 폴링까지 미루므로, 놀고 있을 때만.
                for p, ok in ((pages[turn], ok_a), (pages[1 - turn], ok_b)):
                    if ok:
                        continue
                    if busy(p) or dom(p)['stageOpen']:
                        continue
                    p.evaluate("() => window.AbracaApp.remote.sync()")
                last_nudge = time.time()
            pg.wait_for_timeout(100)
        else:
            run.bad("두 화면이 판에 맞춰지지 않았다(remote)", {"move": len(moves) + 1})
        after, seq2 = srv()
        views = []
        for i, p in enumerate(pages):
            d2 = dom(p)
            mine = (state(p) or {}).get('you')
            views.append({"viewer": mine, "hp": d2['hp'], "vp": [d2['vpFoe'], d2['vpMe']],
                          "turn": d2['turntag'], "guide": d2['guideline'],
                          "meBacks": len(d2['meBacks']), "foeGems": d2['foeGems'],
                          "board": {int(x['n']): x['onBoard'] for x in d2['board']},
                          "draw": d2['draw']})
            if d2['hp'] != after['hp']:
                run.bad("화면 하트가 판과 다르다(remote)", {"viewer": mine, "dom": d2['hp'], "srv": after['hp']})
            if [d2['vpFoe'], d2['vpMe']] != [after['vp'][1 - mine], after['vp'][mine]]:
                run.bad("화면 점수가 판과 다르다(remote)", {"viewer": mine,
                                                       "dom": [d2['vpFoe'], d2['vpMe']], "srv": after['vp']})
            if {int(x['n']): x['onBoard'] for x in d2['board']} != {int(k): len(v) for k, v in after['board'].items()}:
                run.bad("마법진 개수가 두 화면에서 다르다(remote)", {"viewer": mine})
            if len(d2['meGems']):
                run.bad("내 돌 숫자가 내 화면에 보인다(remote)", {"viewer": mine, "gems": d2['meGems']})
            if (not d2['stageOpen']) and (not d2['sheetOpen']) and d2['scroll'][0] > d2['scroll'][1] + 3:
                p.wait_for_timeout(400)
                d3 = dom(p)
                if (not d3['stageOpen']) and (not d3['sheetOpen']) and d3['scroll'][0] > d3['scroll'][1] + 3:
                    run.bad("세로 스크롤(remote)", {"viewer": mine, "scroll": d3['scroll'],
                                                  "sel": d3.get('sel'), "guide": d3.get('guideline'),
                                                  "over": p.evaluate(OVERFLOW)})
        move = {"move": len(moves) + 1, "player": after['names'][turn], "seat": turn, "spell": n,
                "lastCastBefore": before['lastCast'], "hpBefore": before['hp'], "hpAfter": after['hp'],
                "boardBefore": before_board,
                "boardAfter": {k: len(v) for k, v in after['board'].items()},
                "handAfter": [len(after['hand'][0]), len(after['hand'][1])],
                "turnAfter": after['turn'], "phaseAfter": after['phase'], "vp": after['vp'],
                "views": views, "seq": seq2}
        moves.append(move)
        move["seconds"] = round(time.time() - t_move, 2)
        t_move = time.time()
        run.add(step="move", **move)
        print("move %d %s %d (%.1fs)" % (move["move"], move["player"], move["spell"], move["seconds"]), flush=True)
        dh = [after['hp'][0] - before['hp'][0], after['hp'][1] - before['hp'][1]]
        if len(after['board'][str(n)]) != before_board[str(n)] + 1:
            run.bad("마법진에 돌이 1개 늘지 않았다(remote)", {"n": n})
        if n in (5, 6, 7) and dh[1 - turn] != -1:
            run.bad("%d번 피해가 -1이 아니다(remote)" % n, dh)
        if n == 8 and dh[turn] not in (0, 1):
            run.bad("8번 회복이 0 또는 +1이 아니다(remote)", dh)
        if after['phase'] == 'cast' and after['turn'] != turn:
            run.bad("성공했는데 차례가 넘어갔다(remote)", {"turn": after['turn'], "seat": turn})

    st, _ = srv()
    run.add(step="final", phase=st['phase'], vp=st['vp'], round=st['round'], moves=len(moves))
    for i, pg in enumerate(pages):
        d = dom(pg)
        run.add(step="final-view", seat=i, screen=d['screen'], scroll=d['scroll'])
        run.shot(pg, "play-remote-end-%d.png" % i)
    if st['phase'] != 'gameEnd':
        run.bad("원격 한 판이 끝나지 않았다", {"phase": st['phase'], "moves": len(moves)})
    if st['phase'] == 'gameEnd' and max(st['vp']) < 8:
        run.bad("8점 전에 끝났다(remote)", st['vp'])

    # ── 원격 규칙 확인: 연속 주문(직전 숫자 이상)과 쉬운 규칙
    def api_cast(pg, n):
        return pg.evaluate("""(n) => fetch('api/room/cast', {method:'POST',
            headers: {'Content-Type':'application/json'}, body: JSON.stringify({n: n})})
            .then(r => r.json())""", n)

    pa.evaluate("() => window.AbracaApp.remote.newMatch()")
    pa.wait_for_timeout(1200)
    pb.wait_for_timeout(1200)
    st2 = srv()[0]
    run.add(step="probe-new-match", phase=st2 and st2['phase'], round=st2 and st2['round'],
            easy=st2 and st2['easy'], turn=st2 and st2['turn'])
    if st2 and st2['phase'] == 'cast':
        hand = [x['n'] for x in st2['hand'][0]]
        high = max(hand)
        lows = [n for n in hand if n < high]
        probe = {"hand": hand, "high": high, "low": lows}
        d = api_cast(pa, high)
        ev1 = (d or {}).get('event') or {}
        probe["first"] = {"spell": high, "kind": ev1.get('kind'), "success": ev1.get('success'),
                          "lastCast": (d or {}).get('room', {}).get('lastCast'),
                          "canContinue": (d or {}).get('room', {}).get('canContinue')}
        if lows and ev1.get('success'):
            low = lows[0]
            d2 = api_cast(pa, low)
            ev2 = (d2 or {}).get('event') or {}
            room2 = (d2 or {}).get('room') or {}
            probe["second"] = {"spell": low, "kind": ev2.get('kind'), "reason": ev2.get('reason'),
                               "success": ev2.get('success'), "hpDelta": ev2.get('hpDelta'),
                               "hpAfter": room2.get('hp'), "turnAfter": room2.get('turn')}
            if st2['easy'] is False:
                if ev2.get('kind') != 'chainFail':
                    run.bad("원격 공식 규칙에서 낮은 숫자가 막히지 않았다", probe["second"])
                elif (ev2.get('hpDelta') or [0, 0])[0] != -1:
                    run.bad("순서 위반인데 생명이 1 줄지 않았다", ev2.get('hpDelta'))
                if room2.get('turn') == 0:
                    run.bad("순서 위반인데 차례가 끝나지 않았다", room2.get('turn'))
        run.add(step="probe-strict-chain", **probe)

    pa.evaluate("() => fetch('api/room/reset', {method:'POST'}).then(r => r.json())")
    pa.wait_for_timeout(600)
    for pg in pages:
        pg.evaluate("() => window.AbracaApp.handle('home')")
        pg.wait_for_timeout(300)
        pg.click('[data-act="mode"][data-mode="remote"]')
        if pg.get_attribute('[data-act="easy"]', 'aria-pressed') == 'false':
            pg.click('[data-act="easy"]')
        pg.wait_for_timeout(200)
        pg.evaluate("() => { window.AbracaApp.slowFactor = 0.2; }")
        pg.click('[data-act="start"]')
        pg.wait_for_timeout(1500)
    st3 = srv()[0]
    easy_probe = {"easy": st3 and st3['easy'], "phase": st3 and st3['phase'],
                  "toggleA": pa.evaluate("() => window.AbracaApp.options.easy"),
                  "toggleB": pb.evaluate("() => window.AbracaApp.options.easy")}
    if st3 is None or st3['phase'] != 'cast':
        run.bad("쉬운 규칙 방이 시작되지 않았다(remote)", st3 and st3['phase'])
    else:
        if st3['easy'] is not True:
            run.bad("쉬운 규칙을 켰는데 방은 공식 규칙이다(remote)", st3['easy'])
        me = int(st3['turn'])
        hand = [x['n'] for x in st3['hand'][me]]
        high = max(hand)
        lows = [n for n in hand if n < high]
        d = api_cast(pages[me], high)
        ev1 = (d or {}).get('event') or {}
        easy_probe["first"] = {"spell": high, "success": ev1.get('success')}
        if lows and ev1.get('success'):
            low = lows[0]
            d2 = api_cast(pages[me], low)
            ev2 = (d2 or {}).get('event') or {}
            room2 = (d2 or {}).get('room') or {}
            easy_probe["second"] = {"spell": low, "kind": ev2.get('kind'), "success": ev2.get('success'),
                                    "boardForLow": (room2.get('board') or {}).get(str(low))}
            if not ev2.get('success') or ev2.get('kind') == 'chainFail':
                run.bad("쉬운 규칙인데 낮은 숫자를 이어서 외우지 못했다(remote)", easy_probe["second"])
    run.add(step="probe-easy", **easy_probe)
    run.add(step="page-errors", a=pa._abq_errs, b=pb._abq_errs)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--modes", default="all", help="ai / local / remote / all (쉼표로 여러 개)")
    ap.add_argument("--max-moves", default=400, type=int, help="원격 한 판에서 둘 최대 수(기본 200)")
    args = ap.parse_args()
    wanted = ["ai", "local", "remote"] if args.modes == "all" else [m.strip() for m in args.modes.split(",")]

    try:
        from playwright.sync_api import sync_playwright
    except Exception as e:
        print(json.dumps({"ok": False, "skipped": True, "why": "playwright 없음: " + str(e)}, ensure_ascii=False))
        return 0

    base, A = serve()
    SHOTS.mkdir(parents=True, exist_ok=True)
    summary = {}
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch(args=["--no-sandbox", "--disable-dev-shm-usage"])
        except Exception as e:
            print(json.dumps({"ok": False, "skipped": True, "why": str(e).splitlines()[0]}, ensure_ascii=False))
            return 0
        for mode in wanted:
            run = Run(mode)
            t0 = time.time()
            try:
                if mode == "ai":
                    play_ai(browser, base, run)
                elif mode == "local":
                    play_local(browser, base, run)
                elif mode == "remote":
                    play_remote(browser, base, run, A, args.max_moves)
                else:
                    continue
            except Exception as e:
                run.bad("플레이 중 예외: " + str(e).splitlines()[0], {"mode": mode})
            path = run.save()
            casts = len([x for x in run.log if x.get("step") in ("cast", "move")])
            summary[mode] = {"ok": not run.fails, "plays": casts, "fails": run.fails,
                             "log": path, "seconds": round(time.time() - t0)}
            print(json.dumps({mode: summary[mode]}, ensure_ascii=False))
        browser.close()
    print(json.dumps({"ok": all(v["ok"] for v in summary.values()), "summary": summary}, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
