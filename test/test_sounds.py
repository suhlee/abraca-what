#!/usr/bin/env python3
"""효과음 파일과 빌드 결과 검사.

- sounds/*.mp3 19개가 실제로 재생 가능한 mp3인지 (ffprobe: 코덱·길이·채널·음량)
- 주문 소리가 vfx.js 의 연출 시각(cue)과 실제로 맞물리는지 — mp3 를 다시 풀어
  각 장면에 소리(과도·음량 상승)가 있는지 잰다
- index.html 이 캔버스 연출과 소리 파일, 동작별 소리를 제대로 품고 있는지
"""
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

SPELLS = [f"spell{i}" for i in range(1, 9)]
ACTIONS = ["fail", "damage", "heal", "win", "lose", "victory", "turn", "stone", "dice", "click", "start"]
NAMES = SPELLS + ACTIONS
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


def onsets(x, n=1024, hop=128):
    """스펙트럼 과도(onset) — 소리가 '터지는' 순간들."""
    import numpy as np
    win = np.hanning(n)
    pad = np.concatenate([x, np.zeros(n)])
    times, flux = [], []
    prev = None
    for i in range(0, max(1, len(x) - hop), hop):
        mag = np.abs(np.fft.rfft(pad[i:i + n] * win))
        if prev is not None:
            d = mag - prev
            flux.append(float(np.sum(d[d > 0])))
            times.append((i + n / 2) / 44100.0)
        prev = mag
    return np.array(times), np.array(flux)


def check_sync(name, x):
    """vfx.js 의 연출 시각에 실제로 소리가 나는지 — SYNC 표와 대조."""
    import make_sounds
    meta = make_sounds.SYNC.get(name)
    if not meta:
        fails.append(f"{name}: SYNC 표에 없다")
        return None
    t, f = onsets(x)
    gmax = float(f.max()) or 1.0
    beat_rows = []
    for label, ms in meta["beats"]:
        w = (t >= ms / 1000.0 - 0.07) & (t <= ms / 1000.0 + 0.07)
        v = float(f[w].max()) / gmax if w.any() else 0.0
        beat_rows.append({"at": ms, "label": label, "onset": round(v, 2)})
        if v < 0.18:
            fails.append(f"{name}: {label} {ms}ms 에 소리가 약함 (과도 {v:.2f})")
    # 화면이 가장 크게 터지는 순간에 가장 센 소리
    if meta.get("impact") is not None:
        ms = meta["impact"]
        w = (t >= ms / 1000.0 - 0.09) & (t <= ms / 1000.0 + 0.09)
        v = float(f[w].max()) / gmax if w.any() else 0.0
        if v < 0.80:
            fails.append(f"{name}: 타격 {ms}ms 과도 {v:.2f} — 연출의 정점과 어긋남")
    # 길이는 연출(2.4초)과 같은 자리에서 끝나야 한다
    dur = len(x) / 44100.0
    if abs(dur - meta["ms"] / 1000.0) > 0.35:
        fails.append(f"{name}: 길이 {dur:.2f}s — 연출 {meta['ms']}ms 와 차이")
    return beat_rows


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
    if peak_db > -5.0:
        fails.append(f"bgm: 피크 {peak_db:.1f}dB — 헤드룸 부족 (효과음과 겹치면 찢어진다)")
    if not (-28 <= rms_db <= -12):
        fails.append(f"bgm: 음량 {rms_db:.1f}dB")
    # 음량이 마디마다 들쭉날쭉하지 않은지 (0.5초 단위 표준편차)
    step = 22050
    levels = [20 * math.log10(float(np.sqrt(np.mean(x[i:i + step] ** 2))) + 1e-9)
              for i in range(0, len(x) - step, step)]
    spread = float(np.std(levels))
    if spread > 3.5:
        fails.append(f"bgm: 음량 기복이 큼 (표준편차 {spread:.1f}dB)")

    # 마법 대결다운 '박동'이 있는가 — 마림바·피치카토·셰이커가 만드는 잔 리듬.
    # 과도(onset) 세기의 자기상관이 이 곡의 16분음표·8분음표 자리에서 올라서면 리듬이 산다.
    # 자리는 make_bgm.BPM 을 따라가므로, 템포를 바꾸면 재는 자리도 같이 옮겨 간다.
    import make_bgm
    t, f = onsets(x, 1024, 128)
    env = np.array([f[i:i + 8].mean() for i in range(0, len(f) - 8, 8)])
    env = env - env.mean()
    ac = np.correlate(env, env, "full")[len(env) - 1:]
    ac = ac / (ac[0] + 1e-12)
    sr_eff = 44100.0 / (128 * 8)
    sixteenth = 60.0 / make_bgm.BPM / 4.0
    eighth = sixteenth * 2.0
    pulse16 = float(ac[int(round(sixteenth * sr_eff))])
    pulse8 = float(ac[int(round(eighth * sr_eff))])
    if max(pulse16, pulse8) < 0.15:
        fails.append(f"bgm: 박동이 모자람 (16분 {pulse16:.2f} / 8분 {pulse8:.2f})")
    # 음색: 밝은 뜯는 소리와 종이 살아 있어야 한다 (폰 스피커가 내는 400~4kHz)
    spec = np.abs(np.fft.rfft(x * np.hanning(len(x)))) ** 2
    freqs = np.fft.rfftfreq(len(x), 1.0 / 44100.0)
    total = float(spec.sum()) + 1e-12
    band = (freqs >= 400) & (freqs <= 4000)
    band_share = 100.0 * float(spec[band].sum()) / total
    centroid = float((spec * freqs).sum() / total)
    if band_share < 25.0:
        fails.append(f"bgm: 밝은 악기가 빈약함 (400~4kHz {band_share:.0f}%)")
    if not (300 <= centroid <= 4000):
        fails.append(f"bgm: 음색 중심 {centroid:.0f}Hz")
    return {"name": BGM, "sec": round(dur, 2), "kb": round(p.stat().st_size / 1024, 1),
            "codec": st.get("codec_name"), "ch": st.get("channels"),
            "peak_db": round(peak_db, 1), "rms_db": round(rms_db, 1),
            "seam": round(seam, 5), "level_spread_db": round(spread, 2),
            "pulse16": round(pulse16, 2), "pulse8": round(pulse8, 2),
            "band_400_4k_pct": round(band_share, 1), "centroid_hz": round(centroid)}


