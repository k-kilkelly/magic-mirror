"""Hand tracking with MediaPipe Hand Landmarker.

MediaPipe runs two small neural networks: a palm detector that finds hands in
the image, and a landmark model that places 21 points on each hand. In VIDEO
mode it tracks the hand between frames instead of re-detecting it every time,
which is faster and steadier.

But while it has fewer hands than it was asked for, it does re-detect every time. Asked for
two hands with one in view, each frame takes twice as long. So there are two copies: one
that follows a single hand, and one that follows two, used only while two hands are up and
for a quick look every few frames (HandSearch decides).

The model file (hand_landmarker.task) is downloaded by `python -m gestures.download_model`.
"""

from __future__ import annotations

import logging
from pathlib import Path

import numpy as np

from .recognizer import HandObservation

log = logging.getLogger(__name__)

MODEL_PATH = Path(__file__).with_name("models") / "hand_landmarker.task"


class HandSearch:
    """Decides how many hands to look for in each frame."""

    def __init__(self, every: int = 5) -> None:
        self.every = max(every, 1)
        self._in_view = 0
        self._since_look = 0

    def next(self, want_two: bool) -> int:
        """1 or 2, for the frame about to be processed."""
        if not want_two or self._in_view == 0:
            self._since_look = 0
            return 1
        self._since_look += 1
        if self._in_view >= 2 or self._since_look >= self.every:
            self._since_look = 0
            return 2
        return 1

    def found(self, hands: int) -> None:
        self._in_view = hands


class HandTracker:
    def __init__(self, model_path: str | Path = MODEL_PATH, min_confidence: float = 0.6,
                 max_hands: int = 2, second_hand_every: int = 5) -> None:
        import mediapipe as mp
        from mediapipe.tasks import python as mp_tasks
        from mediapipe.tasks.python import vision

        if not Path(model_path).exists():
            raise FileNotFoundError(f"{model_path} not found. Run: python -m gestures.download_model")
        self._mp = mp
        self._landmarkers = {
            n: vision.HandLandmarker.create_from_options(vision.HandLandmarkerOptions(
                base_options=mp_tasks.BaseOptions(model_asset_path=str(model_path)),
                running_mode=vision.RunningMode.VIDEO,
                num_hands=n,
                min_hand_detection_confidence=min_confidence,
                min_hand_presence_confidence=min_confidence,
                min_tracking_confidence=0.5,
            ))
            for n in range(1, min(max_hands, 2) + 1)
        }
        self._search = HandSearch(second_hand_every)
        self._last_ts = -1

    def process(self, frame_bgr: np.ndarray, timestamp_ms: int, want_two: bool = True,
                region: tuple[float, float, float, float] | None = None) -> list[HandObservation]:
        """The hands in this frame. Pass want_two=False when one is enough.

        `region` (left, top, right, bottom as fractions) looks only there. The palm detector
        shrinks whatever it gets to 192x192, so a smaller region makes far-away hands bigger.
        """
        import cv2

        h, w = frame_bgr.shape[:2]
        l, t, r, b = region or (0.0, 0.0, 1.0, 1.0)
        x0, y0, x1, y1 = int(l * w), int(t * h), int(r * w), int(b * h)
        frame_bgr = frame_bgr[y0:y1, x0:x1]
        kx, ky = (x1 - x0) / w, (y1 - y0) / h

        # MediaPipe needs strictly increasing timestamps in VIDEO mode.
        timestamp_ms = max(timestamp_ms, self._last_ts + 1)
        self._last_ts = timestamp_ms
        rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
        image = self._mp.Image(image_format=self._mp.ImageFormat.SRGB, data=rgb)
        n = self._search.next(want_two and 2 in self._landmarkers)
        result = self._landmarkers[n].detect_for_video(image, timestamp_ms)
        self._search.found(len(result.hand_landmarks))
        return [HandObservation(landmarks=[(x0 / w + p.x * kx, y0 / h + p.y * ky, p.z * kx) for p in hand],
                                score=result.handedness[i][0].score if result.handedness else 1.0)
                for i, hand in enumerate(result.hand_landmarks)]

    def close(self) -> None:
        for landmarker in self._landmarkers.values():
            landmarker.close()
