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

# ---------------------------------------------------------------- 무대에 맞춘 소리 도구
#
# 아래 주문 소리들은 src/vfx.js 의 풀스크린 연출(CHAR_MS = 2400ms)과 '같은 프레임'에
# 소리를 놓는다. 각 함수 첫머리에 VFX 의 cue 시각을 적어 두었고, 같은 숫자가
# SYNC 표에 들어가 test/test_sounds.py 가 mp3 의 소리 시작점을 재어 대조한다.

def formant(x, freqs, gains):
    """여러 공명을 겹쳐 포효·목소리의 '울림'을 만든다."""
    out = np.zeros(len(x))
    for f, g in zip(freqs, gains):
        out += resonant(x, f, q=6.0) * g
    return out


def pluck(freq, dur, tau=0.16, bright=0.62, tick=0.30):
    """하프시코드·피치카토·하프 — 뜯는 순간의 딸깍과 빠르게 사라지는 배음.

    tick 은 뜯는 순간의 아주 짧은 잡음(현의 딱딱함). 잡음이 거슬리는 자리에서는
    0.0 으로 두어 배음만 남긴다.
    """
    n = n_of(dur)
    tt = np.arange(n) / SR
    out = np.zeros(n)
    for k in range(1, 9):
        out += (bright ** (k - 1)) / k * np.sin(TWO_PI * freq * k * tt + RNG.uniform(0, 0.4)) \
            * np.exp(-tt / max(tau / (k ** 0.7), 0.012))
    out *= np.clip(tt / 0.0015, 0.0, 1.0)
    if tick <= 0.0:
        return 0.85 * out
    noise_tick = highpass(noise(dur), 3200) * np.exp(-tt / 0.004)
    return 0.85 * out + tick * noise_tick


def glass(freq, dur=0.5, tau=0.12):
    """유리·얼음이 부딪히는 소리 — 높은 배음이 빠르게 사라진다."""
    return bell(freq, dur, tau=tau,
                partials=((1.0, 1.0), (2.72, 0.45), (5.34, 0.24), (8.9, 0.12)))


def shard_cloud(dur, count, fmin=1800.0, fmax=9000.0, lo=0.010, hi=0.075):
    """파편이 사방으로 튀는 소리 — 아주 짧은 유리 조각 여러 개."""
    out = np.zeros(n_of(dur))
    for _ in range(count):
        f = RNG.uniform(fmin, fmax)
        seg = glass(f, RNG.uniform(0.06, 0.26), tau=RNG.uniform(0.010, hi))
        place(out, norm(seg, RNG.uniform(lo, hi)), RNG.uniform(0.0, dur))
    return out


def zap(dur=0.18, f0=2800.0, f1=420.0):
    """지직 — 번개의 전기 스파크."""
    f = sweep(f0, f1, dur, curve=0.6)
    body = square(f, dur, harmonics=5) * exp_env(dur, attack=0.0008, tau=0.05)
    sizzle = highpass(noise(dur), 5200) * exp_env(dur, attack=0.0006, tau=0.028)
    return 0.65 * body + 0.85 * sizzle


def _fit(x, n):
    x = np.asarray(x, dtype=float)
    if len(x) >= n:
        return x[:n]
    return np.concatenate([x, np.zeros(n - len(x))])


def boom(dur=1.0, f0=190.0, f1=48.0, tau=0.26):
    """둔탁한 대형 타격 — 낮게 떨어지는 몸통 + 터지는 잡음."""
    n = n_of(dur)
    body = thump(f0, f1, dur, tau=tau)
    blast = lowpass(noise(dur * 0.8), 2400) * exp_env(dur * 0.8, attack=0.0012, tau=0.10)
    punch = sine(150.0, 0.12) * exp_env(0.12, attack=0.001, tau=0.03)
    return 0.9 * body + 0.7 * _fit(blast, n) + 0.5 * _fit(punch, n)


def rumble(dur, tau=0.5, fc=120.0):
    """땅이 울리는 낮은 잔향."""
    return lowpass(noise(dur), fc) * exp_env(dur, attack=0.004, tau=tau)


def wind(dur, f_lo=280.0, f_hi=2600.0, curve=1.6, wobble=0.35):
    """바람 — 대역이 오르내리는 잡음 + 출렁임."""
    def g(f, t):
        fc = f_lo + (f_hi - f_lo) * (t / dur) ** (1.0 / curve)
        return (1.0 / np.sqrt(1.0 + (fc / np.maximum(f, 1.0)) ** 2)) \
            / np.sqrt(1.0 + (f / max(fc, 1.0)) ** 2)
    x = time_varying(noise(dur), g)
    return x * (1.0 - wobble + wobble * smooth_noise(n_of(dur), 0.18))


def whistle(f0, f1, dur, curve=1.0, rate=5.5, depth=0.02, attack=0.03):
    """휘파람·바람 소리 — 미끄러지는 가는 음."""
    f = vibrato(sweep(f0, f1, dur, curve=curve), dur, rate=rate, depth=depth)
    return sine(f, dur) * adsr_env(dur, a=attack, d=0.2, s=0.8, r=0.25)


def wail(f0, f1, dur, freqs=(620.0, 1080.0, 2400.0), gains=(0.9, 0.5, 0.2), attack=0.12):
    """유령의 울음 — 목소리 공명을 지난 거친 파형."""
    f = vibrato(sweep(f0, f1, dur, curve=0.8), dur, rate=4.6, depth=0.05)
    src = 0.6 * saw(f, dur, harmonics=10) + 0.5 * sine(f / 2, dur)
    src = formant(src, freqs, gains)
    return src * adsr_env(dur, a=attack, d=0.2, s=0.75, r=0.3)


def bubble(f0, f1, dur=0.09, tau=0.03):
    """보글 — 물약 속 기포."""
    f = sweep(f0, f1, dur, curve=0.5)
    return sine(f, dur) * exp_env(dur, attack=0.002, tau=tau)


def flap(dur=0.18):
    """날갯짓 — 낮게 퍼지는 바람 한 번."""
    x = bandpass(noise(dur), 260.0, 2300.0)
    return x * exp_env(dur, attack=0.012, tau=0.05)


def hoot(f, dur=0.26):
    """부엉이 울음 — 둥근 두 음."""
    return (0.85 * sine(f, dur) + 0.14 * triangle(f * 1.5, dur, harmonics=5)) \
        * adsr_env(dur, a=0.05, d=0.12, s=0.6, r=0.10)


