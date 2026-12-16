#!/usr/bin/env python3
"""원격 대전(app.py)에서 8종 마법의 효과와 상태 유지 검증.

두 사람이 같은 방에서 8종 주문을 하나씩 외쳐 보고,
- 상대 생명이 줄고 내 생명이 회복되는 값이 서버 판과 두 사람의 화면에 똑같이 남는지
- 내 손 숫자가 내 응답 어디에도 실리지 않는지 (상대 손은 보이는지)
- 차례가 넘어가고 손을 채운 뒤에도 생명·마법진·비밀 돌이 유지되는지
- 새로 접속(폴링·재접속)해도 같은 판이 보이는지
를 확인한다.

    python3 test/test_remote_spells.py
"""
import json
import os
import sqlite3
import sys
import tempfile

import pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

fails = []
notes = []


def ok(cond, msg):
    if not cond:
        fails.append(msg)


def db_path(tmp):
    return os.path.join(tmp, "abraca.sqlite3")


def write_state(tmp, state):
    conn = sqlite3.connect(db_path(tmp))
    conn.execute("INSERT INTO room (id, state, seq, updated) VALUES (1, ?, 0, 0) "
                 "ON CONFLICT(id) DO UPDATE SET state = excluded.state", (json.dumps(state, ensure_ascii=False),))
    conn.commit()
    conn.close()


def read_state(tmp):
    conn = sqlite3.connect(db_path(tmp))
    row = conn.execute("SELECT state FROM room WHERE id = 1").fetchone()
    conn.close()
    return json.loads(row[0]) if row else None


