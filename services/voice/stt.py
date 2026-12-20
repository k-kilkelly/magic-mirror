"""Speech-to-text with faster-whisper (OpenAI's Whisper model, optimized for CPUs).

Model sizes trade speed for accuracy: "tiny.en" < "base.en" < "small.en".
On a Raspberry Pi 5, "base.en" transcribes a short command in roughly a second;
measure it on yours and adjust. The model downloads on first use.
"""

from __future__ import annotations

import logging
import time

import numpy as np

log = logging.getLogger(__name__)


class Transcriber:
    def __init__(self, model: str = "base.en", compute_type: str = "int8") -> None:
        from faster_whisper import WhisperModel

        # int8 quantization: smaller and faster on CPU with little accuracy loss.
        self._model = WhisperModel(model, device="cpu", compute_type=compute_type)
        log.info("Whisper model loaded: %s", model)

    def transcribe(self, audio_int16: np.ndarray) -> str:
        start = time.monotonic()
        audio = audio_int16.astype(np.float32) / 32768.0  # Whisper wants floats in [-1, 1]
        segments, _info = self._model.transcribe(audio, language="en", beam_size=1,
                                                 vad_filter=True)
        text = "".join(seg.text for seg in segments).strip()
        log.info("Transcribed in %.2fs: %r", time.monotonic() - start, text)
        return text