def timp(f, dur=0.9, tau=0.30):
    """팀파니 — 낮게 울리는 가죽 북."""
    return 0.9 * thump(f * 1.7, f, dur, tau=tau) \
        + 0.45 * lowpass(noise(dur), 320) * exp_env(dur, attack=0.002, tau=tau * 0.4)


# ---------------------------------------------------------------- 맑은(잡음 없는) 악기
#
# 3·6·8번 주문은 폰 스피커에서 '지지지직' 하는 잡음이 거슬렸다. 원인은 바람·눈보라·
# 기포를 만들던 백색/대역 잡음이었다. 아래 악기들은 사인·배음만 써서 같은 장면을
# 맑게 표현한다. 배음은 8kHz 아래로 자른다(폰 스피커 대역, 치찰음 방지).

def clean_bell(freq, dur, tau=0.30, partials=((1.0, 1.0), (2.0, 0.24), (3.0, 0.09)), cap=8000.0):
    """잡음 없이 배음만 — 맑게 울리는 종."""
    keep = tuple((m, g) for m, g in partials if freq * m <= cap)
    return bell(freq, dur, tau=tau, partials=keep)


def glock(freq, dur=0.80, tau=0.24):
    """글로켄슈필 — 쇠 막대를 때린 영롱한 소리."""
    return clean_bell(freq, dur, tau=tau, partials=((1.0, 1.0), (2.76, 0.22), (5.4, 0.05)))


def kalimba(freq, dur=0.80, tau=0.28):
    """칼림바 — 엄지로 튕긴 둥글고 맑은 소리."""
    return clean_bell(freq, dur, tau=tau, partials=((1.0, 1.0), (3.01, 0.13), (5.9, 0.04)))


def crystal(freq, dur=1.0, tau=0.44):
    """크리스탈 벨 — 오래 남는 맑은 유리 울림(배음은 정수배로만)."""
    return clean_bell(freq, dur, tau=tau, partials=((1.0, 1.0), (2.0, 0.17), (3.0, 0.06), (4.0, 0.025)))


def flute(f0, f1, dur, attack=0.08, release=0.18, vib=0.006, harm=(1.0, 0.10, 0.04), curve=1.0):
    """플루트·오카리나 — 잡음 없는 숨결 (사인 + 옅은 배음, 부드러운 비브라토)."""
    n = n_of(dur)
    f = vibrato(sweep(f0, f1, dur, curve=curve), dur, rate=5.0, depth=vib, delay=attack * 0.5)
    out = np.zeros(n)
    for k, g in enumerate(harm, start=1):
        if np.max(f) * k > 8000:
            break
        out += g * np.sin(phase_of(f * k))
    return out * adsr_env(dur, a=attack, d=0.12, s=0.82, r=release)


def tone_tick(freq, dur=0.014, tau=0.005):
    """잡음 없는 '톡' — 아주 짧은 사인 한 알 (유리·얼음이 부딪히는 순간)."""
    n = n_of(dur)
    tt = np.arange(n) / SR
    return np.sin(TWO_PI * freq * tt) * np.exp(-tt / tau) * np.clip(tt / 0.0008, 0.0, 1.0)


def pop(f0, f1, dur=0.08, tau=0.03, curve=0.6):
    """물방울 '뾱' — 피치가 오르내리는 순수 사인."""
    return sine(sweep(f0, f1, dur, curve=curve), dur) * exp_env(dur, attack=0.002, tau=tau)


# 인코더(mp3)가 시작에 붙이는 지연 — 이만큼 앞을 비워 두었다가 저장할 때 덜어 낸다.
# (측정: 300ms 에 둔 클릭이 디코딩 뒤 325ms 에 나온다 = 25ms)
LEAD = 0.025


def master(x, hp=46.0, lp=13000.0):
    """폰 스피커에서 또렷하게 — 들리지 않는 초저역과 거친 초고역을 덜어 낸다.

    예전엔 15.5kHz 까지 남겼는데, 그 대역의 잡음·양자화 성분이 작은 스피커에서
    '찢어지는' 소리로 들려 13kHz 로 낮췄다.
    """
    return lowpass(highpass(x, hp), lp)


def tame_peaks(x, thr=0.60, atk=0.004, rel=0.10):
    """가장 센 순간만 둥글게 눌러, 전체 음량을 올릴 수 있게 한다.

    아주 짧은 '톡'이 몇 개 겹치면 순간 피크만 높아져 RMS 음량을 못 올린다.
    그 순간을 4~5dB 만 부드럽게 눌러 나머지를 키우는 리미터다.
    """
    x = np.asarray(x, dtype=float)
    x = x / (peak(x) + 1e-9)
    env = np.abs(x)
    gain = np.ones(len(x))
    r = math.exp(-1.0 / (rel * SR))
    g = 0.0
    for i in range(len(env)):
        v = env[i]
        g = v if v > g else r * g + (1.0 - r) * v
        gain[i] = min(1.0, thr / max(g, 1e-9))
    look = max(1, int(atk * SR))
    gain = np.minimum.reduce([np.roll(gain, k) for k in range(0, look + 1)])
    return x * gain


class Track(object):
    """한 소리를 초가 아니라 '연출 프레임(ms)'에 맞춰 쌓는 그릇."""

    def __init__(self, dur):
        self.dur = float(dur)
        self.x = np.zeros(n_of(dur + LEAD))

    def add(self, seg, at_ms, gain=0.5):
        place(self.x, norm(np.asarray(seg, dtype=float), gain), LEAD + at_ms / 1000.0)
        return self

    def mix(self, seg, at_ms):
        place(self.x, np.asarray(seg, dtype=float), LEAD + at_ms / 1000.0)
        return self

    def done(self, tail=0.10):
        return master(reverb(self.x, tail=tail))


# ---------------------------------------------------------------- 주문 8 + 동작 소리

