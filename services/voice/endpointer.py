"""Endpointing: deciding when the user has started and stopped talking.

After the wake word fires, we record the microphone until the user stops
speaking. This uses a simple energy-based voice activity detector (VAD):

* Each audio chunk's loudness is measured as RMS (root-mean-square amplitude).
* We keep a running estimate of the room's background noise ("noise floor").
* A chunk counts as speech when it is clearly louder than the noise floor.
* Once speech has started, `silence_ms` of quiet in a row ends the utterance.

It is deliberately simple and has no dependencies, so it's easy to understand and
test. If it struggles in a noisy room, swap in a neural VAD (Silero VAD,
or the `vad_threshold` option built into openWakeWord). The interface (feed chunks in,
get a status back) stays the same.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum

import numpy as np


class Status(Enum):
    WAITING = "waiting"   # no speech yet
    SPEECH = "speech"     # user is talking
    DONE = "done"         # speech followed by enough silence
    NO_SPEECH = "no_speech"  # gave up waiting for the user to start
    TOO_LONG = "too_long"    # hit the maximum utterance length


@dataclass
class EndpointerConfig:
    sample_rate: int = 16000
    min_rms: float = 300.0          # never treat anything quieter than this as speech
    speech_ratio: float = 3.0       # speech must be this many times louder than the noise floor
    silence_ms: int = 900           # this much quiet after speech ends the utterance
    no_speech_timeout_s: float = 5.0
    max_utterance_s: float = 15.0


def rms(chunk: np.ndarray) -> float:
    if chunk.size == 0:
        return 0.0
    x = chunk.astype(np.float64)
    return float(np.sqrt(np.mean(x * x)))


class Endpointer:
    def __init__(self, cfg: EndpointerConfig, noise_floor: float | None = None) -> None:
        self.cfg = cfg
        self.noise_floor = noise_floor if noise_floor is not None else cfg.min_rms / cfg.speech_ratio
        self.reset()

    def reset(self) -> None:
        self.elapsed_s = 0.0
        self.heard_speech = False
        self.silence_s = 0.0

    @property
    def threshold(self) -> float:
        return max(self.cfg.min_rms, self.noise_floor * self.cfg.speech_ratio)

    def feed(self, chunk: np.ndarray) -> Status:
        dt = len(chunk) / self.cfg.sample_rate
        self.elapsed_s += dt
        level = rms(chunk)
        is_speech = level >= self.threshold

        if not is_speech:
            # Slowly track the background noise level (only from quiet chunks).
            self.noise_floor = 0.95 * self.noise_floor + 0.05 * level

        if is_speech:
            self.heard_speech = True
            self.silence_s = 0.0
        elif self.heard_speech:
            self.silence_s += dt

        if self.elapsed_s >= self.cfg.max_utterance_s:
            return Status.TOO_LONG if self.heard_speech else Status.NO_SPEECH
        if not self.heard_speech:
            return Status.NO_SPEECH if self.elapsed_s >= self.cfg.no_speech_timeout_s else Status.WAITING
        if self.silence_s * 1000 >= self.cfg.silence_ms:
            return Status.DONE
        return Status.SPEECH
