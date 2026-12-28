"""Start the gesture service.

    python -m gestures              # run headless (as on the mirror)
    python -m gestures --preview    # show the camera with landmarks and gesture labels

The loop: camera frame -> MediaPipe hand landmarks -> recognizer -> events -> mirror.
Every few seconds it logs FPS and this process's CPU use, so you can tune
resolution on the Pi 5.
"""

from __future__ import annotations

import argparse
import logging
import time
from pathlib import Path

from mirror_common.bus import MirrorBus
from mirror_common.config import build_dataclass, load_toml, setup_logging
from mirror_common.switch import gestures_allowed

from . import features as F
from .camera import ASPECT, open_camera
from .lock import GestureLock
from .recognizer import HandObservation, RecognizerConfig
from .tracker import HandTracker

log = logging.getLogger("gestures")
DEFAULT_CONFIG = Path(__file__).with_name("config.toml")

# Pairs of landmark indices to draw the hand skeleton in preview mode.
_BONES = [(0, 1), (1, 2), (2, 3), (3, 4), (0, 5), (5, 6), (6, 7), (7, 8), (5, 9), (9, 10),
          (10, 11), (11, 12), (9, 13), (13, 14), (14, 15), (15, 16), (13, 17), (0, 17),
          (17, 18), (18, 19), (19, 20)]


def main() -> None:
    p = argparse.ArgumentParser(description="Smart mirror gesture service")
    p.add_argument("--preview", action="store_true", help="show a debug window (needs a desktop)")
    p.add_argument("--config", default=str(DEFAULT_CONFIG))
    args = p.parse_args()

    cfg = load_toml(args.config)
    setup_logging(cfg.get("log_level", "INFO"))
    cam_cfg = cfg.get("camera", {})
    rec_cfg = build_dataclass(RecognizerConfig, cfg.get("recognizer"))

    camera = None       # opened below, and only while gestures are allowed
    tracker = HandTracker(min_confidence=rec_cfg.min_score, max_hands=cfg.get("max_hands", 2),
                          second_hand_every=cfg.get("second_hand_every", 5))
    lock = GestureLock(rec_cfg, aspect=ASPECT)
    bus = MirrorBus(cfg.get("mirror_url", "ws://127.0.0.1:8765"), client_name="gestures")

    stats_every = cfg.get("stats_every_s", 5.0)
    frames, wall0, cpu0 = 0, time.monotonic(), time.process_time()
    last_label, label_until = "", 0.0
    cursors: dict[int, tuple[float, float]] = {}  # last pointer position sent per hand (0..1 screen coords)
    log.info("Gesture service running%s. Ctrl+C to quit.", " with preview" if args.preview else "")
    try:
        while True:
            if not gestures_allowed():      # "Gestures off" was said (see commands/)
                if camera:
                    for event in lock.lock("switched off"):
                        bus.send(event.to_message())
                    camera.close()
                    camera = None
                    cursors.clear()
                    log.info("Gestures switched off. Camera closed.")
                time.sleep(0.3)
                continue
            if camera is None:
                camera = open_camera(cam_cfg.get("source", "webcam"), cam_cfg.get("index", 0),
                                     cam_cfg.get("width", 640), cam_cfg.get("height", 480),
                                     cam_cfg.get("fps", 30))
                frames, wall0, cpu0 = 0, time.monotonic(), time.process_time()
                log.info("Camera open.")
            frame = camera.read()
            if frame is None:
                time.sleep(0.05)
                continue
            now = time.monotonic()
            hands = tracker.process(frame, int(now * 1000), region=lock.region,
                                    # Locked, one is enough, unless the one in view isn't an open palm.
                                    want_two=lock.unlocked or lock.progress == 0)
            events = lock.update(hands, now)
            for event in events:
                bus.send(event.to_message())
                if event.type == "pointer":
                    if event.data["visible"]:
                        cursors[event.data["hand"]] = (event.data["x"], event.data["y"])
                    else:
                        cursors.pop(event.data["hand"], None)
                elif event.type not in ("pinch_move", "resize_move", "lock", "edge"):
                    log.info("%s %s", event.type, event.data)
                    last_label, label_until = event.type, now + 1.0

            frames += 1
            if now - wall0 >= stats_every:
                cpu = (time.process_time() - cpu0) / (now - wall0) * 100
                log.info("%.1f FPS, CPU %.0f%% (100%% = one full core)", frames / (now - wall0), cpu)
                frames, wall0, cpu0 = 0, now, time.process_time()

            if args.preview and _show_preview(frame, hands, lock, cursors,
                                              last_label if now < label_until else ""):
                break
    except KeyboardInterrupt:
        pass
    finally:
        for event in lock.lock("service stopping"):
            bus.send(event.to_message())
        if camera:
            camera.close()
        tracker.close()
        bus.close()


def _show_preview(frame, hands: list[HandObservation], lock: GestureLock,
                  cursors: dict[int, tuple[float, float]], label: str) -> bool:
    """Draw the hands, their cursors and the current gesture. Returns True when the user presses q."""
    import cv2

    h, w = frame.shape[:2]
    recognizer, c = lock.recognizer, lock.recognizer.cfg
    left, top = int(c.active_left * w), int(c.active_top * h)
    right, bottom = int(c.active_right * w), int(c.active_bottom * h)
    cv2.rectangle(frame, (left, top), (right, bottom), (80, 80, 80), 1)
    pinching = any(hand.pinching for hand in recognizer.hands)
    for obs in hands:
        pts = [(int(x * w), int(y * h)) for x, y, *_ in obs.landmarks]
        color = (0, 200, 255) if F.pinch_ratio(obs.landmarks) < c.pinch_on else (0, 255, 0)
        if not lock.unlocked:
            color = (150, 150, 150)
        if F.is_fist(obs.landmarks, c.fist_curl):
            color = (0, 0, 255)
        for a, b in _BONES:
            cv2.line(frame, pts[a], pts[b], color, 2)
        for pt in pts:
            cv2.circle(frame, pt, 3, (255, 255, 255), -1)
    if recognizer.resizing and len(cursors) == 2:
        label = "resizing"
    for i, cursor in cursors.items():
        # The cursor as the mirror would place it, drawn inside the grey box (= the screen).
        cx = int(left + cursor[0] * (right - left))
        cy = int(top + cursor[1] * (bottom - top))
        fill = (0, 200, 255) if pinching else (255, 0, 255)
        cv2.circle(frame, (cx, cy), 12, fill, -1)
        cv2.circle(frame, (cx, cy), 12, (255, 255, 255), 2)
        cv2.putText(frame, f"cursor {cursor[0]:.2f}, {cursor[1]:.2f}", (10 + 300 * i, h - 12),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 2)
    status = {"locked": "LOCKED: show an open palm", "unlocked": "ON (make a fist to stop)",
              "arming": f"hold... {lock.progress:.0%}"}[lock.state]
    cv2.putText(frame, status, (10, h - 40), cv2.FONT_HERSHEY_SIMPLEX, 0.6,
                (0, 255, 0) if lock.unlocked else (0, 200, 255), 2)
    if label:
        cv2.putText(frame, label, (10, 40), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (0, 255, 255), 3)
    cv2.imshow("gestures (q to quit)", frame)
    return (cv2.waitKey(1) & 0xFF) == ord("q")


if __name__ == "__main__":
    main()
