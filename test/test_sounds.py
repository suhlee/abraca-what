#!/usr/bin/env python3
"""효과음 파일과 빌드 결과 검사.

- sounds/*.mp3 11개가 실제로 재생 가능한 mp3인지 (ffprobe: 코덱·길이·채널·음량)
- index.html 이 캔버스 연출과 소리 파일을 제대로 품고 있는지
"""
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SPELLS = [f"spell{i}" for i in range(1, 9)]
NAMES = SPELLS + ["fail", "dice", "victory", "click", "start"]
BGM = "bgm"
# 주문 → 소리 (게임 규칙과 맞물린 표) — 주문마다 저마다 다른 파일
SPELL_SOUND = {i: f"spell{i}" for i in range(1, 9)}

fails = []


def ffprobe(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries",
         "stream=codec_name,sample_rate,channels,duration:format=duration,size",
         "-of", "json", str(path)],
        check=True, capture_output=True, text=True,
    ).stdout
    return json.loads(out)


def volumes(path):
    out = subprocess.run(
        ["ffmpeg", "-hide_banner", "-i", str(path), "-af", "volumedetect", "-f", "null", "-"],
        capture_output=True, text=True,
    ).stderr
    peak = re.search(r"max_volume:\s*(-?[\d.]+) dB", out)
    mean = re.search(r"mean_volume:\s*(-?[\d.]+) dB", out)
    return (float(peak.group(1)) if peak else None, float(mean.group(1)) if mean else None)


def decode(path):
    import numpy as np
    raw = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(path),
         "-f", "s16le", "-ac", "1", "-ar", "44100", "pipe:1"],
        check=True, capture_output=True,
    ).stdout
    return np.frombuffer(raw, dtype="<i2").astype(float) / 32768.0


def check_bgm():
    import math
    import numpy as np
    p = ROOT / "sounds" / (BGM + ".mp3")
    if not p.exists():
        fails.append("없음: sounds/bgm.mp3")
        return None
    info = ffprobe(p)
    st = (info.get("streams") or [{}])[0]
    dur = float(st.get("duration") or 0)
    x = decode(p)
    if st.get("codec_name") != "mp3":
        fails.append(f"bgm: mp3가 아님 ({st.get('codec_name')})")
    if st.get("channels") != 1:
        fails.append(f"bgm: 채널 {st.get('channels')}")
    if not (16.0 <= dur <= 24.0):
        fails.append(f"bgm: 길이 {dur:.2f}s (16~24초여야 함)")
    # 이어 붙일 때 티가 나지 않아야 한다: 끝-처음 샘플 차가 보통 샘플 간 차이보다 작아야
    seam = float(abs(x[0] - x[-1]))
    jump = float(np.max(np.abs(np.diff(x))))
    if seam > jump * 0.25:
        fails.append(f"bgm: 이음매가 튄다 ({seam:.4f} vs 보통 {jump:.3f})")
    head = 20 * math.log10(float(np.sqrt(np.mean(x[:4410] ** 2))) + 1e-9)
    tail = 20 * math.log10(float(np.sqrt(np.mean(x[-4410:] ** 2))) + 1e-9)
    if abs(head - tail) > 8:
        fails.append(f"bgm: 앞뒤 음량 차 {head - tail:.1f}dB")
    peak_db = 20 * math.log10(float(np.max(np.abs(x))) + 1e-9)
    rms_db = 20 * math.log10(float(np.sqrt(np.mean(x ** 2))) + 1e-9)
    if peak_db > -0.5:
        fails.append(f"bgm: 클리핑 peak {peak_db:.1f}dB")
    if not (-28 <= rms_db <= -12):
        fails.append(f"bgm: 음량 {rms_db:.1f}dB")
    # 음량이 마디마다 들쭉날쭉하지 않은지 (0.5초 단위 표준편차)
    step = 22050
    levels = [20 * math.log10(float(np.sqrt(np.mean(x[i:i + step] ** 2))) + 1e-9)
              for i in range(0, len(x) - step, step)]
    spread = float(np.std(levels))
    if spread > 3.5:
        fails.append(f"bgm: 음량 기복이 큼 (표준편차 {spread:.1f}dB)")
    return {"name": BGM, "sec": round(dur, 2), "kb": round(p.stat().st_size / 1024, 1),
            "codec": st.get("codec_name"), "ch": st.get("channels"),
            "peak_db": round(peak_db, 1), "rms_db": round(rms_db, 1),
            "seam": round(seam, 5), "level_spread_db": round(spread, 2)}


