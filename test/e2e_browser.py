#!/usr/bin/env python3
"""진짜 브라우저에서 아브라카왓을 끝까지 눌러 보는 검사.

index.html 을 file:// 로 열고(폰 크기 390x844), 주문 8가지를 하나씩 외쳐서
- 화면이 깨지지 않는지 (콘솔 오류 0)
- 마법 연출 캔버스에 실제로 그림이 그려지는지 (픽셀 수)
- 주문마다 맞는 효과음이 <audio>로 재생되는지
- 실패·판 끝·AI 차례가 그대로 도는지
를 확인하고, 주문별 연출을 SHOTS 폴더에 그림으로 남긴다.

느린 화면 캡처를 위해 연출 시간을 3배로 늘리는 slowFactor 를 쓴다(게임 규칙과 무관).

    python3 test/e2e_browser.py            # SHOTS=... 로 위치 지정 가능
"""
import json
import os
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = pathlib.Path(os.environ.get("SHOTS", "/workspace/tmp/shots"))
SLOW = int(os.environ.get("SLOW", "3"))
# 이 검사는 화면 전체 2D 연출·소리·진행을 본다. 그래서 기본은 WebGL 을 끄고(2.5D 판)
# 돌린다 — 느린 기기의 대체 화면도 함께 검사하는 셈이다.
# 3D 탁자까지 함께 돌려 보려면 WEBGL=1 (소프트웨어 렌더러에서는 매우 느리다).
WEBGL = os.environ.get("WEBGL", "0") not in ("0", "", "false")

fails = []
notes = []

SPELL_SOUND = {i: f"spell{i}" for i in range(1, 9)}
SPELL_NAME = {1: "용용이의 분노", 2: "어둠의 방랑자", 3: "기분 좋은 바람", 4: "부엉부엉 통신",
              5: "번개 폭풍", 6: "눈보라 폭풍", 7: "불덩이 작렬", 8: "마법 물약"}
# 주문마다 화면에 등장하는 캐릭터(도형)
SPELL_CHAR = {1: "dragon", 2: "ghost", 3: "cloud", 4: "owl", 5: "stormcloud", 6: "vortex",
              7: "meteor", 8: "flask"}

SETUP = """(arg) => {
  const A = window.AbracaApp;
  A.handle('home');
  let seed = 900 + arg.spell * 7 + arg.hand;
  const rnd = function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const s = Abraca.createGame({ names: ['수형', '승민'], easy: true, rnd: rnd });
  Abraca.beginTurn(s);
  for (let i = 0; i < s.hand[0].length; i++) s.hand[0][i] = { id: 'p' + i, n: arg.hand, owner: null };
  A.setState(s);
  A.paint();
  return { hand: s.hand[0].length, turn: s.turn, phase: s.phase };
}"""

PIX = """() => {
  const c = document.getElementById('vfx');
  const x = c.getContext('2d', { willReadFrequently: true });
  const d = x.getImageData(0, 0, c.width, c.height).data;
  let n = 0, bright = 0;
  for (let i = 3; i < d.length; i += 4) { if (d[i] > 8) n++; if (d[i] > 90) bright++; }
  const st = window.AbracaVfx.stats() || {};
  const card = document.querySelector('#stage .stage-card');
  return {
    painted: n, bright: bright, items: st.count, kinds: st.kinds, vfxError: st.error,
    card: !!card, stage: !document.getElementById('stage').hidden,
    sheet: !document.getElementById('sheet').hidden, veil: !document.getElementById('veil').hidden,
    phase: (window.AbracaApp.state() || {}).phase
  };
}"""