def s_spell1():
    """#1 용용이의 분노 — 2.42s
    VFX: 0.00 용이 솟아오르며 포효·화면 번쩍 / 0.90 첫 고리 / 1.13 화염 폭발(타격)
         1.56 두 번째 불티 / 1.98 마지막 불꽃.
    """
    T = Track(2.42)

    # 0.00 불길이 솟으며 화면이 번쩍 — 용이 밀려 올라오는 첫 타격
    T.add(thump(130, 62, 0.40, tau=0.11), 0, 0.34)
    T.add(wind(0.45, 500.0, 4200.0, curve=2.2, wobble=0.5) * exp_env(0.45, attack=0.004, tau=0.13), 0, 0.24)
    # 0.00~ 들이켜는 숨 (용이 화면 아래에서 올라온다)
    inh = bandpass(noise(0.55), 420.0, 3600.0)
    itt = np.arange(len(inh)) / SR
    inh *= np.clip(itt / 0.18, 0.0, 1.0) ** 1.6 * np.exp(-np.maximum(itt - 0.22, 0.0) / 0.20)
    T.add(inh, 0, 0.24)

    # 0.05~1.05 낮게 끓는 포효 (56→96Hz) — 1.13 타격 직전에 힘을 모은다.
    #  예전엔 tanh 로 세게 찌그려져 폰 스피커에서 '찢어지는' 소리가 났다 → 부드럽게.
    gd = 1.06
    gf = vibrato(sweep(56, 96, gd, curve=0.75), gd, rate=6.8, depth=0.10)
    growl = np.tanh((saw(gf, gd, harmonics=14) + 0.55 * square(gf * 0.5, gd, harmonics=5)) * 1.05) * 0.62
    growl = lowpass(growl, 1400) + 0.8 * formant(lowpass(saw(gf, gd, harmonics=10), 1600),
                                                 (480.0, 1150.0, 2400.0), (0.8, 0.5, 0.2))
    growl *= adsr_env(gd, a=0.03, d=0.20, s=0.88, r=0.18)
    T.add(growl, 20, 0.42)

    # 0.12~1.10 이글거리는 불길 (위로 솟는 대역) + 불티
    fl = wind(1.0, 700.0, 6200.0, curve=0.8, wobble=0.45)
    fl *= np.clip(np.arange(n_of(1.0)) / SR / 0.35, 0.0, 1.0)
    T.add(fl, 120, 0.30)
    crack = np.zeros(n_of(2.30))
    for at in RNG.uniform(0.14, 2.30, 70):
        place(crack, click_burst(0.010, tone=RNG.uniform(1700, 3800), tau=0.0022) * RNG.uniform(0.15, 1.0), at)
    T.add(lowpass(highpass(crack, 900), 6000), 0, 0.20)

    # 0.90 첫 고리 — 용이 목을 젖히는 순간
    T.add(boom(0.45, 240, 90, tau=0.10), 900, 0.30)

    # 1.13 타격 — 화염 폭발. 이 소리의 가장 큰 순간.
    T.add(boom(1.15, 195, 46, tau=0.30), 1130, 0.92)
    T.add(highpass(noise(1.0), 3600) * exp_env(1.0, attack=0.003, tau=0.24), 1132, 0.22)
    T.add(rumble(1.0, tau=0.42, fc=150), 1140, 0.34)

    # 1.56 두 번째 불티 (VFX 재폭발)
    T.add(boom(0.62, 170, 60, tau=0.16), 1560, 0.42)
    T.add(shard_cloud(0.5, 10, 2400, 7000), 1565, 0.10)

    # 1.98 마지막 불꽃 — 짧게 번쩍이고 잦아든다
    T.add(wind(0.34, 900, 5200, curve=0.6, wobble=0.5), 1980, 0.20)
    T.add(boom(0.40, 150, 70, tau=0.12), 1980, 0.24)
    return T.done(tail=0.08)


def s_spell2():
    """#2 어둠의 정령 — 2.42s
    VFX: 0.12~ 유령 4마리가 기어올라옴 / 0.90 검은 고리·유령의 울음
         1.15 생명 구슬이 상대→나로 0.90s 동안 날아옴(=2.05 도착) / 2.05 도착 반짝.
    """
    T = Track(2.42)

    # 0.00 어둠이 반대로 커진다 (거꾸로 감긴 숨)
    sw = lowpass(noise(0.95), 1400)
    st = np.arange(len(sw)) / SR
    sw *= np.clip(st / 0.85, 0.0, 1.0) ** 2.2
    T.add(sw, 0, 0.30)
    T.add(sine(list(np.linspace(46, 30, n_of(0.95))), 0.95) * exp_env(0.95, attack=0.3, tau=0.6), 0, 0.30)

    # 0.12~1.02 유령의 울음 두 마리 — 아래에서 기어올라온다
    T.add(wind(0.50, 300.0, 2200.0, curve=1.4, wobble=0.45) * exp_env(0.50, attack=0.04, tau=0.20), 100, 0.14)
    T.add(wail(300, 210, 0.90, (640.0, 1150.0, 2500.0), (0.9, 0.5, 0.18), attack=0.18), 120, 0.34)
    T.add(wail(420, 260, 0.72, (520.0, 980.0, 2200.0), (0.7, 0.4, 0.15), attack=0.12), 330, 0.18)

    # 0.90 검은 고리 — 낮은 종과 함께 기운이 모인다
    T.add(bell(82.4, 1.10, tau=0.42, partials=((1.0, 1.0), (2.02, 0.3), (3.0, 0.14))), 900, 0.34)
    T.add(rumble(0.9, tau=0.35, fc=130), 900, 0.22)

    # 1.15~2.05 생명을 빨아들이는 소리 — 점점 높아지며 조여 온다
    sip = bandpass(noise(0.90), 500.0, 3400.0)
    sipv = np.arange(len(sip)) / SR
    sip *= (0.45 + 0.55 * np.sin(TWO_PI * 7.5 * sipv) ** 2) * np.clip(sipv / 0.85, 0.0, 1.0)
    T.add(sip, 1150, 0.26)
    T.add(whistle(240, 900, 0.90, curve=1.6, rate=9.0, depth=0.03), 1150, 0.16)

    # 2.05 도착 — 생명 구슬이 손에 안긴다 (VFX: 반짝임·고리)
    T.add(glass(660.0, 0.7, tau=0.20), 2050, 0.26)
    T.add(glass(990.0, 0.6, tau=0.16), 2080, 0.14)
    T.add(shard_cloud(0.35, 8, 2600, 8000), 2055, 0.10)
    T.add(rumble(0.45, tau=0.20, fc=160), 1150, 0.14)
    return T.done(tail=0.10)


