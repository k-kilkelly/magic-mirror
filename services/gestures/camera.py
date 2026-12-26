"""Camera sources. Both return BGR frames (OpenCV's color order), mirrored.

* "webcam": any USB webcam through OpenCV. Use this on your PC now.
* "picamera2": the Raspberry Pi Camera Module 3 on the Pi. Install with
  `sudo apt install python3-picamera2` and create the venv with
  `--system-site-packages` so it can see that package.

Why mirror the image? The camera faces you, so your right hand appears on the
left of the raw image. Flipping it makes the image behave like a mirror: move
your hand right and the cursor moves right.
"""

from __future__ import annotations

import sys

import numpy as np


class WebcamCamera:
    def __init__(self, index: int = 0, width: int = 640, height: int = 480, fps: int = 30) -> None:
        import cv2

        self._cv2 = cv2
        self._cap = cv2.VideoCapture(index)
        if not self._cap.isOpened():
            raise RuntimeError(f"Could not open webcam {index}")
        if sys.platform == "linux":
            # On the Pi the default is uncompressed video, which our USB camera sends at only 12 FPS
            # instead of 30. A camera without MJPG ignores this.
            self._cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
        self._cap.set(cv2.CAP_PROP_FRAME_WIDTH, width)
        self._cap.set(cv2.CAP_PROP_FRAME_HEIGHT, height)
        self._cap.set(cv2.CAP_PROP_FPS, fps)

    def read(self) -> np.ndarray | None:
        ok, frame = self._cap.read()
        return self._cv2.flip(frame, 1) if ok else None

    def close(self) -> None:
        self._cap.release()


class PiCamera:
    def __init__(self, width: int = 640, height: int = 480, fps: int = 30) -> None:
        import cv2
        from picamera2 import Picamera2

        self._cv2 = cv2
        self._cam = Picamera2()
        # Picamera2's "RGB888" format is laid out as B, G, R in memory, which is what OpenCV wants.
        config = self._cam.create_video_configuration(
            main={"size": (width, height), "format": "RGB888"},
            controls={"FrameRate": fps})
        self._cam.configure(config)
        self._cam.start()

    def read(self) -> np.ndarray | None:
        return self._cv2.flip(self._cam.capture_array(), 1)

    def close(self) -> None:
        self._cam.stop()


def open_camera(source: str, index: int, width: int, height: int, fps: int):
    if source == "webcam":
        return WebcamCamera(index, width, height, fps)
    if source == "picamera2":
        return PiCamera(width, height, fps)
    raise ValueError(f"Unknown camera source {source!r} (use 'webcam' or 'picamera2')")