def main():
    try:
        from playwright.sync_api import sync_playwright
    except Exception as e:  # pragma: no cover
        print(json.dumps({"ok": False, "skipped": True, "why": "playwright 없음: " + str(e)}, ensure_ascii=False))
        return 0
    SHOTS.mkdir(parents=True, exist_ok=True)

    def ok(cond, msg):
        if not cond:
            fails.append(msg)

    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch(args=[] if WEBGL else ["--disable-webgl"])
        except Exception as e:  # pragma: no cover
            print(json.dumps({"ok": False, "skipped": True, "why": "브라우저를 열 수 없음: " + str(e).splitlines()[0]},
                             ensure_ascii=False))
            return 0

        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
        page.on("console", lambda m: errors.append("console.error: " + m.text) if m.type == "error" else None)

        page.goto((ROOT / "index.html").as_uri(), wait_until="domcontentloaded")
        page.wait_for_timeout(500)
        page.evaluate("""() => {
          window.__plays = [];
          const orig = HTMLMediaElement.prototype.play;
          HTMLMediaElement.prototype.play = function () {
            try { window.__plays.push(String(this.src || '').split('/').pop()); } catch (e) {}
            return orig.apply(this, arguments);
          };
          // 연출이 몇 초 동안 이어지는지 재기 위해 cast 호출 시각을 적어 둔다
          window.__vfxStart = null;
          const ocast = window.AbracaVfx.cast;
          window.AbracaVfx.cast = function (spell, opt) {
            window.__vfxStart = performance.now();
            return ocast.call(this, spell, opt);
          };
        }""")

        # ── 1. 시작 화면
        ok("아브라카왓" in page.title(), "start: 제목")
        ok(page.evaluate("!!window.AbracaVfx"), "start: 연출 모듈 있음")
        ok(page.evaluate("!!(document.getElementById('vfx').getContext('2d'))"), "start: 캔버스 2D")
        ok(page.evaluate("(new Audio()).canPlayType('audio/mpeg') !== ''"), "start: 이 브라우저가 mp3 재생 가능")
        ok(page.evaluate("Object.keys(window.AbracaApp.audio.files()).length") == 13, "start: 효과음 13개 준비")
        ok(page.query_selector('[data-act="bgm"]') is not None, "start: 배경 음악 토글 있음")
        # 연출 캔버스가 화면 전체(100vw × 100dvh)를 덮는가
        vfx_box = page.evaluate("""() => {
          const c = document.getElementById('vfx'), r = c.getBoundingClientRect();
          const cs = getComputedStyle(c);
          return { w: Math.round(r.width), h: Math.round(r.height), iw: innerWidth, ih: innerHeight,
                   z: cs.zIndex, pos: cs.position, pe: cs.pointerEvents };
        }""")
        ok(vfx_box["w"] == vfx_box["iw"] and vfx_box["h"] == vfx_box["ih"],
           f"vfx: 캔버스가 화면 전체 ({vfx_box})")
        ok(vfx_box["z"] == "90" and vfx_box["pos"] == "fixed" and vfx_box["pe"] == "none",
           f"vfx: fixed·z-index 90·손짓 통과 ({vfx_box})")
        ok(page.evaluate("!!(window.AbracaApp.audio.bgm() || {}).loop"), "start: 음악은 loop 재생")
        page.screenshot(path=str(SHOTS / "01-start.png"))

        # ── 2. 게임 시작 (2인)
        page.click('[data-act="start"]')
        page.wait_for_timeout(300)
        ok(page.evaluate("!document.getElementById('veil').hidden"), "game: 가림막이 뜬다")
        page.screenshot(path=str(SHOTS / "02-veil.png"))
        page.click('[data-act="begin"]')
        page.wait_for_timeout(300)
        ok(page.evaluate("!document.getElementById('veil').hidden") is False, "game: 시작 누르면 가림막 닫힘")
        # 3D 탁자: 원근·기울인 판·입체 돌·비밀 돌·주사위 큐브
        board = page.evaluate("""() => {
          const t = document.querySelector('.tabletop');
          const surf = document.querySelector('.surface');
          return {
            table: !!t, perspective: t ? getComputedStyle(t).perspective : '',
            surfaceTilt: surf ? getComputedStyle(surf).transform : '',
            stones: document.querySelectorAll('.stone3d').length,
            tops: document.querySelectorAll('.s-top').length,
            pods: document.querySelectorAll('.pod').length,
            recesses: document.querySelectorAll('.recess').length,
            cubes: document.querySelectorAll('.cface').length,
            backCount: document.querySelectorAll('.mepanel .back').length,
            foeGems: document.querySelectorAll('.foe .gem').length
          };
        }""")
        ok(board["table"], "3d: 탁자 있음")
        ok(board["perspective"] not in ("", "none"), f"3d: 원근 {board['perspective']}")
        ok("matrix3d" in board["surfaceTilt"] or "matrix" in board["surfaceTilt"], "3d: 마법진 판이 기울어 있다")
        ok(board["stones"] >= 10, f"3d: 입체 돌 {board['stones']}개")
        ok(board["tops"] >= 10, f"3d: 돌마다 윗면 {board['tops']}개")
        ok(board["pods"] == 4, f"3d: 비밀 돌 4자리 ({board['pods']})")
        ok(board["recesses"] == 8, f"3d: 파인 홈 8개 ({board['recesses']})")
        ok(board["cubes"] == 6, f"3d: 주사위 큐브 여섯 면 ({board['cubes']})")
        ok(board["backCount"] == 5, f"3d: 내 돌 5개 뒷면 ({board['backCount']})")
        ok(board["foeGems"] == 5, f"3d: 상대 돌 5개 공개 ({board['foeGems']})")
        page.screenshot(path=str(SHOTS / "03-board.png"))

        # ── 2b. 배경 음악: 첫 손짓에 시작하고 턴바에서 끄고 켤 수 있다
        plays0 = page.evaluate("() => window.__plays.slice()")
        ok("bgm.mp3" in plays0, f"bgm: 첫 손짓에 음악 시작 ({plays0})")
        st_bgm = page.evaluate("() => ({ paused: window.AbracaApp.audio.bgm().paused, vol: window.AbracaApp.audio.bgm().volume })")
        ok(st_bgm["paused"] is False, f"bgm: 재생 중 ({st_bgm})")
        ok(st_bgm["vol"] > 0.2, f"bgm: 음량 {st_bgm['vol']}")
        page.click('[data-act="bgm"]')
        page.wait_for_timeout(200)
        ok(page.evaluate("window.AbracaApp.audio.bgm().paused") is True, "bgm: 토글을 끄면 멈춤")
        page.screenshot(path=str(SHOTS / "04-bgm-off.png"))
        page.click('[data-act="bgm"]')
        page.wait_for_timeout(400)
        ok(page.evaluate("window.AbracaApp.audio.bgm().paused") is False, "bgm: 다시 켜면 재생")
        page.evaluate("() => { window.AbracaApp.audio.bgm().volume = 0.45; }")

        # 화면 캡처가 연출을 놓치지 않도록 흐름을 느리게 (게임 규칙과 무관)
        page.evaluate(f"() => {{ window.AbracaApp.slowFactor = {SLOW}; }}")

        # ── 3. 주문 8가지 — 연출·효과음
        for n in range(1, 9):
            info = page.evaluate(SETUP, {"spell": n, "hand": n})
            ok(info["phase"] == "cast", f"{n}번: 차례 준비")
            page.wait_for_timeout(60)
            page.click(f'[data-act="pick"][data-n="{n}"]')
            page.wait_for_timeout(60)
            page.evaluate("() => { window.__plays.length = 0; }")
            page.click('[data-act="go"]')
            page.wait_for_selector(".verdict", timeout=15000)
            # 연출은 1초 안에 피었다 지므로, 잠깐씩 여러 번 재어 가장 크게 그려진 순간을 본다
            best = {"painted": 0, "items": 0, "kinds": {}}
            first = None
            for _ in range(20):
                px = page.evaluate(PIX)
                if first is None:
                    first = px
                if px["painted"] > best["painted"]:
                    best = {"painted": px["painted"], "items": px["items"], "kinds": px["kinds"] or {}}
                page.wait_for_timeout(60)
            kinds = dict(best["kinds"])
            for k, v in (first.get("kinds") or {}).items():
                kinds[k] = max(kinds.get(k, 0), v)
            ok(first["vfxError"] is None, f"{n}번: 연출 오류 없음 ({first['vfxError']})")
            ok(best["painted"] > 400, f"{n}번: 연출이 캔버스에 그려짐 (최대 픽셀 {best['painted']})")
            ok(max(best["items"], first["items"]) > 8, f"{n}번: 파티클 {max(best['items'], first['items'])}개")
            ok(first["card"], f"{n}번: 결과 카드가 보인다")
            # 8종 캐릭터가 실제로 그려지는가
            ok(kinds.get(SPELL_CHAR[n], 0) > 0,
               f"{n}번: 캐릭터 '{SPELL_CHAR[n]}' 등장 ({sorted(kinds)})")
            # 결과 카드는 화면 아래에 — 가운데·위쪽은 풀스크린 연출이 보여야 한다
            card = page.evaluate("""() => {
              const c = document.querySelector('#stage .stage-card');
              if (!c) return null;
              const r = c.getBoundingClientRect();
              return { top: Math.round(r.top), vh: innerHeight };
            }""")
            ok(card and card["top"] > card["vh"] * 0.55,
               f"{n}번: 결과 카드가 아래쪽, 연출이 가리지 않는다 ({card})")
            # 연출이 1.2~1.4초 동안 이어진다 (금방 사라지면 안 된다)
            try:
                page.wait_for_function("() => window.AbracaVfx.stats().count === 0", timeout=8000)
            except Exception:
                fails.append(f"{n}번: 연출이 끝나지 않는다 (파티클이 계속 남음)")
            dur = page.evaluate("() => window.__vfxStart ? (performance.now() - window.__vfxStart) : -1")
            ok(2200 <= dur <= 2950, f"{n}번: 연출 길이 {dur:.0f}ms (2.2~2.6초)")
            # 그림은 연출을 다시 터뜨려 찍는다(캡처가 늦어도 다 찍히도록)
            page.evaluate("""(n) => {
              const A = window.AbracaApp;
              window.AbracaVfx.clear();
              window.AbracaVfx.cast(n, { from: A._t.anchor(0), to: A._t.anchor(1) });
            }""", n)
            page.screenshot(path=str(SHOTS / f"10-spell{n}.png"))
            plays = page.evaluate("() => window.__plays.slice()")
            want = SPELL_SOUND[n] + ".mp3"
            ok(want in plays, f"{n}번: 효과음 {want} 재생 (실제: {plays})")
            notes.append({"spell": n, "name": SPELL_NAME[n], "painted": best["painted"],
                          "items": max(best["items"], first["items"]), "kinds": kinds, "plays": plays})
            page.wait_for_function("() => !window.AbracaApp.busyState()", timeout=20000)
            page.wait_for_function(
                "() => !document.getElementById('sheet').hidden || !document.getElementById('veil').hidden "
                "|| (window.AbracaApp.state() || {}).phase === 'cast'", timeout=10000)
            page.wait_for_timeout(200)
            if page.evaluate("!document.getElementById('sheet').hidden"):
                page.screenshot(path=str(SHOTS / f"11-spell{n}-sheet.png"))
                if page.query_selector('[data-act="stop"]'):
                    page.click('[data-act="stop"]')
                elif page.query_selector('[data-act="next"]'):
                    page.click('[data-act="next"]')
                else:
                    page.evaluate("() => window.AbracaApp.handle('close')")
                page.wait_for_timeout(250)

        # ── 4. 빗나갔을 때: 주사위 + 회색 연기 + fail.mp3
        page.evaluate(SETUP, {"spell": 1, "hand": 8})
        page.wait_for_timeout(60)
        page.click('[data-act="pick"][data-n="1"]')
        page.wait_for_timeout(60)
        page.evaluate("() => { window.__plays.length = 0; }")
        page.click('[data-act="go"]')
        page.wait_for_selector(".verdict.bad", timeout=15000)
        page.wait_for_timeout(200)
        px = page.evaluate(PIX)
        page.screenshot(path=str(SHOTS / "20-miss.png"))
        ok(px["painted"] > 200, f"miss: 연기 연출 (픽셀 {px['painted']})")
        ok((px["kinds"] or {}).get("smoke", 0) > 0, f"miss: 회색 연기 파티클 ({px['kinds']})")
        plays = page.evaluate("() => window.__plays.slice()")
        ok("fail.mp3" in plays, f"miss: 실패 소리 재생 ({plays})")
        ok("dice.mp3" in plays, f"miss: 주사위 소리 재생 ({plays})")
        page.wait_for_function("() => !window.AbracaApp.busyState()", timeout=20000)
        page.wait_for_timeout(300)

        # ── 5. 판이 끝나면 축하 연출 + victory.mp3
        page.evaluate("""() => {
          const A = window.AbracaApp;
          A.handle('home');
          const s = Abraca.createGame({ names: ['수형', '승민'], easy: true });
          Abraca.beginTurn(s);
          s.hand[0] = [{ id: 'last', n: 8, owner: null }];
          A.setState(s); A.paint();
          window.__plays.length = 0;
        }""")
        page.wait_for_timeout(100)
        page.click('[data-act="pick"][data-n="8"]')
        page.wait_for_timeout(60)
        page.click('[data-act="go"]')
        page.wait_for_selector('[data-act="next"]', timeout=20000)
        page.wait_for_timeout(300)
        page.screenshot(path=str(SHOTS / "30-roundend.png"))
        sheet_txt = page.inner_text("#sheet")
        ok("판 끝" in sheet_txt, "roundEnd: 판 끝 시트")
        plays = page.evaluate("() => window.__plays.slice()")
        ok("victory.mp3" in plays, f"roundEnd: 승리 팡파르 ({plays})")
        page.click('[data-act="next"]')
        page.wait_for_timeout(600)
        page.screenshot(path=str(SHOTS / "31-nextround.png"))

        # ── 6. AI 모드 한 차례
        page.evaluate("""() => {
          const A = window.AbracaApp;
          A.handle('home');
          A.handle('mode', { mode: 'ai' });
          A.paint();
        }""")
        page.wait_for_timeout(150)
        page.click('[data-act="start"]')
        page.wait_for_timeout(400)
        ok(page.evaluate("window.AbracaApp.state().mode") == "ai", "ai: 모드")
        hand = page.evaluate("() => window.AbracaApp.state().hand[0].map(s => s.n)")
        page.click(f'[data-act="pick"][data-n="{hand[0]}"]')
        page.wait_for_timeout(60)
        page.click('[data-act="go"]')
        page.wait_for_timeout(400)
        page.screenshot(path=str(SHOTS / "40-ai.png"))
        page.wait_for_function("() => !window.AbracaApp.busyState()", timeout=30000)
        page.wait_for_timeout(400)
        st = page.evaluate("""() => { const s = window.AbracaApp.state(); return { phase: s.phase, turn: s.turn, grid: !!document.querySelector('.spellgrid') }; }""")
        ok(st["phase"] in ("cast", "roundEnd", "gameEnd") or st["grid"], f"ai: 차례가 돌아옴 ({st})")
        page.screenshot(path=str(SHOTS / "41-ai-after.png"))

        # ── 7. 소리 토글 — 끄면 재생 안 함
        page.evaluate("""() => {
          const A = window.AbracaApp;
          A.handle('home');
          A.handle('mode', { mode: '2p' });
          A.paint();
        }""")
        page.wait_for_timeout(150)
        if page.query_selector('[data-act="sound"]'):
            page.click('[data-act="sound"]')   # 끄기
            page.wait_for_timeout(120)
            page.evaluate("() => { window.__plays.length = 0; }")
            page.evaluate("() => window.AbracaApp.handle('mode', { mode: '2p' })")
            page.wait_for_timeout(120)
            plays = page.evaluate("() => window.__plays.slice()")
            ok(plays == [], f"sound: 끄면 소리 없음 ({plays})")
            ok(page.evaluate("window.AbracaApp.audio.bgm().paused") is True, "sound: 끄면 배경 음악도 멈춤")
            page.click('[data-act="sound"]')   # 다시 켜기
            page.wait_for_timeout(300)
            ok(page.evaluate("window.AbracaApp.audio.bgm().paused") is False, "sound: 켜면 배경 음악도 다시")
        page.evaluate("() => { window.AbracaApp.options.sound = true; }")

        # ── 8. 콘솔 오류 없음
        # ── 9. 주문 8가지가 모두 다른 소리를 쓴다
        used = {}
        for note in notes:
            want = SPELL_SOUND[note["spell"]] + ".mp3"
            for got in note["plays"]:
                if got.startswith("spell"):
                    if got in used and used[got] != note["spell"]:
                        fails.append(f"sound: {got} 를 {used[got]}번과 {note['spell']}번이 함께 씀")
                    used[got] = note["spell"]
        ok(len(used) == 8, f"sound: 주문 8개가 서로 다른 파일 8개 ({sorted(used)}) {[n['plays'] for n in notes]}")

        # ── 10. 콘솔 오류 없음
        ok(len(errors) == 0, "page errors: " + " | ".join(errors[:6]))
        page.screenshot(path=str(SHOTS / "50-final.png"))
        browser.close()

    print(json.dumps({"ok": not fails, "failCount": len(fails), "fails": fails, "spells": notes,
                      "shots": str(SHOTS)}, ensure_ascii=False, indent=2))
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
