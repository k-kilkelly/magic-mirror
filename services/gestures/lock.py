"""The gesture lock: nothing reaches the mirror until you ask for it.

    LOCKED --- an open palm faces the mirror for `unlock_hold_s` ---> UNLOCKED
    UNLOCKED --- a fist (either hand), or no hands for `idle_lock_s` ---> LOCKED

While locked, the only messages sent are `lock` events, so the mirror can show how far
along the unlocking is:
    lock {state: "locked" | "arming" | "unlocked", progress: 0..1, hand: [[x, y], ...]}
`hand` is only there while arming: the 21 landmarks, so the mirror can draw your hand. They
are relative to the middle of the palm, in hand sizes (features.outline).
They repeat once a second while not locked. If the service stops, the mirror notices the
silence and hides its indicator.

While unlocked it also warns when a hand is about to leave the view (edges.py).
"""

from __future__ import annotations

import logging
import statistics
from dataclasses import replace
from typing import Sequence

from . import features as F
from .edges import EdgeWatch
from .recognizer import GestureEvent, HandObservation, RecognizerConfig
from .two_hands import TwoHandRecognizer, distinct_hands

log = logging.getLogger(__name__)

GRACE_S = 0.3        # tracking hiccups shorter than this don't restart the countdown
REPEAT_S = 1.0
PICTURE_TOP, PICTURE_BOTTOM = 0.125, 0.875     # a 16:9 picture's share of the 4:3 frame (camera.pad)


def reach_box(cfg: RecognizerConfig, palm: tuple[float, float], size: float, aspect: float) -> RecognizerConfig:
    """The settings with the active area placed around a hand of this size, held up here.

    People hold the hand up a little below the middle of where they point, so it goes 60%
    of the way down. The box slides to stay in the picture, with room for the fingers above.
    """
    w = min(cfg.reach_width * size / aspect, 0.7)
    h = min(cfg.reach_height * size, 0.45)
    left = min(max(palm[0] - w / 2, 0.08), 0.92 - w)
    bottom_limit = PICTURE_BOTTOM - 0.5 * size
    top = max(min(palm[1] - 0.6 * h, bottom_limit - h), min(PICTURE_TOP + 1.4 * size, bottom_limit - h))
    return replace(cfg, active_left=left, active_right=left + w, active_top=top, active_bottom=top + h)