def s_spell3():
    """#3 바람의 정령 — 2.42s (게임 규칙: 내 생명을 회복)
    VFX: 0.00 바람 리본·구름·별이 화면을 쓸고 지나감 / 0.30 첫 고리
         1.20 큰 고리(회복의 정점) / 2.10 하트가 화면을 가득 채움.
    소리: 거친 바람 잡음 대신 — 하프가 아래에서 위로 훑고, 플루트·오카리나가 바람을
    타고 올라가며, 맑은 종이 고리를 맺는다. 잡음 성분은 하나도 넣지 않는다.
    """
    T = Track(2.42)

    # 0.00 하프 상행 글리산도 — 바람이 아래에서 위로 쓸고 지나간다
    for i, f in enumerate((261.63, 329.63, 392.00, 523.25, 659.25, 783.99, 1046.50)):
        T.add(pluck(f, 1.10, tau=0.32, bright=0.50, tick=0.0), 30 + i * 62, 0.115 - i * 0.008)

    # 0.10 플루트가 바람을 타고 올라간다 (연출 '바람이 분다')
    T.add(flute(392.00, 659.25, 1.15, attack=0.10, vib=0.007), 100, 0.26)

    # 0.30 첫 고리 — 오카리나가 받아 주고 맑은 종이 맺힌다
    T.add(flute(523.25, 587.33, 0.90, attack=0.07, vib=0.005, harm=(1.0, 0.12, 0.05)), 300, 0.17)
    T.add(clean_bell(659.25, 1.10, tau=0.40), 300, 0.22)

    # 0.60·0.90·1.50 반짝이는 별 (VFX 의 heart·star)
    for at, f, g in ((600, 1046.50, 0.11), (900, 1318.51, 0.09), (1500, 1174.66, 0.09)):
        T.add(kalimba(f, 0.90, tau=0.30), at, g)

    # 1.20 회복의 정점 — 하프가 다시 훑고 올라가 큰 화음이 맺힌다
    for i, f in enumerate((523.25, 659.25, 783.99, 1046.50, 1318.51)):
        T.add(pluck(f, 1.20, tau=0.38, bright=0.48, tick=0.0), 1120 + i * 34, 0.10)
    T.add(crystal(783.99, 1.30, tau=0.52), 1200, 0.26)
    T.add(crystal(1046.50, 1.20, tau=0.44), 1225, 0.16)
    T.add(flute(659.25, 783.99, 0.80, attack=0.08, vib=0.006), 1180, 0.15)

    # 2.10 하트가 화면을 가득 — 칼림바가 통통 떨어지며 반짝인다
    for i, f in enumerate((1318.51, 1174.66, 1046.50, 880.00)):
        T.add(kalimba(f, 0.70, tau=0.26), 2100 + i * 55, 0.095 - i * 0.013)
    T.add(crystal(1567.98, 0.90, tau=0.34), 2100, 0.11)
    return tame_peaks(T.done(tail=0.10))


def s_spell4():
    """#4 부엉부엉 통신 — 2.42s
    VFX: 0.10~0.96 금빛 부엉이가 날아온다(날갯짓) / 1.06~2.16 투시 광선
         1.10 광선이 켜지며 번쩍 / 1.60 비밀의 돌에서 반짝임.
    """
    T = Track(2.42)

    # 0.10~0.96 날갯짓 네 번 + 부드러운 바람
    for at in (120, 340, 560, 780):
        T.add(flap(0.20), at, 0.20)
    T.add(wind(0.95, 400.0, 3000.0, curve=1.0, wobble=0.5), 80, 0.14)

    # 0.55~0.95 부엉이 울음 "부엉 부엉"
    T.add(hoot(415.3, 0.28), 550, 0.26)
    T.add(hoot(392.0, 0.30), 700, 0.22)

    # 1.00 광선 충전 — 가는 음이 올라간다
    T.add(whistle(660, 1320, 0.30, curve=1.6, attack=0.02), 990, 0.12)

    # 1.10 광선 발현 — 금빛 종소리 (VFX flash)
    T.add(bell(880.0, 1.10, tau=0.34), 1060, 0.34)
    T.add(bell(1320.0, 0.85, tau=0.26), 1090, 0.20)
    T.add(shard_cloud(0.5, 12, 3000, 9000), 1100, 0.10)

    # 1.60 비밀의 돌이 반짝인다
    T.add(glass(1174.7, 0.9, tau=0.24), 1600, 0.16)
    T.add(glass(1760.0, 0.7, tau=0.18), 1660, 0.10)
    T.add(wind(0.7, 1200.0, 6000.0, curve=0.8, wobble=0.4), 1700, 0.10)
    return T.done(tail=0.10)


def s_spell5():
    """#5 번개 폭풍 — 2.42s
    VFX: 낙뢰 0.14 / 0.52 / 0.98(큰 것) / 1.48 / 1.98(큰 것), 그 사이 빗줄기.
    """
    T = Track(2.42)

    # 먹구름이 몰려오는 바람
    T.add(wind(2.10, 200.0, 2600.0, curve=1.2, wobble=0.55), 0, 0.22)
    # 빗줄기
    rain = lowpass(highpass(noise(2.10), 2400), 8000) * 0.6 + bandpass(noise(2.10), 900.0, 4200.0) * 0.5
    T.add(rain, 0, 0.065)

    hits = ((140, 0.90), (520, 0.70), (980, 1.15), (1480, 0.72), (1980, 1.00))
    for at, big in hits:
        # 지직 (먼저) → 우르릉 (같이)
        T.add(zap(0.16, RNG.uniform(2400, 3600), 380), at, 0.34 * big)
        T.add(boom(0.85 if big >= 1.0 else 0.55, 170, 52, tau=0.20), at + 12, 0.60 * big)
        T.add(rumble(1.10 if big >= 1.0 else 0.60, tau=0.30 if big >= 1.0 else 0.16, fc=150), at + 20, 0.34 * big)
        T.add(shard_cloud(0.30, 8, 3000, 9000), at + 8, 0.06)
        if big > 1.0:      # 0.98초의 큰 낙뢰 — 게임에서 가장 아픈 한 방
            T.add(thump(120, 44, 0.9, tau=0.26), at + 14, 0.34)
    return T.done(tail=0.10)


