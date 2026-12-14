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


# ---------------------------------------------------------------- 주문 8 + 기본

def formant(x, freqs, gains):
    """여러 공명을 겹쳐 포효·목소리의 '울림'을 만든다."""
    out = np.zeros(len(x))
    for f, g in zip(freqs, gains):
        out += resonant(x, f, q=6.0) * g
    return out


def s_spell1():
    """#1 용용이의 분노 — 낮게 끓는 포효가 터지고 불길이 솟는다."""
    dur = 1.55
    out = silence(dur)

    # 1) 숨을 들이켜는 불씨 (0 ~ 0.24s)
    inhale = bandpass(noise(0.24), 500, 3800)
    itt = np.arange(len(inhale)) / SR
    inhale *= (itt / 0.24) ** 2.2
    place(out, norm(inhale, 0.28), 0.0)

    # 2) 낮게 끓는 포효 (0.10 ~ 0.95s): 거친 파형 두 겹 + 목소리 공명
    growl_f = vibrato(sweep(58, 88, 0.85, curve=0.8), 0.85, rate=6.2, depth=0.09)
    growl = saw(growl_f, 0.85, harmonics=13) + 0.6 * square(growl_f * 0.5, 0.85, harmonics=5)
    growl = np.tanh(growl * 1.9) * 0.7
    growl = lowpass(growl, 1600)
    growl = growl + formant(growl, (520, 1180, 2400), (0.7, 0.45, 0.22))
    growl *= adsr_env(0.85, a=0.09, d=0.16, s=0.72, r=0.34)
    place(out, norm(growl, 0.50), 0.10)

    # 3) 이글거리는 불길 (0.18 ~ 1.1s): 위로 솟는 대역 노이즈
    flame = noise(0.95)
    flame = time_varying(
        flame,
        lambda f, t: (
            1.0 / np.sqrt(1.0 + (f / (600 + 5200 * (t / 0.95))) ** 2)
            * 1.0 / np.sqrt(1.0 + (240 / np.maximum(f, 1)) ** 2)
            * (0.35 + 0.65 * abs(math.sin(t * 9.0)))
        ),
    )
    place(out, norm(flame, 0.34), 0.18)

    # 4) 불티가 튄다
    crackle = np.zeros(n_of(1.25))
    for at in RNG.uniform(0.16, 1.15, 54):
        b = click_burst(0.01, tone=RNG.uniform(1700, 5800), tau=0.0024)
        place(crackle, b * RNG.uniform(0.2, 1.0), at)
    place(out, norm(highpass(crackle, 1100), 0.30), 0.0)

    # 5) 폭발 (0.46s)
    boom = thump(160, 34, 0.95, tau=0.26, amp=1.0)
    burst = lowpass(noise(0.6), 2400) * exp_env(0.6, attack=0.002, tau=0.11)
    sizzle = highpass(noise(0.9), 3800) * exp_env(0.9, attack=0.004, tau=0.28)
    place(out, norm(boom, 0.66), 0.46)
    place(out, norm(burst, 0.54), 0.46)
    place(out, norm(sizzle, 0.20), 0.48)

    return reverb(out, tail=0.14)


