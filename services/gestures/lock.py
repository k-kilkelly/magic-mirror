"""The gesture lock: nothing reaches the mirror until you ask for it.

    LOCKED --- both open palms face the mirror for `unlock_hold_s` ---> UNLOCKED
    UNLOCKED --- a fist (either hand), or no hands for `idle_lock_s` ---> LOCKED

While locked, the only messages sent are `lock` events, so the mirror can show how far
along the unlocking is:
    lock {state: "locked" | "arming" | "unlocked", progress: 0..1}
They repeat once a second while not locked. If the service stops, the mirror notices the
silence and hides its indicator.
"""

from __future__ import annotations

import logging
from typing import Sequence

from . import features as F
from .recognizer import GestureEvent, HandObservation, RecognizerConfig
from .two_hands import TwoHandRecognizer, distinct_hands

log = logging.getLogger(__name__)

GRACE_S = 0.3        # tracking hiccups shorter than this don't restart the countdown
REPEAT_S = 1.0


class GestureLock:
    def __init__(self, cfg: RecognizerConfig | None = None, aspect: float = 4 / 3,
                 hands_needed: int = 2) -> None:
        self.cfg = cfg or RecognizerConfig()
        self.aspect = aspect
        self.hands_needed = hands_needed        # 1 when the tracker can only follow one hand
        self.recognizer = TwoHandRecognizer(self.cfg, aspect)
        self.unlocked = False
        self.progress = 0.0
        self._pose_start: float | None = None   # when both palms went up
        self._pose_seen = -1e9                  # last frame they were still up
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
        return self._update_unlocked(hands, t) if self.unlocked else self._update_locked(self._palms_up(hands), t)

    def lock(self, why: str) -> list[GestureEvent]:
        """Lock now, letting go of anything being dragged or resized."""
        out = self.recognizer.release()
        self.unlocked, self.progress, self._pose_start = False, 0.0, None
        log.info("Gestures locked (%s)", why)
        return [*out, self._event()]

    # --------------------------------------------------------------- helpers

    def _update_locked(self, pose: bool, t: float) -> list[GestureEvent]:
        was = self.state
        if pose:
            self._pose_seen = t
            if self._pose_start is None:
                self._pose_start = t
        elif t - self._pose_seen > GRACE_S:
            self._pose_start = None
        held = t - self._pose_start if self._pose_start is not None else 0.0
        self.progress = min(held / self.cfg.unlock_hold_s, 1.0) if self.cfg.unlock_hold_s > 0 else float(pose)

        if self.progress >= 1.0 and pose:
            self.unlocked, self._fist_start = True, None
            # Start fresh, so nothing done while locked counts now.
            self.recognizer = TwoHandRecognizer(self.cfg, self.aspect)
            self.recognizer.start_cooldown(t)
            log.info("Gestures unlocked")
        # About 10 updates a second while the countdown runs, for a smooth bar.
        if self.state != was or (self.state == "arming" and t - self._last_sent_t >= 0.1):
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
        if t - self._last_sent_t >= REPEAT_S:
            self._last_sent_t = t
            events.append(self._event())
        return events

    def _palms_up(self, hands: list[HandObservation]) -> bool:
        if len(hands) < self.hands_needed \
                or any(F.extended_fingers(h.landmarks) < self.cfg.open_fingers for h in hands):
            return False
        if self.hands_needed < 2:
            return True     # can't tell palm from back without a second hand to compare with
        left, right = sorted(hands, key=lambda h: F.palm_center(h.landmarks)[0])
        return (F.palm_turn(left.landmarks) >= self.cfg.facing_min
                and -F.palm_turn(right.landmarks) >= self.cfg.facing_min)

    def _event(self) -> GestureEvent:
        return GestureEvent("lock", {"state": self.state, "progress": round(self.progress, 2)})