def s_spell6():
    """#6 눈보라 폭풍 — 2.42s
    VFX: 0.00 눈보라가 화면을 휘돈다 / 0.42 첫 고리 / 1.12 상대가 얼어붙는다(큰 파편)
         1.70 잔 파편이 흩어진다.
    소리: 날카로운 고역 바람·파편 잡음 대신 — 글로켄슈필·실로폰·크리스탈 벨이 눈보라를
    만들고, 얼어붙는 순간은 짧은 '톡' 세 알과 얼음 종 화음으로 맑게 친다.
    """
    T = Track(2.42)

    # 0.00 차가운 결정이 위에서 내려온다 — 글로켄슈필 하강 + 긴 얼음 울림
    for i, f in enumerate((2093.00, 1864.66, 1567.98, 1318.51, 1046.50)):
        T.add(glock(f, 0.85, tau=0.26), 20 + i * 48, 0.20 - i * 0.018)
    T.add(crystal(1046.50, 1.60, tau=0.70), 30, 0.16)

    # 0.10 눈보라가 휘돈다 — 실로폰이 빠르게 오르내린다 (잡음 없이)
    scale = (1046.50, 1174.66, 1318.51, 1567.98, 1760.00, 2093.00)
    for i in range(10):
        f = scale[i] if i < 6 else scale[10 - i]
        T.add(glock(f, 0.42, tau=0.16), 100 + i * 96, 0.085)

    # 0.42 첫 고리 — 눈보라가 소용돌이친다
    T.add(glock(1244.51, 1.00, tau=0.30), 420, 0.26)
    T.add(crystal(1864.66, 0.90, tau=0.40), 440, 0.16)

    # 1.12 얼어붙는다 — 짧은 '톡' 세 알이 겹치고 얼음 종 화음이 터진다
    for f in (2637.02, 3135.96, 3520.00):
        T.add(tone_tick(f, 0.022, tau=0.007), 1120, 0.15)
    T.add(boom(0.60, 240, 80, tau=0.16), 1120, 0.34)
    for i, f in enumerate((1046.50, 1244.51, 1567.98, 2093.00)):
        T.add(crystal(f, 1.10, tau=0.40), 1122 + i * 14, 0.13)
    # 얼음이 갈라지는 조각들 — 잡음 대신 아주 짧은 음 여러 개
    for i in range(16):
        f = (2093.00, 2349.32, 2637.02, 3135.96, 3520.00)[i % 5] * RNG.uniform(0.98, 1.02)
        T.add(tone_tick(f, RNG.uniform(0.03, 0.06), tau=RNG.uniform(0.005, 0.011)),
              1124 + RNG.uniform(0, 0.24), RNG.uniform(0.05, 0.11))

    # 1.70 잔 파편이 흩어진다 — 글로켄슈필이 위에서 아래로, 끝에 또각
    for i, f in enumerate((2637.02, 2349.32, 2093.00, 1760.00, 1567.98)):
        T.add(glock(f, 0.55, tau=0.18), 1700 + i * 45, 0.15 - i * 0.018)
    T.add(tone_tick(2793.83, 0.024, tau=0.007), 1700, 0.09)
    return tame_peaks(T.done(tail=0.10))


def s_spell7():
    """#7 불덩이 작렬 (메테오) — 2.42s
    VFX: 0.12~1.18 하늘에서 메테오가 떨어진다(휘파람) / 1.18 착탄 대폭발
         1.56 두 번째 폭발 / 2.00 마지막 잔불.
    """
    T = Track(2.42)

    # 0.12~1.18 떨어지는 휘파람 — 점점 가까워지며 낮아진다
    T.add(whistle(1900, 420, 1.05, curve=1.8, rate=6.0, depth=0.035, attack=0.02), 120, 0.22)
    T.add(wind(1.05, 500.0, 5200.0, curve=2.2, wobble=0.45), 120, 0.26)
    T.add(rumble(1.05, tau=0.6, fc=110), 150, 0.20)
    crack = np.zeros(n_of(2.35))
    for at in RNG.uniform(0.15, 2.32, 60):
        place(crack, click_burst(0.010, tone=RNG.uniform(1500, 3800), tau=0.0024) * RNG.uniform(0.15, 1.0), at)
    T.add(lowpass(highpass(crack, 900), 6000), 0, 0.17)

    # 1.18 착탄 — 이 게임에서 가장 큰 소리
    T.add(boom(1.30, 205, 42, tau=0.34), 1180, 1.00)
    T.add(highpass(noise(1.10), 3000) * exp_env(1.10, attack=0.0015, tau=0.20), 1180, 0.30)
    T.add(rumble(1.20, tau=0.50, fc=120), 1190, 0.42)
    T.add(shard_cloud(0.75, 16, 1800, 7600), 1185, 0.14)

    # 1.56 두 번째 폭발
    T.add(boom(0.70, 165, 58, tau=0.18), 1560, 0.50)
    T.add(rumble(0.80, tau=0.28, fc=160), 1570, 0.24)

    # 2.00 마지막 잔불
    T.add(boom(0.45, 140, 62, tau=0.12), 2000, 0.28)
    T.add(wind(0.35, 800, 4600, curve=0.6, wobble=0.5), 2000, 0.16)
    return T.done(tail=0.08)


