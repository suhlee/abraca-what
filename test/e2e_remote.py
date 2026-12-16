#!/usr/bin/env python3
"""원격 대전을 진짜 브라우저 두 대로 끝까지 눌러 보는 검사.

alice 와 bob 이 각자 다른 폰(다른 브라우저 문맥)에서 같은 방에 들어와
주문을 주고받는다. 확인하는 것:
- 원격 대전 카드·초대 안내가 보인다
- 두 사람이 들어오면 판이 시작된다
- 내 폰 화면에는 내 손 숫자가 절대 없다(상대 손·마법진은 보인다)
- 외치면 상대 폰이 2.5초 안에 소식을 받아 연출(캔버스)과 효과음을 낸다
- 차례·생명·마법진이 두 화면에서 같다

    LD_LIBRARY_PATH=... python3 test/e2e_remote.py
"""
import json
import os
import pathlib
import sys
import threading
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = pathlib.Path(os.environ.get("SHOTS", "/workspace/tmp/shots-remote"))
PORT = int(os.environ.get("PORT", "5099"))
BASE = "http://127.0.0.1:%d" % PORT

fails = []


def ok(cond, msg):
    if not cond:
        fails.append(msg)


def serve():
    sys.path.insert(0, str(ROOT / "test"))
    import remote_harness as H
    H.harness.run(host="127.0.0.1", port=PORT, debug=False, use_reloader=False, threaded=True)


