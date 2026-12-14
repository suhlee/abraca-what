#!/usr/bin/env python3
"""한 화면 레이아웃 검사 — 아이폰 세로에서 세로 스크롤이 없어야 한다.

사용자 피드백: "아브라카왓 스크롤 안 하게 한 화면에 못 담나?"
그래서 게임 화면(탁자 + 주문 8버튼 + 한 줄 힌트)이 아이폰 화면 한 장에
다 들어오는지, 주요 버튼이 화면 밖으로 밀리지 않는지를 진짜 브라우저로 잰다.

- 390×844 (아이폰 14 세로 브라우저)
- 390×740 (미니앱 웹뷰: 위 탭바를 뺀 가용 높이)
- 375×667 (아이폰 SE/8: 아래 홈 인디케이터 없음)
- 위쪽 홈 인디케이터 자리(env(safe-area-inset-bottom)=34px)를 흉내 낸 경우까지
- 2.5D 판(WebGL 꺼짐 = 아이폰 웹뷰 기본)과 3D 탁자(WebGL 켜짐) 모두

    python3 test/test_layout.py
"""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent

# (너비, 높이, 아래 세이프에어리어 px, 이름)
DEVICES = [
    (390, 844, 0, "아이폰14 세로(브라우저)"),
    (390, 844, 34, "아이폰14 세로 + 홈 인디케이터"),
    (390, 740, 0, "미니앱 웹뷰 높이"),
    (390, 740, 34, "미니앱 웹뷰 + 홈 인디케이터"),
    (375, 667, 0, "아이폰 SE/8"),
]

fails = []
notes = []

MEASURE = """() => {
  const de = document.documentElement;
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left),
             right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height) };
  };
  // 3D 탁자에서는 2.5D 판을 화면 밖(left:-4000px)에 숨겨 두므로 그것은 재지 않는다
  const is3d = !!document.querySelector('.scene-slot');
  const spells = [...document.querySelectorAll('.spell')].map((el) => ({
    n: el.dataset.n, ...box(el), label: (el.querySelector('b') || {}).textContent || ''
  }));
  const slots = [...document.querySelectorAll(is3d ? '.board-strip .bchip' : '.slot')]
    .map((el) => ({ n: el.dataset.n, ...box(el) }));
  const guide = document.querySelector('.guideline');
  const cast = document.querySelector('[data-act="go"]');
  const table = document.querySelector(is3d ? '.scene-slot' : '.tabletop');
  const meStones = is3d ? [] : [...document.querySelectorAll('.mepanel .stone3d')].map(box);
  const foeStones = is3d ? [] : [...document.querySelectorAll('.foe .stone3d')].map(box);
  const turnbar = document.querySelector('.turnbar');
  return {
    vw: innerWidth, vh: innerHeight,
    scrollH: de.scrollHeight, scrollW: de.scrollWidth,
    innerH: innerHeight, innerW: innerWidth,
    scaled: Math.round((de.scrollHeight / innerHeight) * 100) / 100,
    spells: spells, slots: slots,
    guide: box(guide), cast: box(cast), table: box(table),
    meStones: meStones, foeStones: foeStones, turnbar: box(turnbar),
    mode3d: is3d,
    lastline: box(document.querySelector('.lastline'))
  };
}"""


def inside(m, box, what, tag):
    if box is None:
        fails.append(f"{tag}: {what} 가 없다")
        return
    if box["top"] < -1 or box["bottom"] > m["vh"] + 1:
        fails.append(f"{tag}: {what} 가 화면 밖 (top {box['top']}, bottom {box['bottom']}, vh {m['vh']})")
    if box["left"] < -1 or box["right"] > m["vw"] + 1:
        fails.append(f"{tag}: {what} 가 화면 가로로 넘침 (left {box['left']}, right {box['right']}, vw {m['vw']})")