def s_spell8():
    """#8 치유의 물약 — 2.42s
    VFX: 0.00 병이 떠올라 끓는다 / 1.25 병이 터진다(유리 파편 + 회복 오라)
         1.75 회복의 물결 / 2.20 하트가 피어오른다.
    소리: 노이즈성 거품 대신 — 순수 사인 물방울 '뾱·뾱·뾱'(피치가 올라간다)과
    칼림바·하프 아르페지오, 따뜻한 회복 화음으로 깨끗하게.
    """
    T = Track(2.42)

    # 0.00 물약이 끓는다 — 물방울이 점점 높은 음으로 '뾱·뾱·뾱'
    for i in range(13):
        at = 40 + i * 86 + RNG.uniform(-10, 10)
        f0 = 300.0 + 24.0 * i
        T.add(pop(f0, f0 * RNG.uniform(1.5, 1.9), 0.075, tau=0.028), at, 0.30 - 0.012 * i)

    # 0.15 따뜻한 화음이 병을 감싼다 (사인만)
    for i, f in enumerate((523.25, 659.25, 783.99)):
        T.add(sine(f, 1.10) * adsr_env(1.10, a=0.30, d=0.2, s=0.78, r=0.35), 150 + i * 30, 0.055)

    # 0.45~ 칼림바 아르페지오 — 물약이 반짝인다
    for i, f in enumerate((783.99, 1046.50, 1318.51, 1046.50)):
        T.add(kalimba(f, 0.80, tau=0.30), 450 + i * 150, 0.085)

    # 1.25 병이 터진다 — 잡음 없는 '톡'과 맑은 유리 종 화음
    for f in (2637.02, 3135.96):
        T.add(tone_tick(f, 0.022, tau=0.006), 1250, 0.20)
    T.add(pop(900.0, 300.0, 0.16, tau=0.055), 1250, 0.26)
    for i, f in enumerate((523.25, 659.25, 783.99, 1046.50)):
        T.add(crystal(f, 1.15, tau=0.42), 1252 + i * 12, 0.16 - i * 0.02)

    # 1.30~ 회복의 차임 (따뜻하게 올라가는 네 음)
    for i, f in enumerate((523.25, 659.25, 783.99, 1046.50)):
        T.add(clean_bell(f, 1.10, tau=0.40), 1300 + i * 95, 0.22 - i * 0.03)

    # 1.75 회복의 물결 — 하프가 위로 훑는다
    for i, f in enumerate((523.25, 659.25, 783.99, 1046.50)):
        T.add(pluck(f, 0.90, tau=0.30, bright=0.50, tick=0.0), 1750 + i * 55, 0.085)

    # 2.20 하트가 피어오른다 — 칼림바·크리스탈 반짝임
    for i, f in enumerate((1318.51, 1567.98, 2093.00)):
        T.add(kalimba(f, 0.70, tau=0.26), 2200 + i * 50, 0.075 - i * 0.012)
    T.add(crystal(1567.98, 0.95, tau=0.36), 2200, 0.11)
    return tame_peaks(T.done(tail=0.10))


def s_fail():
    """주문 실패 — 뿅 하고 꺼지는 소리. VFX(1.5s): 회색 연기·휘청."""
    T = Track(0.95)

    f = vibrato(sweep(420, 120, 0.45, curve=1.2), 0.45, rate=9.0, depth=0.05)
    wah = triangle(f, 0.45, harmonics=5) * adsr_env(0.45, a=0.01, d=0.08, s=0.7, r=0.25)
    wah = wah + 0.35 * lowpass(square(f * 0.5, 0.45, harmonics=4), 900) * adsr_env(0.45, a=0.02, d=0.1, s=0.5, r=0.3)
    T.add(wah, 0, 0.30)

    fizz = highpass(noise(0.55), 2600) * exp_env(0.55, attack=0.03, tau=0.16)
    T.add(fizz, 60, 0.18)
    T.add(thump(220, 95, 0.22, tau=0.075), 330, 0.40)
    for at in RNG.uniform(0.34, 0.52, 5):
        T.add(click_burst(0.008, tone=RNG.uniform(1800, 3600), tau=0.0022), at, 0.16)
    T.add(rumble(0.55, tau=0.18, fc=180), 330, 0.16)
    return T.done(tail=0.06)


def s_damage():
    """생명(하트)을 잃는다 — 둔탁한 타격 + 돌이 갈라지는 소리 + 낮게 가라앉는 한숨."""
    T = Track(0.95)

    # 0.00 퍽 — 배에 맞는 둔탁한 한 방
    T.add(boom(0.55, 210, 58, tau=0.14), 0, 0.80)
    # 돌이 갈라진다 (VFX 의 심장이 꺼지는 느낌)
    T.add(highpass(noise(0.16), 3000) * exp_env(0.16, attack=0.001, tau=0.045), 20, 0.26)
    for at, f in ((30, 2400.0), (70, 1900.0), (105, 1500.0)):
        T.add(glass(f, 0.25, tau=0.06), at, 0.16)
    # 0.18 낮게 가라앉는 신음
    T.add(wail(260, 140, 0.55, (420.0, 780.0, 1600.0), (0.8, 0.4, 0.15), attack=0.04), 150, 0.16)
    T.add(rumble(0.60, tau=0.22, fc=150), 30, 0.22)
    return T.done(tail=0.06)


def s_heal():
    """생명(하트)을 되찾는다 — 따뜻하게 올라가는 세 음과 반짝임."""
    T = Track(1.05)

    T.add(wind(0.55, 600.0, 4000.0, curve=0.8, wobble=0.4) * exp_env(0.55, attack=0.10, tau=0.30), 0, 0.12)
    for i, f in enumerate((659.25, 880.0, 1046.5)):
        T.add(bell(f, 0.95, tau=0.30), i * 75, 0.26)
    T.add(bell(1318.5, 0.9, tau=0.24), 240, 0.14)
    T.add(shard_cloud(0.45, 9, 2600, 8000), 120, 0.07)
    return T.done(tail=0.08)


def s_win():
    """게임 승리 — 팡파르 (VFX win 2.1s: 금빛 폭죽·색종이)."""
    T = Track(2.20)

    def brass(f, d, amp=0.5):
        body = saw(f, d, harmonics=8) + 0.5 * saw(f * 1.003, d, harmonics=6)
        body = lowpass(body, 3400)
        body *= adsr_env(d, a=0.012, d=0.20, s=0.60, r=min(0.3, d * 0.5))
        return norm(body, amp)

    # 0.00 팀파니 한 방 + 팡파르 (도-미-솔)
    T.add(timp(55.0, 0.9, 0.28), 0, 0.40)
    for i, f in enumerate((523.25, 659.25, 783.99)):
        T.add(brass(f, 0.30), 20 + i * 90, 0.26)
    # 0.32 마지막 화음 (도미솔도) — 길게
    for f, a in ((523.25, 0.30), (659.25, 0.24), (783.99, 0.22), (1046.5, 0.18)):
        T.add(brass(f, 1.45), 320, a)
    T.add(timp(55.0, 1.0, 0.30), 320, 0.34)
    T.add(timp(82.4, 0.9, 0.26), 340, 0.20)
    # 반짝이는 마무리 (색종이)
    for i, f in enumerate((1568.0, 2093.0, 2637.0, 3136.0)):
        T.add(glass(f, 0.7, tau=0.20), 900 + i * 70, 0.12)
    T.add(shard_cloud(1.1, 22, 2400, 9500), 940, 0.09)
    return T.done(tail=0.14)


