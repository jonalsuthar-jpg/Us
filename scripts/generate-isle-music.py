#!/usr/bin/env python
"""
Isle's music, made in code (our own tune, nothing recorded, nothing to
license): a warm pastoral folk piece in D for an evening at the table, about
two minutes before it loops. A harp plays the chords, a wooden flute sings
the tune, strings swell in under it, a soft cello holds the bass and a frame
drum and shaker come in for the fuller passes; all in a small warm room's
reverb.

Sections: intro (harp), A (flute), B (harp leads, strings in), A again with
the drum, C (quieter, in B minor), A once more with everything; the end
rings on into the start, so it loops without a seam.

Writes apps/mobile/assets/isle/music.mp3 and apps/web/public/isle/sounds/music.mp3.

    pip install numpy scipy lameenc
    python scripts/generate-isle-music.py
"""
import os

import lameenc
import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt

RATE = 44100
BPM = 84
BEAT = 60 / BPM
BAR = 4 * BEAT
rng = np.random.default_rng(7)
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUTS = [os.path.join(ROOT, 'apps', 'mobile', 'assets', 'isle'), os.path.join(ROOT, 'apps', 'web', 'public', 'isle', 'sounds')]


def hz(n):
    return 440.0 * 2 ** ((n - 69) / 12)


def t_of(s):
    return np.arange(int(s * RATE)) / RATE


def env(t, attack, release, length):
    """Rises over attack, holds, falls over release at the end of length."""
    a = np.clip(t / max(attack, 1e-4), 0, 1)
    r = np.clip((length - t) / max(release, 1e-4), 0, 1)
    return a * r


# ---- Instruments ---------------------------------------------------------------


def harp(n, ring=2.4, bright=1.0):
    """A plucked harp string: harmonics that die away faster the higher they are."""
    f = hz(n)
    t = t_of(ring)
    out = np.zeros_like(t)
    for k in range(1, 11):
        if f * k > 9000:
            break
        amp = (1 / k ** 1.25) * (bright if k > 2 else 1)
        dec = 1.1 + 0.55 * k + f / 900
        # A touch of string stiffness: upper partials slightly sharp.
        out += amp * np.sin(2 * np.pi * f * k * (1 + 0.0004 * k * k) * t + k) * np.exp(-t * dec)
    out *= np.clip(t / 0.003, 0, 1)
    return out


def flute(n, beats):
    """A wooden flute: a soft breathy tone, vibrato growing in on long notes."""
    length = beats * BEAT + 0.12
    t = t_of(length + 0.2)
    f = hz(n)
    vib = 1 + 0.0045 * np.sin(2 * np.pi * 5.2 * t) * np.clip((t - 0.22) / 0.4, 0, 1)
    phase = 2 * np.pi * np.cumsum(f * vib) / RATE
    tone = np.sin(phase) + 0.22 * np.sin(2 * phase) + 0.07 * np.sin(3 * phase) + 0.025 * np.sin(4 * phase)
    breath = sosfilt(butter(2, [f * 1.5, min(f * 4, 12000)], 'bandpass', fs=RATE, output='sos'), rng.standard_normal(len(t)))
    e = env(t, 0.07, 0.18, length + 0.2)
    # A little swell through the note, the way a player leans into it.
    swell = 0.85 + 0.15 * np.sin(np.pi * np.clip(t / (length + 0.2), 0, 1))
    return (tone + 0.06 * breath) * e * swell


def strings(notes, length):
    """A section of strings holding a chord: detuned voices, a slow swell in and out."""
    t = t_of(length + 1.2)
    out = np.zeros_like(t)
    for n in notes:
        f = hz(n)
        for d in (-0.004, 0.0, 0.0037):
            ph = rng.uniform(0, 6.28)
            for k in range(1, 9):
                if f * k > 6000:
                    break
                out += (1 / k) * np.exp(-k / 3.5) * np.sin(2 * np.pi * f * (1 + d) * k * t + ph * k)
    trem = 1 + 0.04 * np.sin(2 * np.pi * 4.6 * t)
    return out * env(t, 0.9, 1.1, length + 1.2) * trem / (len(notes) * 3)


def cello(n, length):
    """A bowed bass note under each chord."""
    t = t_of(length + 0.6)
    f = hz(n)
    out = np.zeros_like(t)
    for k in range(1, 10):
        out += (1 / k ** 1.5) * np.sin(2 * np.pi * f * k * t * (1 + 0.003 * np.sin(2 * np.pi * 4.8 * t) * (k == 1)))
    return out * env(t, 0.18, 0.5, length + 0.6)


