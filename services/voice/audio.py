"""Microphone input and speaker output (via the `sounddevice` library).

Audio basics used throughout the voice service:
* 16 kHz, mono, 16-bit integers ("int16"). That is what openWakeWord and Whisper expect.
* We read the mic in 80 ms chunks (1280 samples). openWakeWord is tuned for that size.
"""

from __future__ import annotations

import logging
import wave

import numpy as np

log = logging.getLogger(__name__)

SAMPLE_RATE = 16000
CHUNK = 1280  # 80 ms


class Microphone:
    def __init__(self, device: int | str | None = None) -> None:
        import sounddevice as sd  # imported here so tests don't need audio hardware

        self._stream = sd.InputStream(samplerate=SAMPLE_RATE, channels=1, dtype="int16",
                                      blocksize=CHUNK, device=device)
        self._stream.start()

    def read(self) -> np.ndarray:
        """Block until the next 80 ms chunk is available; returns int16 samples."""
        data, overflowed = self._stream.read(CHUNK)
        if overflowed:
            log.debug("Mic buffer overflowed (we weren't reading fast enough)")
        return data[:, 0].copy()

    def flush(self) -> None:
        """Throw away audio that piled up while we were busy (e.g. while speaking),
        so the assistant doesn't hear itself or react to stale sound."""
        available = self._stream.read_available
        if available:
            self._stream.read(available)

    def close(self) -> None:
        self._stream.stop()
        self._stream.close()


def play_wav(path: str, device: int | str | None = None) -> None:
    import sounddevice as sd

    with wave.open(path, "rb") as wf:
        rate = wf.getframerate()
        channels = wf.getnchannels()
        frames = wf.readframes(wf.getnframes())
    audio = np.frombuffer(frames, dtype=np.int16).reshape(-1, channels)
    sd.play(audio, rate, device=device)
    sd.wait()


def list_devices() -> str:
    import sounddevice as sd

    return str(sd.query_devices())