def s_lose():
    """게임 패배 — 아쉬운 하강음. 힘없이 내려앉는 트롬본과 낮은 북."""
    T = Track(1.80)

    # 0.00 뚱 — 낮은 북
    T.add(timp(49.0, 0.9, 0.26), 0, 0.34)
    # 0.10~ 하강하는 두 음 (라→도 아래)
    for at, f0, f1, d in ((100, 392.0, 311.1, 0.55), (620, 311.1, 196.0, 0.85)):
        f = vibrato(sweep(f0, f1, d, curve=0.7), d, rate=4.0, depth=0.02)
        body = lowpass(saw(f, d, harmonics=9), 2200)
        body = body + 0.4 * formant(body, (520.0, 900.0), (0.6, 0.3))
        body *= adsr_env(d, a=0.03, d=0.18, s=0.7, r=0.35)
        T.add(body, at, 0.30)
    # 1.45 아쉬운 한숨
    T.add(wind(0.60, 900.0, 2200.0, curve=0.6, wobble=0.5) * exp_env(0.60, attack=0.08, tau=0.25), 1200, 0.10)
    T.add(rumble(0.9, tau=0.30, fc=140), 620, 0.18)
    return T.done(tail=0.10)


def s_turn():
    """차례 넘기기 — 폰을 건네는 짧은 바람과 두 음."""
    T = Track(0.80)

    T.add(bandpass(noise(0.30), 800.0, 4000.0) * exp_env(0.30, attack=0.03, tau=0.10), 0, 0.12)
    T.add(pluck(440.0, 0.28, tau=0.10, bright=0.5), 40, 0.16)
    T.add(pluck(659.25, 0.34, tau=0.12, bright=0.55), 160, 0.14)
    T.add(bell(880.0, 0.55, tau=0.20), 260, 0.10)
    return T.done(tail=0.06)


def s_stone():
    """마법 돌 고르기 — 유리처럼 맑은 '딸깍'."""
    T = Track(0.18)

    T.add(click_burst(0.02, tone=2100, tau=0.005), 0, 0.42)
    T.add(glass(1760.0, 0.13, tau=0.035), 6, 0.24)
    T.add(thump(600, 420, 0.06, tau=0.02), 2, 0.16)
    return T.done(tail=0.03)


def s_dice():
    """주사위 데굴데굴 — 여러 번 부딪히고 마지막에 또각."""
    T = Track(0.95)

    times = [0.00, 0.085, 0.16, 0.235, 0.33, 0.44, 0.58]
    for i, at in enumerate(times):
        last = i == len(times) - 1
        body = click_burst(0.02, tone=RNG.uniform(900, 1900), tau=0.006 if last else 0.004) * (1.0 if last else RNG.uniform(0.45, 0.85))
        knock = lowpass(noise(0.02), 1800) * exp_env(0.02, attack=0.0008, tau=0.008) * (0.9 if last else 0.5)
        T.add(body * 0.8 + knock * 0.9, at * 1000, 0.42 if last else 0.28)
    T.add(bandpass(noise(0.6), 800.0, 4000.0) * exp_env(0.6, attack=0.04, tau=0.25), 0, 0.10)
    return T.done(tail=0.04)


def s_victory():
    """한 판 승리 — 짧은 팡파르 (판이 끝나면 울린다)."""
    T = Track(2.00)

    def brass(f, d, amp=0.5):
        body = saw(f, d, harmonics=8) + 0.5 * saw(f * 1.003, d, harmonics=6)
        body = lowpass(body, 3200)
        body *= adsr_env(d, a=0.012, d=0.20, s=0.55, r=min(0.3, d * 0.5))
        return norm(body, amp)

    for i, f in enumerate((523.25, 659.25, 783.99, 1046.5)):
        T.add(brass(f, 0.34, 0.26), i * 95, 0.26)

    for f, a in ((523.25, 0.30), (659.25, 0.24), (783.99, 0.22), (1046.5, 0.18)):
        T.add(brass(f, 1.15, a), 400, a)
    for i, f in enumerate((1568.0, 2093.0, 2637.0, 3136.0)):
        T.add(bell(f, 0.55, tau=0.22), 950 + i * 60, 0.13)
    return T.done(tail=0.20)


def s_click():
    """버튼 누르는 소리 — 아주 짧은 나무 두드림."""
    T = Track(0.10)

    body = sine(1250, 0.05) * exp_env(0.05, attack=0.0015, tau=0.012)
    tick = highpass(noise(0.05), 2500) * exp_env(0.05, attack=0.0006, tau=0.005)
    T.add(body * 0.7 + tick * 0.5, 4, 0.55)
    return T.x


def s_start():
    """새 게임 시작 — 올라가는 세 음과 반짝임."""
    T = Track(0.85)

    for i, f in enumerate((523.25, 659.25, 783.99)):
        T.add(bell(f, 0.5, tau=0.22), i * 85, 0.35)
    T.add(bell(1046.5, 0.6, tau=0.26), 255, 0.20)
    T.add(highpass(noise(0.5), 5000) * exp_env(0.5, attack=0.05, tau=0.18), 150, 0.08)
    T.add(whistle(392, 784, 0.5, curve=0.9, attack=0.06), 60, 0.07)
    return T.done(tail=0.08)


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
    "damage": s_damage,
    "heal": s_heal,
    "win": s_win,
    "lose": s_lose,
    "victory": s_victory,
    "turn": s_turn,
    "stone": s_stone,
    "dice": s_dice,
    "click": s_click,
    "start": s_start,
}

# ---------------------------------------------------------------- 연출과의 약속
#
# beats: src/vfx.js 가 실제로 그리는 순간(ms). impact: 화면이 가장 크게 터지는 순간.
# test/test_sounds.py 가 mp3 를 다시 풀어 이 시각에 실제로 소리가 나는지 잰다.