def drum(strong=1.0):
    """A soft frame drum: a low thump falling in pitch, with a skin's brush."""
    t = t_of(0.6)
    f = 70 + 55 * np.exp(-t * 18)
    body = np.sin(2 * np.pi * np.cumsum(f) / RATE) * np.exp(-t * 7)
    skin = sosfilt(butter(2, 900, 'lowpass', fs=RATE, output='sos'), rng.standard_normal(len(t))) * np.exp(-t * 30)
    return (body + 0.35 * skin) * strong


def shaker(g=1.0):
    t = t_of(0.09)
    n = sosfilt(butter(2, 5500, 'highpass', fs=RATE, output='sos'), rng.standard_normal(len(t)))
    return n * np.exp(-t * 55) * np.clip(t / 0.006, 0, 1) * g


# ---- The piece -------------------------------------------------------------------

# Chords: bass note and the notes above it.
CH = {
    'D': (38, [50, 54, 57, 62]),
    'G': (43, [47, 50, 55, 59]),
    'Bm': (35, [47, 50, 54, 59]),
    'A': (45, [49, 52, 57, 61]),
    'Em': (40, [47, 52, 55, 59]),
}

# Each bar: one chord, or two (half a bar each).
A_CH = ['D', 'G', 'Bm', 'A', 'D', 'G', ['Em', 'A'], 'D']
B_CH = ['G', 'D', 'Em', 'Bm', 'G', 'D', 'Em', 'A']
C_CH = ['Bm', 'G', 'D', 'A', 'Bm', 'G', 'Em', 'A']
INTRO_CH = ['D', 'G', 'D', 'A']

# Tunes: (bar, beat, note, beats).
A_TUNE = [
    (0, 0, 74, 1), (0, 1, 76, 0.5), (0, 1.5, 78, 0.5), (0, 2, 81, 2),
    (1, 0, 79, 1), (1, 1, 78, 0.5), (1, 1.5, 76, 0.5), (1, 2, 74, 1), (1, 3, 71, 1),
    (2, 0, 74, 1.5), (2, 1.5, 78, 0.5), (2, 2, 76, 1), (2, 3, 74, 1),
    (3, 0, 73, 1), (3, 1, 71, 1), (3, 2, 69, 2),
    (4, 0, 74, 1), (4, 1, 76, 0.5), (4, 1.5, 78, 0.5), (4, 2, 81, 1.5), (4, 3.5, 83, 0.5),
    (5, 0, 86, 1), (5, 1, 83, 1), (5, 2, 81, 1), (5, 3, 79, 1),
    (6, 0, 78, 1), (6, 1, 79, 0.5), (6, 1.5, 78, 0.5), (6, 2, 76, 1), (6, 3, 73, 1),
    (7, 0, 74, 3),
]
B_TUNE = [
    (0, 0, 83, 1.5), (0, 1.5, 81, 0.5), (0, 2, 79, 2),
    (1, 0, 81, 1), (1, 1, 78, 1), (1, 2, 74, 2),
    (2, 0, 79, 1.5), (2, 1.5, 78, 0.5), (2, 2, 76, 1), (2, 3, 79, 1),
    (3, 0, 78, 2), (3, 2, 74, 2),
    (4, 0, 79, 1), (4, 1, 81, 1), (4, 2, 83, 1), (4, 3, 86, 1),
    (5, 0, 81, 1.5), (5, 1.5, 78, 0.5), (5, 2, 81, 2),
    (6, 0, 79, 1), (6, 1, 78, 1), (6, 2, 76, 1), (6, 3, 78, 0.5), (6, 3.5, 79, 0.5),
    (7, 0, 76, 3), (7, 3, 73, 1),
]
C_TUNE = [
    (0, 0, 71, 1.5), (0, 1.5, 74, 0.5), (0, 2, 78, 2),
    (1, 0, 76, 1), (1, 1, 74, 1), (1, 2, 71, 2),
    (2, 0, 69, 1), (2, 1, 74, 1), (2, 2, 78, 1), (2, 3, 76, 1),
    (3, 0, 73, 4),
    (4, 0, 71, 1.5), (4, 1.5, 74, 0.5), (4, 2, 78, 1), (4, 3, 81, 1),
    (5, 0, 79, 2), (5, 2, 78, 1), (5, 3, 76, 1),
    (6, 0, 74, 1), (6, 1, 76, 1), (6, 2, 79, 1), (6, 3, 78, 1),
    (7, 0, 76, 2), (7, 2, 73, 1), (7, 3, 76, 1),
]

# (chords, tune, tune voice, strings, drum, gain)
SECTIONS = [
    (INTRO_CH, [], None, 0.0, False, 0.9),
    (A_CH, A_TUNE, 'flute', 0.0, False, 1.0),
    (B_CH, B_TUNE, 'harp', 0.55, False, 1.0),
    (A_CH, A_TUNE, 'flute', 0.5, True, 1.05),
    (C_CH, C_TUNE, 'flute', 0.7, False, 0.85),
    (A_CH, A_TUNE, 'both', 0.6, True, 1.1),
]

