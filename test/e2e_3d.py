#!/usr/bin/env python3
"""진짜 3D(Three.js/WebGL) 탁자를 브라우저에서 확인한다.

index.html 을 file:// 로 열어(폰 크기 390x844)
- WebGL 렌더러가 실제로 돌고 있는지 (프레임·메시·캔버스 크기)
- 화면에 3D 탁자가 그려지는지 (픽셀 다양성)
- 돌을 눌러 그 숫자의 속내가 열리는지 (레이캐스트)
- 끌어서 시점이 기우는지
- 주문을 외치면 3D 공간에서 연출이 터지는지
- 2D 판으로 바꿨다 돌아오는지
를 확인하고, 탁자와 돌이 잘 보이는 그림을 남긴다.

    python3 test/e2e_3d.py                 # 그림: /workspace/downloads/abraca-what-3d.png
    SHOT=... python3 test/e2e_3d.py
"""
import json
import os
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOT = pathlib.Path(os.environ.get("SHOT", "/workspace/downloads/abraca-what-3d.png"))
SHOT_LAND = SHOT.with_name(SHOT.stem + "-landscape" + SHOT.suffix)

fails = []
notes = []


def ok(cond, msg):
    if not cond:
        fails.append(msg)


STATS = "() => { const s = window.Abraca3D.stats(); return s; }"

SETUP_GAME = """() => {
  const A = window.AbracaApp;
  A.handle('home');
  const s = Abraca.createGame({ names: ['수형', '승민'], easy: true });
  Abraca.beginTurn(s);
  A.setState(s);
  A.paint();
  return true;
}"""

# 한창 잘 돌아가는 판 — 그림용 (내 손 5·상대 손 5, 마법진에 돌이 깔리고 비밀 돌도 하나 가져온 상태)
SETUP_PRETTY = """() => {
  const A = window.AbracaApp;
  A.handle('home');
  const s = Abraca.createGame({ names: ['수형', '승민'], easy: true });
  Abraca.beginTurn(s);
  const mine = [7, 2, 5, 3, 6], foe = [6, 1, 8, 5, 7];
  s.hand[0] = mine.map((n, i) => ({ id: 'm' + i, n: n, owner: null }));
  s.hand[1] = foe.map((n, i) => ({ id: 'f' + i, n: n, owner: null }));
  const counts = { 1: 1, 2: 3, 3: 2, 4: 4, 5: 2, 6: 1, 7: 3, 8: 2 };
  for (let n = 1; n <= 8; n++) {
    s.board[n] = [];
    for (let k = 0; k < counts[n]; k++) s.board[n].push({ id: 'b' + n + '-' + k, n: n, from: null });
  }
  s.secrets = [{ id: 'sa', n: 4, owner: 0 }, { id: 'sb', n: 8, owner: null },
               { id: 'sc', n: 2, owner: null }, { id: 'sd', n: 6, owner: null }];
  s.secretsOwned = [[s.secrets[0]], []];
  s.draw = new Array(9).fill(0).map((_, i) => ({ id: 'd' + i, n: 1 + (i % 8), owner: null }));
  s.hp = [4, 5];
  s.vp = [2, 1];
  s.round = 2;
  s.lastCast = 7;
  s.canContinue = true;
  s.turn = 0;
  s.phase = 'cast';
  A.setState(s);
  A.paint();
  return { hand: s.hand[0].length, board: [1,2,3,4,5,6,7,8].map(n => s.board[n].length), hp: s.hp };
}"""


