#!/usr/bin/env python3
"""src/ 의 조각들을 하나의 자족적인 index.html 로 묶는다.

index.html 은 바깥 네트워크를 하나도 쓰지 않는다: CSS·JS 가 모두 안에 들어간다.
효과음은 sounds/*.mp3 파일을 <audio>로 재생하므로 index.html 옆에 함께 둔다.
"""
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent
SRC = ROOT / "src"

template = (SRC / "index.template.html").read_text(encoding="utf-8")
css = (SRC / "styles.css").read_text(encoding="utf-8")
engine = (SRC / "game-engine.js").read_text(encoding="utf-8")
vfx = (SRC / "vfx.js").read_text(encoding="utf-8")
ui = (SRC / "ui.js").read_text(encoding="utf-8")

out = template.replace("/*STYLES*/", css.strip())
out = out.replace("/*ENGINE*/", engine.strip())
out = out.replace("/*VFX*/", vfx.strip())
out = out.replace("/*UI*/", ui.strip())

for token in ("/*STYLES*/", "/*ENGINE*/", "/*VFX*/", "/*UI*/"):
    assert token not in out, f"{token} 자리가 남았다"
assert "http://" not in out and "https://" not in out, "외부 주소가 들어갔다"

(ROOT / "index.html").write_text(out, encoding="utf-8")

missing = [n for n in ("spell1", "spell2", "spell3", "spell4", "spell5", "spell6", "spell7", "spell8",
                       "fail", "dice", "victory", "click", "start", "bgm")
           if not (ROOT / "sounds" / (n + ".mp3")).exists()]
if missing:
    print("! 효과음이 없다:", ", ".join(missing), "— python3 tools/make_sounds.py")
print("built index.html:", len(out), "bytes")