def main():
    rows = []
    for n in NAMES:
        p = ROOT / "sounds" / (n + ".mp3")
        if not p.exists():
            fails.append(f"없음: sounds/{n}.mp3")
            continue
        info = ffprobe(p)
        st = (info.get("streams") or [{}])[0]
        dur = float(st.get("duration") or info.get("format", {}).get("duration") or 0)
        size = p.stat().st_size
        peak, mean = volumes(p)
        rows.append({"name": n, "sec": round(dur, 2), "kb": round(size / 1024, 1),
                     "codec": st.get("codec_name"), "sr": st.get("sample_rate"),
                     "ch": st.get("channels"), "peak_db": peak, "mean_db": mean})
        if st.get("codec_name") != "mp3":
            fails.append(f"{n}: mp3가 아님 ({st.get('codec_name')})")
        if str(st.get("sample_rate")) != "44100":
            fails.append(f"{n}: 샘플레이트 {st.get('sample_rate')}")
        if st.get("channels") != 1:
            fails.append(f"{n}: 채널 {st.get('channels')}")
        if not (0.05 <= dur <= 3.0):
            fails.append(f"{n}: 길이 {dur:.2f}s")
        if size < 900:
            fails.append(f"{n}: 파일이 너무 작음 {size}B")
        if peak is None or peak > -0.2:
            fails.append(f"{n}: 클리핑 위험 peak {peak} dB")
        if mean is None or mean < -34:
            fails.append(f"{n}: 너무 조용함 mean {mean} dB")
        # 주문 연출은 1.2~1.4초라 소리도 그만큼 길고 묵직해야 한다
        if n in SPELLS and dur < 1.2:
            fails.append(f"{n}: 주문 소리가 짧음 {dur:.2f}s (1.2초 이상)")

    # 주문 8개의 소리가 서로 다른 파일인가 (해시까지 다름)
    import hashlib
    digests = {}
    for n in SPELLS:
        p = ROOT / "sounds" / (n + ".mp3")
        if not p.exists():
            continue
        d = hashlib.md5(p.read_bytes()).hexdigest()
        if d in digests:
            fails.append(f"{n}: {digests[d]} 와 같은 소리 (md5 {d[:8]})")
        digests[d] = n

    # ── 빌드 결과
    idx_p = ROOT / "index.html"
    idx = idx_p.read_text(encoding="utf-8") if idx_p.exists() else ""
    if not idx:
        fails.append("index.html 없음 (python3 build.py)")
    else:
        for tag in ('<canvas id="vfx"', 'id="vfx"', "AbracaVfx", "AudioContext"):
            if tag not in idx:
                fails.append(f"index.html 에 {tag} 없음")
        for n in NAMES:
            if f"sounds/{n}.mp3" not in idx:
                fails.append(f"index.html 이 sounds/{n}.mp3 를 안 씀")
        # 연출 캔버스는 화면 전체(100vw × 100dvh)를 덮고 게임 화면 위에 있어야 한다
        vfx_css = idx[idx.find("#vfx {"): idx.find("#vfx {") + 240]
        for want in ("100vw", "100dvh", "z-index: 90"):
            if want not in vfx_css:
                fails.append(f"#vfx 가 화면 전체를 덮지 않음 ({want} 없음)")
        # 3D 탁자: 원근감과 기울인 판, 입체 돌
        for want in ("perspective: 950px", "rotateX(26deg)", "stone3d", ".tabletop", "backface-visibility"):
            if want not in idx:
                fails.append(f"index.html 에 3D 탁자 요소({want}) 없음")
        if "sounds/bgm.mp3" not in idx:
            fails.append("index.html 이 sounds/bgm.mp3 를 안 씀")
        if ".loop = true" not in idx and ".loop=true" not in idx:
            fails.append("index.html 에 배경 음악 반복(loop) 설정이 없음")
        for n in sorted(set(SPELL_SOUND.values())):
            if f"{n}: '" not in idx and f'"{n}": ' not in idx:
                pass  # 매핑은 ui.js 안에 있고 아래에서 따로 본다
        # 바깥에서 무엇도 불러오지 않아야 한다. (three.js 안의 XML 네임스페이스
        #  문자열 "http://www.w3.org/1999/xhtml" 은 주소가 아니라 상수라서 제외)
        for pat in (r'src\s*=\s*["\']https?:', r'href\s*=\s*["\']https?:', r'url\(\s*["\']?https?:',
                    r'@import\s+url\('):
            if re.search(pat, idx, re.I):
                fails.append(f"index.html 에 바깥 주소가 들어감 ({pat})")
        if idx.count("<script") < 4:
            fails.append("index.html 스크립트 조각이 모자람")

    ui = (ROOT / "src" / "ui.js").read_text(encoding="utf-8")
    vfx = (ROOT / "src" / "vfx.js").read_text(encoding="utf-8")
    for n in sorted(set(SPELL_SOUND.values())):
        if f"{n}: 'sounds/" not in ui:
            fails.append(f"ui.js 에 sounds/{n}.mp3 등록 없음")
    for n, key in SPELL_SOUND.items():
        if f"{n}: '{key}'" not in ui:
            fails.append(f"ui.js 주문 {n} → {key} 매핑 없음")
    for spell in ("dragon", "fireball", "shadow", "heal", "owl", "bolt", "blizzard", "potion", "fail", "victory"):
        if f"function {spell}" not in vfx:
            fails.append(f"vfx.js 에 {spell} 연출 없음")
    if "prefers-reduced-motion" not in vfx:
        fails.append("vfx.js 에 동작 줄이기 존중 없음")
    for want in ('BGM_FILE', 'data-act="bgm"', 'syncBgm', 'abq.bgm'):
        if want not in ui:
            fails.append(f"ui.js 에 배경 음악 부분({want}) 없음")

    bgm = check_bgm()
    sounds = rows + ([bgm] if bgm else [])

    print(json.dumps({"ok": not fails, "failCount": len(fails), "fails": fails, "sounds": sounds},
                     ensure_ascii=False, indent=2))
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
