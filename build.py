#!/usr/bin/env python3
"""src/ 의 조각들을 하나의 자족적인 index.html 로 묶는다.

index.html 은 바깥 네트워크를 하나도 쓰지 않는다: CSS·JS 가 모두 안에 들어간다.
"""
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent
SRC = ROOT / "src"

template = (SRC / "index.template.html").read_text(encoding="utf-8")
css = (SRC / "styles.css").read_text(encoding="utf-8")
engine = (SRC / "game-engine.js").read_text(encoding="utf-8")
ui = (SRC / "ui.js").read_text(encoding="utf-8")

out = template.replace("/*STYLES*/", css.strip())
out = out.replace("/*ENGINE*/", engine.strip())
out = out.replace("/*UI*/", ui.strip())

assert "/*STYLES*/" not in out and "/*ENGINE*/" not in out and "/*UI*/" not in out
assert "http://" not in out and "https://" not in out, "외부 주소가 들어갔다"

(ROOT / "index.html").write_text(out, encoding="utf-8")
print("built index.html:", len(out), "bytes")
