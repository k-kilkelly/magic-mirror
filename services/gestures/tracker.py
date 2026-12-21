"""Hand tracking with MediaPipe Hand Landmarker.

MediaPipe runs two small neural networks: a palm detector that finds hands in
the image, and a landmark model that places 21 points on each hand. In VIDEO
mode it tracks the hand between frames instead of re-detecting it every time,
which is faster and steadier.

The model file (hand_landmarker.task) is downloaded by `python -m gestures.download_model`.
"""

from __future__ import annotations

import logging
from pathlib import Path

import numpy as np

from .recognizer import HandObservation

log = logging.getLogger(__name__)

MODEL_PATH = Path(__file__).with_name("models") / "hand_landmarker.task"


class HandTracker:
    def __init__(self, model_path: str | Path = MODEL_PATH, min_confidence: float = 0.6,
                 max_hands: int = 2) -> None:
        import mediapipe as mp
        from mediapipe.tasks import python as mp_tasks
        from mediapipe.tasks.python import vision

        if not Path(model_path).exists():
            raise FileNotFoundError(f"{model_path} not found. Run: python -m gestures.download_model")
        self._mp = mp
        options = vision.HandLandmarkerOptions(
            base_options=mp_tasks.BaseOptions(model_asset_path=str(model_path)),
            running_mode=vision.RunningMode.VIDEO,
            num_hands=max_hands,               # 1 is faster; 2 allows resizing
            min_hand_detection_confidence=min_confidence,
            min_hand_presence_confidence=min_confidence,
            min_tracking_confidence=0.5,
        )
        self._landmarker = vision.HandLandmarker.create_from_options(options)
        self._last_ts = -1

    def process(self, frame_bgr: np.ndarray, timestamp_ms: int) -> list[HandObservation]:
        import cv2

        # MediaPipe needs strictly increasing timestamps in VIDEO mode.
        timestamp_ms = max(timestamp_ms, self._last_ts + 1)
        self._last_ts = timestamp_ms
        rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
        image = self._mp.Image(image_format=self._mp.ImageFormat.SRGB, data=rgb)
        result = self._landmarker.detect_for_video(image, timestamp_ms)
        return [HandObservation(landmarks=[(p.x, p.y, p.z) for p in hand],
                                score=result.handedness[i][0].score if result.handedness else 1.0)
                for i, hand in enumerate(result.hand_landmarks)]

    def close(self) -> None:
        self._landmarker.close()
