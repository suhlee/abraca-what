"""아브라카왓 원격 대전 백엔드 — 방 하나에 두 자리(Seat 0 / Seat 1).

각자 자기 폰에서 같은 판을 두고 겨루는 모드다. 판은 서버가 들고 있고,
`GET /api/room` 은 **부른 사람에 맞춰** 답한다: 내 손의 숫자는 절대 내려보내지
않고(개수만), 상대 손과 마법진에 나온 돌은 그대로 보여 준다. 4번 주문으로
가져온 비밀 돌도 가져간 사람에게만 숫자가 간다.

규칙은 미니앱의 game-engine.js 와 같다(같은 이름의 필드를 쓴다).
Flask 는 요청마다 새로 뜨므로 지속되는 것은 DATA_DIR 안의 SQLite 파일뿐이다.
"""

import json
import os
import random
import sqlite3
import time

from flask import Flask, jsonify, request, send_file

app = Flask(__name__)

DATA_DIR = os.environ.get("DATA_DIR", ".")
DB_PATH = os.path.join(DATA_DIR, "abraca.sqlite3")

MAX_HP = 6
WIN_VP = 8
HAND_SIZE = 5
BOARD_DEAL = 12
SECRET_DEAL = 4
TOTAL = {1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8}
DIE = [1, 1, 2, 2, 3, 3]
KEEP_EVENTS = 40

SCHEMA = """
CREATE TABLE IF NOT EXISTS room (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  state TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,
  updated REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS seat (
  seat INTEGER PRIMARY KEY,
  user TEXT,
  name TEXT,
  joined REAL
);
CREATE TABLE IF NOT EXISTS event (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  payload TEXT NOT NULL,
  created REAL NOT NULL
);
"""


# ---------------------------------------------------------------- 저장소

