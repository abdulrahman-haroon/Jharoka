"""Writes a calm ambient bed for the demo video (pure synthesis, no samples, no licence issues).

    python scripts/demo-video/music.py <out.wav> [seconds]
"""
import sys
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve
from scipy.io import wavfile

SR = 44100
out = sys.argv[1]
dur = float(sys.argv[2]) if len(sys.argv) > 2 else 128.0
n = int(SR * dur)
rng = np.random.default_rng(7)
t = np.arange(n) / SR

def hz(m):  # MIDI note to Hz
    return 440.0 * 2 ** ((m - 69) / 12)

# four slow chords, 8 s each: Am9, Fmaj7, Cmaj7, Gsus2
chords = [[45, 52, 55, 59, 60], [41, 48, 52, 57, 64], [48, 55, 59, 64, 67], [43, 50, 57, 59, 62]]
bar = 8.0

def pad_note(freq, start, length, amp):
    i0 = int(start * SR)
    m = int(length * SR)
    tt = np.arange(m) / SR
    env = np.minimum(1, tt / 2.6) * np.minimum(1, (length - tt) / 3.2)
    env = np.clip(env, 0, 1) ** 1.5
    sig = 0
    for det, w in ((-0.07, .6), (0.0, 1.0), (0.08, .6)):  # slow chorus of detuned voices
        f = freq * 2 ** (det / 12)
        sig = sig + w * (np.sin(2 * np.pi * f * tt + rng.uniform(0, 6)) + .25 * np.sin(4 * np.pi * f * tt) + .08 * np.sin(6 * np.pi * f * tt))
    sig *= amp * env * (1 + .08 * np.sin(2 * np.pi * .12 * tt + rng.uniform(0, 6)))
    return i0, sig

L = np.zeros(n)
R = np.zeros(n)
k = 0
start = -1.0
while start < dur:
    chord = chords[k % 4]
    for j, m in enumerate(chord):
        i0, sig = pad_note(hz(m), max(start, 0), bar + 3.0 if start >= 0 else bar + 2.0, .05 if m < 50 else .034)
        if i0 >= n:
            continue
        sig = sig[: n - i0]
        pan = .35 + .3 * ((j * 37) % 5) / 4
        L[i0:i0 + len(sig)] += sig * (1 - pan)
        R[i0:i0 + len(sig)] += sig * pan
    start += bar
    k += 1

# sparse bell notes (A minor pentatonic), a quiet echo to the other side
scale = [69, 72, 74, 76, 79, 81]
tb = 6.0
while tb < dur - 6:
    m = scale[rng.integers(0, len(scale))]
    f = hz(m)
    m_len = int(5.5 * SR)
    tt = np.arange(m_len) / SR
    bell = (np.sin(2 * np.pi * f * tt) + .3 * np.sin(2 * np.pi * f * 2.01 * tt) * np.exp(-tt * 2)) * np.exp(-tt * 1.1) * np.minimum(1, tt / .01) * .05
    i0 = int(tb * SR)
    a = min(len(bell), n - i0)
    p = rng.uniform(.25, .75)
    L[i0:i0 + a] += bell[:a] * (1 - p)
    R[i0:i0 + a] += bell[:a] * p
    d = int(.62 * SR)
    if i0 + d + a <= n:
        L[i0 + d:i0 + d + a] += bell[:a] * .35 * p
        R[i0 + d:i0 + d + a] += bell[:a] * .35 * (1 - p)
    tb += rng.uniform(5.5, 10.5)

# warm it up, then a soft hall reverb
sos = butter(2, 2600, "low", fs=SR, output="sos")
L, R = sosfilt(sos, L), sosfilt(sos, R)
ir_len = int(3.2 * SR)
ir = rng.standard_normal((2, ir_len)) * np.exp(-np.arange(ir_len) / SR * 1.9)
wet = [fftconvolve(x, ir[c])[:n] * .0045 for c, x in enumerate((L, R))]
L = L * .72 + wet[0]
R = R * .72 + wet[1]

fade = np.minimum(1, t / 3.0) * np.minimum(1, (dur - t) / 5.0)
st = np.stack([L * fade, R * fade], axis=1)
st = st / np.max(np.abs(st)) * 0.55
wavfile.write(out, SR, (st * 32767).astype(np.int16))
print("wrote", out, f"{dur:.0f}s")
