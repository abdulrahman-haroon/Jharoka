"""Writes an upbeat synth track for the demo video (pure synthesis, no samples, no licence issues).

    python scripts/demo-video/music.py <out.wav> [seconds]
"""
import sys
import numpy as np
from scipy.signal import butter, sosfilt
from scipy.io import wavfile

SR = 44100
out = sys.argv[1]
dur = float(sys.argv[2]) if len(sys.argv) > 2 else 46.0
n = int(SR * dur)
rng = np.random.default_rng(7)
beat = 60 / 118
mix = np.zeros(n)


def hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def add(at, sig):
    i = int(at * SR)
    if i < n:
        mix[i:i + len(sig)] += sig[: n - i]


def span(length):
    return np.arange(int(SR * length)) / SR


def kick():
    t = span(.3)
    return .75 * np.sin(2 * np.pi * (48 * t + 90 / 30 * (1 - np.exp(-30 * t)))) * np.exp(-11 * t)


def noise(length, decay, amp, band, kind):
    t = span(length)
    sos = butter(2, band, kind, fs=SR, output="sos")
    return amp * sosfilt(sos, rng.standard_normal(len(t))) * np.exp(-decay * t)


def tone(m, length, decay, amp, shine):
    t = span(length)
    f = hz(m)
    sig = sum(np.sin(2 * np.pi * f * k * t) * shine ** (k - 1) / k for k in range(1, 7))
    return amp * sig * np.exp(-decay * t) * np.minimum(1, t / .004)


chords = [(45, [69, 72, 76, 81]), (41, [69, 72, 77, 81]), (48, [67, 72, 76, 79]), (43, [67, 71, 74, 79])]
pattern = [0, 2, 1, 3, 2, 1, 3, 2]
for b in range(int(dur / beat) + 1):
    at = b * beat
    root, notes = chords[(b // 4) % 4]
    full = at >= 5.8
    if full:
        add(at, kick())
        if b % 2:
            add(at, noise(.18, 26, .22, [900, 5000], "bandpass"))
    add(at + beat / 2, noise(.06, 70, .10 if full else .05, 7000, "highpass"))
    for half in (0, 1):
        add(at + half * beat / 2, tone(root - 12 if half == 0 else root, beat / 2, 7, .26 if full else .16, .5))
        add(at + half * beat / 2, tone(notes[pattern[(b * 2 + half) % 8]], .4, 9, .13, .65))

for at in (3.2, 5.8, 40.4):
    rise = span(.9)
    add(at - .9, .12 * sosfilt(butter(2, 3000, "highpass", fs=SR, output="sos"), rng.standard_normal(len(rise))) * (rise / .9) ** 3)
    add(at, kick() * 1.2)

mix *= np.minimum(1, span(dur)[:n] / .2) * np.clip((dur - span(dur)[:n]) / 2.0, 0, 1)
mix = np.tanh(1.3 * mix)
mix /= max(1e-9, np.abs(mix).max()) / .85
delay = int(.011 * SR)
stereo = np.stack([mix, np.concatenate([np.zeros(delay), mix[:-delay]])], axis=1)
wavfile.write(out, SR, (stereo * 32767).astype(np.int16))
print("wrote", out, f"{dur:.0f}s")