SYNC = {
    "spell1": {"ms": 2420, "impact": 1130, "beats": [
        ("용 등장·포효", 0), ("첫 고리", 900), ("화염 폭발", 1130), ("재폭발", 1560), ("마지막 불티", 1980)]},
    "spell2": {"ms": 2420, "impact": None, "beats": [
        ("유령 기어오름", 120), ("검은 고리·울음", 900), ("생명 빨아들이기", 1150), ("생명 구슬 도착", 2050)]},
    "spell3": {"ms": 2420, "impact": None, "beats": [
        ("바람이 분다", 100), ("첫 고리", 300), ("회복의 정점", 1200), ("하트 가득", 2100)]},
    "spell4": {"ms": 2420, "impact": None, "beats": [
        ("날갯짓", 120), ("부엉이 울음", 550), ("투시 광선", 1060), ("비밀의 돌 반짝", 1600)]},
    "spell5": {"ms": 2420, "impact": 980, "beats": [
        ("첫 낙뢰", 140), ("두 번째", 520), ("큰 낙뢰", 980), ("네 번째", 1480), ("마지막 큰 낙뢰", 1980)]},
    "spell6": {"ms": 2420, "impact": 1120, "beats": [
        ("눈보라", 100), ("첫 고리", 420), ("얼어붙는다", 1120), ("잔 파편", 1700)]},
    "spell7": {"ms": 2420, "impact": 1180, "beats": [
        ("메테오 낙하", 120), ("착탄 대폭발", 1180), ("두 번째 폭발", 1560), ("잔불", 2000)]},
    "spell8": {"ms": 2420, "impact": 1250, "beats": [
        ("물약이 끓는다", 20), ("병이 터진다", 1250), ("회복의 차임", 1300), ("하트 피어오름", 2200)]},
    "fail": {"ms": 950, "impact": 330, "beats": [("뿅 꺼짐", 0), ("툭", 330)]},
    "damage": {"ms": 950, "impact": 0, "beats": [("퍽", 0), ("신음", 150)]},
    "heal": {"ms": 1050, "impact": None, "beats": [("차임", 0), ("반짝", 240)]},
    "win": {"ms": 2200, "impact": 320, "beats": [("팡파르", 20), ("화음", 320), ("색종이", 940)]},
    "lose": {"ms": 1800, "impact": None, "beats": [("뚱", 0), ("하강음", 100), ("한숨", 1200)]},
    "victory": {"ms": 2000, "impact": None, "beats": [("팡파르", 0), ("화음", 400)]},
    "turn": {"ms": 800, "impact": None, "beats": [("건네는 바람", 0), ("두 음", 160)]},
    "stone": {"ms": 180, "impact": 0, "beats": [("딸깍", 0)]},
    "dice": {"ms": 950, "impact": 580, "beats": [("데굴", 0), ("마지막 또각", 580)]},
    "click": {"ms": 100, "impact": 4, "beats": [("톡", 4)]},
    "start": {"ms": 850, "impact": None, "beats": [("첫 음", 0), ("셋째 음", 170)]},
}

# 소리마다 다른 목표 음량 — 겹쳐도 서로를 덮지 않게 (RMS dB).
# 폰 스피커에서 배경 음악·효과음·시스템 소리가 한꺼번에 합쳐지므로, 예전보다
# 3.5dB 내려 여유(헤드룸)를 두었다. 절대 피크는 fit_level 의 ceiling(0.60)이 막는다.
SOUND_RMS = {
    "spell1": -19.0, "spell2": -20.0, "spell3": -20.5, "spell4": -20.0,
    "spell5": -19.0, "spell6": -19.5, "spell7": -18.0, "spell8": -19.5,
    "fail": -21.5, "damage": -18.5, "heal": -21.5, "win": -18.5, "lose": -20.5,
    "victory": -19.5, "turn": -25.5, "stone": -27.5, "dice": -22.5,
    "click": -28.5, "start": -22.5,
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


def fit_level(x, rms_db, ceiling=0.60):
    """피크가 아니라 '들리는 크기(RMS)'를 맞춘다 — 소리끼리 균형이 서게.

    ceiling 은 절대 피크의 상한이다. 폰 스피커에서 배경 음악과 효과음이 겹쳐도
    합쳐진 출력이 0dB 를 넘지 않도록 0.60(-4.4dB) 에서 넉넉히 남긴다.
    """
    x = x - np.mean(x)
    cur = rms(x)
    target = 10 ** (rms_db / 20.0)
    x = x * (target / cur)
    pk = peak(x)
    if pk > ceiling:
        x = x * (ceiling / pk)
    return x


def write_wav(path, x, rms_db=-16.0):
    x = np.asarray(x, dtype=float)
    cut = min(len(x) - 1, int(LEAD * SR))
    x = x[cut:]                      # 인코더가 붙일 지연을 미리 덜어 낸다
    x = trim_tail(x - np.mean(x))
    x = fit_level(x, rms_db)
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
        "-c:a", "libmp3lame", "-b:a", "192k", "-ar", str(SR), "-ac", "1",
        "-write_xing", "0", "-id3v2_version", "0",
        str(mp3_path),
    ]
    subprocess.run(cmd, check=True)
    wav_path.unlink()


def report(name, mp3_path):
    """파일 길이·크기·시간별 음량·밝기 + 연출 시각에 소리가 있는지."""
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
    print(f"  {name:8s} {dur:4.2f}s {size/1024:5.1f}KB  " + "  ".join(
        f"{t:4.2f}s {db:5.1f}dB {c/1000:4.1f}k" for t, db, c in rows))
    sync = SYNC.get(name)
    if sync:
        env = np.abs(x)
        win = int(0.02 * SR)
        e = np.array([np.sqrt(np.mean(env[i:i + win] ** 2)) + 1e-9
                      for i in range(0, max(1, len(env) - win), win)])
        et = np.arange(len(e)) * 0.02
        marks = []
        for label, ms in sync["beats"]:
            t = ms / 1000.0
            k = int(np.argmin(np.abs(et - t)))
            marks.append(f"{label} {ms}ms {20*math.log10(e[max(0,k-2):k+4].max()):.1f}dB")
        print(f"           연출 " + " · ".join(marks))


def main():
    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg 가 필요합니다")
    OUT.mkdir(parents=True, exist_ok=True)
    print(f"효과음 {len(SOUNDS)}개를 {OUT} 에 만듭니다 (연출 2.4초에 맞춤)")
    tmp = OUT / "_tmp.wav"
    for name, fn in SOUNDS.items():
        x = fn()
        write_wav(tmp, x, SOUND_RMS.get(name, -16.0))
        mp3 = OUT / f"{name}.mp3"
        encode(tmp, mp3)
        report(name, mp3)
    total = sum((OUT / f"{n}.mp3").stat().st_size for n in SOUNDS)
    print(f"합계 {total/1024:.1f}KB")


if __name__ == "__main__":
    main()
