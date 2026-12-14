#!/usr/bin/env python3
"""아브라카왓 효과음 생성기 — numpy로 파형을 만들고 ffmpeg로 mp3로 묶는다.

아이폰 화면에는 AudioContext가 없어서, 소리는 <audio>로 재생되는 mp3 파일이어야
들린다. 그래서 모든 소리를 여기서 미리 만들어 sounds/ 에 둔다.

    python3 tools/make_sounds.py

각 소리는 겹겹의 파형·노이즈·엔벨로프를 더해 만들고, 마지막에 살짝 리버브를
얹어 작은 폰 스피커에서도 또렷하게 들리도록 한다. 난수는 고정 시드라서 몇 번을
돌려도 같은 파일이 나온다.
"""
import math
import pathlib
import shutil
import struct
import subprocess
import sys
import wave

import numpy as np

SR = 44100
ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "sounds"
RNG = np.random.default_rng(20251214)

TWO_PI = 2.0 * math.pi


# ---------------------------------------------------------------- 기본 도구

def n_of(dur):
    return max(1, int(round(SR * dur)))


def tline(dur):
    return np.arange(n_of(dur)) / SR


def noise(dur):
    return RNG.standard_normal(n_of(dur))


def silence(dur):
    return np.zeros(n_of(dur))


def place(dst, src, at):
    """dst의 at초 위치에 src를 더한다."""
    i = int(round(at * SR))
    if i >= len(dst):
        return dst
    j = min(len(dst), i + len(src))
    dst[i:j] += src[: j - i]
    return dst


