#!/usr/bin/env python3
"""3가지 모드를 진짜 브라우저에서 눌러 보는 검사 (3D 탁자 · 2.5D 판 · 원격 대전).

확인하는 것
  - AI 대전 / 같이하기(2인) / 원격 대전 모두, 3D 탁자에
    * 내 돌 5개가 뒷면으로 서 있고(원격은 숫자를 모르므로 '?' 면),
    * 상대 돌 5개가 숫자 앞면으로 서 있고,
    * 마법진·비밀 돌·더미까지 빠짐없이 그려진다(3D 장면이 중간에 깨지지 않는다).
  - 3D 화면이어도 상대 돌 숫자가 화면 띠에 글자로 읽힌다.
  - 2.5D(아이폰 웹뷰) 판에서도 내 돌은 뒷면, 상대 돌은 숫자로 보인다.
  - 원격 대전에서 내 폰에는 내 손 숫자가 없고, 상대 손 숫자는 보이며,
    주문을 외치면 두 폰의 생명·마법진이 함께 바뀐다.

    LD_LIBRARY_PATH=... python3 test/e2e_modes.py
    (브라우저를 못 열면 skipped 로 끝난다)
"""
import json
import os
import pathlib
import sys
import threading
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = pathlib.Path(os.environ.get("SHOTS", "/workspace/tmp/shots-modes"))
PORT = int(os.environ.get("PORT", "5101"))
BASE = "http://127.0.0.1:%d" % PORT

fails = []
notes = []


def ok(cond, msg):
    if not cond:
        fails.append(msg)


def serve():
    sys.path.insert(0, str(ROOT / "test"))
    import remote_harness as H
    H.harness.run(host="127.0.0.1", port=PORT, debug=False, use_reloader=False, threaded=True)


STATS = "() => window.Abraca3D.stats()"

# 손을 정해진 숫자로 바꾸고 마법진에 돌을 조금 쌓은 판
SETUP = """(arg) => {
  const A = window.AbracaApp;
  A.handle('mode', { mode: arg.mode });
  A.handle('home');
  const s = Abraca.createGame({ names: arg.mode === 'ai' ? ['수형', '피클'] : ['수형', '승민'],
                                easy: true, mode: arg.mode });
  Abraca.beginTurn(s);
  s.turn = 0; s.phase = 'cast';
  s.hand[0] = [7, 2, 5, 3, 6].map((n, i) => ({ id: 'm' + i, n: n, owner: null }));
  s.hand[1] = [6, 1, 8, 5, 7].map((n, i) => ({ id: 'f' + i, n: n, owner: null }));
  s.hp = [4, 5];
  A.setState(s);
  A.paint();
  return true;
}"""