bars = sum(len(s[0]) for s in SECTIONS)
LOOP = bars * BAR
TAIL = 4.0
mix = {k: np.zeros(int((LOOP + TAIL) * RATE)) for k in ('harp', 'lead', 'strings', 'bass', 'perc')}


def put(track, x, at, g):
    i = int(at * RATE)
    j = min(len(mix[track]), i + len(x))
    mix[track][i:j] += x[: j - i] * g


bar0 = 0
for chords, tune, voice, pad, drums, gain in SECTIONS:
    for b, chord in enumerate(chords):
        t0 = (bar0 + b) * BAR
        halves = chord if isinstance(chord, list) else [chord]
        for h, name in enumerate(halves):
            bass, up = CH[name]
            th = t0 + h * BAR / len(halves)
            length = BAR / len(halves)
            put('bass', cello(bass, length), th, 0.22 * gain)
            put('harp', harp(bass + 12, 3.0, 0.7), th, 0.5 * gain)
            if pad:
                put('strings', strings(up, length), th, pad * gain)
            # The harp's rolling eighths over the chord.
            pattern = [0, 1, 2, 3, 2, 1, 2, 1] if len(halves) == 1 else [0, 2, 3, 2]
            for k, idx in enumerate(pattern):
                n = up[idx] + (12 if idx == 0 and k > 0 else 0)
                accent = 1.0 if k % 2 == 0 else 0.75
                put('harp', harp(n, 1.8, 0.9), th + k * BEAT / 2, 0.2 * accent * gain)
        if drums:
            put('perc', drum(1.0), t0, 0.5 * gain)
            put('perc', drum(0.55), t0 + 2 * BEAT, 0.5 * gain)
            put('perc', drum(0.35), t0 + 3.5 * BEAT, 0.5 * gain)
            for k in range(8):
                put('perc', shaker(1.0 if k % 2 else 0.55), t0 + k * BEAT / 2, 0.09 * gain)
    for bar, beat, n, beats in tune:
        at = (bar0 + bar) * BAR + beat * BEAT
        if voice in ('flute', 'both'):
            put('lead', flute(n, beats), at, 0.32 * gain)
        if voice in ('harp', 'both'):
            put('lead', harp(n, beats * BEAT + 1.6, 1.1), at, 0.42 * gain * (0.6 if voice == 'both' else 1))
    bar0 += len(chords)

# ---- A warm room ----------------------------------------------------------------


def room(seconds=2.4, seed=0):
    r = np.random.default_rng(seed)
    t = t_of(seconds)
    ir = r.standard_normal(len(t)) * np.exp(-t * 3.0)
    ir = sosfilt(butter(1, 4200, 'lowpass', fs=RATE, output='sos'), ir)
    ir[: int(0.012 * RATE)] = 0  # a short gap before the reflections
    return ir / np.sqrt(np.sum(ir ** 2))


dry = mix['harp'] * 1.0 + mix['lead'] * 1.0 + mix['strings'] * 0.9 + mix['bass'] * 1.0 + mix['perc'] * 0.9
dry = sosfilt(butter(1, 7000, 'lowpass', fs=RATE, output='sos'), dry)
wet_send = mix['harp'] * 0.8 + mix['lead'] * 1.0 + mix['strings'] * 1.0 + mix['bass'] * 0.3 + mix['perc'] * 0.5
left = dry + 0.32 * fftconvolve(wet_send, room(seed=1))[: len(dry)]
right = dry + 0.32 * fftconvolve(wet_send, room(seed=2))[: len(dry)]


def fold(x):
    """The end rings on into the start, so the loop has no seam."""
    n = int(LOOP * RATE)
    out = x[:n].copy()
    tail = x[n:]
    out[: len(tail)] += tail
    return out


left, right = fold(left), fold(right)
peak = max(np.abs(left).max(), np.abs(right).max())
left, right = left / peak * 0.89, right / peak * 0.89
pcm = (np.stack([left, right], axis=1) * 32767).astype(np.int16)

enc = lameenc.Encoder()
enc.set_bit_rate(112)
enc.set_in_sample_rate(RATE)
enc.set_channels(2)
enc.set_quality(2)
mp3 = enc.encode(pcm.tobytes()) + enc.flush()
for o in OUTS:
    os.makedirs(o, exist_ok=True)
    with open(os.path.join(o, 'music.mp3'), 'wb') as f:
        f.write(mp3)
print(f'music.mp3 {len(mp3) / 1024:.0f} KB, {LOOP:.1f} s, {bars} bars')