def s_spell2():
    """#2 어둠의 방랑자 — 그림자가 스며들어 생명을 빨아간다."""
    dur = 1.55
    out = silence(dur)

    # 1) 반대로 커지는 어둠
    swell = lowpass(noise(0.6), 1200)
    stt = np.arange(len(swell)) / SR
    swell *= (stt / 0.6) ** 2.4
    place(out, norm(swell, 0.34), 0.0)

    # 2) 하강하는 유령 음 두 겹
    for i, (f0, f1, at, amp) in enumerate(((600, 96, 0.04, 0.34), (880, 150, 0.16, 0.22))):
        gf = vibrato(sweep(f0, f1, 1.0, curve=1.5), 1.0, rate=3.6 + i, depth=0.06)
        gh = sine(gf, 1.0) + 0.32 * sine(gf * 1.5, 1.0) + 0.18 * triangle(gf * 0.5, 1.0)
        gh *= adsr_env(1.0, a=0.10, d=0.2, s=0.45, r=0.5)
        place(out, norm(lowpass(gh, 3200), amp), at)

    # 3) 바닥을 누르는 어둠
    void = sine(sweep(64, 36, 1.05), 1.05) * exp_env(1.05, attack=0.12, tau=0.5)
    void = void + 0.35 * sine(48, 1.05) * exp_env(1.05, attack=0.2, tau=0.42)
    place(out, norm(lowpass(void, 240), 0.52), 0.22)

    # 4) 빨아들이는 소리 (0.50 ~ 1.25s)
    suck_f = sweep(180, 2200, 0.75, curve=0.55)
    suck = sine(suck_f, 0.75) * adsr_env(0.75, a=0.14, d=0.1, s=0.8, r=0.2)
    suck = suck + 0.55 * bandpass(noise(0.75), 1600, 5200) * adsr_env(0.75, a=0.28, d=0.1, s=0.6, r=0.25)
    place(out, norm(suck, 0.30), 0.50)

    # 5) 속삭임
    whisper = bandpass(noise(1.1), 600, 2800)
    wtt = np.arange(len(whisper)) / SR
    whisper *= (0.4 + 0.6 * np.sin(TWO_PI * 7.5 * wtt)) * np.exp(-wtt / 0.6)
    place(out, norm(whisper, 0.16), 0.24)

    return reverb(out, tail=0.22)


def s_spell3():
    """#3 기분 좋은 바람 — 산들바람이 감돌고 종소리가 올라간다."""
    dur = 1.40
    out = silence(dur)

    # 1) 두 번 부는 바람 (0 ~ 0.95s)
    wind = noise(0.95)
    wind = time_varying(
        wind,
        lambda f, t: (
            1.0 / np.sqrt(1.0 + (f / (2600 + 1800 * math.sin(t * 5.0))) ** 2)
            * 1.0 / np.sqrt(1.0 + (700 / np.maximum(f, 1)) ** 2)
            * (0.30 + 0.70 * abs(math.sin(t * 4.2)))
        ),
    )
    place(out, norm(wind, 0.22), 0.0)

    # 2) 올라가는 오음계 종소리 (C5 E5 G5 A5 C6)
    for i, f in enumerate((523.25, 659.25, 783.99, 880.0, 1046.5)):
        place(out, bell(f, 0.7, tau=0.26, amp=0.30 - i * 0.02), 0.02 + i * 0.10)

    # 3) 반짝이는 유리알
    for _ in range(16):
        place(out, bell(RNG.uniform(2800, 6800), 0.26, tau=RNG.uniform(0.05, 0.10),
                        amp=RNG.uniform(0.05, 0.12)), RNG.uniform(0.15, 1.05))

    # 4) 부드러운 숨결 패드
    pad = triangle(392, 1.3) * 0.5 + triangle(587.33, 1.3) * 0.35 + triangle(784, 1.3) * 0.2
    pad *= adsr_env(1.3, a=0.22, d=0.2, s=0.5, r=0.45)
    place(out, norm(pad, 0.13), 0.0)

    return reverb(out, tail=0.16)


