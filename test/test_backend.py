#!/usr/bin/env python3
"""원격 대전 백엔드(app.py) 검사 — 두 사람이 번갈아 한 판을 끝까지 둔다.

가장 중요한 것: GET /api/room 이 **부른 사람에 맞춰** 답하는지.
내 손의 숫자는 어디에도 실리면 안 되고, 상대 손·마법진·내가 가져온 비밀 돌만
보여야 한다.

    python3 test/test_backend.py
"""
import json
import os
import pathlib
import random
import sqlite3
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

fails = []
notes = []


def ok(cond, msg):
    if not cond:
        fails.append(msg)


def db_state(data_dir):
    conn = sqlite3.connect(os.path.join(data_dir, "abraca.sqlite3"))
    row = conn.execute("SELECT state, seq FROM room WHERE id = 1").fetchone()
    conn.close()
    if not row:
        return None, 0
    return json.loads(row[0]), int(row[1])


def main():
    tmp = tempfile.mkdtemp(prefix="abraca-remote-")
    os.environ["DATA_DIR"] = tmp
    random.seed(1234)
    import app as A

    A.random.seed(2026)
    q = A.app.test_client()

    def call(method, path, user=None, body=None, role="owner"):
        headers = {}
        if user:
            headers["X-User"] = user
            headers["X-User-Role"] = role
        fn = getattr(q, method)
        r = fn(path, headers=headers, json=body) if body is not None else fn(path, headers=headers)
        try:
            data = r.get_json()
        except Exception:
            data = None
        return r.status_code, data

    # ── 1. load 는 늘 같은 답(열린 화면이 저절로 새로 뜨지 않도록)
    s1, load1 = call("get", "/api/load")
    s2, load2 = call("get", "/api/load")
    ok(s1 == 200 and load1.get("ok") is True, "load: ok")
    ok(load1 == load2, "load: 두 번 불러도 같은 답")
    ok(load1.get("supports_remote") is True, "load: supports_remote")

    # ── 2. 자리 배정
    st, anon = call("get", "/api/room")
    ok(st == 200 and anon["room"]["exists"] is False, "room: 처음엔 방이 없다")
    ok(anon["room"]["you"] is None, "room: 로그인 없는 사람은 자리 없음")

    st, a = call("post", "/api/room/join", "u-alice", {"name": "아빠"})
    ok(st == 200 and a["room"]["you"] == 0, f"join: alice 자리 0 ({a and a.get('error')})")
    ok(a["room"]["phase"] == "waiting", "join: 혼자면 대기")
    ok("me_hand" not in a["room"], "join: 내 손 숫자를 안 보낸다")

    st, b = call("post", "/api/room/join", "u-bob", {"name": "승민"})
    ok(st == 200 and b["room"]["you"] == 1, f"join: bob 자리 1 ({b and b.get('error')})")
    ok(b["room"]["phase"] == "cast", "join: 둘이 되면 판이 시작")
    ok(b["room"]["round"] == 1, "join: 1판")

    st, c = call("post", "/api/room/join", "u-carol", {"name": "침입자"})
    ok(st == 409 and c.get("ok") is False, "join: 세 번째는 자리가 없다")

    # ── 3. 개인화(가장 중요)
    state, seq = db_state(tmp)
    hands = [[x["n"] for x in state["hand"][0]], [x["n"] for x in state["hand"][1]]]
    ok(len(hands[0]) == 5 and len(hands[1]) == 5, f"state: 손 5개씩 ({hands})")

    st, av = call("get", "/api/room", "u-alice")
    st2, bv = call("get", "/api/room", "u-bob")
    ok(av["room"]["me_hand_count"] == 5, "privacy: 내 손 개수는 보인다")
    ok("me_hand" not in av["room"] and "hand" not in av["room"], "privacy: 내 손 필드 없음")
    ok(av["room"]["opp_hand"] == hands[1], f"privacy: 상대 손은 보인다 ({av['room']['opp_hand']} vs {hands[1]})")
    ok(bv["room"]["opp_hand"] == hands[0], "privacy: 반대쪽도 상대 손이 보인다")
    # 내 손 숫자 묶음이 응답 어딘가에 그대로 실려 나가면 안 된다
    raw_a = json.dumps(av, ensure_ascii=False)
    ok(json.dumps(hands[0]) not in raw_a, "privacy: 내 손 배열이 응답에 없다")
    ok(all(v is None for v in [av["room"].get("me_hand")]), "privacy: me_hand 없음")
    ok(av["room"]["board"]["3"] == len(state["board"]["3"]), "board: 마법진 개수")
    ok(sum(av["room"]["board"].values()) == 12, f"board: 처음 12개 ({sum(av['room']['board'].values())})")
    ok(av["room"]["secrets"]["mine"] == [], "secrets: 처음엔 내 비밀 돌 없음")
    ok(av["room"]["secrets"]["left"] == 4, "secrets: 안 가져간 비밀 돌 4개")

    # 남의 차례에는 외칠 수 없다
    st, bad = call("post", "/api/room/cast", "u-bob", {"n": 3})
    ok(st == 409 and bad.get("error") == "not_your_turn", f"turn: 남의 차례엔 못 외친다 ({bad.get('error')})")

    # ── 4. 한 판 끝까지 (성공하는 수만 골라 빠르게)
    events_seen = []
    guard = 0
    while state["phase"] == "cast" and guard < 200:
        guard += 1
        turn = state["turn"]
        user = "u-alice" if turn == 0 else "u-bob"
        name = "아빠" if turn == 0 else "승민"
        n = state["hand"][turn][0]["n"] if state["hand"][turn] else 8
        st, res = call("post", "/api/room/cast", user, {"n": n})
        ok(st == 200 and res.get("ok"), f"cast: {name} {n}번 ({st} {res and res.get('error')})")
        if st != 200:
            break
        ev = res["event"]
        events_seen.append(ev)
        ok(ev["player"] == turn, "cast: 외친 사람")
        ok(ev["success"] is True, "cast: 손에 있는 수는 성공")
        # 개인화된 방 상태로 갱신
        state, seq = db_state(tmp)
        # 4번 비밀 돌: 가져간 사람에게만 숫자가 간다
        if ev.get("spell") == 4 and ev.get("secret") is not None:
            other = "u-bob" if turn == 0 else "u-alice"
            st, ov = call("get", "/api/room", other)
            ok(ov["room"]["secrets"]["opp"] >= 1, "secret: 상대는 개수만 안다")
            st, mine = call("get", "/api/room", user)
            ok(mine["room"]["secrets"]["mine"], "secret: 가져간 사람은 숫자를 안다")
        if res["room"]["phase"] == "cast" and res["room"]["canContinue"]:
            st, res2 = call("post", "/api/room/end_turn", user)
            ok(st == 200, f"end_turn: {name} ({st})")
            state, seq = db_state(tmp)

    ok(state["phase"] == "roundEnd", f"round: 한 판이 끝난다 (phase {state['phase']})")
    rr = state.get("roundResult")
    ok(rr is not None and sum(rr["award"]) >= 1, f"round: 점수 기록 ({rr})")
    ok(sum(state["vp"]) >= 1, f"round: 점수 합 ({state['vp']})")

    # 36개 불변식
    total = len(state["draw"]) + len(state["secrets"])
    total += len(state["hand"][0]) + len(state["hand"][1])
    total += sum(len(v) for v in state["board"].values())
    ok(total == 36, f"stones: 36개 ({total})")

    # ── 5. 다음 판
    st, nr = call("post", "/api/room/next_round", "u-alice")
    ok(st == 200 and nr["room"]["round"] == 2, f"next_round: 2판 ({st})")
    ok(nr["room"]["phase"] == "cast", "next_round: 바로 이어서")
    state, seq = db_state(tmp)
    ok(len(state["hand"][0]) == 5 and len(state["hand"][1]) == 5, "next_round: 새 손 5개씩")

    # ── 6. 자리 없는 사람은 아무것도 못 한다
    st, x = call("post", "/api/room/cast", "u-carol", {"n": 5})
    ok(st == 403, f"권한: 자리 없는 사람은 못 외친다 ({st})")
    st, x = call("post", "/api/room/join", None, {"name": "누구"})
    ok(st == 400, f"권한: 사용자 헤더 없는 요청 ({st})")

    # ── 7. 초대받지 않은 사람(뷰어)에게는 아무 손도 안 보인다
    st, viewer = call("get", "/api/room", "u-dave", role="member")
    ok(st == 200 and viewer["room"]["you"] is None, "viewer: 자리 없음")
    ok(viewer["room"]["opp_hand"] == [] and viewer["room"]["me_hand_count"] == 0,
       "viewer: 어느 손도 안 보인다")
    ok(viewer["room"]["secrets"]["mine"] == [], "viewer: 비밀 돌도 안 보인다")

    # ── 8. 이벤트 되짚기(폴링)
    st, evs = call("get", "/api/room?since=0", "u-bob")
    ok(len(evs["events"]) > 0, "events: 처음부터 모으면 기록이 있다")
    ok(all("player" in e for e in evs["events"]), "events: 누가 했는지")
    last_seq = evs["seq"]
    st, none = call("get", f"/api/room?since={last_seq}", "u-bob")
    ok(none["events"] == [], "events: 이미 본 것 뒤로는 없다")
    st, after = call("post", "/api/room/cast", "u-alice" if state["turn"] == 0 else "u-bob",
                     {"n": state["hand"][state["turn"]][0]["n"]})
    st, new = call("get", f"/api/room?since={last_seq}", "u-bob")
    ok(len(new["events"]) >= 1 and new["events"][0]["seq"] > last_seq, "events: 새 소식만 온다")

    # ── 9. 두 사람의 화면이 같은 판을 본다
    sa, _ = db_state(tmp)
    turn = sa["turn"]
    caster = "u-alice" if turn == 0 else "u-bob"
    other = "u-bob" if turn == 0 else "u-alice"
    st, c1 = call("post", "/api/room/cast", caster, {"n": sa["hand"][turn][0]["n"]})
    st, v1 = call("get", "/api/room", other)
    ok(v1["room"]["turn"] == c1["room"]["turn"], "sync: 차례가 같다")
    ok(v1["room"]["board"] == c1["room"]["board"], "sync: 마법진이 같다")
    ok(v1["room"]["hp"] == c1["room"]["hp"], "sync: 생명이 같다")

    notes.append({"rounds_played": state["round"], "events": len(events_seen), "db": tmp})
    print(json.dumps({"ok": not fails, "failCount": len(fails), "fails": fails, "notes": notes},
                     ensure_ascii=False, indent=2))
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