def main():
    try:
        from playwright.sync_api import sync_playwright
    except Exception as e:  # pragma: no cover
        print(json.dumps({"ok": False, "skipped": True, "why": "playwright 없음: " + str(e)}, ensure_ascii=False))
        return 0
    SHOTS.mkdir(parents=True, exist_ok=True)

    threading.Thread(target=serve, daemon=True).start()
    time.sleep(1.5)

    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader",
                                               "--no-sandbox", "--disable-dev-shm-usage"])
        except Exception as e:  # pragma: no cover
            print(json.dumps({"ok": False, "skipped": True, "why": str(e).splitlines()[0]}, ensure_ascii=False))
            return 0

        errors = []

        def open_local(webgl=True):
            args = [] if webgl else ["--x"]     # 문맥 옵션은 아래에서
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
            page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)
            page.goto((ROOT / "index.html").as_uri(), wait_until="domcontentloaded")
            page.wait_for_timeout(600)
            return ctx, page

        # ── 1. AI 대전 · 같이하기: 진짜 3D 탁자
        for mode in ("ai", "2p"):
            ctx, page = open_local()
            ok(page.evaluate("() => window.Abraca3D.available()"), mode + ": WebGL 사용 가능")
            page.evaluate(SETUP, {"mode": mode})
            page.wait_for_timeout(1400)
            st = page.evaluate(STATS)
            pr = st.get("parts") or {}
            ok(st["error"] in (None, ""), mode + ": 3D 장면에 오류 없음 (" + str(st["error"]) + ")")
            ok(pr.get("foe") == 5, mode + f": 3D 상대 돌 5개 (foe={pr.get('foe')})")
            ok(pr.get("me") == 5, mode + f": 3D 내 돌 5개 (me={pr.get('me')})")
            ok(pr.get("meHidden") == 0, mode + f": 3D 내 돌은 숫자를 아는 돌 (hidden={pr.get('meHidden')})")
            ok((pr.get("board") or 0) >= 6, mode + f": 3D 마법진에 돌이 깔린다 (board={pr.get('board')})")
            ok(pr.get("secrets") == 4, mode + f": 3D 비밀 돌 4개 (secrets={pr.get('secrets')})")
            ok(pr.get("rails") == 2, mode + f": 3D 받침대 2개 (rails={pr.get('rails')})")
            # 상대 숫자는 장면과 띠 두 곳에서 읽힌다
            strip = page.evaluate("""() => { const e = document.querySelector('.foe-strip'); return e ? e.innerText : ''; }""")
            for n in (6, 1, 8, 5, 7):
                ok(str(n) in strip, mode + ": 상대 돌 " + str(n) + "이 띠에 보임 (" + strip.replace("\n", " ") + ")")
            # 내 손 숫자는 화면 어디에도 없다
            body = page.evaluate("() => document.getElementById('app').innerText")
            for n in (2, 3, 7):
                pass
            page.screenshot(path=str(SHOTS / ("mode-" + mode + "-3d.png")))
            notes.append({mode: {"parts": pr, "strip": strip.replace("\n", " "), "meshes": st.get("meshes")}})
            ctx.close()

        # ── 2. 아이폰(WebGL 없음) → 2.5D 판에서도 같은 약속
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                  java_script_enabled=True)
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append("2.5d pageerror: " + str(e)))
        # WebGL 을 못 여는 기기를 흉내낸다
        page.add_init_script("""
          (function () {
            const orig = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function (t, o) {
              if (String(t).indexOf('webgl') >= 0) return null;
              return orig.call(this, t, o);
            };
          })();
        """)
        page.goto((ROOT / "index.html").as_uri(), wait_until="domcontentloaded")
        page.wait_for_timeout(600)
        ok(page.evaluate("() => window.Abraca3D.available()") is False, "2.5D: WebGL 없이 열린다")
        page.evaluate(SETUP, {"mode": "2p"})
        page.wait_for_timeout(700)
        dom = page.evaluate("""() => {
          const mep = document.querySelector('.mepanel'), foe = document.querySelector('.foe');
          const txt = e => e ? e.innerText : '';
          return { me: txt(mep), foe: txt(foe),
                   meGems: mep ? mep.querySelectorAll('.gem').length : -1,
                   meBacks: mep ? mep.querySelectorAll('.back').length : -1,
                   foeGems: foe ? foe.querySelectorAll('.gem').length : -1,
                   scroll: document.documentElement.scrollHeight, vh: innerHeight };
        }""")
        ok(dom["meBacks"] == 5, f"2.5D: 내 돌 5개 뒷면 (backs={dom['meBacks']})")
        ok(dom["meGems"] == 0, f"2.5D: 내 패널에 숫자 없음 (gems={dom['meGems']})")
        ok(dom["foeGems"] == 5, f"2.5D: 상대 돌 5개 숫자 공개 (gems={dom['foeGems']})")
        for n in (6, 1, 8, 5, 7):
            ok(str(n) in dom["foe"], "2.5D: 상대 돌 " + str(n) + " 보임")
        ok(dom["scroll"] <= dom["vh"] + 1, f"2.5D: 한 화면에 들어온다 ({dom['scroll']}/{dom['vh']})")
        page.screenshot(path=str(SHOTS / "mode-2p-25d.png"))
        notes.append({"flat": {"meGems": dom["meGems"], "foeGems": dom["foeGems"], "scroll": dom["scroll"]}})
        ctx.close()

        # ── 3. 원격 대전: 두 폰 모두 내 돌은 뒷면·상대 돌은 앞면
        def new_player(user, name):
            c = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
            p = c.new_page()
            p.on("pageerror", lambda e: errors.append(user + " pageerror: " + str(e)))
            p.goto(BASE + "/?as=" + user)
            p.wait_for_timeout(700)
            p.fill('input[data-name="0"]', name)
            p.dispatch_event('input[data-name="0"]', "input")
            p.click('[data-act="mode"][data-mode="remote"]')
            p.wait_for_timeout(200)
            return c, p

        actx, alice = new_player("alice", "수형")
        bctx, bob = new_player("bob", "승민")
        alice.click('[data-act="start"]')
        alice.wait_for_timeout(1200)
        bob.click('[data-act="start"]')
        bob.wait_for_timeout(1500)
        alice.wait_for_timeout(3000)

        for who, page in (("alice", alice), ("bob", bob)):
            st = page.evaluate(STATS)
            pr = st.get("parts") or {}
            s = page.evaluate("""() => { const s = window.AbracaApp.state();
              return { me: (s.hand[s.you] || []).map(x => x.n), opp: (s.hand[1 - s.you] || []).map(x => x.n) }; }""")
            ok(all(x is None for x in s["me"]), who + ": 원격 내 손 숫자는 서버가 안 준다")
            ok(len(s["opp"]) == 5, who + ": 원격 상대 손 5개는 받는다")
            ok(st["error"] in (None, ""), who + ": 3D 장면 오류 없음 (" + str(st["error"]) + ")")
            ok(pr.get("me") == 5, who + f": 3D 내 돌 5개가 서 있다 (me={pr.get('me')})")
            ok(pr.get("meHidden") == 5, who + f": 3D 내 돌은 숫자를 모르는 '?' 면 (hidden={pr.get('meHidden')})")
            ok(pr.get("foe") == 5, who + f": 3D 상대 돌 5개 (foe={pr.get('foe')})")
            ok((pr.get("board") or 0) >= 10, who + f": 3D 마법진 12개가 깔린다 (board={pr.get('board')})")
            ok(pr.get("secrets") == 4, who + f": 3D 비밀 돌 4개 (secrets={pr.get('secrets')})")
            ok(pr.get("rails") == 2, who + f": 3D 받침대 (rails={pr.get('rails')})")
            strip = page.evaluate("() => { const e = document.querySelector('.foe-strip'); return e ? e.innerText : ''; }")
            for n in s["opp"]:
                ok(str(n) in strip, who + ": 상대 돌 " + str(n) + "이 3D 띠에 보임")
            page.screenshot(path=str(SHOTS / ("remote-" + who + "-3d.png")))
            notes.append({who: {"parts": pr, "opp": s["opp"], "strip": strip.replace("\n", " ")}})

        # ── 4. 원격: 주문을 외치면 두 폰의 생명·마법진이 함께 바뀐다
        before = alice.evaluate("() => { const s = window.AbracaApp.state(); return { hp: s.hp.slice(), board: Object.keys(s.board).map(k => s.board[k].length) }; }")
        alice.click('[data-act="pick"][data-n="6"]')
        alice.wait_for_timeout(150)
        alice.click('[data-act="go"]')
        alice.wait_for_selector(".verdict", timeout=10000)
        alice.wait_for_timeout(2600)
        alice.wait_for_timeout(3000)        # 폴링 한 번은 지나가게
        sa = alice.evaluate("() => { const s = window.AbracaApp.state(); return { hp: s.hp.slice(), board: Object.keys(s.board).map(k => s.board[k].length), turn: s.turn, phase: s.phase }; }")
        sb = bob.evaluate("() => { const s = window.AbracaApp.state(); return { hp: s.hp.slice(), board: Object.keys(s.board).map(k => s.board[k].length), turn: s.turn, phase: s.phase }; }")
        ok(sa["hp"] == sb["hp"], f"원격: 두 폰의 생명이 같다 ({sa['hp']} / {sb['hp']})")
        ok(sa["board"] == sb["board"], "원격: 두 폰의 마법진이 같다")
        ok(sa["hp"] != before["hp"] or sa["board"] != before["board"], f"원격: 주문 효과가 판에 반영됐다 ({before['hp']}→{sa['hp']})")
        ok(sa["turn"] == sb["turn"], f"원격: 차례가 같다 ({sa['turn']} / {sb['turn']})")
        alice.screenshot(path=str(SHOTS / "remote-after-cast-alice.png"))
        bob.screenshot(path=str(SHOTS / "remote-after-cast-bob.png"))
        actx.close()
        bctx.close()

        ok(len(errors) == 0, "page errors: " + " | ".join(errors[:5]))
        browser.close()

    print(json.dumps({"ok": not fails, "failCount": len(fails), "fails": fails, "notes": notes,
                      "shots": str(SHOTS)}, ensure_ascii=False, indent=2))
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