def s_spell4():
    """#4 부엉부엉 통신 — 부엉이가 울고 황금 마법진이 돈다."""
    dur = 1.50
    out = silence(dur)

    def hoot(f0, dur_=0.26, amp=0.6):
        f = vibrato(sweep(f0 * 1.06, f0 * 0.82, dur_, curve=1.0), dur_, rate=10.0, depth=0.025)
        body = sine(f, dur_) + 0.30 * sine(f * 2.0, dur_) + 0.14 * triangle(f * 0.5, dur_)
        body *= adsr_env(dur_, a=0.05, d=0.07, s=0.68, r=0.10)
        return norm(lowpass(body, 2400), amp)

    # 세 번 우는 부엉이
    place(out, hoot(415, 0.24, 0.56), 0.02)
    place(out, hoot(349, 0.30, 0.52), 0.30)
    place(out, hoot(466, 0.22, 0.44), 0.66)

    # 날갯짓
    flap = bandpass(noise(0.6), 420, 2100)
    ftt = np.arange(len(flap)) / SR
    flap *= (0.5 + 0.5 * np.sin(TWO_PI * 11.0 * ftt)) * np.exp(-ftt / 0.24)
    place(out, norm(flap, 0.15), 0.26)

    # 마법진이 돌아가는 화음 (완전5도 겹)
    circle = silence(0.9)
    for f, a in ((587.33, 0.22), (880.0, 0.18), (1174.7, 0.14), (1760.0, 0.10)):
        place(circle, bell(f, 0.9, tau=0.4, amp=a), 0.0)
    ctt = np.arange(len(circle)) / SR
    circle *= 0.75 + 0.25 * np.sin(TWO_PI * 4.0 * ctt)
    place(out, circle, 0.42)

    # 룬 반짝임
    for _ in range(12):
        place(out, bell(RNG.uniform(3000, 7200), 0.28, tau=0.08, amp=RNG.uniform(0.04, 0.10)),
              RNG.uniform(0.5, 1.3))

    return reverb(out, tail=0.2)


def s_spell5():
    """#5 번개 폭풍 — 찢는 번갯불과 굴러가는 천둥."""
    dur = 1.50
    out = silence(dur)

    # 1) 번갯불 파열
    crack = highpass(noise(0.10), 1200) * exp_env(0.10, attack=0.0005, tau=0.013)
    place(out, norm(crack, 0.85), 0.01)
    for at in (0.10, 0.19):
        place(out, norm(highpass(noise(0.06), 1800) * exp_env(0.06, attack=0.0006, tau=0.009), 0.45), at)

    # 2) 터지는 소리
    bang = lowpass(noise(0.32), 5200) * exp_env(0.32, attack=0.001, tau=0.06)
    place(out, norm(bang, 0.62), 0.01)

    # 3) 굴러가는 천둥
    rumble = lowpass(noise(1.45), 140, order=3)
    rtt = np.arange(len(rumble)) / SR
    wm = smooth_noise(len(rumble), 0.08)
    wm = (wm - wm.min()) / (wm.max() - wm.min() + 1e-9)
    rumble *= (0.5 + 0.5 * wm) * np.exp(-rtt / 0.6)
    place(out, norm(rumble, 0.78), 0.05)

    place(out, norm(thump(96, 28, 1.0, tau=0.4), 0.46), 0.03)

    # 4) 지직거리는 잔불
    zap = np.zeros(n_of(0.9))
    for at in RNG.uniform(0.04, 0.8, 30):
        place(zap, click_burst(0.008, tone=RNG.uniform(2400, 7600), tau=0.0016) * RNG.uniform(0.2, 0.9), at)
    place(out, norm(highpass(zap, 1900), 0.24), 0.0)

    return reverb(out, tail=0.26)


