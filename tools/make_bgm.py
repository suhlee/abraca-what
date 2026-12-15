#!/usr/bin/env python3
"""아브라카왓 배경 음악 — '신나는 마법 대결(Wizard Duel)' 12마디 루프.

C 장조의 밝은 126BPM. 마림바가 통통 튀는 주제를 연주하고, 피치카토·스타카토
현악이 8분음표 반짝이는 발걸음을 만들며, 글로켄슈필이 위에서 반짝인다. 킥·셰이커·
탐이 리듬을 굴리고, 낮은 현악이 통통 튀는 베이스를 받친다. 마지막 마디의 탐 필이
루프 첫 박을 밀어 주며 처음으로 되돌아간다.

마법 효과음(2.4초)이 겹쳐도 음악이 소리를 덮지 않도록 음량은 낮게 잡고, 끝과 처음을
이어 붙였을 때 티가 나지 않도록 모든 소리를 '둥근 자리(wrap)'에 놓고 리버브도 원형
합성곱으로 감는다.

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
RNG = np.random.default_rng(20251216)

BPM = 126.0
BEAT = 60.0 / BPM            # 0.476s
BAR = BEAT * 4               # 1.905s
BARS = 12
LOOP = BAR * BARS            # 22.86s
N = int(round(LOOP * SR))
SIX = BEAT / 4               # 16분음표
TWO_PI = 2.0 * math.pi


def hz(midi):
    return 440.0 * 2.0 ** ((midi - 69) / 12.0)


# ---------------------------------------------------------------- 화성
# 밝은 장조 진행. I–V–vi–IV 로 달리다가 마지막 두 마디에서 G7 → C 로 되돌아온다.
# (루트, 화음 세 성부(중간 음역), 베이스 음)
CHORDS = [
    ("C",  [60, 64, 67], 48),
    ("G",  [59, 62, 67], 43),
    ("Am", [60, 64, 69], 45),
    ("F",  [60, 65, 69], 41),
    ("C",  [60, 64, 67], 48),
    ("G",  [59, 62, 67], 43),
    ("F",  [60, 65, 69], 41),
    ("G",  [59, 62, 67], 43),
    ("Am", [60, 64, 69], 45),
    ("F",  [60, 65, 69], 41),
    ("G7", [59, 62, 65], 43),
    ("C",  [60, 64, 67], 48),
]

# 마림바 주제 — 마디마다 (16분음표 자리, 미디 음). 통통 튀는 8분음표 중심에
# 당김음(3·6·11·14)을 섞어 걸음걸이가 굴러가게 한다.
MELODY = [
    [(0, 72), (2, 76), (4, 79), (6, 84), (8, 83), (10, 79), (12, 81), (14, 79)],
    [(0, 74), (2, 79), (4, 83), (6, 86), (8, 86), (10, 83), (12, 79), (14, 74)],
    [(0, 72), (2, 76), (4, 81), (6, 84), (8, 88), (10, 84), (12, 81), (14, 76)],
    [(0, 72), (2, 77), (4, 81), (6, 84), (8, 81), (10, 84), (12, 86), (14, 84)],
    [(0, 72), (2, 76), (4, 79), (6, 84), (8, 83), (10, 79), (12, 81), (14, 79)],
    [(0, 74), (2, 79), (4, 83), (6, 86), (8, 86), (10, 83), (12, 79), (14, 74)],
    [(0, 77), (2, 81), (4, 84), (6, 81), (8, 84), (10, 81), (12, 79), (14, 77)],
    [(0, 79), (2, 83), (4, 86), (6, 91), (8, 90), (10, 86), (12, 83), (14, 79)],
    [(0, 81), (2, 84), (4, 88), (6, 86), (8, 84), (10, 81), (12, 84), (14, 88)],
    [(0, 84), (2, 81), (4, 77), (6, 81), (8, 84), (10, 86), (12, 84), (14, 81)],
    [(0, 79), (2, 83), (4, 86), (6, 83), (8, 84), (10, 86), (12, 88), (14, 86)],
    [(0, 91), (2, 88), (4, 84), (6, 86), (8, 84), (10, 81), (12, 79), (14, 76)],
]

# 글로켄슈필 반짝임 — 마디마다 조금씩 다른 세 자리 (16분음표 자리, 미디 음)
SPARKLE = [
    [(3, 91), (11, 96)],
    [(3, 95), (13, 98)],
    [(7, 96), (15, 93)],
    [(3, 93), (11, 96)],
    [(3, 91), (11, 96)],
    [(7, 98), (13, 95)],
    [(3, 96), (11, 93)],
    [(7, 95), (15, 98)],
    [(3, 96), (11, 93)],
    [(7, 93), (13, 96)],
    [(3, 95), (11, 98)],
    [(7, 96), (13, 91)],
]

# 피치카토 현악이 튕기는 반짝이는 발걸음 — (16분음표 자리, 화음 인덱스)
PIZZ_STEPS = [
    (2, 1), (3, 2), (6, 0), (7, 2), (10, 1), (11, 2), (14, 0), (15, 1),
]

# 스타카토 현악 — 세 박마다 짧게 밀어 주는 화음 (16분음표 자리)
STAB_STEPS = [(0, 0.9), (6, 0.6), (8, 0.75), (14, 0.6)]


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


def bell(freq, dur, amp=1.0, tau=0.55, partials=((1.0, 1.0), (2.0, 0.35), (3.01, 0.14)), cap=9000.0):
    n = n_of(dur)
    tt = np.arange(n) / SR
    out = np.zeros(n)
    for mult, gain in partials:
        if freq * mult > cap:
            continue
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

def marimba(freq, dur=0.55, amp=1.0):
    """마림바 — 나무를 딱 때린 통통 튀는 음 (4배음이 강하다)."""
    return amp * bell(freq, dur, 1.0, tau=0.22,
                      partials=((1.0, 1.0), (3.98, 0.32), (9.2, 0.06)), cap=7800.0)


def glock(freq, dur=0.85, amp=1.0):
    """글로켄슈필 — 쇠 막대를 때린 맑은 반짝임."""
    return amp * bell(freq, dur, 1.0, tau=0.30,
                      partials=((1.0, 1.0), (2.76, 0.26), (5.4, 0.07)), cap=8200.0)


def celesta(freq, dur=1.1, amp=1.0):
    """첼레스타 — 맑고 둥근 금속 건반."""
    return amp * bell(freq, dur, 1.0, tau=0.45,
                      partials=((1.0, 1.0), (2.0, 0.22), (3.0, 0.08), (4.2, 0.03)), cap=8200.0)


def pizz(freq, dur=0.42, amp=1.0):
    """피치카토 현악 — 손끝으로 튕긴 짧고 동그란 음."""
    n = n_of(dur)
    tt = np.arange(n) / SR
    out = np.zeros(n)
    for k in range(1, 7):
        if freq * k > 7000:
            break
        out += (0.55 ** (k - 1)) / k * np.sin(TWO_PI * freq * k * tt) * np.exp(-tt / (0.15 / (k ** 0.7)))
    return amp * out * np.clip(tt / 0.0025, 0.0, 1.0)


def staccato(freq, dur=0.20, amp=1.0):
    """스타카토 현악 — 짧게 그은 활. 부드러운 톱니파를 3kHz 로 눌러 따뜻하게."""
    n = n_of(dur)
    tt = np.arange(n) / SR
    out = np.zeros(n)
    for k in range(1, 12):
        if freq * k > 7000:
            break
        out += np.sin(TWO_PI * freq * k * tt + RNG.uniform(0, 0.4)) / (k ** 1.15)
    vib = 1.0 + 0.004 * np.sin(TWO_PI * 5.2 * tt)
    out = out * vib
    out *= np.clip(tt / 0.008, 0.0, 1.0) * np.exp(-tt / 0.11)
    fade_edges(out, 2.0, 30.0)
    return amp * soft_lowpass(out, 3200)


def bass_pluck(freq, dur=0.36, amp=1.0):
    """통통 튀는 낮은 현악 — 폰 스피커가 내는 대역에 2배음을 살짝 얹는다."""
    n = n_of(dur)
    tt = np.arange(n) / SR
    out = np.zeros(n)
    for k in range(1, 6):
        if freq * k > 3000:
            break
        out += np.sin(TWO_PI * freq * k * tt) / (k ** 1.3)
    out += 0.35 * np.sin(TWO_PI * freq * 2 * tt)
    out *= np.clip(tt / 0.004, 0.0, 1.0) * np.exp(-tt / 0.16)
    return amp * out


def kick(freq=112.0, dur=0.26, amp=1.0):
    """킥 — 짧게 떨어지는 둥근 북."""
    n = n_of(dur)
    tt = np.arange(n) / SR
    f = freq * (1.0 + 0.7 * np.exp(-tt / 0.030))
    body = np.sin(np.cumsum(TWO_PI * f / SR)) * np.exp(-tt / 0.085)
    knock = np.sin(TWO_PI * 430.0 * tt) * np.exp(-tt / 0.012) * 0.25
    return amp * (body + knock)


def tom(freq, dur=0.32, amp=1.0):
    """탐 — 마지막 마디의 필을 굴리는 북."""
    n = n_of(dur)
    tt = np.arange(n) / SR
    f = freq * (1.0 + 0.45 * np.exp(-tt / 0.035))
    body = np.sin(np.cumsum(TWO_PI * f / SR)) * np.exp(-tt / 0.11)
    return amp * (body + 0.18 * np.sin(TWO_PI * freq * 2.2 * tt) * np.exp(-tt / 0.05))


def shaker(dur=0.055, amp=1.0, high=0.35):
    """셰이커 — '칫' 하고 짧게 흔들리는 잡음. 4kHz 위를 걷어 내 거칠지 않게."""
    n = n_of(dur)
    tt = np.arange(n) / SR
    x = RNG.standard_normal(n)
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(n, 1.0 / SR)
    band = 1.0 / np.sqrt(1.0 + (2200.0 / np.maximum(f, 1.0)) ** 4) / np.sqrt(1.0 + (f / 4200.0) ** 3)
    x = np.fft.irfft(spec * band, n=n)
    x /= (np.max(np.abs(x)) + 1e-9)
    env = np.clip(tt / 0.005, 0.0, 1.0) * np.exp(-tt / 0.018)
    return amp * high * x * env


def woodblock(freq=1180.0, dur=0.085, amp=1.0):
    """우드블록 — 나무를 '톡' 친 짧고 동그란 소리 (잡음 없이 배음만)."""
    n = n_of(dur)
    tt = np.arange(n) / SR
    out = np.sin(TWO_PI * freq * tt) * np.exp(-tt / 0.020) \
        + 0.35 * np.sin(TWO_PI * freq * 2.4 * tt) * np.exp(-tt / 0.010)
    return amp * out * np.clip(tt / 0.0015, 0.0, 1.0)


def tambourine(dur=0.22, amp=1.0):
    """탬버린 — 잡음 대신 짧은 금속 배음 몇 개로 가볍게 '쨍그랑'."""
    n = n_of(dur)
    tt = np.arange(n) / SR
    out = np.zeros(n)
    for off, g in ((0.0, 1.0), (0.042, 0.5), (0.080, 0.26)):
        seg = np.zeros(n)
        i = int(off * SR)
        k = min(n - i, n_of(0.13))
        se = np.arange(k) / SR
        for j, f in enumerate((2093.00, 2637.02, 3135.96, 3951.07)):
            if f > 6000:
                continue
            seg[i:i + k] += (0.9 - 0.18 * j) * np.sin(TWO_PI * f * se + RNG.uniform(0, 6)) \
                * np.exp(-se / (0.035 + 0.008 * j))
        seg *= np.clip(np.arange(n) / SR / 0.002, 0.0, 1.0)
        out += g * seg
    return amp * out / 3.0


# ---------------------------------------------------------------- 잔향 · 공기

def reverb_ir(seconds=1.15, tau=0.30, predelay=0.018):
    n = n_of(seconds)
    tt = np.arange(n) / SR
    ir = RNG.standard_normal(n) * np.exp(-tt / tau)
    ir = soft_lowpass(ir, 6000)
    fade_edges(ir, 1.0, 40.0)
    pre = int(predelay * SR)
    ir = np.concatenate([np.zeros(pre), ir])
    return ir / (np.sqrt(np.sum(ir ** 2)) + 1e-9)


def circ_reverb(x, wet=0.22, ir=None):
    """원형 합성곱 — 리버브 꼬리가 곡 끝에서 시작점으로 감긴다."""
    ir = ir if ir is not None else reverb_ir()
    n = len(x)
    nfft = 1 << (n + len(ir) - 1).bit_length()
    full = np.fft.irfft(np.fft.rfft(x, nfft) * np.fft.rfft(ir, nfft), nfft)
    out = full[:n].copy()
    tail = full[n:n + len(ir) - 1]
    out[:len(tail)] += tail
    return (1.0 - wet) * x + wet * out * 3.0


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


def level_bars(x, strength=0.6):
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
    gain_bar = np.clip(gain_bar, 0.78, 1.35)
    centers = (np.arange(nb) + 0.5) * span
    pos = np.arange(len(x))
    gain = np.interp(pos, centers, gain_bar, period=len(x))
    return x * gain


# ---------------------------------------------------------------- 곡

def make_bgm():
    out = np.zeros(N)

    # 악기마다 몇 ms 씩 어긋나게 놓는다. 첫 박에 킥·베이스·화음·주제가 한 샘플에
    # 겹치면 순간 피크만 솟아 전체 음량을 못 올린다(폰에서 찢어지는 원인). 귀로는
    # 구분되지 않는 몇 ms 를 벌려 피크를 낮추고, 덤으로 조금 더 굴러가는 그루브가 된다.
    LAG_MEL, LAG_GLOCK, LAG_PIZZ, LAG_STAB = 0.004, 0.002, 0.006, 0.010
    LAG_BASS, LAG_SHAKER, LAG_WOOD, LAG_TAMB = 0.008, 0.001, 0.005, 0.004

    for b, (name, chord, bass) in enumerate(CHORDS):
        at = b * BAR

        # 1) 마림바 주제 — 통통 튀는 걸음걸이
        for step, midi in MELODY[b]:
            f = hz(midi)
            accent = 0.150 if step % 4 == 0 else 0.115
            amp = accent * (0.90 + 0.20 * RNG.random())
            place_wrap(out, marimba(f, 0.52, amp=amp), at + step * SIX + LAG_MEL)
            # 같은 음을 옥타브 아래에서 살짝 받쳐 나무 울림을 두껍게
            place_wrap(out, marimba(f / 2, 0.40, amp=amp * 0.28), at + step * SIX + LAG_MEL)

        # 2) 글로켄슈필 반짝임 — 위에서 '짤랑'
        for step, midi in SPARKLE[b]:
            place_wrap(out, glock(hz(midi), 0.70, amp=0.030), at + step * SIX + LAG_GLOCK)

        # 3) 피치카토 현악 — 반짝이는 발걸음 (화음 성부를 튕긴다)
        for step, idx in PIZZ_STEPS:
            f = hz(chord[idx] + 12)
            place_wrap(out, pizz(f, 0.34, amp=0.052 if step % 4 else 0.040), at + step * SIX + LAG_PIZZ)

        # 4) 스타카토 현악 — 세 박마다 짧게 밀어 주는 화음
        for step, g in STAB_STEPS:
            for i, midi in enumerate(chord):
                place_wrap(out, staccato(hz(midi), 0.19, amp=0.030 * g * (1.0 - 0.18 * i)),
                           at + step * SIX + LAG_STAB)

        # 5) 통통 튀는 베이스 — 1 · 2.5 · 3 · 4.5 박 + 옥타브 튕김
        place_wrap(out, bass_pluck(hz(bass), 0.40, amp=0.110), at + LAG_BASS)
        place_wrap(out, bass_pluck(hz(bass + 7), 0.30, amp=0.068), at + BEAT * 1.5 + LAG_BASS)
        place_wrap(out, bass_pluck(hz(bass), 0.32, amp=0.082), at + BEAT * 2 + LAG_BASS)
        place_wrap(out, bass_pluck(hz(bass + 12), 0.30, amp=0.058), at + BEAT * 3.5 + LAG_BASS)

        # 6) 킥 — 첫 박과 셋째 박, 그리고 마지막 16분음표의 당김
        place_wrap(out, kick(112.0, 0.26, amp=0.19), at)
        place_wrap(out, kick(104.0, 0.24, amp=0.15), at + BEAT * 2)
        if b % 2 == 1:
            place_wrap(out, kick(100.0, 0.20, amp=0.10), at + BEAT * 3.5)

        # 7) 리듬의 결 — 8분음표마다 아주 부드러운 셰이커, 당김음엔 우드블록 '톡'
        for step in range(0, 16, 2):
            place_wrap(out, shaker(0.07, amp=0.042), at + step * SIX + LAG_SHAKER)
        for step in (2, 6, 10, 14):
            place_wrap(out, woodblock(1180.0 if step in (2, 10) else 1568.0, 0.085, amp=0.050),
                       at + step * SIX + LAG_WOOD)

        # 8) 탬버린 — 두 마디에 한 번, 둘째 박에서 가볍게 (잡음 없는 금속 배음)
        if b % 2 == 1:
            place_wrap(out, tambourine(0.20, amp=0.040), at + BEAT + LAG_TAMB)

        # 9) 마지막 마디 — 탐 필과 위로 솟는 반짝임이 처음 마디로 굴러 들어간다
        if b == BARS - 1:
            for i, step in enumerate(range(8, 16)):
                f = (196.0, 174.6, 155.6, 130.8)[i % 4]
                place_wrap(out, tom(f, 0.26, amp=0.085 + 0.011 * i), at + step * SIX)
            place_wrap(out, kick(96.0, 0.22, amp=0.14), at + BEAT * 3.5)
            # 끝까지 소리가 남도록: 마지막 박에 글로켄슈필이 위로 달리고 화음이 깔린다
            for i, midi in enumerate((84, 86, 88, 91, 93, 96)):
                place_wrap(out, glock(hz(midi), 0.45, amp=0.032 + 0.004 * i), at + (10 + i) * SIX)
            for i, midi in enumerate((chord[0] + 12, chord[1] + 12, chord[2] + 12)):
                place_wrap(out, celesta(hz(midi), 1.30, amp=0.030), at + 12 * SIX + i * 0.010)
            place_wrap(out, bass_pluck(hz(bass), 0.42, amp=0.095), at + BEAT * 3.5 + LAG_BASS)
            place_wrap(out, tambourine(0.26, amp=0.048), at + 14 * SIX + LAG_TAMB)   # 끝까지 소리가 남게

        # 10) 두 마디에 한 번 위에서 반짝이는 첼레스타 화음
        if b % 4 == 0:
            for i, midi in enumerate((chord[0] + 24, chord[1] + 24, chord[2] + 24)):
                place_wrap(out, celesta(hz(midi), 0.95, amp=0.022), at + i * 0.012)

    # 11) 다듬기 — 폰 스피커에서 밝고 또렷하게, 효과음을 덮지 않을 만큼만
    out = soft_lowpass(out, 6500, 2)
    out = soft_highpass(out, 95.0)
    out = circ_reverb(out, wet=0.20)
    out = level_bars(out)
    out = soft_level(out, target_db=-19.8, strength=0.55)
    # 절대 피크 -6dB: 효과음·시스템 소리와 겹쳐도 0dB 를 넘지 않게 넉넉히 남긴다
    out = out * (0.50 / (np.max(np.abs(out)) + 1e-9))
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
        "-c:a", "libmp3lame", "-b:a", "192k", "-ar", str(SR), "-ac", "1",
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
    spec = np.abs(np.fft.rfft(x * np.hanning(len(x)))) ** 2
    freqs = np.fft.rfftfreq(len(x), 1.0 / SR)
    band = (freqs >= 400) & (freqs <= 4000)
    share = 100.0 * float(spec[band].sum()) / (float(spec.sum()) + 1e-12)
    centroid = float((spec * freqs).sum() / (float(spec.sum()) + 1e-12))
    print(f"bgm.mp3  {dur:.2f}s  {mp3.stat().st_size / 1024:.0f}KB  "
          f"peak {peak_db:.1f}dB  rms {rms_db:.1f}dB  이음매 {seam:.4f} (최대 샘플간 차 {jump:.3f})  "
          f"앞 {a:.1f}dB / 뒤 {b:.1f}dB  400~4kHz {share:.0f}%  중심 {centroid:.0f}Hz")
    return {"duration": round(dur, 2), "kb": round(mp3.stat().st_size / 1024, 1),
            "peak_db": round(peak_db, 1), "rms_db": round(rms_db, 1),
            "seam": round(seam, 5), "start_rms_db": round(a, 1), "end_rms_db": round(b, 1),
            "band_400_4k_pct": round(share, 1), "centroid_hz": round(centroid)}


def main():
    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg 가 필요합니다")
    mp3 = write_and_encode()
    report(mp3)


if __name__ == "__main__":
    main()
