#!/usr/bin/env python3
"""아브라카왓 배경 음악 — 신비롭고 포근한 8마디 루프를 만들어 sounds/bgm.mp3 로.

게임 위에 계속 흐르는 음악이라 조용하고 방해되지 않아야 하고, 끝과 처음을
이어 붙였을 때 티가 나지 않아야 한다. 그래서
- 모든 소리를 '둥근 자리(wrap)'에 놓아 끝을 넘어가면 처음으로 돌아가게 하고,
- 리버브도 원형 합성곱(circular convolution)으로 꼬리를 시작점에 감아 두고,
- 공기 소리는 앞뒤를 교차 페이드해 이어 붙인다.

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

BPM = 84.0
BEAT = 60.0 / BPM            # 0.714s
BAR = BEAT * 4               # 2.857s
BARS = 8
LOOP = BAR * BARS            # 22.86s
N = int(round(LOOP * SR))
TWO_PI = 2.0 * math.pi

# 8마디 화음 (Am F C G Am F Dm E) — 마지막 E가 처음 Am으로 부드럽게 이어진다
CHORDS = [
    ("Am", [220.00, 261.63, 329.63, 440.00]),
    ("F", [174.61, 220.00, 261.63, 349.23]),
    ("C", [196.00, 261.63, 329.63, 392.00]),
    ("G", [196.00, 246.94, 293.66, 392.00]),
    ("Am", [220.00, 261.63, 329.63, 440.00]),
    ("F", [174.61, 220.00, 261.63, 349.23]),
    ("Dm", [146.83, 174.61, 220.00, 293.66]),
    ("E", [164.81, 207.65, 246.94, 329.63]),
]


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


def pad_note(freq, dur, amp=1.0, attack=0.7, release=0.9):
    n = n_of(dur)
    tt = np.arange(n) / SR
    vib = 1.0 + 0.0022 * np.sin(TWO_PI * 4.4 * tt + RNG.uniform(0, 6))
    out = np.zeros(n)
    for det in (-0.0015, 0.0, 0.0018):
        f = freq * (1.0 + det) * vib
        out += np.sin(TWO_PI * np.cumsum(f) / SR)
        out += 0.22 * np.sin(TWO_PI * np.cumsum(f * 2) / SR)
        out += 0.10 * np.sin(TWO_PI * np.cumsum(f * 3) / SR)
    out /= 3.0
    env = np.ones(n)
    a = min(n // 2, int(attack * SR))
    r = min(n // 2, int(release * SR))
    if a > 1:
        env[:a] = np.linspace(0.0, 1.0, a) ** 1.6
    if r > 1:
        env[-r:] *= np.linspace(1.0, 0.0, r) ** 1.4
    # 천천히 출렁이는 숨결
    env *= 0.86 + 0.14 * np.sin(TWO_PI * tt / max(dur, 0.1) + RNG.uniform(0, 6))
    return amp * out * env


def soft_lowpass(x, fc=2600, order=2):
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1.0 / SR)
    spec *= 1.0 / np.sqrt(1.0 + (f / fc) ** (2 * order))
    return np.fft.irfft(spec, n=len(x))


def reverb_ir(seconds=1.1, tau=0.3, predelay=0.02):
    n = n_of(seconds)
    tt = np.arange(n) / SR
    ir = RNG.standard_normal(n) * np.exp(-tt / tau)
    ir = soft_lowpass(ir, 5200)
    fade_edges(ir, 1.0, 40.0)
    pre = int(predelay * SR)
    ir = np.concatenate([np.zeros(pre), ir])
    return ir / (np.sqrt(np.sum(ir ** 2)) + 1e-9)


def circ_reverb(x, wet=0.35, ir=None):
    """원형 합성곱 — 리버브 꼬리가 곡 끝에서 시작점으로 감긴다."""
    ir = ir if ir is not None else reverb_ir()
    n = len(x)
    nfft = 1 << (n + len(ir) - 1).bit_length()
    full = np.fft.irfft(np.fft.rfft(x, nfft) * np.fft.rfft(ir, nfft), nfft)
    out = full[:n].copy()
    tail = full[n:n + len(ir) - 1]
    out[:len(tail)] += tail
    return (1.0 - wet) * x + wet * out * 3.2


def airy_noise(level=0.012):
    """앞뒤를 교차 페이드해 이어 붙이는 공기 소리."""
    x = RNG.standard_normal(N)
    x = soft_lowpass(x, 6500)
    # 3~9kHz 대역만 남긴다
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(N, 1.0 / SR)
    band = 1.0 / np.sqrt(1.0 + (3000.0 / np.maximum(f, 1)) ** 4) / np.sqrt(1.0 + (f / 9000.0) ** 4)
    x = np.fft.irfft(spec * band, n=N)
    x /= (np.max(np.abs(x)) + 1e-9)
    # 출렁임: 루프 길이 안에서 정수 번 도는 느린 파동
    tt = np.arange(N) / SR
    x *= 0.55 + 0.45 * np.sin(TWO_PI * 2 * tt / LOOP) ** 2
    # 이음매: 끝 0.7초를 시작 0.7초에 등파워로 겹친다
    k = int(0.7 * SR)
    a, b = x[:k].copy(), x[-k:].copy()
    ramp = np.linspace(0, 1, k) * (math.pi / 2)
    x[:k] = a * np.sin(ramp) + b * np.cos(ramp)
    x[-k:] = 0.0
    return level * x


# ---------------------------------------------------------------- 곡

def smooth_env(x, win=0.25):
    """둥글게 감아 계산한 음량 포락선(이음매까지 일정)."""
    n = len(x)
    k = max(8, int(win * SR))
    w = np.ones(k) / k
    nfft = 1 << (n + k - 1).bit_length()
    energy = np.fft.irfft(np.fft.rfft(x * x, nfft) * np.fft.rfft(w, nfft), nfft)[:n]
    return np.sqrt(np.maximum(energy, 1e-12))


def soft_level(x, target_db=-20.0, strength=0.6, win=0.25):
    """천천히 오르내리는 음량을 고르게 — 배경 음악이 갑자기 커지지 않게."""
    target = 10 ** (target_db / 20.0)
    env = smooth_env(x, win)
    env = smooth_env(env, 0.5)
    gain = (target / env) ** strength
    gain = np.clip(gain, 0.5, 1.9)
    return x * gain


def level_bars(x, strength=0.75):
    """마디끼리 음량이 들쭉날쭉하지 않게 고르게 한다(이음매는 그대로)."""
    nb = BARS
    span = len(x) / nb
    rms = []
    for b in range(nb):
        i = int(b * span)
        j = int((b + 1) * span)
        rms.append(np.sqrt(np.mean(x[i:j] ** 2)) + 1e-9)
    rms = np.array(rms)
    target = np.exp(np.mean(np.log(rms)))          # 기하평균
    gain_bar = (target / rms) ** strength
    gain_bar = np.clip(gain_bar, 0.72, 1.45)
    # 마디 가운데 사이를 선형으로 이어 부드럽게 (둥글게 감아서)
    centers = (np.arange(nb) + 0.5) * span
    pos = np.arange(len(x))
    gain = np.interp(pos, centers, gain_bar, period=len(x))
    return x * gain


def make_bgm():
    out = np.zeros(N)

    # 1) 따뜻한 패드 — 한 마디씩 화음을 깔고, 끝은 다음 마디로 겹친다
    for b, (name, notes) in enumerate(CHORDS):
        at = b * BAR
        for k, f in enumerate(notes):
            amp = 0.075 if k == 0 else (0.055 if k < 3 else 0.04)
            seg = pad_note(f, BAR * 1.35, amp=amp, attack=0.75, release=1.1)
            place_wrap(out, seg, at)
        # 낮은 근음
        place_wrap(out, pad_note(notes[0] / 2, BAR * 1.2, amp=0.045, attack=0.5, release=0.9), at)

    # 2) 뮤직박스 아르페지오 — 8분음표, 마디마다 조금씩 다르게
    patterns = [
        [0, 2, 1, 3, 2, 1, 3, 2],
        [0, 1, 2, 3, 1, 2, 0, 1],
        [0, 2, 3, 2, 1, 0, 2, None],
        [0, 1, 2, 1, 3, 2, 1, 2],
        [0, 2, 1, 3, 2, 3, 1, None],
        [0, 1, 2, 3, 2, 1, 2, 3],
        [0, 2, 1, 3, 1, 2, 3, 2],
        [0, 1, 2, 3, 1, 0, 2, 1],
    ]
    for b, (name, notes) in enumerate(CHORDS):
        for step, idx in enumerate(patterns[b]):
            if idx is None:
                continue
            f = notes[idx] * (2.0 if (step % 4 == 3) else 1.0)
            amp = 0.085 if step == 0 else 0.06
            amp *= 0.85 + 0.3 * RNG.random()
            place_wrap(out, bell(f, 1.15, amp=amp, tau=0.42), b * BAR + step * (BEAT / 2))

    # 3) 신비한 반짝임 — 드문드문 높은 종소리
    for at, f, amp in ((BAR * 1.5, 1318.5, 0.030), (BAR * 2.6, 1760.0, 0.024),
                       (BAR * 4.4, 1568.0, 0.030), (BAR * 5.7, 2093.0, 0.020),
                       (BAR * 6.5, 1318.5, 0.026), (BAR * 7.2, 2349.3, 0.018)):
        place_wrap(out, bell(f, 2.2, amp=amp, tau=0.85,
                             partials=((1.0, 1.0), (2.01, 0.28), (2.99, 0.10))), at)

    # 4) 낮게 깔리는 숨 — A1, 루프 안에서 정수로 도는 느린 출렁임
    tt = np.arange(N) / SR
    drone = np.sin(TWO_PI * 55.0 * tt) + 0.5 * np.sin(TWO_PI * 110.0 * tt + 0.7)
    drone *= 0.024 * (0.65 + 0.35 * np.sin(TWO_PI * 2 * tt / LOOP + 1.2))
    out += drone

    # 5) 공기 소리
    out += airy_noise(0.014)

    # 6) 리버브와 다듬기
    out = soft_lowpass(out, 3600, 2)
    out = circ_reverb(out, wet=0.32)
    out = soft_lowpass(out, 4200, 1)
    out = level_bars(out)
    out = soft_level(out, target_db=-20.0, strength=0.6)
    peak = np.max(np.abs(out))
    out = out * (0.62 / (peak + 1e-9))
    # 아주 옅은 포화로 폰 스피커에서 부드럽게
    out = np.tanh(out * 1.6) / 1.6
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
        "-c:a", "libmp3lame", "-b:a", "96k", "-ar", str(SR), "-ac", "1",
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
    # 앞뒤 에너지가 비슷해야 이어 붙일 때 티가 안 난다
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
