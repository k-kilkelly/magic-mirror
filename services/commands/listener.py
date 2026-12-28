"""Recognize a few fixed phrases with Vosk, offline.

Vosk is only given these phrases to choose from, plus "[unk]" for anything else. A command
counts only when it's all that was said between two pauses, so "hand gestures are useful"
or "turn that off" does nothing.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

import numpy as np

log = logging.getLogger(__name__)

MODEL_PATH = Path(__file__).with_name("models") / "vosk-model-small-en-us-0.15"
SAMPLE_RATE = 16000
PHRASES = {"gestures on": True, "gestures off": False}
MIN_CONFIDENCE = 0.85     # in noise, a wrong word scores lower than this. Better to miss one


def command_in(result: dict) -> bool | None:
    """True for "gestures on", False for "gestures off", None for anything else."""
    wanted = PHRASES.get(result.get("text", ""))
    words = result.get("result", [])
    if wanted is None or not words:
        return None
    sure = min(w["conf"] for w in words)
    if sure < MIN_CONFIDENCE:
        log.info("Not sure enough about %r (%.2f)", result["text"], sure)
        return None
    return wanted


class CommandListener:
    def __init__(self, model_path: Path = MODEL_PATH) -> None:
        from vosk import KaldiRecognizer, Model, SetLogLevel

        SetLogLevel(-1)
        self._recognizer = KaldiRecognizer(Model(str(model_path)), SAMPLE_RATE,
                                           json.dumps([*PHRASES, "[unk]"]))
        self._recognizer.SetWords(True)     # gives the confidence of each word

    def feed(self, chunk: np.ndarray) -> bool | None:
        """Takes int16 audio. Answers once you pause after a command."""
        if not self._recognizer.AcceptWaveform(chunk.tobytes()):
            return None
        return command_in(json.loads(self._recognizer.Result()))
