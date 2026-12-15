#!/usr/bin/env python3
"""아브라카왓 배경 음악 — '마법사 대결(Wizard Duel)' 8마디 루프.

하프시코드의 빠른 아르페지오, 첼레스타의 신비로운 선율, 피치카토 현악의
걸음걸이, 은은한 팀파니가 만드는 몽환적이면서 긴장감 있는 루프다. 마법
효과음(2.4초)이 겹쳐도 음악이 소리를 덮지 않도록 음량을 낮게 잡고, 끝과
처음을 이어 붙였을 때 티가 나지 않도록 모든 소리를 '둥근 자리(wrap)'에
놓고 리버브도 원형 합성곱으로 감는다.

    python3 tools/make_bgm.py
"""
import math
import pathlib
import shutil
import subprocess
import sys
import wave

import numpy as np

SR = 44100
ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "sounds"
RNG = np.random.default_rng(20251215)

BPM = 96.0
BEAT = 60.0 / BPM            # 0.625s
BAR = BEAT * 4               # 2.5s
BARS = 8
LOOP = BAR * BARS            # 20.0s
N = int(round(LOOP * SR))
SIX = BEAT / 4               # 16분음표
TWO_PI = 2.0 * math.pi

# 마법 대결의 화성 — Am 에서 시작해 E7(속화음)로 끝나 처음 Am 으로 되돌아온다.
# 마디마다 G#(이끔음)과 반음 상행선이 긴장을 만든다.
CHORDS = [
    ("Am",   [220.00, 261.63, 329.63, 440.00], 110.00),   # A3 C4 E4 A4 / A2
    ("Am/G", [196.00, 261.63, 329.63, 440.00], 98.00),    # G3 C4 E4 A4 / G2
    ("F",    [174.61, 261.63, 349.23, 440.00], 87.31),    # F3 C4 F4 A4 / F2
    ("E7",   [164.81, 207.65, 246.94, 329.63], 82.41),    # E3 G#3 B3 E4 / E2
    ("Dm",   [146.83, 220.00, 261.63, 349.23], 73.42),    # D3 A3 C4 F4 / D2
    ("Am",   [220.00, 261.63, 329.63, 440.00], 110.00),
    ("F",    [174.61, 220.00, 261.63, 349.23], 87.31),
    ("E7",   [164.81, 207.65, 246.93, 311.13], 82.41),    # 마지막은 Eb4 로 더 날카롭게
]

# 하프시코드 16분음표 아르페지오 (화음 위 인덱스, None 은 쉼)
PATTERNS = [
    [0, 2, 1, 3, 2, 1, 3, 2, 0, 2, 1, 3, 2, 3, 1, 2],
    [0, 2, 1, 3, 2, 3, 1, 2, 0, 2, 1, 3, 2, 1, 3, None],
    [0, 2, 1, 3, 2, 1, 3, 2, 0, 3, 1, 2, 3, 2, 1, None],
    [0, 2, 1, 3, 2, 3, 1, 2, 0, 2, 1, 3, 2, 3, 2, 1],
    [0, 2, 1, 3, 2, 1, 3, 2, 0, 2, 1, 3, 2, 3, 1, None],
    [0, 2, 1, 3, 2, 3, 1, 2, 0, 2, 3, 1, 2, 1, 3, 2],
    [0, 2, 1, 3, 2, 1, 3, 2, 0, 3, 1, 2, 3, 1, 2, None],
    [0, 2, 1, 3, 2, 3, 1, 2, 0, 2, 1, 3, 2, 1, 3, 2],   # 끝까지 이어져 루프로 넘어간다
]

# 첼레스타 선율 (16분음표 자리, 주파수) — 묻고 답하는 두 마디 짜리 마디들
MELODY = {
    1: [(0, 659.25), (6, 783.99)],
    3: [(0, 987.77), (4, 830.61), (10, 659.25)],
    5: [(0, 1174.66), (6, 1046.50)],
    7: [(0, 987.77), (4, 830.61), (8, 698.46), (12, 659.25)],
}