def s_spell6():
    """#6 눈보라 폭풍 — 휘몰아치는 바람과 얼음 결정."""
    dur = 1.55
    out = silence(dur)

    # 1) 휘몰아치는 바람 (대역이 오르내린다)
    wind = noise(dur)
    gust = time_varying(
        wind,
        lambda f, t: (
            1.0 / np.sqrt(1.0 + (f / (800 + 3000 * abs(math.sin(t * 1.9)))) ** 2)
            * 1.0 / np.sqrt(1.0 + (260 / np.maximum(f, 1)) ** 2)
            * (0.40 + 0.60 * abs(math.sin(t * 3.6 + 0.5)))
        ),
    )
    gust *= adsr_env(dur, a=0.10, d=0.35, s=0.6, r=0.55)
    place(out, norm(gust, 0.58), 0.0)

    # 2) 얼음 결정이 부딪힌다
    for _ in range(28):
        place(out, bell(RNG.uniform(2600, 8000), 0.20, tau=RNG.uniform(0.03, 0.09),
                        amp=RNG.uniform(0.045, 0.14),
                        partials=((1.0, 1.0), (2.4, 0.3), (3.7, 0.12))),
              RNG.uniform(0.04, 1.35))

    # 3) 차가운 휘파람 (0.30 ~ 1.10s)
    whistle = sine(sweep(2400, 1500, 0.8, curve=1.4), 0.8) * adsr_env(0.8, a=0.25, d=0.1, s=0.6, r=0.35)
    whistle = whistle + 0.35 * highpass(noise(0.8), 6000) * adsr_env(0.8, a=0.3, d=0.1, s=0.4, r=0.35)
    place(out, norm(whistle, 0.10), 0.30)

    # 4) 얼음이 갈라지고 낮게 울린다
    place(out, norm(thump(130, 50, 0.85, tau=0.32), 0.30), 0.08)
    for at in (0.34, 0.52, 0.74):
        place(out, norm(highpass(noise(0.07), 2500) * exp_env(0.07, attack=0.001, tau=0.012), 0.22), at)

    return reverb(out, tail=0.22)


def s_spell7():
    """#7 불덩이 작렬 — 불덩이가 날아가 크게 터진다."""
    dur = 1.55
    out = silence(dur)

    # 1) 손에서 이글거리며 뭉친다 (0 ~ 0.22s)
    charge = bandpass(noise(0.22), 700, 4200)
    ctt = np.arange(len(charge)) / SR
    charge *= (ctt / 0.22) ** 2
    place(out, norm(charge, 0.24), 0.0)

    # 2) 날아가는 소리 (0.18 ~ 0.64s): 올라갔다 꺾이는 휘슬 + 대역 노이즈
    whoosh = noise(0.46)
    whoosh = time_varying(
        whoosh,
        lambda f, t: (
            1.0 / np.sqrt(1.0 + (f / (900 + 4200 * (t / 0.46))) ** 2)
            * 1.0 / np.sqrt(1.0 + (350 / np.maximum(f, 1)) ** 2)
            * math.sin(min(1.0, t / 0.46) * math.pi) ** 0.6
        ),
    )
    place(out, norm(whoosh, 0.50), 0.18)
    jet = sine(vibrato(sweep(220, 780, 0.42, curve=0.7), 0.42, rate=12, depth=0.03), 0.42)
    jet *= adsr_env(0.42, a=0.02, d=0.1, s=0.7, r=0.25)
    place(out, norm(jet, 0.16), 0.18)

    # 3) 대폭발 (0.62s)
    boom = thump(190, 30, 1.0, tau=0.30, amp=1.0)
    blast = lowpass(noise(0.75), 3200) * exp_env(0.75, attack=0.001, tau=0.13)
    sub = sine(sweep(70, 32, 0.9), 0.9) * exp_env(0.9, attack=0.003, tau=0.30)
    place(out, norm(boom, 0.70), 0.62)
    place(out, norm(blast, 0.60), 0.62)
    place(out, norm(sub, 0.42), 0.62)

    # 4) 튀는 파편과 잔불
    debris = np.zeros(n_of(1.15))
    for at in RNG.uniform(0.64, 1.15, 40):
        place(debris, click_burst(0.012, tone=RNG.uniform(1200, 5200), tau=0.0028) * RNG.uniform(0.3, 1.0), at)
    place(out, norm(highpass(debris, 800), 0.30), 0.0)
    place(out, norm(highpass(noise(0.8), 4200) * exp_env(0.8, attack=0.01, tau=0.3), 0.16), 0.66)

    return reverb(out, tail=0.16)


