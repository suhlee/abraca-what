#!/usr/bin/env python3
"""원격 대전을 브라우저에서 시험하기 위한 **시험용** 중계 서버.

미니앱으로 올라가면 Pickle 앱이 페이지를 열어 주고 `X-User` / `X-User-Role`
머리말을 붙여 준다. 여기서는 그 역할을 대신한다: 브라우저마다 쿠키(`u`)로
사람을 구분하고, app.py 를 그 사람의 머리말로 불러 준다. 미니앱에는 올라가지
않는다(테스트 전용).

    python3 test/remote_harness.py            # http://127.0.0.1:5099/?as=alice
"""
import os
import pathlib
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

os.environ.setdefault("DATA_DIR", os.environ.get("ABRACA_DATA") or tempfile.mkdtemp(prefix="abraca-harness-"))

import app as A  # noqa: E402
from flask import Flask, Response, abort, make_response, redirect, request, send_file  # noqa: E402

harness = Flask(__name__)
PAGE = ROOT / "index.html"


@harness.get("/")
def index():
    as_user = request.args.get("as")
    if as_user:
        resp = make_response(redirect("/"))
        resp.set_cookie("u", as_user, path="/", max_age=3600)
        return resp
    if not PAGE.exists():
        return Response("index.html 이 없어요. python3 build.py", status=500, mimetype="text/plain")
    return Response(PAGE.read_text(encoding="utf-8"), mimetype="text/html")


@harness.get("/sounds/<name>")
def sound(name):
    p = ROOT / "sounds" / name
    if not p.exists() or "/" in name or ".." in name:
        abort(404)
    return send_file(str(p), mimetype="audio/mpeg")


@harness.route("/api/<path:rest>", methods=["GET", "POST", "PUT", "DELETE"])
def api(rest):
    user = request.cookies.get("u") or request.args.get("u") or ""
    role = "owner"
    headers = {"X-User": user, "X-User-Role": role}
    client = A.app.test_client()
    body = request.get_data() or None
    resp = client.open("/api/" + rest, method=request.method, headers=headers,
                       data=body, content_type="application/json",
                       query_string=request.query_string.decode("utf-8"))
    out = Response(resp.get_data(), status=resp.status_code, mimetype="application/json")
    return out


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5099"))
    print("harness on http://127.0.0.1:%d  (DATA_DIR=%s)" % (port, os.environ.get("DATA_DIR")))
    harness.run(host="127.0.0.1", port=port, debug=False, use_reloader=False)