# 팀파니 — 마디 첫 박(낮게), 마지막 마디 끝에는 굴리는 소리로 다음 판을 연다
TIMP = {0: 110.0, 2: 87.31, 4: 73.42, 6: 87.31 }


# ---------------------------------------------------------------- 도구

def n_of(dur):
    return max(1, int(round(SR * dur)))


def place_wrap(dst, src, at):
    """at초 자리에 더한다. 끝을 넘어가면 처음으로 돌아가 붙는다(이음매 없음)."""
    total = len(dst)
    i = int(round(at * SR)) % total
    if len(src) >= total:
        src = src[:total]
    j = i + len(src)
    if j <= total:
        dst[i:j] += src
    else:
        k = total - i
        dst[i:] += src[:k]
        dst[: j - total] += src[k:]
    return dst


def fade_edges(x, ms_in, ms_out):
    n = len(x)
    a = min(n // 2, int(SR * ms_in / 1000))
    b = min(n // 2, int(SR * ms_out / 1000))
    if a > 1:
        x[:a] *= np.linspace(0.0, 1.0, a) ** 0.7
    if b > 1:
        x[-b:] *= np.linspace(1.0, 0.0, b) ** 0.7
    return x


def bell(freq, dur, amp=1.0, tau=0.55, partials=((1.0, 1.0), (2.0, 0.35), (3.01, 0.14))):
    n = n_of(dur)
    tt = np.arange(n) / SR
    out = np.zeros(n)
    for mult, gain in partials:
        out += gain * np.sin(TWO_PI * freq * mult * tt + RNG.uniform(0, 0.2)) * np.exp(-tt / (tau / mult ** 0.5))
    out *= np.clip(tt / 0.006, 0.0, 1.0)
    return amp * out


def soft_lowpass(x, fc=2600, order=2):
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1.0 / SR)
    spec *= 1.0 / np.sqrt(1.0 + (f / fc) ** (2 * order))
    return np.fft.irfft(spec, n=len(x))


def soft_highpass(x, fc=90.0, order=2):
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1.0 / SR)
    spec *= 1.0 / np.sqrt(1.0 + (fc / np.maximum(f, 1.0)) ** (2 * order))
    return np.fft.irfft(spec, n=len(x))


# ---------------------------------------------------------------- 악기

def harpsichord(freq, dur=0.55, amp=1.0, bright=0.72):
    """하프시코드 — 뜯는 순간의 딸깍과 빠르게 사라지는 밝은 배음."""
    n = n_of(dur)
    tt = np.arange(n) / SR
    out = np.zeros(n)
    for k in range(1, 10):
        out += (bright ** (k - 1)) / (k ** 0.6) * np.sin(TWO_PI * freq * k * tt + RNG.uniform(0, 0.5)) \
            * np.exp(-tt / (0.24 / (k ** 0.55)))
    out += 0.22 * np.sin(TWO_PI * freq * 1.0016 * tt) * np.exp(-tt / 0.30)   # 두 줄의 미세한 어긋남
    out *= np.clip(tt / 0.0016, 0.0, 1.0)
    tick = soft_highpass(RNG.standard_normal(n), 3000) * np.exp(-tt / 0.003)
    return amp * (0.78 * out + 0.28 * tick)


def celesta(freq, dur=1.4, amp=1.0):
    """첼레스타 — 맑고 둥근 금속 건반."""
    return amp * bell(freq, dur, 1.0, tau=0.62,
                      partials=((1.0, 1.0), (2.0, 0.26), (3.01, 0.10), (4.2, 0.05)))


def pizz(freq, dur=0.50, amp=1.0):
    """피치카토 현악 — 손끝으로 튕긴 짧은 저음."""
    n = n_of(dur)
    tt = np.arange(n) / SR
    out = np.zeros(n)
    for k in range(1, 7):
        out += (0.60 ** (k - 1)) / k * np.sin(TWO_PI * freq * k * tt) * np.exp(-tt / (0.16 / (k ** 0.7)))
    skin = soft_lowpass(RNG.standard_normal(n), 1400) * np.exp(-tt / 0.02) * 0.22
    return amp * (0.9 * out * np.clip(tt / 0.002, 0.0, 1.0) + skin)