def s_spell8():
    """#8 마법 물약 — 보글보글 끓어오르고 하트가 톡톡."""
    dur = 1.45
    out = silence(dur)

    # 1) 병 속이 끓는다: 짧게 올라가는 방울 소리
    for _ in range(34):
        at = RNG.uniform(0.0, 0.95)
        f0 = RNG.uniform(260, 700)
        d = RNG.uniform(0.05, 0.11)
        bubble = sine(sweep(f0, f0 * RNG.uniform(1.7, 2.6), d, curve=0.6), d)
        bubble *= exp_env(d, attack=0.004, tau=d * 0.55)
        place(out, norm(bubble, RNG.uniform(0.06, 0.16)), at)

    # 2) 액체가 출렁이는 소리
    slosh = bandpass(noise(0.9), 400, 2400)
    stt = np.arange(len(slosh)) / SR
    slosh *= (0.4 + 0.6 * abs(np.sin(TWO_PI * 2.6 * stt))) * np.exp(-stt / 0.55)
    place(out, norm(slosh, 0.14), 0.0)

    # 3) 마개가 톡 (0.55s)
    pop = sine(sweep(900, 260, 0.09, curve=0.5), 0.09) * exp_env(0.09, attack=0.001, tau=0.03)
    place(out, norm(pop, 0.30), 0.55)
    place(out, norm(click_burst(0.012, tone=1600, tau=0.003), 0.20), 0.552)

    # 4) 하트가 톡톡 튀는 소리 (0.60 ~ 1.20s)
    for i, f in enumerate((1318.5, 1568.0, 1760.0, 2093.0, 2349.3)):
        place(out, bell(f, 0.45, tau=0.16, amp=0.16 - i * 0.015), 0.60 + i * 0.075)

    # 5) 반짝이는 마무리
    for _ in range(14):
        place(out, bell(RNG.uniform(3000, 7200), 0.24, tau=0.06, amp=RNG.uniform(0.04, 0.10)),
              RNG.uniform(0.6, 1.25))

    return reverb(out, tail=0.14)


def s_fail():
    """주문 실패 — 뿅 하고 꺼지는 소리와 툭."""
    dur = 0.85
    out = silence(dur)

    # 1) 내려앉는 "뿌우" 소리
    f = vibrato(sweep(420, 120, 0.45, curve=1.2), 0.45, rate=9.0, depth=0.05)
    wah = triangle(f, 0.45, harmonics=5) * adsr_env(0.45, a=0.01, d=0.08, s=0.7, r=0.25)
    wah = wah + 0.35 * lowpass(square(f * 0.5, 0.45, harmonics=4), 900) * adsr_env(0.45, a=0.02, d=0.1, s=0.5, r=0.3)
    place(out, norm(wah, 0.30), 0.0)

    # 2) 연기 나오는 소리 (사라지는 잡음)
    fizz = highpass(noise(0.55), 2600) * exp_env(0.55, attack=0.03, tau=0.16)
    place(out, norm(fizz, 0.20), 0.06)

    # 3) 툭 (마지막 bonk)
    place(out, norm(thump(220, 95, 0.22, tau=0.075), 0.42), 0.33)
    for _ in range(5):
        place(out, click_burst(0.008, tone=RNG.uniform(1800, 3600), tau=0.0022) * 0.35, RNG.uniform(0.34, 0.5))

    return reverb(out, tail=0.06)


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
    return reverb(out, tail=0.04)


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

    return reverb(out, tail=0.25)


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
    return reverb(out, tail=0.1)


SOUNDS = {
    "spell1": s_spell1,
    "spell2": s_spell2,
    "spell3": s_spell3,
    "spell4": s_spell4,
    "spell5": s_spell5,
    "spell6": s_spell6,
    "spell7": s_spell7,
    "spell8": s_spell8,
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