class GestureLock:
    def __init__(self, cfg: RecognizerConfig | None = None, aspect: float = 4 / 3) -> None:
        self.cfg = cfg or RecognizerConfig()
        self.aspect = aspect
        self.recognizer = TwoHandRecognizer(self.cfg, aspect)
        self.edges = EdgeWatch(self.cfg.edge_warn, aspect)
        self.unlocked = False
        self.progress = 0.0
        self._palm: HandObservation | None = None   # the hand unlocking, if it's in this frame
        self._sizes: list[float] = []           # of the hand, while its palm is up
        self._size = 0.0
        self._pose_start: float | None = None   # when the palm went up
        self._pose_seen = -1e9                  # last frame it was still up
        self._fist_start: float | None = None
        self._last_hand_t = -1e9
        self._last_sent_t = -1e9

    @property
    def state(self) -> str:
        return "unlocked" if self.unlocked else "arming" if self.progress > 0 else "locked"

    def update(self, observations: Sequence[HandObservation], t: float) -> list[GestureEvent]:
        hands = distinct_hands(observations, self.cfg.min_score)
        if hands:
            self._last_hand_t = t
        return self._update_unlocked(hands, t) if self.unlocked else self._update_locked(self._palm_up(hands), t)

    @property
    def region(self) -> tuple[float, float, float, float] | None:
        """Where hands can be while unlocked: (left, top, right, bottom), or None for anywhere.
        The active area, the margin for pinches, and room for the hand itself."""
        if not self.unlocked or self.cfg.reach_width <= 0:
            return None
        c, m = self.recognizer.cfg, self.cfg.pinch_margin
        side = m + self._size / self.aspect
        return (max(c.active_left - side, 0.0), max(c.active_top - m - 1.4 * self._size, 0.0),
                min(c.active_right + side, 1.0), min(c.active_bottom + m + 0.6 * self._size, 1.0))

    @property
    def _view(self) -> tuple[float, float, float, float]:
        """Where a hand can be followed: the part being searched, without the black bars."""
        left, top, right, bottom = self.region or (0.0, 0.0, 1.0, 1.0)
        return left, max(top, PICTURE_TOP), right, min(bottom, PICTURE_BOTTOM)

    def lock(self, why: str) -> list[GestureEvent]:
        """Lock now, letting go of anything being dragged or resized."""
        out = self.recognizer.release() + self.edges.clear()
        self.unlocked, self.progress, self._pose_start = False, 0.0, None
        log.info("Gestures locked (%s)", why)
        return [*out, self._event()]

    # --------------------------------------------------------------- helpers

    def _update_locked(self, palm: HandObservation | None, t: float) -> list[GestureEvent]:
        was = self.state
        self._palm = palm
        if palm:
            self._pose_seen = t
            if self._pose_start is None:
                self._pose_start, self._sizes = t, []
            self._sizes.append(F.hand_size(palm.landmarks))
        elif t - self._pose_seen > GRACE_S:
            self._pose_start = None
        held = t - self._pose_start if self._pose_start is not None else 0.0
        self.progress = min(held / self.cfg.unlock_hold_s, 1.0) if self.cfg.unlock_hold_s > 0 else float(palm is not None)

        if self.progress >= 1.0 and palm:
            self.unlocked, self._fist_start = True, None
            # Start fresh, so nothing done while locked counts now.
            self._size = statistics.median(self._sizes)
            cfg = self.cfg if self.cfg.reach_width <= 0 else reach_box(
                self.cfg, F.palm_center(palm.landmarks), self._size, self.aspect)
            self.recognizer = TwoHandRecognizer(cfg, self.aspect)
            self.recognizer.start_cooldown(t)
            log.info("Gestures unlocked (hand size %.2f, area %.2f-%.2f x %.2f-%.2f)", self._size,
                     cfg.active_left, cfg.active_right, cfg.active_top, cfg.active_bottom)
        # Up to 30 updates a second while the countdown runs, so the drawn hand moves smoothly.
        if self.state != was or (self.state == "arming" and t - self._last_sent_t >= 0.03):
            self._last_sent_t = t
            return [self._event()]
        return []

    def _update_unlocked(self, hands: list[HandObservation], t: float) -> list[GestureEvent]:
        if any(F.is_fist(h.landmarks, self.cfg.fist_curl) for h in hands):
            if self._fist_start is None:
                self._fist_start = t
            if t - self._fist_start >= self.cfg.fist_hold_s:
                return self.lock("fist")
        else:
            self._fist_start = None
        if self.cfg.idle_lock_s > 0 and t - self._last_hand_t >= self.cfg.idle_lock_s:
            return self.lock("no hands in view")

        events = self.recognizer.update(hands, t)
        events += self.edges.update(self.recognizer.seen, self._view, self._size, t)
        if t - self._last_sent_t >= REPEAT_S:
            self._last_sent_t = t
            events.append(self._event())
        return events

    def _palm_up(self, hands: list[HandObservation]) -> HandObservation | None:
        """A hand that is open (not pinching), pointing up and flat toward the mirror, if any. One hand
        alone doesn't show whether that's its palm or its back, so both count."""
        return next((h for h in hands
                   if F.extended_fingers(h.landmarks) >= self.cfg.open_fingers
                   and F.pinch_ratio(h.landmarks) >= self.cfg.pinch_off
                   and F.points_up(h.landmarks)
                   and abs(F.palm_turn(h.landmarks)) >= self.cfg.facing_min), None)

    def _event(self) -> GestureEvent:
        data = {"state": self.state, "progress": round(self.progress, 2)}
        if self.state == "arming" and self._palm:
            data["hand"] = F.outline(self._palm.landmarks, self.aspect)
        return GestureEvent("lock", data)