def fade_edges(x, ms_in=1.5, ms_out=6.0):
    n = len(x)
    a = min(n // 2, int(SR * ms_in / 1000))
    b = min(n // 2, int(SR * ms_out / 1000))
    if a:
        x[:a] *= np.linspace(0.0, 1.0, a)
    if b:
        x[-b:] *= np.linspace(1.0, 0.0, b)
    return x


def rms(x):
    return float(np.sqrt(np.mean(x * x)) + 1e-12)


def smooth_noise(n, tau):
    """부드럽게 흔들리는 잡음(0~1) — 바람·천둥의 울렁임에 쓴다."""
    raw = RNG.standard_normal(max(4, n))
    k = max(3, int(SR * tau))
    w = np.hanning(k)
    w /= w.sum()
    out = np.convolve(raw, w, mode="same")
    out = out - out.mean()
    m = np.max(np.abs(out)) + 1e-9
    return 0.5 + 0.5 * (out / m)


def peak(x):
    return float(np.max(np.abs(x)) + 1e-12)


def norm(x, p=0.90):
    return x * (p / peak(x))


# ---------------------------------------------------------------- 스펙트럼

def _frames(x, n=1024, hop=512):
    win = np.hanning(n)
    pad = np.concatenate([x, np.zeros(n)])
    for i in range(0, max(1, len(x) - n // 2), hop):
        seg = pad[i:i + n] * win
        if len(seg) < n:
            seg = np.pad(seg, (0, n - len(seg)))
        yield i, seg, win


def time_varying(x, gain_fn, n=1024, hop=512):
    """시간에 따라 변하는 필터 — gain_fn(freqs, t) -> 배율 배열."""
    win = np.hanning(n)
    out = np.zeros(len(x) + n)
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    for i, seg, _ in _frames(x, n, hop):
        spec = np.fft.rfft(seg)
        tmid = (i + n / 2.0) / SR
        out[i:i + n] += np.fft.irfft(spec * gain_fn(freqs, tmid), n=n) * win
    out = out[: len(x)] / 1.5
    return out


def lowpass(x, fc, order=2):
    def g(f, _t=0.0):
        return 1.0 / np.sqrt(1.0 + (f / max(fc, 1.0)) ** (2 * order))
    return time_varying(x, g)


def highpass(x, fc, order=2):
    def g(f, _t=0.0):
        return 1.0 / np.sqrt(1.0 + (max(fc, 1.0) / np.maximum(f, 1.0)) ** (2 * order))
    return time_varying(x, g)


def bandpass(x, fl, fh, order=2):
    return lowpass(highpass(x, fl, order), fh, order)


def resonant(x, fc, q=8.0):
    def g(f, _t=0.0):
        return 1.0 / np.sqrt(1.0 + ((f - fc) / max(fc / q, 1.0)) ** 2)
    return time_varying(x, g)


# ---------------------------------------------------------------- 파형

def phase_of(freq):
    return np.cumsum(TWO_PI * np.asarray(freq, dtype=float) / SR)


def sine(freq, dur, phase=0.0, amp=1.0):
    n = n_of(dur)
    f = np.full(n, float(freq)) if np.isscalar(freq) else np.asarray(freq, dtype=float)[:n]
    return amp * np.sin(phase_of(f) + phase)


def sweep(f0, f1, dur, curve=2.0):
    n = n_of(dur)
    k = np.linspace(0.0, 1.0, n) ** curve
    return f0 * (f1 / f0) ** k


def saw(freq, dur, amp=1.0, harmonics=9):
    n = n_of(dur)
    f = np.full(n, float(freq)) if np.isscalar(freq) else np.asarray(freq, dtype=float)[:n]
    out = np.zeros(n)
    for h in range(1, harmonics + 1):
        out += np.sin(phase_of(f * h)) / h
    return amp * out * (2.0 / math.pi)


def square(freq, dur, amp=1.0, harmonics=7):
    n = n_of(dur)
    f = np.full(n, float(freq)) if np.isscalar(freq) else np.asarray(freq, dtype=float)[:n]
    out = np.zeros(n)
    for h in range(1, harmonics * 2, 2):
        out += np.sin(phase_of(f * h)) / h
    return amp * out * (4.0 / math.pi)


def triangle(freq, dur, amp=1.0, harmonics=7):
    n = n_of(dur)
    f = np.full(n, float(freq)) if np.isscalar(freq) else np.asarray(freq, dtype=float)[:n]
    out = np.zeros(n)
    for i, h in enumerate(range(1, harmonics * 2, 2)):
        out += (((-1) ** i) / (h * h)) * np.sin(phase_of(f * h))
    return amp * out * (8.0 / (math.pi ** 2))


def vibrato(freq, dur, rate=5.5, depth=0.03, delay=0.0):
    n = n_of(dur)
    tt = np.arange(n) / SR
    ramp = np.clip((tt - delay) / 0.06, 0.0, 1.0)
    if np.isscalar(freq):
        base = np.full(n, float(freq))
    else:
        base = np.asarray(freq, dtype=float)
        if len(base) < n:
            base = np.concatenate([base, np.full(n - len(base), base[-1])])
        base = base[:n]
    return base * (1.0 + depth * ramp * np.sin(TWO_PI * rate * tt))


def exp_env(dur, attack=0.004, tau=0.18, floor=0.0):
    n = n_of(dur)
    tt = np.arange(n) / SR
    a = np.clip(tt / max(attack, 1e-4), 0.0, 1.0) if attack > 0 else 1.0
    d = np.exp(-tt / max(tau, 1e-3))
    return floor + (1.0 - floor) * a * d


def adsr_env(dur, a=0.01, d=0.1, s=0.6, r=0.2):
    n = n_of(dur)
    env = np.full(n, s, dtype=float)
    ai = min(n, int(a * SR))
    di = min(n - ai, int(d * SR))
    ri = min(n - ai - di, int(r * SR))
    if ai:
        env[:ai] = np.linspace(0.0, 1.0, ai)
    if di:
        env[ai:ai + di] = np.linspace(1.0, s, di)
    if ri:
        env[-ri:] *= np.linspace(1.0, 0.0, ri)
    return env


def bell(freq, dur, tau=0.35, amp=1.0, partials=((1.0, 1.0), (2.01, 0.4), (2.71, 0.22), (4.08, 0.12))):
    """비선형 배음이 섞인 종소리."""
    n = n_of(dur)
    tt = np.arange(n) / SR
    out = np.zeros(n)
    for mult, gain in partials:
        out += gain * np.sin(TWO_PI * freq * mult * tt) * np.exp(-tt / (tau / (mult ** 0.6)))
    out *= np.clip(tt / 0.003, 0.0, 1.0)
    return amp * out


def thump(f0, f1, dur, tau=0.12, amp=1.0):
    """낮게 떨어지는 타격음."""
    n = n_of(dur)
    tt = np.arange(n) / SR
    f = f0 * (f1 / f0) ** np.clip(tt / dur, 0.0, 1.0)
    return amp * np.sin(phase_of(f)) * np.exp(-tt / tau)


def click_burst(dur=0.012, tone=2400, tau=0.0035, amp=1.0):
    n = n_of(dur)
    tt = np.arange(n) / SR
    body = np.sin(TWO_PI * tone * tt) * np.exp(-tt / tau)
    tick = lowpass(noise(dur), 6000) * np.exp(-tt / (tau * 0.6))
    return amp * (0.7 * body + 0.6 * tick)


def reverb(x, taps=((0.031, 0.30), (0.059, 0.22), (0.097, 0.15), (0.151, 0.09)), tail=0.0):
    """짧은 다중 탭 리버브 — 폰 스피커에서도 공간감이 생긴다."""
    n = len(x) + int(SR * (0.2 + tail))
    out = np.zeros(n)
    out[: len(x)] += x
    for at, gain in taps:
        i = int(at * SR)
        out[i:i + len(x)] += x * gain
    return out


def glide_notes(notes, dur_each, wave_fn, amp=0.5, decay=0.5):
    out = silence(dur_each * len(notes) + 0.4)
    for i, f in enumerate(notes):
        seg = wave_fn(f, dur_each) * exp_env(dur_each, attack=0.006, tau=decay)
        place(out, seg * amp, i * dur_each)
    return out


# ---------------------------------------------------------------- 소리 9 + 2

def s_fire():
    """#1 용용이의 분노 / #7 불덩이 작렬 — 포효 + 화염 + 폭발."""
    dur = 1.45
    out = silence(dur)

    # 1) 솟구치는 불길 (0 ~ 0.30s): 위로 스윕하는 대역 노이즈
    whoosh = noise(0.32)
    sweep_band = time_varying(
        whoosh,
        lambda f, t: (
            1.0 / np.sqrt(1.0 + (f / (700 + 5200 * (t / 0.32))) ** 2)
            * (1.0 / np.sqrt(1.0 + (220 / np.maximum(f, 1)) ** 2))
            * math.sin(min(1.0, t / 0.32) * math.pi) ** 0.7
        ),
    )
    place(out, norm(sweep_band, 0.55), 0.0)

    # 2) 낮은 포효 (0.02 ~ 0.55s): 떨리는 사각파 + 배음
    growl_f = vibrato(72, 0.62, rate=7.0, depth=0.10)
    growl = saw(growl_f, 0.62, harmonics=11)
    growl = lowpass(growl, 900)
    growl *= adsr_env(0.62, a=0.06, d=0.10, s=0.65, r=0.32)
    place(out, norm(growl, 0.42), 0.02)

    # 3) 불티 튀는 소리 (0.02 ~ 0.9s)
    crackle = np.zeros(n_of(0.95))
    for at in RNG.uniform(0.02, 0.86, 46):
        b = click_burst(0.01, tone=RNG.uniform(1600, 5200), tau=0.0025)
        place(crackle, b * RNG.uniform(0.25, 1.0), at)
    crackle = highpass(crackle, 900)
    place(out, norm(crackle, 0.30), 0.0)

    # 4) 폭발 (0.30s): 서브 붐 + 잡음 파열
    boom = thump(150, 38, 0.85, tau=0.22, amp=1.0)
    burst = lowpass(noise(0.55), 2600) * exp_env(0.55, attack=0.002, tau=0.10)
    sizzle = highpass(noise(0.75), 4200) * exp_env(0.75, attack=0.004, tau=0.20)
    place(out, norm(boom, 0.62), 0.30)
    place(out, norm(burst, 0.55), 0.30)
    place(out, norm(sizzle, 0.22), 0.31)

    out = reverb(out, tail=0.1)
    return out


def s_shadow():
    """#2 어둠의 방랑자 — 기척, 하강하는 그림자, 생명을 빨아들이는 소리."""
    dur = 1.5
    out = silence(dur)

    # 1) 반대로 커지는 숨소리 (0 ~ 0.45s)
    swell = lowpass(noise(0.50), 1400)
    tt = np.arange(len(swell)) / SR
    swell *= (tt / 0.50) ** 2
    place(out, norm(swell, 0.40), 0.0)

    # 2) 하강하는 유령 음 (0.05 ~ 1.0s)
    ghost_f = vibrato(sweep(520, 110, 0.95, curve=1.4), 0.95, rate=4.2, depth=0.05)
    ghost = sine(ghost_f, 0.95) + 0.35 * sine(ghost_f * 1.5, 0.95)
    ghost *= adsr_env(0.95, a=0.08, d=0.15, s=0.5, r=0.45)
    place(out, norm(ghost, 0.40), 0.05)

    # 3) 어둠의 덩어리 (0.30s): 낮게 깔리는 진동
    void = sine(sweep(70, 42, 0.9), 0.9) * exp_env(0.9, attack=0.05, tau=0.38)
    void += 0.4 * sine(63, 0.9) * exp_env(0.9, attack=0.06, tau=0.30)
    void = lowpass(void, 320)
    place(out, norm(void, 0.55), 0.30)

    # 4) 빨아들이는 소리 (0.45 ~ 1.2s): 위로 빨려가는 고음
    suck_f = sweep(320, 1500, 0.7, curve=0.7)
    suck = sine(suck_f, 0.7) * adsr_env(0.7, a=0.10, d=0.1, s=0.7, r=0.25)
    suck += 0.5 * highpass(noise(0.7), 2200) * adsr_env(0.7, a=0.20, d=0.1, s=0.5, r=0.3)
    place(out, norm(suck, 0.28), 0.45)

    # 5) 속삭임
    whisper = bandpass(noise(1.0), 700, 2600)
    wtt = np.arange(len(whisper)) / SR
    whisper *= (0.5 + 0.5 * np.sin(TWO_PI * 9.0 * wtt)) * np.exp(-wtt / 0.5)
    place(out, norm(whisper, 0.18), 0.20)

    out = reverb(out, tail=0.18)
    return out


def s_heal():
    """#3 기분 좋은 바람 / #8 마법 물약 — 반짝이는 종소리와 바람."""
    dur = 1.30
    out = silence(dur)

    # 1) 산들바람
    wind = bandpass(noise(0.9), 900, 4800)
    wtt = np.arange(len(wind)) / SR
    wind *= np.clip(wtt / 0.35, 0, 1) * np.exp(-wtt / 0.42)
    place(out, norm(wind, 0.16), 0.0)

    # 2) 올라가는 종소리 4개 (C6 E6 G6 C7)
    for i, f in enumerate((1046.5, 1318.5, 1568.0, 2093.0)):
        place(out, bell(f, 0.85, tau=0.30, amp=0.30), 0.02 + i * 0.11)

    # 3) 반짝임 (0.2 ~ 1.1s): 아주 높은 유리알
    for _ in range(14):
        f = RNG.uniform(2600, 6200)
        at = RNG.uniform(0.16, 1.0)
        place(out, bell(f, 0.28, tau=0.07, amp=RNG.uniform(0.05, 0.13)), at)

    # 4) 따뜻한 패드
    pad = triangle(392, 1.2) * 0.5 + triangle(523.25, 1.2) * 0.4
    pad *= adsr_env(1.2, a=0.18, d=0.15, s=0.55, r=0.4)
    place(out, norm(pad, 0.14), 0.0)

    out = reverb(out, tail=0.15)
    return out


def s_owl():
    """#4 부엉부엉 통신 — 부엉이 울음 + 신비한 종소리."""
    dur = 1.35
    out = silence(dur)

    # 부엉이 "부-엉" 두 번: 낮게 시작해 살짝 떨어지는 부드러운 음
    def hoot(f0, dur_=0.30, amp=0.65):
        f = vibrato(sweep(f0 * 1.05, f0 * 0.86, dur_, curve=1.0), dur_, rate=11.0, depth=0.02)
        body = sine(f, dur_) + 0.30 * sine(f * 2.0, dur_) + 0.12 * triangle(f * 0.5, dur_)
        body *= adsr_env(dur_, a=0.055, d=0.08, s=0.66, r=0.12)
        body = lowpass(body, 2200)
        return norm(body, amp)

    place(out, hoot(392, 0.26, 0.62), 0.03)
    place(out, hoot(330, 0.34, 0.58), 0.31)

    # 날갯짓 같은 바람
    flap = bandpass(noise(0.55), 500, 2200)
    ftt = np.arange(len(flap)) / SR
    flap *= (0.5 + 0.5 * np.sin(TWO_PI * 12.0 * ftt)) * np.exp(-ftt / 0.22)
    place(out, norm(flap, 0.16), 0.28)

    # 신비한 룬 종소리 (0.5 ~ 1.2s)
    for i, f in enumerate((880.0, 1174.7, 1568.0, 1760.0, 2349.3)):
        place(out, bell(f, 0.6, tau=0.22, amp=0.20 - i * 0.02), 0.50 + i * 0.055)

    # 반짝임
    for _ in range(9):
        place(out, bell(RNG.uniform(3000, 7000), 0.3, tau=0.10, amp=RNG.uniform(0.04, 0.09)), RNG.uniform(0.6, 1.15))

    out = reverb(out, tail=0.2)
    return out


def s_thunder():
    """#5 번개 폭풍 — 찢는 파열음 + 굴러가는 천둥."""
    dur = 1.5
    out = silence(dur)

    # 1) 번갯불 파열 (0.02s)
    crack = highpass(noise(0.09), 1400) * exp_env(0.09, attack=0.0006, tau=0.012)
    place(out, norm(crack, 0.80), 0.02)

    # 2) 터지는 소리
    bang = lowpass(noise(0.30), 5000) * exp_env(0.30, attack=0.001, tau=0.055)
    place(out, norm(bang, 0.60), 0.02)

    # 3) 굴러가는 천둥 (0.08 ~ 1.5s): 낮은 잡음이 울렁이며 사라진다
    rumble = lowpass(noise(1.45), 150, order=3)
    rtt = np.arange(len(rumble)) / SR
    # 규칙적인 떨림 대신, 부드럽게 흔들리는 잡음으로 굴러가게 한다
    wave_m = smooth_noise(len(rumble), 0.09)
    wave_m = (wave_m - wave_m.min()) / (wave_m.max() - wave_m.min() + 1e-9)
    roll = 0.55 + 0.45 * wave_m
    roll *= 1.0 + 0.25 * smooth_noise(len(rumble), 0.30) * 4.0
    roll = np.clip(roll, 0.15, 1.4)
    rumble *= roll * np.exp(-rtt / 0.55)
    place(out, norm(rumble, 0.72), 0.07)

    # 4) 낮은 울림
    place(out, norm(thump(90, 30, 0.9, tau=0.35), 0.42), 0.05)

    # 5) 지직거리는 잔불
    zap = np.zeros(n_of(0.8))
    for at in RNG.uniform(0.05, 0.7, 22):
        place(zap, click_burst(0.008, tone=RNG.uniform(2500, 7000), tau=0.0018) * RNG.uniform(0.2, 0.9), at)
    place(out, norm(highpass(zap, 1800), 0.22), 0.0)

    out = reverb(out, tail=0.25)
    return out


def s_blizzard():
    """#6 눈보라 폭풍 — 휘몰아치는 바람과 얼음 결정."""
    dur = 1.5
    out = silence(dur)

    # 1) 휘몰아치는 바람: 시간에 따라 대역이 오르내린다
    wind = noise(dur)
    gust = time_varying(
        wind,
        lambda f, t: (
            1.0 / np.sqrt(1.0 + (f / (900 + 2600 * abs(math.sin(t * 2.1)))) ** 2)
            * 1.0 / np.sqrt(1.0 + (300 / np.maximum(f, 1)) ** 2)
            * (0.45 + 0.55 * abs(math.sin(t * 3.3 + 0.7)))
        ),
    )
    gust *= adsr_env(dur, a=0.12, d=0.35, s=0.6, r=0.5)
    place(out, norm(gust, 0.55), 0.0)

    # 2) 얼음 결정이 부딪히는 소리
    for _ in range(22):
        f = RNG.uniform(2400, 7600)
        at = RNG.uniform(0.05, 1.25)
        place(out, bell(f, 0.22, tau=RNG.uniform(0.03, 0.09), amp=RNG.uniform(0.05, 0.14),
                        partials=((1.0, 1.0), (2.4, 0.3), (3.7, 0.14))), at)

    # 3) 차가운 고음의 바람 (얇게)
    chill = highpass(noise(1.0), 5000) * exp_env(1.0, attack=0.2, tau=0.45)
    place(out, norm(chill, 0.12), 0.15)

    # 4) 낮게 깔리는 얼음 울림
    place(out, norm(thump(120, 55, 0.8, tau=0.3), 0.28), 0.10)

    out = reverb(out, tail=0.2)
    return out


def s_fail():
    """주문 실패 — 뿅 하고 꺼지는 소리와 툭."""
    dur = 0.85
    out = silence(dur)

    # 1) 내려앉는 "뿌우" 소리
    f = vibrato(sweep(420, 120, 0.45, curve=1.2), 0.45, rate=9.0, depth=0.05)
    wah = triangle(f, 0.45, harmonics=5) * adsr_env(0.45, a=0.01, d=0.08, s=0.7, r=0.25)
    wah += 0.35 * lowpass(square(f * 0.5, 0.45, harmonics=4), 900) * adsr_env(0.45, a=0.02, d=0.1, s=0.5, r=0.3)
    place(out, norm(wah, 0.30), 0.0)

    # 2) 연기 나오는 소리 (사라지는 잡음)
    fizz = highpass(noise(0.55), 2600) * exp_env(0.55, attack=0.03, tau=0.16)
    place(out, norm(fizz, 0.20), 0.06)

    # 3) 툭 (마지막 bonk)
    place(out, norm(thump(220, 95, 0.22, tau=0.075), 0.42), 0.33)
    for _ in range(5):
        place(out, click_burst(0.008, tone=RNG.uniform(1800, 3600), tau=0.0022) * 0.35, RNG.uniform(0.34, 0.5))

    out = reverb(out, tail=0.06)
    return out


def s_dice():
    """주사위 데굴데굴 — 여러 번 부딪히고 마지막에 또각."""
    dur = 0.95
    out = silence(dur)
    times = [0.00, 0.085, 0.16, 0.235, 0.33, 0.44, 0.58]
    for i, at in enumerate(times):
        last = i == len(times) - 1
        body = click_burst(0.02, tone=RNG.uniform(900, 1900), tau=0.006 if last else 0.004) * (1.0 if last else RNG.uniform(0.45, 0.85))
        knock = lowpass(noise(0.02), 1800) * exp_env(0.02, attack=0.0008, tau=0.008) * (0.9 if last else 0.5)
        hit = body * 0.8 + knock * 0.9
        place(out, norm(hit, 0.40 if last else 0.26), at)
    # 굴러가는 잔잔한 잡음
    roll = bandpass(noise(0.6), 800, 4000) * exp_env(0.6, attack=0.04, tau=0.25)
    place(out, norm(roll, 0.10), 0.0)
    out = reverb(out, tail=0.04)
    return out


def s_victory():
    """판/게임 승리 — 짧은 팡파르."""
    dur = 2.0
    out = silence(dur)
    notes = (523.25, 659.25, 783.99, 1046.5)

    def brass(f, d, amp=0.5):
        body = saw(f, d, harmonics=8) + 0.5 * saw(f * 1.003, d, harmonics=6)
        body = lowpass(body, 3200)
        body *= adsr_env(d, a=0.012, d=0.20, s=0.55, r=min(0.3, d * 0.5))
        return norm(body, amp)

    for i, f in enumerate(notes):
        place(out, brass(f, 0.34, 0.26), i * 0.095)

    # 마지막 화음 (도미솔도)
    chord = silence(1.15)
    for f, a in ((523.25, 0.30), (659.25, 0.24), (783.99, 0.22), (1046.5, 0.18)):
        place(chord, brass(f, 1.15, a), 0.0)
    ctt = np.arange(len(chord)) / SR
    chord *= 1.0 + 0.10 * np.sin(TWO_PI * 5.5 * ctt)
    place(out, chord, 0.40)

    # 반짝이 마무리
    for i, f in enumerate((1568.0, 2093.0, 2637.0, 3136.0)):
        place(out, bell(f, 0.55, tau=0.22, amp=0.13), 0.95 + i * 0.06)

    out = reverb(out, tail=0.25)
    return out


def s_click():
    """버튼 누르는 소리 — 아주 짧은 나무 두드림."""
    dur = 0.10
    out = silence(dur)
    body = sine(1250, 0.05) * exp_env(0.05, attack=0.0015, tau=0.012)
    tick = highpass(noise(0.05), 2500) * exp_env(0.05, attack=0.0006, tau=0.005)
    place(out, norm(body * 0.7 + tick * 0.5, 0.55), 0.004)
    return out


def s_start():
    """게임 시작 — 올라가는 세 음."""
    dur = 0.75
    out = silence(dur)
    for i, f in enumerate((523.25, 659.25, 783.99)):
        place(out, bell(f, 0.5, tau=0.22, amp=0.35), i * 0.085)
    shimmer = highpass(noise(0.5), 5000) * exp_env(0.5, attack=0.05, tau=0.18)
    place(out, norm(shimmer, 0.08), 0.15)
    out = reverb(out, tail=0.1)
    return out


SOUNDS = {
    "fire": s_fire,
    "shadow": s_shadow,
    "heal": s_heal,
    "owl": s_owl,
    "thunder": s_thunder,
    "blizzard": s_blizzard,
    "fail": s_fail,
    "dice": s_dice,
    "victory": s_victory,
    "click": s_click,
    "start": s_start,
}


# ---------------------------------------------------------------- 저장

def trim_tail(x, floor_db=-52.0, keep=0.06):
    """끝의 들리지 않는 꼬리를 잘라 파일을 짧게 만든다."""
    if len(x) == 0:
        return x
    amp = np.abs(x)
    thr = peak(x) * (10 ** (floor_db / 20.0))
    idx = np.where(amp > thr)[0]
    if len(idx) == 0:
        return x
    end = min(len(x), idx[-1] + int(SR * keep))
    return x[:end]


def write_wav(path, x):
    x = np.asarray(x, dtype=float)
    x = x - np.mean(x)  # DC 제거
    x = trim_tail(x)
    x = norm(x, 0.90)
    fade_edges(x, 2.0, 12.0)
    pcm = np.clip(x, -1.0, 1.0)
    data = (pcm * 32767.0).astype("<i2").tobytes()
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(data)


def encode(wav_path, mp3_path):
    cmd = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-i", str(wav_path),
        "-c:a", "libmp3lame", "-b:a", "96k", "-ar", str(SR), "-ac", "1",
        "-write_xing", "0", "-id3v2_version", "0",
        str(mp3_path),
    ]
    subprocess.run(cmd, check=True)
    wav_path.unlink()


def report(name, mp3_path):
    """파일 길이·크기·시간별 음량·밝기를 표로 찍어 소리 모양을 확인한다."""
    raw = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(mp3_path),
         "-f", "s16le", "-ac", "1", "-ar", str(SR), "pipe:1"],
        check=True, capture_output=True,
    ).stdout
    x = np.frombuffer(raw, dtype="<i2").astype(float) / 32768.0
    dur = len(x) / SR
    rows = []
    step = max(1, len(x) // 8)
    for i in range(0, len(x), step):
        seg = x[i:i + step]
        if len(seg) < 32:
            continue
        spec = np.abs(np.fft.rfft(seg * np.hanning(len(seg))))
        freqs = np.fft.rfftfreq(len(seg), 1.0 / SR)
        centroid = float((spec * freqs).sum() / (spec.sum() + 1e-9))
        rows.append((i / SR, 20 * math.log10(rms(seg) + 1e-9), centroid))
    size = mp3_path.stat().st_size
    print(f"  {name:9s} {dur:4.2f}s {size/1024:5.1f}KB  " + "  ".join(
        f"{t:4.2f}s {db:5.1f}dB {c/1000:4.1f}k" for t, db, c in rows))


def main():
    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg 가 필요합니다")
    OUT.mkdir(parents=True, exist_ok=True)
    print(f"효과음 {len(SOUNDS)}개를 {OUT} 에 만듭니다")
    tmp = OUT / "_tmp.wav"
    for name, fn in SOUNDS.items():
        x = fn()
        write_wav(tmp, x)
        mp3 = OUT / f"{name}.mp3"
        encode(tmp, mp3)
        report(name, mp3)
    total = sum((OUT / f"{n}.mp3").stat().st_size for n in SOUNDS)
    print(f"합계 {total/1024:.1f}KB")


if __name__ == "__main__":
    main()