def main():
    tmp = tempfile.mkdtemp(prefix="abraca-spells-")
    os.environ["DATA_DIR"] = tmp
    import app as A

    q = A.app.test_client()

    def call(method, path, user=None, body=None):
        headers = {"X-User": user} if user else {}
        r = getattr(q, method)(path, headers=headers, json=body) if body is not None \
            else getattr(q, method)(path, headers=headers)
        try:
            return r.status_code, r.get_json()
        except Exception:
            return r.status_code, None

    # 두 사람 입장
    st, a = call("post", "/api/room/join", "u-alice", {"name": "아빠"})
    ok(st == 200, "join: alice")
    st, b = call("post", "/api/room/join", "u-bob", {"name": "승민"})
    ok(st == 200 and b["room"]["you"] == 1, "join: bob")

    # 판을 하나 만들고, 주문마다 손을 원하는 숫자로 바꿔 가며 확인한다
    base = {
        "phase": "cast", "turn": 0, "round": 2, "hp": [3, 3], "vp": [1, 1],
        "names": ["아빠", "승민"], "easy": True, "hand": [[], []], "board": {}, "secrets": [],
        "draw": [], "lastCast": None, "canContinue": False, "excluded": [[], []],
        "roundStarter": 0, "roundResult": None, "winner": None, "turnCount": 2, "stonesUsed": 2,
    }
    A.new_round(base, 0)          # 손 5+5 · 마법진 12 · 비밀 돌 4 · 더미 10
    base["phase"] = "cast"
    base["round"] = 2

    for n in range(1, 9):
        state = json.loads(json.dumps(base))
        # 1번은 주사위(최대 3)만큼 상대 생명을 앗는다 — 판이 끝나지 않게 상대 생명을 넉넉히
        state["hp"] = [3, 5] if n == 1 else [3, 3]
        state["hand"][0][0]["n"] = n            # 1번 자리 돌을 원하는 숫자로
        opp_hand = [x["n"] for x in state["hand"][1]]
        board_before = len(state["board"][str(n)])
        write_state(tmp, state)

        st, res = call("post", "/api/room/cast", "u-alice", {"n": n})
        ok(st == 200 and res.get("ok"), f"주문 {n}: 외치기 성공 ({st} {res and res.get('error')})")
        if st != 200:
            continue
        room_a = res["room"]
        ev = res["event"]

        ok(ev["success"] is True, f"주문 {n}: 성공 사건")
        ok(ev["player"] == 0, f"주문 {n}: 외친 사람 0")
        ok(room_a["hp"] == ev["hpAfter"], f"주문 {n}: 응답 생명 == 사건 생명 ({room_a['hp']} vs {ev['hpAfter']})")
        ok(room_a["board"][str(n)] == board_before + 1, f"주문 {n}: 마법진 {n}번 +1")
        ok(room_a["me_hand_count"] == 4, f"주문 {n}: 내 손 4개")
        ok(room_a["opp_hand"] == opp_hand, f"주문 {n}: 상대 손 5개가 그대로 보인다")

        # 주문별 효과
        if n == 1:
            ok(room_a["hp"][1] == 5 - ev["roll"], f"주문 1: 상대 생명 -주사위 ({room_a['hp']})")
            ok(room_a["hp"][0] == 3, "주문 1: 내 생명 그대로")
        elif n == 2:
            ok(room_a["hp"] == [4, 2], f"주문 2: 나 +1 · 상대 -1 ({room_a['hp']})")
        elif n == 3:
            ok(room_a["hp"][0] == min(6, 3 + ev["roll"]) and room_a["hp"][1] == 3,
               f"주문 3: 주사위만큼 회복 ({room_a['hp']})")
        elif n == 4:
            ok(room_a["hp"] == [3, 3], f"주문 4: 생명 변화 없음 ({room_a['hp']})")
            ok(ev["secret"] is not None, "주문 4: 가져간 사람에게는 숫자가 온다")
            ok(room_a["secrets"]["mine"] == [ev["secret"]], "주문 4: 내 비밀 돌 목록")
            ok(room_a["secrets"]["left"] == 3, "주문 4: 남은 비밀 돌 3개")
        elif n in (5, 6, 7):
            ok(room_a["hp"] == [3, 2], f"주문 {n}: 상대만 -1 ({room_a['hp']})")
        else:
            ok(room_a["hp"] == [4, 3], f"주문 8: 나 +1 ({room_a['hp']})")

        # 내 손 숫자는 내 응답에 없다
        raw = json.dumps(res, ensure_ascii=False)
        mine = [x["n"] for x in state["hand"][0][1:]]
        ok(json.dumps(mine, ensure_ascii=False) not in raw, f"주문 {n}: 내 손 배열이 응답에 없다")
        ok("me_hand" not in room_a, f"주문 {n}: me_hand 필드 없음")

        # 상대(bob)가 보는 판도 같다
        st, res_b = call("get", "/api/room", "u-bob")
        room_b = res_b["room"]
        ok(room_b["hp"] == room_a["hp"], f"주문 {n}: 두 사람의 생명이 같다")
        ok(room_b["board"] == room_a["board"], f"주문 {n}: 두 사람의 마법진이 같다")
        ok(room_a["turn"] == 0 and room_a["canContinue"] is True,
           f"주문 {n}: 성공하면 같은 사람이 이어서 (turn {room_a['turn']}, continue {room_a['canContinue']})")
        ok(room_b["turn"] == 0, f"주문 {n}: 두 사람 모두 차례를 같게 본다")
        ok(room_b["opp_hand"] == [x["n"] for x in state["hand"][0][1:]], f"주문 {n}: bob 에게는 내 손이 보인다")
        ok(room_b["secrets"]["mine"] == [], f"주문 {n}: bob 의 비밀 돌은 없다")
        if n == 4:
            ok(room_b["secrets"]["opp"] == 1, "주문 4: bob 은 개수만 안다")
            ok(room_b.get("event") is None, "주문 4: bob 응답에 비밀 숫자 사건 없음")

        # 서버 판에 그대로 남아 있는가 (새로 접속해도 같은 판)
        saved = read_state(tmp)
        ok(saved["hp"] == room_a["hp"], f"주문 {n}: 서버 판에 생명 유지")
        ok(len(saved["board"][str(n)]) == board_before + 1, f"주문 {n}: 서버 판에 마법진 유지")
        st, again = call("get", "/api/room?since=0", "u-alice")
        ok(again["room"]["hp"] == room_a["hp"], f"주문 {n}: 다시 받아도 생명 그대로")

        # ── 멈추고 차례를 넘겨 손을 채워도 유지되는가
        st, end = call("post", "/api/room/end_turn", "u-alice")
        ok(st == 200, f"주문 {n}: alice 가 멈추기 ({st} {end and end.get('error')})")
        if st == 200:
            after = end["room"]
            ok(after["hp"] == room_a["hp"], f"주문 {n}: 차례가 지나도 생명 그대로")
            ok(after["board"] == room_a["board"], f"주문 {n}: 차례가 지나도 마법진 그대로")
            ok(after["me_hand_count"] == 5, f"주문 {n}: 손을 더미에서 채움 ({after['me_hand_count']})")
            ok(after["turn"] == 1, f"주문 {n}: 이제 bob 차례")
            ok(after["secrets"]["mine"] == room_a["secrets"]["mine"], f"주문 {n}: 비밀 돌 유지")
            saved = read_state(tmp)
            ok(saved["hp"] == room_a["hp"], f"주문 {n}: 서버 판 생명 유지(넘긴 뒤)")
            st, bv = call("get", "/api/room", "u-bob")
            ok(bv["room"]["hp"] == room_a["hp"] and bv["room"]["turn"] == 1,
               f"주문 {n}: bob 화면도 같은 생명·차례")

    # ── 방 기록이 사라진 뒤에도 join 이 500 으로 죽지 않는다
    conn = sqlite3.connect(db_path(tmp))
    conn.execute("DELETE FROM room")
    conn.commit()
    conn.close()
    st, res = call("post", "/api/room/join", "u-alice", {"name": "아빠"})
    ok(st == 200, f"join: 방 기록이 없어도 새 판을 연다 ({st})")
    ok(res and res.get("ok") and res["room"]["phase"] in ("cast", "waiting"), "join: 새 판 응답")

    notes.append({"db": tmp})
    print(json.dumps({"ok": not fails, "failCount": len(fails), "fails": fails, "notes": notes},
                     ensure_ascii=False, indent=2))
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
