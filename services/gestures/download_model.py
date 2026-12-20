"""Download MediaPipe's hand landmark model (~8 MB) into gestures/models/.

    python -m gestures.download_model
"""

from __future__ import annotations

import urllib.request

from .tracker import MODEL_PATH

URL = ("https://storage.googleapis.com/mediapipe-models/hand_landmarker/"
       "hand_landmarker/float16/latest/hand_landmarker.task")


def main() -> None:
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    print(f"Downloading {URL}\n  -> {MODEL_PATH}")
    urllib.request.urlretrieve(URL, MODEL_PATH)
    print(f"Done ({MODEL_PATH.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