def check(page, tag):
    m = page.evaluate(MEASURE)
    if m["scrollH"] > m["innerH"]:
        fails.append(f"{tag}: 세로 스크롤이 생긴다 (scrollHeight {m['scrollH']} > innerHeight {m['innerH']})")
    if m["scrollW"] > m["innerW"]:
        fails.append(f"{tag}: 가로 스크롤이 생긴다 (scrollWidth {m['scrollW']} > innerWidth {m['innerW']})")
    for s in m["spells"]:
        inside(m, s, f"{s['n']}번 주문 버튼", tag)
        if s["h"] < 24:
            fails.append(f"{tag}: {s['n']}번 주문 버튼이 너무 낮다 ({s['h']}px)")
    if len(m["spells"]) != 8:
        fails.append(f"{tag}: 주문 버튼이 8개가 아니다 ({len(m['spells'])})")
    for s in m["slots"]:
        inside(m, s, f"{s['n']}번 마법진 홈", tag)
    for i, b in enumerate(m["meStones"]):
        inside(m, b, f"내 돌 {i + 1}", tag)
    for i, b in enumerate(m["foeStones"]):
        inside(m, b, f"상대 돌 {i + 1}", tag)
    inside(m, m["guide"], "한 줄 힌트 줄", tag)
    inside(m, m["turnbar"], "턴바", tag)
    inside(m, m["table"], "탁자" if not m["mode3d"] else "3D 무대", tag)
    if not m["mode3d"] and m["table"] and m["table"]["h"] < 300:
        fails.append(f"{tag}: 탁자가 너무 작다 ({m['table']['h']}px)")
    notes.append({"tag": tag, "mode3d": m["mode3d"], "vh": m["vh"],
                  "scrollH": m["scrollH"], "spellH": m["spells"][0]["h"] if m["spells"] else None,
                  "guideBottom": (m["guide"] or {}).get("bottom")})
    return m


def run_path(pw, webgl, devices):
    args = [] if webgl else ["--disable-webgl"]
    browser = pw.chromium.launch(args=args)
    kind = "3D" if webgl else "2.5D"
    for w, h, safe, name in devices:
        tag = f"{kind} {w}×{h} safe{safe} ({name})"
        ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=1)
        page = ctx.new_page()
        errs = []
        page.on("pageerror", lambda e: errs.append(str(e)))
        page.goto((ROOT / "index.html").as_uri(), wait_until="domcontentloaded")
        page.wait_for_timeout(350)
        if safe:
            page.add_style_tag(content=f":root{{--safe-b:{safe}px}}")
        page.click('[data-act="start"]')
        page.wait_for_timeout(200)
        page.click('[data-act="begin"]')
        page.wait_for_timeout(450)

        check(page, tag + " · 차례")
        # 주문을 고른 상태 — 외치기/취소 버튼이 가장 아래까지 내려오는 순간
        page.click('[data-act="pick"][data-n="5"]')
        page.wait_for_timeout(200)
        m = check(page, tag + " · 주문 선택")
        inside(m, m["cast"], "🪄 외치기! 버튼", tag + " · 주문 선택")
        page.click('[data-act="cancel"]')
        page.wait_for_timeout(150)
        if errs:
            fails.append(f"{tag}: 페이지 오류 {errs[:2]}")
        ctx.close()
    browser.close()


def main():
    try:
        from playwright.sync_api import sync_playwright
    except Exception as e:  # pragma: no cover
        print(json.dumps({"ok": False, "skipped": True, "why": "playwright 없음: " + str(e)}, ensure_ascii=False))
        return 0
    with sync_playwright() as pw:
        try:
            run_path(pw, False, DEVICES)
            run_path(pw, True, DEVICES[:2])   # 3D 탁자는 대표 두 경우만
        except Exception as e:  # pragma: no cover
            fails.append("검사를 끝까지 돌지 못했다: " + str(e).splitlines()[0])
    out = {"ok": not fails, "failCount": len(fails), "fails": fails, "checks": notes}
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
