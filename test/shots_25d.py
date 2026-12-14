#!/usr/bin/env python3
"""WebGL 을 끈(2.5D 경로) 브라우저에서 아브라카왓 화면과 8종 캐릭터 마법 연출을 찍는다.

아이폰 웹뷰처럼 WebGL 이 막힌 환경에서 열리는 2.5D 판과, 그 위에 풀스크린으로
터지는 8종 캐릭터 연출을 눈으로 확인하기 위한 스크립트다.

주문마다 '가장 화려한 순간'까지 기다렸다가 requestAnimationFrame 을 멈춰 화면을
그 순간에 붙잡아 두고 찍는다(캡처에 걸리는 시간 때문에 연출이 지나가 버리지 않도록).

    python3 test/shots_25d.py [--out downloads] [--all]
"""
import argparse
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
WORK = pathlib.Path("/workspace")

# 연출마다 가장 화려한 순간(ms)
PEAK = {1: 1420, 2: 1500, 3: 1300, 4: 1500, 5: 1000, 6: 1360, 7: 1120, 8: 980}
NAME = {1: "dragon", 2: "ghost", 3: "wind", 4: "owl", 5: "bolt", 6: "blizzard", 7: "meteor", 8: "potion"}

SETUP = """(arg) => {
  const A = window.AbracaApp;
  A.handle('home');
  A.handle('mode', { mode: '2p' });
  let seed = 700 + arg * 31;
  const rnd = function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const s = Abraca.createGame({ names: ['수형', '승민'], easy: true, rnd: rnd });
  Abraca.beginTurn(s);
  for (let i = 0; i < s.hand[0].length; i++) s.hand[0][i] = { id: 'p' + i, n: ((i + arg) % 8) + 1, owner: null };
  A.setState(s);
  A.paint();
  window.AbracaVfx.clear();
  return true;
}"""

CAST = """(arg) => {
  const A = window.AbracaApp;
  const from = A._t.anchor(0) || { x: innerWidth / 2, y: innerHeight * 0.74 };
  const to = A._t.anchor(1) || { x: innerWidth / 2, y: innerHeight * 0.26 };
  window.AbracaVfx.clear();
  window.AbracaVfx.cast(arg, { from: from, to: to });
  return { from: from, to: to };
}"""

FREEZE = """() => {
  window.__raf = window.requestAnimationFrame;
  window.requestAnimationFrame = function () { return 0; };
}"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="downloads")
    ap.add_argument("--all", action="store_true", help="8종 전부 --out 에 저장")
    ap.add_argument("--only", default="", help="예: 1,6,7")
    args = ap.parse_args()
    try:
        from playwright.sync_api import sync_playwright
    except Exception as e:  # pragma: no cover
        print("playwright 없음:", e)
        return 0
    out = WORK / args.out
    out.mkdir(parents=True, exist_ok=True)
    shots = WORK / "tmp" / "shots-25d"
    shots.mkdir(parents=True, exist_ok=True)
    only = set(int(x) for x in args.only.split(",") if x.strip())

    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch(args=["--disable-webgl", "--no-sandbox",
                                              "--disable-dev-shm-usage", "--disable-software-rasterizer"])
        except Exception as e:  # pragma: no cover
            print("브라우저를 열 수 없다:", str(e).splitlines()[0])
            return 1
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)

        def fresh():
            page = ctx.new_page()
            page.on("pageerror", lambda e: print("PAGEERR", e))
            page.goto((ROOT / "index.html").as_uri(), wait_until="domcontentloaded")
            page.wait_for_timeout(420)
            return page

        page = fresh()
        page.screenshot(path=str(out / "abraca-what-25d-start.png"))
        webgl = page.evaluate("() => { try { const c = document.createElement('canvas'); "
                              "return !!(c.getContext('webgl') || c.getContext('experimental-webgl')); } "
                              "catch (e) { return true; } }")
        print("webgl:", webgl)
        page.click('[data-act="start"]')
        page.wait_for_timeout(240)
        page.click('[data-act="begin"]')
        page.wait_for_timeout(420)
        page.screenshot(path=str(out / "abraca-what-25d-board.png"))
        page.close()

        for n in range(1, 9):
            if only and n not in only:
                continue
            page = fresh()
            page.evaluate(SETUP, n)
            page.wait_for_timeout(160)
            page.evaluate(CAST, n)
            # 느린 헤드리스 렌더러에서도 '연출이 PEAK 만큼 진행된 순간'을 붙잡는다
            page.wait_for_function(
                "(ms) => (window.AbracaVfx.stats().age || 0) >= ms", arg=PEAK[n], timeout=20000, polling=25)
            page.evaluate(FREEZE)
            page.wait_for_timeout(90)
            name = f"abraca-what-25d-{NAME[n]}.png"
            path = (out / name) if (args.all or n in (1, 6, 7)) else (shots / name)
            page.screenshot(path=str(path))
            st = page.evaluate("() => window.AbracaVfx.stats()")
            print(f"{n:>2} {NAME[n]:<9} peak {PEAK[n]}ms  items={st['count']:<4} kinds={sorted(st['kinds'])}"
                  f"  err={st['error']}")
            page.close()

        # 실제 흐름(카드 + 연출)도 한 장 — 결과 카드가 연출을 가리지 않는지
        page = fresh()
        page.evaluate(SETUP, 7)
        page.evaluate("""() => {
          const A = window.AbracaApp, s = A.state();
          for (let i = 0; i < s.hand[0].length; i++) s.hand[0][i] = { id: 'p' + i, n: 7, owner: null };
          A.paint();
        }""")
        page.wait_for_timeout(140)
        page.click('[data-act="pick"][data-n="7"]')
        page.wait_for_timeout(80)
        page.click('[data-act="go"]')
        page.wait_for_function("(ms) => (window.AbracaVfx.stats().age || 0) >= ms", arg=1240, timeout=20000, polling=25)
        page.evaluate(FREEZE)
        page.wait_for_timeout(90)
        page.screenshot(path=str(shots / "flow-meteor.png"))
        page.close()
        browser.close()
    print("saved to", out, "and", shots)
    return 0


if __name__ == "__main__":
    sys.exit(main())
