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


def _tones(notes: list[tuple[float, float]], rate: int, volume: float) -> np.ndarray:
    def note(freq: float, seconds: float) -> np.ndarray:
        t = np.arange(int(rate * seconds)) / rate
        fade = np.minimum(1.0, np.minimum(t, t[::-1]) / 0.01)   # 10 ms fade in/out: no clicks
        return np.sin(2 * np.pi * freq * t) * fade
    return (np.concatenate([note(f, s) for f, s in notes]) * volume * 32767).astype(np.int16)


def chime(rate: int = 24000, volume: float = 0.25) -> np.ndarray:
    """A short rising two-note chime (int16), played when the wake word is heard."""
    return _tones([(880.0, 0.09), (1320.0, 0.12)], rate, volume)


def error_tone(rate: int = 24000, volume: float = 0.25) -> np.ndarray:
    """A falling two-note tone (int16), played before saying something went wrong."""
    return _tones([(660.0, 0.12), (440.0, 0.18)], rate, volume)


def play_chime(device: int | str | None = None, sound: np.ndarray | None = None,
               wait: bool = False) -> None:
    """Play the wake chime (or `sound`). Returns at once unless `wait`."""
    import sounddevice as sd

    try:
        sd.play(chime() if sound is None else sound, 24000, device=device)
        if wait:
            sd.wait()
    except Exception as exc:  # a sound problem must never stop the assistant
        log.warning("Couldn't play a sound: %s", exc)


def list_devices() -> str:
    import sounddevice as sd

    return str(sd.query_devices())