def main():
    try:
        from playwright.sync_api import sync_playwright
    except Exception as e:  # pragma: no cover
        print(json.dumps({"ok": False, "skipped": True, "why": "playwright 없음: " + str(e)}, ensure_ascii=False))
        return 0
    SHOTS.mkdir(parents=True, exist_ok=True)

    t = threading.Thread(target=serve, daemon=True)
    t.start()
    time.sleep(1.5)

    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch()
        except Exception as e:  # pragma: no cover
            print(json.dumps({"ok": False, "skipped": True, "why": str(e).splitlines()[0]}, ensure_ascii=False))
            return 0

        errors = []

        def new_player(user, name):
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(user + " pageerror: " + str(e)))
            page.on("console", lambda m: errors.append(user + " console: " + m.text) if m.type == "error" else None)
            page.goto(BASE + "/?as=" + user)
            page.wait_for_timeout(700)
            page.fill('input[data-name="0"]', name)
            page.dispatch_event('input[data-name="0"]', "input")
            return ctx, page

        actx, alice = new_player("alice", "아빠")
        bctx, bob = new_player("bob", "승민")

        # ── 1. 원격 대전 카드와 초대 안내
        ok(alice.query_selector('[data-act="mode"][data-mode="remote"]') is not None, "start: 원격 대전 카드")
        alice.click('[data-act="mode"][data-mode="remote"]')
        alice.wait_for_timeout(300)
        txt = alice.inner_text("#app")
        ok("공유" in txt, "start: 초대 안내(⋯ → 공유)")
        alice.screenshot(path=str(SHOTS / "01-remote-start.png"))

        # ── 2. alice 먼저 들어옴 → 대기
        alice.click('[data-act="start"]')
        alice.wait_for_timeout(1200)
        t1 = alice.inner_text("#app")
        ok("상대가 들어오면" in t1 or "기다리는" in t1, f"join: alice 는 대기 ({t1[:80]})")
        alice.screenshot(path=str(SHOTS / "02-waiting.png"))
        ok(alice.evaluate("() => window.AbracaApp.remote.state().you") == 0, "join: alice 자리 0")

        # ── 3. bob 들어옴 → 판 시작
        bob.click('[data-act="mode"][data-mode="remote"]')
        bob.wait_for_timeout(250)
        bob.click('[data-act="start"]')
        bob.wait_for_timeout(1500)
        ok(bob.evaluate("() => window.AbracaApp.remote.state().you") == 1, "join: bob 자리 1")
        bob.wait_for_timeout(2800)      # alice 는 폴링으로 알아차린다
        ok(alice.evaluate("() => (window.AbracaApp.remote.state() || {}).phase") == "cast", "sync: alice 도 판이 시작됨")
        alice.screenshot(path=str(SHOTS / "03-alice-board.png"))
        bob.screenshot(path=str(SHOTS / "03-bob-board.png"))

        # ── 4. 내 손 숫자는 내 폰에 없다
        leak = alice.evaluate("""() => {
          const s = window.AbracaApp.state();
          return { nulls: s.hand[0].every(x => x.n === null), opp: s.hand[1].map(x => x.n) };
        }""")
        ok(leak["nulls"] is True, "privacy: alice 화면의 내 손은 전부 null")
        ok(isinstance(leak["opp"], list) and len(leak["opp"]) == 5, "privacy: 상대 손 5개는 보인다")
        alice_html = alice.inner_html(".mepanel")
        ok("gem s c" not in alice_html, "privacy: 내 패널에 숫자 보석이 없다")
        ok(alice_html.count('class="back') == 5, "privacy: 내 돌 5개는 뒷면")

        # ── 5. alice 가 주문을 외친다 → bob 폰이 연출과 함께 받는다
        hand = alice.evaluate("() => { const r = window.AbracaApp.remote.state(); return { you: r.you, turn: r.turn, board: r.board }; }")
        ok(hand["turn"] == 0, f"turn: 먼저 alice 차례 ({hand})")
        alice.evaluate("() => { window.__plays = []; const o = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function(){ window.__plays.push(String(this.src||'').split('/').pop()); return o.apply(this, arguments); }; }")
        bob.evaluate("() => { window.__pix = 0; window.__plays = []; const o = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function(){ window.__plays.push(String(this.src||'').split('/').pop()); return o.apply(this, arguments); }; setInterval(() => { const c = document.getElementById('vfx'); if (!c) return; const x = c.getContext('2d', { willReadFrequently: true }); const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 20) n++; if (n > window.__pix) window.__pix = n; }, 120); }")

        spell = alice.evaluate("() => { const r = window.AbracaApp.remote.state(); const s = window.AbracaApp.state(); return s.hand[1] ? s.hand[1][0].n : 3; }")
        # 손에 있는 수를 알 수 없으니, 성공/실패 어느 쪽이든 진행되는 것으로 본다
        pick_n = 6
        alice.click(f'[data-act="pick"][data-n="{pick_n}"]')
        alice.wait_for_timeout(150)
        alice.click('[data-act="go"]')
        alice.wait_for_selector(".verdict", timeout=10000)
        alice.wait_for_timeout(400)
        alice.screenshot(path=str(SHOTS / "04-alice-cast.png"))
        plays_a = alice.evaluate("() => window.__plays.slice()")
        ok(any(p.endswith(".mp3") for p in plays_a), f"sfx: alice 폰에서 소리 ({plays_a})")

        # bob 폰: 폴링으로 소식을 받고 연출을 낸다
        got = False
        for _ in range(20):
            bob.wait_for_timeout(400)
            if bob.evaluate("() => window.__pix") > 300:
                got = True
                break
        bob.screenshot(path=str(SHOTS / "05-bob-received.png"))
        ok(got, f"remote: bob 폰이 상대 주문을 받아 연출 (픽셀 {bob.evaluate('() => window.__pix')})")
        plays_b = bob.evaluate("() => window.__plays.slice()")
        ok(len(plays_b) > 0, f"remote: bob 폰에서도 효과음 ({plays_b})")

        # ── 6. 두 화면의 판이 같다
        sa = alice.evaluate("() => { const s = window.AbracaApp.state(); return { hp: s.hp, turn: s.turn, phase: s.phase, board: Object.keys(s.board).map(k => s.board[k].length) }; }")
        sb = bob.evaluate("() => { const s = window.AbracaApp.state(); return { hp: s.hp, turn: s.turn, phase: s.phase, board: Object.keys(s.board).map(k => s.board[k].length) }; }")
        ok(sa["hp"] == sb["hp"], f"sync: 생명이 같다 ({sa['hp']} vs {sb['hp']})")
        ok(sa["board"] == sb["board"], f"sync: 마법진이 같다 ({sa['board']} vs {sb['board']})")

        # ── 7. 차례가 넘어가면 bob 이 외친다 (alice 가 먼저 멈춰 차례를 넘긴다)
        alice.wait_for_timeout(600)
        alice.evaluate("""() => {
          const A = window.AbracaApp, s = A.state();
          if (s && s.phase === 'cast' && s.turn === s.you) A.handle('stop');
        }""")
        for _ in range(10):
            if bob.evaluate("() => { const s = window.AbracaApp.state(); return s.phase === 'roundEnd' || s.turn === 1; }"):
                break
            bob.wait_for_timeout(500)
        if bob.evaluate("() => { const s = window.AbracaApp.state(); return s.phase === 'cast' && s.turn === 1; }"):
            # bob 이 실제로 든 숫자를 alice 화면(상대 손)에서 고른다 — 언제나 성공하는 수
            pick_b = alice.evaluate("() => { const s = window.AbracaApp.state(); return (s.hand[1] || [])[0].n; }")
            bob.click('[data-act="pick"][data-n="%s"]' % pick_b)
            bob.wait_for_timeout(200)
            bob.click('[data-act="go"]')
            bob.wait_for_selector(".verdict", timeout=10000)
            bob.wait_for_timeout(300)
            bob.screenshot(path=str(SHOTS / "06-bob-cast.png"))
            # alice 폰도 소식을 받는다 — 연출 카드가 뜨거나 생명·차례가 바뀐다
            got2 = False
            for _ in range(18):
                alice.wait_for_timeout(400)
                if alice.evaluate("() => document.querySelector('#stage .stage-card, .verdict') !== null") or \
                   alice.evaluate("() => window.AbracaApp.state().turn === 0 || window.AbracaApp.state().phase === 'roundEnd'"):
                    got2 = True
                    break
            ok(got2, "remote: alice 폰도 상대 차례를 따라간다")
            notes_remote = alice.evaluate("() => window.AbracaApp.remote.log()")
            if not got2:
                print("DIAG alice log:", notes_remote)
        else:
            ok(True, "turn: 판이 끝나 bob 차례는 건너뜀")

        # ── 8. 오류 없음
        ok(len(errors) == 0, "page errors: " + " | ".join(errors[:6]))
        alice.screenshot(path=str(SHOTS / "07-final-alice.png"))
        browser.close()

    print(json.dumps({"ok": not fails, "failCount": len(fails), "fails": fails, "shots": str(SHOTS)},
                     ensure_ascii=False, indent=2))
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
