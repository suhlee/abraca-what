#!/usr/bin/env python3
"""ui.js 화면 테스트 러너 (quickjs + DOM 대역)."""
import json
import pathlib
import sys

import quickjs

ROOT = pathlib.Path(__file__).resolve().parent.parent
ctx = quickjs.Context()
for name in ("test/stub-dom.js", "src/game-engine.js", "src/scene3d.js", "src/vfx.js", "src/ui.js", "test/tests-ui.js"):
    ctx.eval((ROOT / name).read_text(encoding="utf-8"))
    ctx.eval("var module = undefined;")
data = json.loads(ctx.eval("__RESULT"))
print(json.dumps(data, ensure_ascii=False, indent=2))
sys.exit(0 if data.get("ok") else 1)
