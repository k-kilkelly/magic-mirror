"""Wake word detection with openWakeWord.

openWakeWord runs a small neural network on every 80 ms chunk of audio and outputs a
score from 0 to 1 for "how much did that sound like the wake word?". When the
score crosses `threshold`, we start listening. It runs entirely on the device:
audio is never sent anywhere until the wake word fires.

Built-in models include "hey_jarvis", "alexa" and "hey_mycroft". You can train a
custom "hey mirror" model later with openWakeWord's training notebook, then point
`model` at the resulting .onnx file.
"""

from __future__ import annotations

import logging

import numpy as np

log = logging.getLogger(__name__)


class WakeWordDetector:
    def __init__(self, model: str = "hey_jarvis", threshold: float = 0.5) -> None:
        import openwakeword
        from openwakeword.model import Model

        self.threshold = threshold
        if not model.endswith((".onnx", ".tflite")):
            # The pretrained models are downloaded on first use (a few MB).
            openwakeword.utils.download_models()
        self._model = Model(wakeword_models=[model], inference_framework="onnx")
        log.info("Wake word model loaded: %s (threshold %.2f)", model, threshold)

    def detect(self, chunk: np.ndarray) -> bool:
        scores = self._model.predict(chunk)
        best = max(scores.values()) if scores else 0.0
        if best >= self.threshold:
            log.info("Wake word detected (score %.2f)", best)
            return True
        return False

    def reset(self) -> None:
        """Clear the model's internal audio buffer so one utterance can't trigger twice."""
        self._model.reset()