def db():
    if DATA_DIR and DATA_DIR != ".":
        os.makedirs(DATA_DIR, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=8, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=6000")
    conn.executescript(SCHEMA)
    return conn


def load_state(conn):
    row = conn.execute("SELECT state, seq FROM room WHERE id = 1").fetchone()
    if not row:
        return None, 0
    try:
        return json.loads(row["state"]), int(row["seq"])
    except Exception:
        return None, 0


def save_state(conn, state, seq=None):
    nxt = seq
    if nxt is None:
        row = conn.execute("SELECT seq FROM room WHERE id = 1").fetchone()
        nxt = int(row["seq"]) if row else 0
    conn.execute(
        "INSERT INTO room (id, state, seq, updated) VALUES (1, ?, ?, ?) "
        "ON CONFLICT(id) DO UPDATE SET state = excluded.state, seq = excluded.seq, updated = excluded.updated",
        (json.dumps(state, ensure_ascii=False), int(nxt), time.time()),
    )
    return int(nxt)


def add_event(conn, ev):
    cur = conn.execute("INSERT INTO event (payload, created) VALUES (?, ?)",
                       (json.dumps(ev, ensure_ascii=False), time.time()))
    seq = int(cur.lastrowid)
    conn.execute("DELETE FROM event WHERE seq <= ?", (seq - KEEP_EVENTS,))
    conn.execute("UPDATE room SET seq = ? WHERE id = 1", (seq,))
    return seq


def events_since(conn, since):
    rows = conn.execute("SELECT seq, payload FROM event WHERE seq > ? ORDER BY seq DESC LIMIT 20",
                        (int(since),)).fetchall()
    rows = list(reversed(rows))
    out = []
    for r in rows:
        try:
            ev = json.loads(r["payload"])
        except Exception:
            continue
        ev["seq"] = int(r["seq"])
        out.append(ev)
    return out


def seats(conn):
    out = [{"seat": 0, "user": None, "name": None},
           {"seat": 1, "user": None, "name": None}]
    for r in conn.execute("SELECT seat, user, name FROM seat ORDER BY seat"):
        i = int(r["seat"])
        if 0 <= i < 2:
            out[i] = {"seat": i, "user": r["user"], "name": r["name"]}
    return out


def seat_of(conn, user):
    if not user:
        return None
    for st in seats(conn):
        if st["user"] == user:
            return st["seat"]
    return None


# ---------------------------------------------------------------- 규칙 엔진

def build_deck():
    deck = []
    for n in range(1, 9):
        for i in range(TOTAL[n]):
            deck.append({"id": "%d-%d" % (n, i), "n": n, "owner": None})
    return deck


def roll_die():
    return DIE[random.randrange(len(DIE))]


def new_round(state, starter):
    state["round"] = int(state.get("round", 0)) + 1
    deck = build_deck()
    random.shuffle(deck)
    state["hand"] = [[], []]
    state["board"] = {str(n): [] for n in range(1, 9)}
    state["secrets"] = []
    state["draw"] = []
    state["hp"] = [MAX_HP, MAX_HP]
    state["lastCast"] = None
    state["canContinue"] = False
    state["excluded"] = [[], []]
    state["turn"] = starter
    state["roundStarter"] = starter
    state["stonesUsed"] = 0
    state["roundResult"] = None
    state["turnCount"] = 0
    for _ in range(HAND_SIZE):
        state["hand"][0].append(deck.pop())
        state["hand"][1].append(deck.pop())
    for _ in range(BOARD_DEAL):
        st = deck.pop()
        state["board"][str(st["n"])].append({"id": st["id"], "n": st["n"], "from": None})
    for _ in range(SECRET_DEAL):
        sec = deck.pop()
        sec["owner"] = None
        state["secrets"].append(sec)
    state["draw"] = deck
    state["phase"] = "cast"
    state["winner"] = None
    return state


def new_match(conn, names, easy=True):
    state = {
        "phase": "cast", "turn": 0, "round": 0, "hp": [MAX_HP, MAX_HP], "vp": [0, 0],
        "names": names, "easy": bool(easy), "hand": [[], []], "board": {}, "secrets": [],
        "draw": [], "lastCast": None, "canContinue": False, "excluded": [[], []],
        "roundStarter": 0, "roundResult": None, "winner": None, "turnCount": 0,
        "stonesUsed": 0,
    }
    new_round(state, 0)
    return save_state(conn, state, 0)


def blank_event(state):
    return {
        "kind": "cast", "player": int(state["turn"]), "spell": None, "success": False,
        "reason": None, "roll": None, "stone": None, "secret": None, "secretIndex": None,
        "hpDelta": [0, 0], "hits": [], "heals": [],
        "hpAfter": [state["hp"][0], state["hp"][1]],
        "chainFrom": state.get("lastCast"), "next": "continue", "roundEnd": None,
    }


def damage(state, p, amount, ev):
    dmg = max(0, int(amount))
    before = state["hp"][p]
    state["hp"][p] = max(0, state["hp"][p] - dmg)
    real = before - state["hp"][p]
    ev["hpDelta"][p] -= real
    if real > 0:
        ev["hits"].append({"target": p, "amount": real})
    return real


def heal(state, p, amount, ev):
    up = max(0, int(amount))
    before = state["hp"][p]
    state["hp"][p] = min(MAX_HP, state["hp"][p] + up)
    real = state["hp"][p] - before
    ev["hpDelta"][p] += real
    if real > 0:
        ev["heals"].append({"target": p, "amount": real})
    return real


def apply_spell(state, me, n, ev):
    opp = 1 - me
    if n == 1:
        ev["roll"] = roll_die()
        damage(state, opp, ev["roll"], ev)
    elif n == 2:
        damage(state, opp, 1, ev)
        heal(state, me, 1, ev)
    elif n == 3:
        ev["roll"] = roll_die()
        heal(state, me, ev["roll"], ev)
    elif n == 4:
        for i, sec in enumerate(state["secrets"]):
            if sec["owner"] is None:
                sec["owner"] = me
                ev["secret"] = sec["n"]
                ev["secretIndex"] = i
                break
    elif n in (5, 6, 7):
        damage(state, opp, 1, ev)
    elif n == 8:
        heal(state, me, 1, ev)


def end_round(state, ev, reason, winner):
    award = [0, 0]
    if reason == "empty":
        award[winner] = 3
    elif reason == "oppDown":
        award[winner] = 3 + len(owned_secrets(state, winner))
    elif reason == "selfDown":
        award[winner] = 1 + len(owned_secrets(state, winner))
    state["vp"][0] += award[0]
    state["vp"][1] += award[1]
    state["phase"] = "roundEnd"
    state["lastCast"] = None
    state["canContinue"] = False
    res = {
        "round": state["round"], "reason": reason, "winner": winner, "award": award,
        "vp": [state["vp"][0], state["vp"][1]],
        "secrets": [len(owned_secrets(state, 0)), len(owned_secrets(state, 1))],
        "hp": [state["hp"][0], state["hp"][1]],
        "hand": [len(state["hand"][0]), len(state["hand"][1])],
        "draw": len(state["draw"]),
    }
    state["roundResult"] = res
    ev["next"] = "roundEnd"
    ev["roundEnd"] = res
    ev["hpAfter"] = [state["hp"][0], state["hp"][1]]
    return res


def owned_secrets(state, p):
    return [s for s in state["secrets"] if s["owner"] == p]


def refill(state, p):
    added = 0
    while len(state["hand"][p]) < HAND_SIZE and state["draw"]:
        state["hand"][p].append(state["draw"].pop())
        added += 1
    if added:
        state["excluded"][p] = []
    return added


def finish_turn(state, ev, me):
    opp = 1 - me
    ev["hpAfter"] = [state["hp"][0], state["hp"][1]]
    if state["hp"][me] <= 0:
        end_round(state, ev, "selfDown", opp)
        return ev
    if state["hp"][opp] <= 0:
        end_round(state, ev, "oppDown", me)
        return ev
    refill(state, me)
    state["lastCast"] = None
    state["canContinue"] = False
    state["turn"] = opp
    state["phase"] = "cast"
    state["turnCount"] = int(state.get("turnCount", 0)) + 1
    ev["next"] = "turnEnd"
    return ev


def cast(state, n):
    ev = blank_event(state)
    n = int(n)
    if state["phase"] != "cast" or n < 1 or n > 8:
        ev["kind"] = "blocked"
        ev["next"] = "blocked"
        return ev
    ev["spell"] = n
    me = int(state["turn"])
    opp = 1 - me

    if not state.get("easy", True) and state["lastCast"] is not None and n < state["lastCast"]:
        ev["kind"] = "chainFail"
        ev["reason"] = "chain"
        damage(state, me, 1, ev)
        finish_turn(state, ev, me)
        return ev

    idx = -1
    for i, st in enumerate(state["hand"][me]):
        if st["n"] == n:
            idx = i
            break

    if idx == -1:
        ev["kind"] = "miss"
        ev["reason"] = "miss"
        if n not in state["excluded"][me]:
            state["excluded"][me].append(n)
        if n == 1:
            ev["roll"] = roll_die()
            damage(state, me, ev["roll"], ev)
        else:
            damage(state, me, 1, ev)
        finish_turn(state, ev, me)
        return ev

    ev["success"] = True
    stone = state["hand"][me].pop(idx)
    state["board"][str(stone["n"])].append({"id": stone["id"], "n": stone["n"], "from": me})
    state["stonesUsed"] = int(state.get("stonesUsed", 0)) + 1
    ev["stone"] = stone["n"]
    ev["stoneId"] = stone["id"]

    apply_spell(state, me, n, ev)
    ev["hpAfter"] = [state["hp"][0], state["hp"][1]]

    if state["hp"][opp] <= 0:
        end_round(state, ev, "oppDown", me)
        return ev
    if state["hp"][me] <= 0:
        end_round(state, ev, "selfDown", opp)
        return ev
    if len(state["hand"][me]) == 0:
        end_round(state, ev, "empty", me)
        return ev

    state["lastCast"] = n
    state["canContinue"] = True
    ev["next"] = "continue"
    return ev


def stop_turn(state):
    ev = blank_event(state)
    if state["phase"] != "cast":
        ev["kind"] = "blocked"
        ev["next"] = "blocked"
        return ev
    ev["kind"] = "stop"
    ev["next"] = "turnEnd"
    me = int(state["turn"])
    opp = 1 - me
    ev["refilled"] = refill(state, me)
    state["lastCast"] = None
    state["canContinue"] = False
    state["turn"] = opp
    state["phase"] = "cast"
    state["turnCount"] = int(state.get("turnCount", 0)) + 1
    ev["hpAfter"] = [state["hp"][0], state["hp"][1]]
    return ev


def next_round(state):
    if state["phase"] != "roundEnd":
        return None
    if state["vp"][0] >= WIN_VP or state["vp"][1] >= WIN_VP:
        if state["vp"][0] == state["vp"][1]:
            w = (state.get("roundResult") or {}).get("winner", 0)
        else:
            w = 0 if state["vp"][0] > state["vp"][1] else 1
        state["winner"] = w
        state["phase"] = "gameEnd"
        return {"kind": "gameEnd", "winner": w, "vp": [state["vp"][0], state["vp"][1]]}
    starter = 1 if state.get("roundStarter", 0) == 0 else 0
    new_round(state, starter)
    return {"kind": "roundStart", "round": state["round"], "starter": starter}


# ---------------------------------------------------------------- 보여 주기(개인화)

def personalize(state, seat, conn_seats):
    names = state.get("names") or ["플레이어 1", "플레이어 2"]
    seat_view = []
    for i in (0, 1):
        st = conn_seats[i]
        seat_view.append({"name": st.get("name") or names[i], "joined": bool(st.get("user"))})

    if seat is None:
        # 자리가 없는 사람(관전)에게는 어느 손도 보여 주지 않는다
        out = {
            "exists": True, "you": None, "seats": seat_view, "phase": "waiting",
            "notice": "이 방의 두 자리가 이미 찼어요.",
            "turn": state["turn"], "round": state["round"], "hp": state["hp"], "vp": state["vp"],
            "board": {str(n): len(state["board"].get(str(n), [])) for n in range(1, 9)},
            "me_hand_count": 0, "opp_hand": [], "draw": len(state["draw"]),
            "secrets": {"mine": [], "opp": 0, "left": 0},
            "excluded": [[], []], "easy": state.get("easy", True),
            "lastCast": None, "canContinue": False, "roundResult": None, "winner": None,
            "names": names,
        }
        return out

    me = int(seat)
    opp = 1 - me
    mine = [s["n"] for s in owned_secrets(state, me)]
    out = {
        "exists": True,
        "you": me,
        "names": names,
        "seats": seat_view,
        "phase": state["phase"],
        "round": state["round"],
        "turn": state["turn"],
        "hp": state["hp"],
        "vp": state["vp"],
        "easy": state.get("easy", True),
        "lastCast": state.get("lastCast"),
        "canContinue": bool(state.get("canContinue")),
        # 내 손은 개수만 — 숫자는 절대 내려보내지 않는다
        "me_hand_count": len(state["hand"][me]),
        "opp_hand": [st["n"] for st in state["hand"][opp]],
        "board": {str(n): len(state["board"].get(str(n), [])) for n in range(1, 9)},
        "draw": len(state["draw"]),
        "secrets": {
            "mine": mine,                             # 내가 가져온 비밀 돌만
            "opp": len(owned_secrets(state, opp)),    # 상대 것은 개수만
            "left": len([s for s in state["secrets"] if s["owner"] is None]),
        },
        "excluded": state["excluded"],
        "roundResult": state.get("roundResult"),
        "winner": state.get("winner"),
    }
    if len([s for s in conn_seats if s.get("user")]) < 2 and state["phase"] in ("cast", "waiting"):
        out["phase"] = "waiting"
        out["notice"] = "상대가 들어오면 시작돼요."
    elif state["phase"] == "waiting":
        out["notice"] = "상대가 들어오면 시작돼요."
    return out


def public_event(ev, seat):
    out = dict(ev)
    if ev.get("player") != seat:
        out["secret"] = None          # 4번으로 본 비밀 돌은 가져간 사람만 안다
        out["secretIndex"] = None
    return out


def room_answer(conn, user, since=0):
    state, seq = load_state(conn)
    sts = seats(conn)
    seat = seat_of(conn, user)
    if state is None:
        return {
            "ok": True, "seq": 0,
            "room": {"exists": False, "you": seat,
                     "seats": [{"name": s["name"] or ("플레이어 %d" % (i + 1)), "joined": bool(s["user"])}
                               for i, s in enumerate(sts)],
                     "phase": "waiting",
                     "notice": "아직 판이 없어요. 새 판을 시작해 주세요."},
            "events": [],
        }
    evs = [public_event(e, seat) for e in events_since(conn, since)]
    return {"ok": True, "seq": seq, "room": personalize(state, seat, sts), "events": evs}


# ---------------------------------------------------------------- 경로

def user_id():
    return (request.headers.get("X-User") or "").strip()[:64] or None


def user_name(body):
    nm = (body or {}).get("name")
    if not isinstance(nm, str):
        return None
    nm = nm.strip()[:8]
    return nm or None


@app.get("/api/load")
def api_load():
    """모두가 같은 답을 받는 자리 — 시간·이름처럼 매번 달라지는 것은 넣지 않는다."""
    return jsonify(ok=True, game="abraca-what", supports_remote=True,
                   mode="remote", seats=2, hand_size=HAND_SIZE, win_vp=WIN_VP)


@app.get("/api/room")
def api_room():
    try:
        since = int(request.args.get("since", "0") or 0)
    except ValueError:
        since = 0
    conn = db()
    try:
        return jsonify(room_answer(conn, user_id(), since))
    finally:
        conn.close()


@app.post("/api/room/join")
def api_join():
    body = request.get_json(silent=True) or {}
    user = user_id()
    if not user:
        return jsonify(ok=False, error="no_user"), 400
    name = user_name(body) or "플레이어"
    # 시작 화면의 '7살도 쉬운 규칙' 스위치를 방에도 그대로 적용한다
    want_easy = body.get("easy")
    want_easy = True if want_easy is None else bool(want_easy)
    conn = db()
    try:
        conn.execute("BEGIN IMMEDIATE")
        sts = seats(conn)
        my_seat = None
        for st in sts:
            if st["user"] == user:
                my_seat = st["seat"]
                break
        if my_seat is None:
            free = [st["seat"] for st in sts if not st["user"]]
            if not free:
                conn.execute("COMMIT")
                ans = room_answer(conn, user, 0)
                ans["ok"] = False
                ans["error"] = "full"
                return jsonify(ans), 409
            my_seat = free[0]
            conn.execute("INSERT INTO seat (seat, user, name, joined) VALUES (?, ?, ?, ?) "
                         "ON CONFLICT(seat) DO UPDATE SET user = excluded.user, name = excluded.name, joined = excluded.joined",
                         (my_seat, user, name, time.time()))
        else:
            conn.execute("UPDATE seat SET name = ? WHERE seat = ? AND user = ?", (name, my_seat, user))
        conn.execute("COMMIT")

        state, seq = load_state(conn)
        filled = len([s for s in seats(conn) if s["user"]])
        names = []
        for i, st in enumerate(seats(conn)):
            names.append(st["name"] or "플레이어 %d" % (i + 1))
        placeholder = state is None or int(state.get("round", 0)) == 0 or state.get("phase") == "waiting"
        room_easy = want_easy if (state is None or state.get("easy") is None) else bool(state.get("easy"))
        if placeholder:
            if filled >= 2:
                conn.execute("BEGIN IMMEDIATE")
                seq = new_match(conn, names, room_easy)
                add_event(conn, {"kind": "start", "player": 0, "round": 1})
                conn.execute("COMMIT")
                state, seq = load_state(conn)
            else:
                conn.execute("BEGIN IMMEDIATE")
                empty = {"names": names, "round": 0, "phase": "waiting", "turn": 0,
                         "hp": [MAX_HP, MAX_HP], "vp": [0, 0], "hand": [[], []],
                         "board": {str(n): [] for n in range(1, 9)}, "secrets": [], "draw": [],
                         "lastCast": None, "canContinue": False, "excluded": [[], []],
                         "roundStarter": 0, "roundResult": None, "winner": None, "easy": room_easy}
                save_state(conn, empty, 0)
                conn.execute("COMMIT")
        else:
            # 이미 있는 방: 이름만 새로 반영
            if state.get("names") != names:
                conn.execute("BEGIN IMMEDIATE")
                state["names"] = names
                save_state(conn, state, seq)
                conn.execute("COMMIT")
        return jsonify(room_answer(conn, user, 0))
    finally:
        conn.close()


@app.post("/api/room/new")
def api_new():
    user = user_id()
    conn = db()
    try:
        conn.execute("BEGIN IMMEDIATE")
        seat = seat_of(conn, user)
        if seat is None:
            conn.execute("COMMIT")
            return jsonify(ok=False, error="not_seated"), 403
        names = [st["name"] or "플레이어 %d" % (i + 1) for i, st in enumerate(seats(conn))]
        state, _ = load_state(conn)
        easy = bool(state.get("easy")) if state else True
        seq = new_match(conn, names, easy)
        start_seq = add_event(conn, {"kind": "start", "player": 0, "round": 1})
        conn.execute("COMMIT")
        return jsonify(room_answer(conn, user, start_seq))
    finally:
        conn.close()


@app.post("/api/room/cast")
def api_cast():
    body = request.get_json(silent=True) or {}
    try:
        n = int(body.get("n"))
    except (TypeError, ValueError):
        return jsonify(ok=False, error="bad_spell"), 400
    user = user_id()
    conn = db()
    try:
        conn.execute("BEGIN IMMEDIATE")
        seat = seat_of(conn, user)
        state, seq = load_state(conn)
        if seat is None or state is None:
            conn.execute("COMMIT")
            return jsonify(ok=False, error="not_seated"), 403
        if len([s for s in seats(conn) if s["user"]]) < 2:
            conn.execute("COMMIT")
            return jsonify(ok=False, error="waiting"), 409
        if state["phase"] != "cast":
            conn.execute("COMMIT")
            return jsonify(ok=False, error="not_cast_phase"), 409
        if int(state["turn"]) != seat:
            conn.execute("COMMIT")
            return jsonify(ok=False, error="not_your_turn"), 409
        ev = cast(state, n)
        save_state(conn, state, seq)
        ev_seq = add_event(conn, ev)
        conn.execute("COMMIT")
        ans = room_answer(conn, user, ev_seq)
        ans["event"] = public_event(dict(ev, seq=ev_seq), seat)
        ans["seq"] = ev_seq
        return jsonify(ans)
    finally:
        conn.close()


@app.post("/api/room/end_turn")
def api_end_turn():
    user = user_id()
    conn = db()
    try:
        conn.execute("BEGIN IMMEDIATE")
        seat = seat_of(conn, user)
        state, seq = load_state(conn)
        if seat is None or state is None:
            conn.execute("COMMIT")
            return jsonify(ok=False, error="not_seated"), 403
        if state["phase"] != "cast" or int(state["turn"]) != seat:
            conn.execute("COMMIT")
            return jsonify(ok=False, error="not_your_turn"), 409
        ev = stop_turn(state)
        save_state(conn, state, seq)
        ev_seq = add_event(conn, ev)
        conn.execute("COMMIT")
        ans = room_answer(conn, user, ev_seq)
        ans["event"] = public_event(dict(ev, seq=ev_seq), seat)
        ans["seq"] = ev_seq
        return jsonify(ans)
    finally:
        conn.close()


@app.post("/api/room/next_round")
def api_next_round():
    user = user_id()
    conn = db()
    try:
        conn.execute("BEGIN IMMEDIATE")
        seat = seat_of(conn, user)
        state, seq = load_state(conn)
        if seat is None or state is None:
            conn.execute("COMMIT")
            return jsonify(ok=False, error="not_seated"), 403
        if state["phase"] not in ("roundEnd", "gameEnd"):
            conn.execute("COMMIT")
            return jsonify(ok=False, error="not_round_end"), 409
        res = None
        if state["phase"] == "roundEnd":
            res = next_round(state)
        save_state(conn, state, seq)
        ev = {"kind": "next", "player": seat, "result": res}
        ev_seq = add_event(conn, ev)
        conn.execute("COMMIT")
        ans = room_answer(conn, user, ev_seq)
        ans["event"] = public_event(dict(ev, seq=ev_seq), seat)
        ans["seq"] = ev_seq
        return jsonify(ans)
    finally:
        conn.close()


@app.post("/api/room/reset")
def api_reset():
    """두 자리를 비우고 방을 지운다(다시 초대해 새로 시작할 때)."""
    user = user_id()
    conn = db()
    try:
        conn.execute("BEGIN IMMEDIATE")
        seat = seat_of(conn, user)
        if seat is None:
            conn.execute("COMMIT")
            return jsonify(ok=False, error="not_seated"), 403
        conn.execute("DELETE FROM seat")
        conn.execute("DELETE FROM room")
        conn.execute("DELETE FROM event")
        conn.execute("COMMIT")
        return jsonify(ok=True)
    finally:
        conn.close()


@app.get("/")
def index():
    here = os.path.dirname(os.path.abspath(__file__))
    page = os.path.join(here, "index.html")
    if os.path.exists(page):
        return send_file(page)
    return jsonify(ok=True, game="abraca-what", supports_remote=True)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", "5057")), debug=False)