def timp(freq, dur=1.0, amp=1.0):
    """팀파니 — 가죽을 두드린 낮은 북."""
    n = n_of(dur)
    tt = np.arange(n) / SR
    f = freq * (1.0 + 0.55 * np.exp(-tt / 0.05))
    body = np.sin(np.cumsum(TWO_PI * f / SR)) * np.exp(-tt / 0.22)
    skin = soft_lowpass(RNG.standard_normal(n), 420) * np.exp(-tt / 0.045) * 0.55
    return amp * (body + skin)


def mystic_bell(freq, dur=2.4, amp=1.0):
    """신비로운 종 — 오래 남는 비화성 배음."""
    return amp * bell(freq, dur, 1.0, tau=0.90,
                      partials=((1.0, 1.0), (2.01, 0.28), (2.99, 0.12), (4.17, 0.06)))


def pad_note(freq, dur, amp=1.0, attack=0.7, release=0.9):
    n = n_of(dur)
    tt = np.arange(n) / SR
    vib = 1.0 + 0.0022 * np.sin(TWO_PI * 4.4 * tt + RNG.uniform(0, 6))
    out = np.zeros(n)
    for det in (-0.0015, 0.0, 0.0018):
        f = freq * (1.0 + det) * vib
        out += np.sin(TWO_PI * np.cumsum(f) / SR)
        out += 0.18 * np.sin(TWO_PI * np.cumsum(f * 2) / SR)
    out /= 3.0
    env = np.ones(n)
    a = min(n // 2, int(attack * SR))
    r = min(n // 2, int(release * SR))
    if a > 1:
        env[:a] = np.linspace(0.0, 1.0, a) ** 1.6
    if r > 1:
        env[-r:] *= np.linspace(1.0, 0.0, r) ** 1.4
    env *= 0.86 + 0.14 * np.sin(TWO_PI * tt / max(dur, 0.1) + RNG.uniform(0, 6))
    return amp * out * env


# ---------------------------------------------------------------- 잔향 · 공기

def reverb_ir(seconds=1.3, tau=0.36, predelay=0.02):
    n = n_of(seconds)
    tt = np.arange(n) / SR
    ir = RNG.standard_normal(n) * np.exp(-tt / tau)
    ir = soft_lowpass(ir, 5200)
    fade_edges(ir, 1.0, 40.0)
    pre = int(predelay * SR)
    ir = np.concatenate([np.zeros(pre), ir])
    return ir / (np.sqrt(np.sum(ir ** 2)) + 1e-9)


def circ_reverb(x, wet=0.30, ir=None):
    """원형 합성곱 — 리버브 꼬리가 곡 끝에서 시작점으로 감긴다."""
    ir = ir if ir is not None else reverb_ir()
    n = len(x)
    nfft = 1 << (n + len(ir) - 1).bit_length()
    full = np.fft.irfft(np.fft.rfft(x, nfft) * np.fft.rfft(ir, nfft), nfft)
    out = full[:n].copy()
    tail = full[n:n + len(ir) - 1]
    out[:len(tail)] += tail
    return (1.0 - wet) * x + wet * out * 3.0


def airy_noise(level=0.010):
    """앞뒤를 교차 페이드해 이어 붙이는 공기 소리."""
    x = RNG.standard_normal(N)
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(N, 1.0 / SR)
    band = 1.0 / np.sqrt(1.0 + (3000.0 / np.maximum(f, 1)) ** 4) / np.sqrt(1.0 + (f / 9000.0) ** 4)
    x = np.fft.irfft(spec * band, n=N)
    x /= (np.max(np.abs(x)) + 1e-9)
    tt = np.arange(N) / SR
    x *= 0.55 + 0.45 * np.sin(TWO_PI * 4 * tt / LOOP) ** 2
    k = int(0.7 * SR)
    a, b = x[:k].copy(), x[-k:].copy()
    ramp = np.linspace(0, 1, k) * (math.pi / 2)
    x[:k] = a * np.sin(ramp) + b * np.cos(ramp)
    x[-k:] = 0.0
    return level * x


# ---------------------------------------------------------------- 음량 다듬기

def smooth_env(x, win=0.25):
    n = len(x)
    k = max(8, int(win * SR))
    w = np.ones(k) / k
    nfft = 1 << (n + k - 1).bit_length()
    energy = np.fft.irfft(np.fft.rfft(x * x, nfft) * np.fft.rfft(w, nfft), nfft)[:n]
    return np.sqrt(np.maximum(energy, 1e-12))


def soft_level(x, target_db=-21.0, strength=0.6, win=0.25):
    target = 10 ** (target_db / 20.0)
    env = smooth_env(x, win)
    env = smooth_env(env, 0.5)
    gain = (target / env) ** strength
    gain = np.clip(gain, 0.5, 1.9)
    return x * gain


def level_bars(x, strength=0.75):
    nb = BARS
    span = len(x) / nb
    rms = []
    for b in range(nb):
        i = int(b * span)
        j = int((b + 1) * span)
        rms.append(np.sqrt(np.mean(x[i:j] ** 2)) + 1e-9)
    rms = np.array(rms)
    target = np.exp(np.mean(np.log(rms)))
    gain_bar = (target / rms) ** strength
    gain_bar = np.clip(gain_bar, 0.72, 1.45)
    centers = (np.arange(nb) + 0.5) * span
    pos = np.arange(len(x))
    gain = np.interp(pos, centers, gain_bar, period=len(x))
    return x * gain


# ---------------------------------------------------------------- 곡

def make_bgm():
    out = np.zeros(N)
    tt = np.arange(N) / SR

    for b, (name, notes, bass) in enumerate(CHORDS):
        at = b * BAR

        # 1) 하프시코드 — 16분음표 아르페지오가 대결의 발걸음이 된다
        for step, idx in enumerate(PATTERNS[b]):
            if idx is None:
                continue
            # 하프시코드는 한 옥타브 위에서 — 폰 스피커가 잘 내는 440~1.3kHz 대역
            f = notes[idx] * (3.0 if step % 8 == 6 else 2.0)
            accent = 0.110 if step % 4 == 0 else (0.072 if step % 2 == 0 else 0.052)
            amp = accent * (0.86 + 0.28 * RNG.random())
            place_wrap(out, harpsichord(f, 0.42, amp=amp), at + step * SIX)

        # 2) 피치카토 — 낮은 걸음 (1 · 2.5 · 3 · 4.5 박)
        place_wrap(out, pizz(bass, 0.60, amp=0.075), at)
        place_wrap(out, pizz(bass * 1.5, 0.45, amp=0.042), at + BEAT * 1.5)
        place_wrap(out, pizz(bass, 0.45, amp=0.048), at + BEAT * 2)
        place_wrap(out, pizz(notes[0] / 2, 0.45, amp=0.036), at + BEAT * 3.5)

        # 3) 낮게 깔리는 패드 — 마디를 넘어 겹친다
        place_wrap(out, pad_note(notes[0], BAR * 1.15, amp=0.020, attack=0.55, release=0.75), at)
        place_wrap(out, pad_note(notes[0] * 2, BAR * 1.05, amp=0.010, attack=0.60, release=0.70), at)

        # 4) 팀파니 — 마디 첫 박에 낮게 울린다
        if b in TIMP:
            place_wrap(out, timp(TIMP[b], 1.10, amp=0.050), at + 0.01)

        # 5) 신비로운 종 — 두 마디에 한 번, 위에서 반짝인다
        if b % 2 == 1:
            f = (1318.5, 1760.0, 1568.0, 2093.0)[(b // 2) % 4]
            place_wrap(out, mystic_bell(f, 2.2, amp=0.020), at + BEAT * 1.25)

        # 6) 첼레스타 선율 — 묻고 답하는 마법사의 주문
        for step, f in MELODY.get(b, []):
            place_wrap(out, celesta(f, 1.30, amp=0.060), at + step * SIX)

    # 7) 마지막 마디 끝 — 팀파니 굴림이 루프 첫 박을 밀어 준다 (이음매를 잇는 힘)
    for i, step in enumerate(range(8, 16)):
        amp = 0.020 + 0.005 * i
        place_wrap(out, timp(82.41, 0.35, amp=amp), 7 * BAR + step * SIX)

    # 8) 낮은 숨 — 루프 안에서 정수로 도는 느린 출렁임
    drone = np.sin(TWO_PI * 55.0 * tt) + 0.5 * np.sin(TWO_PI * 110.0 * tt + 0.7)
    drone *= 0.013 * (0.65 + 0.35 * np.sin(TWO_PI * 4 * tt / LOOP + 1.2))
    out += drone

    # 9) 공기 소리
    out += airy_noise(0.012)

    # 10) 다듬기 — 폰 스피커에서 부드럽고, 효과음을 덮지 않을 만큼만
    out = soft_lowpass(out, 4200, 2)
    out = soft_highpass(out, 70.0)
    out = circ_reverb(out, wet=0.26)
    out = soft_lowpass(out, 4600, 1)
    out = level_bars(out)
    out = soft_level(out, target_db=-21.5, strength=0.6)
    peak = np.max(np.abs(out))
    out = out * (0.78 / (peak + 1e-9))
    out = np.tanh(out * 1.25) / 1.25
    return out


# ---------------------------------------------------------------- 저장

def write_and_encode():
    OUT.mkdir(parents=True, exist_ok=True)
    x = make_bgm()
    pcm = (np.clip(x, -1, 1) * 32767.0).astype("<i2").tobytes()
    wav = OUT / "_bgm.wav"
    with wave.open(str(wav), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm)
    mp3 = OUT / "bgm.mp3"
    subprocess.run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(wav),
        "-c:a", "libmp3lame", "-b:a", "112k", "-ar", str(SR), "-ac", "1",
        "-write_xing", "0", "-id3v2_version", "0", str(mp3),
    ], check=True)
    wav.unlink()
    return mp3


def report(mp3):
    raw = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(mp3),
                          "-f", "s16le", "-ac", "1", "-ar", str(SR), "pipe:1"],
                         check=True, capture_output=True).stdout
    x = np.frombuffer(raw, dtype="<i2").astype(float) / 32768.0
    dur = len(x) / SR
    rms_db = 20 * math.log10(np.sqrt(np.mean(x ** 2)) + 1e-12)
    peak_db = 20 * math.log10(np.max(np.abs(x)) + 1e-12)
    seam = abs(x[0] - x[-1])
    jump = np.max(np.abs(np.diff(x)))
    a = 20 * math.log10(np.sqrt(np.mean(x[:int(0.2 * SR)] ** 2)) + 1e-12)
    b = 20 * math.log10(np.sqrt(np.mean(x[-int(0.2 * SR):] ** 2)) + 1e-12)
    print(f"bgm.mp3  {dur:.2f}s  {mp3.stat().st_size / 1024:.0f}KB  "
          f"peak {peak_db:.1f}dB  rms {rms_db:.1f}dB  이음매 {seam:.4f} (최대 샘플간 차 {jump:.3f})  "
          f"앞 {a:.1f}dB / 뒤 {b:.1f}dB")
    return {"duration": round(dur, 2), "kb": round(mp3.stat().st_size / 1024, 1),
            "peak_db": round(peak_db, 1), "rms_db": round(rms_db, 1),
            "seam": round(seam, 5), "start_rms_db": round(a, 1), "end_rms_db": round(b, 1)}


def main():
    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg 가 필요합니다")
    mp3 = write_and_encode()
    report(mp3)


if __name__ == "__main__":
    main()