def main():
    try:
        from playwright.sync_api import sync_playwright
        from PIL import Image
    except Exception as e:  # pragma: no cover
        print(json.dumps({"ok": False, "skipped": True, "why": "playwright/PIL 없음: " + str(e)}, ensure_ascii=False))
        return 0

    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--disable-dev-shm-usage"])
        except Exception as e:  # pragma: no cover
            print(json.dumps({"ok": False, "skipped": True, "why": "브라우저를 열 수 없음: " + str(e).splitlines()[0]}, ensure_ascii=False))
            return 0
        try:
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
            page.on("console", lambda m: errors.append("console.error: " + m.text) if m.type == "error" else None)

            page.goto((ROOT / "index.html").as_uri(), wait_until="domcontentloaded")
            page.wait_for_timeout(500)

            # ── 1. WebGL 이 켜지는가
            ok(page.evaluate("() => !!(window.THREE && window.THREE.REVISION)"), "three.js 가 페이지에 함께 들어 있다")
            ok(page.evaluate("() => window.Abraca3D.available()"), "WebGL 사용 가능")
            ok(page.evaluate("() => !!(document.getElementById('vfx').getContext('2d'))"), "2D 연출 캔버스도 그대로")

            # ── 2. 게임 시작 → 3D 탁자
            page.click('[data-act="start"]')
            page.wait_for_timeout(300)
            page.click('[data-act="begin"]')
            page.wait_for_timeout(600)
            ok(page.query_selector(".scene-slot canvas") is not None, "3D 캔버스가 화면에 붙었다")
            ok(page.query_selector("#board2d.hidden2d") is not None, "2.5D 판은 화면 밖으로 비켜 있다")
            page.wait_for_function("() => window.Abraca3D.stats().frames > 3", timeout=20000)
            st = page.evaluate(STATS)
            ok(st["ok"], f"3D 준비됨 ({st.get('error')})")
            ok(st["frames"] > 3, f"프레임이 돈다 ({st['frames']})")
            ok(st["meshes"] > 120, f"입체 메시 {st['meshes']}개")
            ok(st["canvas"]["cw"] > 300 and st["canvas"]["ch"] > 260, f"캔버스 크기 {st['canvas']}")
            ok(st["three"].startswith("r"), f"three {st['three']}")

            # ── 3. 실제로 그려진 픽셀 (캡처를 열어 색이 얼마나 다양한지)
            shot0 = "/workspace/tmp/e2e3d-board.png"
            pathlib.Path("/workspace/tmp").mkdir(parents=True, exist_ok=True)
            page.screenshot(path=shot0)
            im = Image.open(shot0).convert("RGB")
            box = page.evaluate("""() => { const r = document.querySelector('.scene-slot').getBoundingClientRect();
                return { x: r.left, y: r.top, w: r.width, h: r.height }; }""")
            crop = im.crop((int(box["x"] * 2), int(box["y"] * 2), int((box["x"] + box["w"]) * 2), int((box["y"] + box["h"]) * 2)))
            colors = crop.getcolors(maxcolors=200000) or []
            ok(len(colors) > 3000, f"3D 화면에 색이 다양하다 ({len(colors)}색)")
            bright = sum(c for c, px in colors if sum(px) > 240)
            ok(bright > 4000, f"3D 화면이 비어 있지 않다 (밝은 픽셀 {bright})")

            # ── 4. 돌을 누르면 그 숫자의 속내가 열린다 (레이캐스트)
            pt = page.evaluate("() => window.Abraca3D.tileScreen(3)")
            ok(pt is not None, "3번 홈의 화면 좌표를 얻었다")
            if pt:
                page.mouse.click(pt["x"], pt["y"])
                page.wait_for_timeout(350)
                sheet = page.evaluate("() => { const s = document.getElementById('sheet'); return s.hidden ? '' : s.innerText; }")
                ok("3번 돌은 몇 개" in sheet, f"돌을 누르면 상세가 열린다 ({sheet[:40]!r})")
                page.evaluate("() => window.AbracaApp.handle('close')")
                page.wait_for_timeout(200)

            # ── 5. 끌어서 시점 기울이기
            before = page.evaluate("() => window.Abraca3D.view()")
            cx = box["x"] + box["w"] / 2
            cy = box["y"] + box["h"] / 2
            page.mouse.move(cx, cy)
            page.mouse.down()
            page.mouse.move(cx + 90, cy - 40, steps=6)
            page.mouse.up()
            page.wait_for_timeout(300)
            after = page.evaluate("() => window.Abraca3D.view()")
            ok(abs(after["yaw"] - before["yaw"]) > 0.05, f"끌면 시점이 돈다 ({before['yaw']:.2f}→{after['yaw']:.2f})")
            ok(abs(after["pitch"] - before["pitch"]) > 0.02, f"끌면 시점이 기운다 ({before['pitch']:.2f}→{after['pitch']:.2f})")
            page.evaluate("() => window.Abraca3D.resetView()")

            # ── 6. 주문을 외치면 3D 연출이 터진다
            page.evaluate("""() => {
              window.__plays = [];
              const orig = HTMLMediaElement.prototype.play;
              HTMLMediaElement.prototype.play = function () {
                try { window.__plays.push(String(this.src || '').split('/').pop()); } catch (e) {}
                return orig.apply(this, arguments);
              };
            }""")
            page.evaluate(SETUP_GAME)
            page.wait_for_timeout(400)
            page.evaluate("""() => {
              const A = window.AbracaApp, s = A.state();
              for (let i = 0; i < s.hand[0].length; i++) s.hand[0][i] = { id: 'p' + i, n: 8, owner: null };
              A.paint();
            }""")
            page.wait_for_timeout(250)
            page.click('[data-act="pick"][data-n="8"]')
            page.wait_for_timeout(100)
            page.click('[data-act="go"]')
            peak = 0
            fx_seen = 0
            for _ in range(50):
                page.wait_for_timeout(120)
                s2 = page.evaluate(STATS)
                peak = max(peak, s2["particles"])
                fx_seen = max(fx_seen, s2["fx"])
                if peak > 40:
                    break
            ok(peak > 40, f"3D 공간에 파티클이 터진다 (최대 {peak}개)")
            ok(fx_seen > 0, f"3D 연출 메시 {fx_seen}개")
            page.wait_for_timeout(400)
            plays = page.evaluate("() => (window.__plays || []).slice()")
            ok("spell8.mp3" in plays, f"8번 주문 효과음이 함께 난다 ({plays})")

            # ── 7. 2D 판 ↔ 3D 판 전환
            page.evaluate("() => window.AbracaApp.handle('close')")
            page.wait_for_timeout(300)
            if page.query_selector('[data-act="stop"]'):
                page.click('[data-act="stop"]')
            page.wait_for_timeout(400)
            page.evaluate("() => window.AbracaApp.handle('view')")
            page.wait_for_timeout(400)
            ok(page.query_selector(".scene-slot canvas") is None, "2D 로 바꾸면 3D 캔버스가 빠진다")
            ok(page.query_selector("#board2d.hidden2d") is None, "2D 판이 화면에 나온다")
            ok(page.evaluate("() => document.querySelectorAll('.stone3d').length") > 8, "2D 판에 입체 돌이 그려진다")
            page.evaluate("() => window.AbracaApp.handle('view')")
            page.wait_for_timeout(500)
            ok(page.query_selector(".scene-slot canvas") is not None, "다시 3D 로 돌아온다")

            # ── 8. 그림 — 탁자와 돌이 잘 보이게
            info = page.evaluate(SETUP_PRETTY)
            notes.append({"pretty": info})
            # 소프트웨어 렌더러(SwiftShader)에서도 그림자를 켜고 해상도를 올려 찍는다
            page.evaluate("() => window.Abraca3D.setQuality('high')")
            page.wait_for_timeout(2200)
            SHOT.parent.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(SHOT))
            ok(SHOT.exists() and SHOT.stat().st_size > 40000, f"3D 그림 저장 {SHOT}")

            # ── 9. 가로 화면에서도 탁자와 HUD 가 겹치지 않는다
            page.set_viewport_size({"width": 844, "height": 390})
            page.wait_for_timeout(900)
            page.screenshot(path=str(SHOT_LAND))
            lay = page.evaluate("""() => {
              const a = document.querySelector('.scene-slot').getBoundingClientRect();
              const b = document.querySelector('.spells-panel').getBoundingClientRect();
              return { scene: [Math.round(a.left), Math.round(a.top), Math.round(a.width), Math.round(a.height)],
                       spells: [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)],
                       vw: innerWidth, vh: innerHeight };
            }""")
            ok(lay["scene"][0] + lay["scene"][2] <= lay["spells"][0] + 2, f"가로: 탁자와 주문이 나란히 ({lay})")
            ok(lay["scene"][3] > 200, f"가로: 탁자가 충분히 크다 ({lay['scene']})")

            # ── 10. 콘솔 오류 없음
            ok(len(errors) == 0, "page errors: " + " | ".join(errors[:5]))
        finally:
            browser.close()

    print(json.dumps({"ok": not fails, "failCount": len(fails), "fails": fails, "notes": notes,
                      "shot": str(SHOT), "shotLandscape": str(SHOT_LAND)}, ensure_ascii=False, indent=2))
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
