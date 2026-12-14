#!/usr/bin/env python3
"""아브라카왓 엔진 테스트 러너 (quickjs)."""
import json
import pathlib
import sys

import quickjs

ROOT = pathlib.Path(__file__).resolve().parent.parent
ctx = quickjs.Context()
ctx.eval((ROOT / "src" / "game-engine.js").read_text())
ctx.eval("var module = undefined;")
out = ctx.eval((ROOT / "test" / "tests.js").read_text())
data = json.loads(out)
print(json.dumps(data, ensure_ascii=False, indent=2))
sys.exit(0 if data.get("ok") else 1)