def main():
    rows = []
    sync_rows = {}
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
        if peak is None or peak > -3.0:
            fails.append(f"{n}: 피크 {peak} dB — 헤드룸 부족 (폰에서 배경음과 겹치면 찢어진다)")
        br = int(st.get("bit_rate") or 0)
        if br and br < 170000:
            fails.append(f"{n}: mp3 비트레이트 {br} — 192k 로 인코딩해야 함")
        if mean is None or mean < -34:
            fails.append(f"{n}: 너무 조용함 mean {mean} dB")
        # 주문 연출은 2.4초라 소리도 그 길이를 채워야 한다
        if n in SPELLS and not (1.9 <= dur <= 2.9):
            fails.append(f"{n}: 주문 소리 길이 {dur:.2f}s (1.9~2.9초, 연출 2.4초)")
        beats = check_sync(n, decode(p))
        if beats:
            sync_rows[n] = beats

    # 3·6·8번 주문은 '지지지직' 하는 잡음이 없어야 한다 (사용자 피드백으로 다시 지은 소리).
    #  잡음은 폰 스피커에서 치찰음으로 들린다. 재는 것: 5kHz 위 에너지 비율과 2.5~10kHz
    #  대역의 스펙트럼 평탄도(잡음은 1 에 가깝고, 배음은 뾰족해 0 에 가깝다).
    def hiss(x):
        import numpy as np
        n, hop = 2048, 1024
        win = np.hanning(n)
        flat, energy = [], []
        hi, total = 0.0, 0.0
        freqs = np.fft.rfftfreq(n, 1.0 / 44100.0)
        for i in range(0, max(1, len(x) - n), hop):
            seg = x[i:i + n] * win
            spec = np.abs(np.fft.rfft(seg)) ** 2 + 1e-20
            band = spec[(freqs >= 2500) & (freqs <= 10000)]
            flat.append(float(np.exp(np.mean(np.log(band))) / np.mean(band)))
            energy.append(float(np.mean(seg ** 2)) + 1e-20)
            hi += float(spec[freqs >= 6000].sum())
            total += float(spec.sum())
        flat = np.array(flat)
        loud = 10 * np.log10(np.array(energy))
        keep = loud > loud.max() - 35.0     # 들리는 부분만 본다 (조용한 꼬리는 재지 않음)
        return float(flat[keep].mean()), 100.0 * hi / (total + 1e-20)

    for n in ("spell3", "spell6", "spell8"):
        p = ROOT / "sounds" / (n + ".mp3")
        if not p.exists():
            continue
        flat_mean, hiss_pct = hiss(decode(p))
        if flat_mean > 0.15:
            fails.append(f"{n}: 잡음 성분이 남음 (2.5~10kHz 평탄도 {flat_mean:.2f})")
        if hiss_pct > 0.6:
            fails.append(f"{n}: 고역 잡음이 많음 (6kHz 위 {hiss_pct:.2f}%)")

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
    for n in NAMES:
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

    # ── 사용자 동작마다 소리가 붙어 있는가
    wiring = {
        "피격(생명 잃음)": "sfxAt('damage'",
        "회복(생명 얻음)": "sfxAt('heal'",
        "턴 넘기기": "sfx('turn')",
        "돌 선택": "sfx(sel ? 'stone' : 'click')",
        "승리": "sfx('win')",
        "패배": "sfx('lose')",
        "주문 소리에 배경음 낮추기": "duckBgm(SPELL_MS[n]",
    }
    for label, want in wiring.items():
        if want not in ui:
            fails.append(f"ui.js 에 {label} 소리({want}) 없음")
    # 연출 시각표가 vfx.js 의 cue 와 맞는가 (1·5·6·7번 타격, 3·8번 회복)
    for want in ("SPELL_HIT_MS = { 1: 1130, 2: 2050, 5: 980, 6: 1120, 7: 1180 }",
                 "SPELL_HEAL_MS = { 3: 1200, 8: 1400 }"):
        if want not in ui:
            fails.append(f"ui.js 연출 시각표({want}) 가 다름")

    bgm = check_bgm()
    sounds = rows + ([bgm] if bgm else [])

    print(json.dumps({"ok": not fails, "failCount": len(fails), "fails": fails,
                      "sounds": sounds, "sync": sync_rows},
                     ensure_ascii=False, indent=2))
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
