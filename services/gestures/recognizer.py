"""Gesture recognizer: hand positions over time -> gesture events.

This file knows nothing about cameras or MediaPipe. It receives one
`HandObservation` per frame (or None when no hand is visible) and returns a list
of events. That makes it easy to unit-test with made-up hands (tests/).

Think of the gesture service as a "hand mouse driver". It reports WHAT the hand
did; the mirror (MMM-MirrorBridge) decides what that MEANS, because only the
mirror knows where the widgets are on screen.

Events produced (x, y are 0..1 screen coordinates, already mirrored):
    pointer      {x, y, visible}  hand position, throttled to `pointer_hz`
    pinch_start  {x, y}           thumb and index finger touched
    pinch_move   {x, y}           moved while pinching (drag a widget / adjust volume)
    pinch_end    {x, y}           fingers released (or hand lost)
    swipe        {direction}      fast open-hand sweep, "left" or "right"
    palm_hold    {x, y}           open palm held still for `hold_s` (select / wake)

How accidental triggers are avoided (debouncing):
    * Detections below `min_score` confidence are ignored.
    * A pinch must be seen for `confirm_frames` frames in a row to start, and
      released for `confirm_frames` frames to end. Hysteresis also helps: it starts
      below `pinch_on` and ends only above the larger `pinch_off`, so a value
      hovering near one threshold can't flicker on and off.
    * After a swipe, `swipe_cooldown_s` must pass before another.
    * A palm hold fires once, then needs the hand to move or close to re-arm.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from typing import Any, Sequence

from . import features as F
from .smoothing import PointFilter


@dataclass
class HandObservation:
    landmarks: Sequence[Sequence[float]]   # 21 (x, y[, z]) points, normalized, mirrored image
    score: float = 1.0                     # detector confidence 0..1


@dataclass
class GestureEvent:
    type: str
    data: dict[str, Any]

    def to_message(self) -> dict[str, Any]:
        return {"type": f"gesture.{self.type}", **self.data}


@dataclass
class RecognizerConfig:
    min_score: float = 0.6
    lost_frames: int = 5              # frames without a hand before we call it gone
    # Region of the camera image that maps to the full screen. Your hand doesn't
    # need to reach the frame edges to reach the screen edges.
    active_left: float = 0.15
    active_right: float = 0.85
    active_top: float = 0.10
    active_bottom: float = 0.75
    pointer_hz: float = 20.0
    smoothing_min_cutoff: float = 1.0
    smoothing_beta: float = 5.0
    pinch_on: float = 0.35
    pinch_off: float = 0.55
    confirm_frames: int = 3
    open_fingers: int = 4             # fingers that must be straight for an "open hand"
    swipe_window_s: float = 0.5
    swipe_min_distance: float = 0.18  # fraction of the camera image width
    swipe_max_slope: float = 0.8      # |dy|/|dx| above this is not horizontal enough
    swipe_cooldown_s: float = 0.8
    swipe_open_fingers: int = 3       # a fast hand blurs, so swipes accept one curled-looking finger
    swipe_grace_frames: int = 3       # not-open frames tolerated mid-swipe (motion blur)
    hold_s: float = 1.0
    hold_radius: float = 0.03         # how still is "still" (fraction of the image)


class GestureRecognizer:
    def __init__(self, cfg: RecognizerConfig | None = None) -> None:
        self.cfg = cfg or RecognizerConfig()
        self._filter = PointFilter(self.cfg.smoothing_min_cutoff, self.cfg.smoothing_beta)
        self._reset_hand()
        self._last_swipe_t = -1e9

    # ------------------------------------------------------------------ main

    def update(self, obs: HandObservation | None, t: float) -> list[GestureEvent]:
        """Feed one frame. `t` is the frame time in seconds (monotonic)."""
        c = self.cfg
        events: list[GestureEvent] = []

        if obs is None or obs.score < c.min_score:
            self._missing += 1
            if self._missing == c.lost_frames and self._hand_present:
                if self._pinching:
                    events.append(GestureEvent("pinch_end", self._xy()))
                events.append(GestureEvent("pointer", {**self._xy(), "visible": False}))
                self._reset_hand()
            return events

        self._missing = 0
        self._hand_present = True
        lm = obs.landmarks
        raw_x, raw_y = F.palm_center(lm)
        sx, sy = self._filter(*self._to_screen(raw_x, raw_y), t)
        self._pos = (sx, sy)

        events += self._update_pinch(F.pinch_ratio(lm))
        if self._pinching:
            # Pinching takes over: no swipes or holds while dragging.
            self._history.clear()
            self._hold_anchor = None
            if t - self._last_move_t >= 1.0 / c.pointer_hz:
                events.append(GestureEvent("pinch_move", self._xy()))
                self._last_move_t = t
        else:
            fingers = F.extended_fingers(lm)
            events += self._update_swipe(raw_x, raw_y, t, fingers >= c.swipe_open_fingers)
            events += self._update_hold(raw_x, raw_y, t, fingers >= c.open_fingers)

        if t - self._last_pointer_t >= 1.0 / c.pointer_hz:
            events.append(GestureEvent("pointer", {**self._xy(), "visible": True}))
            self._last_pointer_t = t
        return events

    # ------------------------------------------------------------- gestures

    def _update_pinch(self, ratio: float) -> list[GestureEvent]:
        c = self.cfg
        if not self._pinching:
            self._pinch_frames = self._pinch_frames + 1 if ratio < c.pinch_on else 0
            if self._pinch_frames >= c.confirm_frames:
                self._pinching, self._release_frames = True, 0
                return [GestureEvent("pinch_start", self._xy())]
        else:
            self._release_frames = self._release_frames + 1 if ratio > c.pinch_off else 0
            if self._release_frames >= c.confirm_frames:
                self._pinching, self._pinch_frames = False, 0
                return [GestureEvent("pinch_end", self._xy())]
        return []

    def _update_swipe(self, x: float, y: float, t: float, is_open: bool) -> list[GestureEvent]:
        c = self.cfg
        if is_open:
            self._not_open_frames = 0
        else:
            # A blurred frame or two mid-sweep shouldn't cancel the swipe; a closed hand should.
            self._not_open_frames += 1
            if self._not_open_frames > c.swipe_grace_frames or not self._history:
                self._history.clear()
                return []
        self._history.append((t, x, y))
        while self._history and t - self._history[0][0] > c.swipe_window_s:
            self._history.popleft()
        if t - self._last_swipe_t < c.swipe_cooldown_s or len(self._history) < 2:
            return []
        _, x0, y0 = self._history[0]
        dx, dy = x - x0, y - y0
        if abs(dx) >= c.swipe_min_distance and abs(dy) <= c.swipe_max_slope * abs(dx):
            self._last_swipe_t = t
            self._history.clear()
            self._hold_anchor = None   # a swipe is not a hold
            return [GestureEvent("swipe", {"direction": "right" if dx > 0 else "left"})]
        return []

    def _update_hold(self, x: float, y: float, t: float, is_open: bool) -> list[GestureEvent]:
        c = self.cfg
        if not is_open:
            self._hold_anchor, self._hold_fired = None, False
            return []
        if self._hold_anchor is None or F.dist((x, y), self._hold_anchor[1:]) > c.hold_radius:
            self._hold_anchor = (t, x, y)   # moved: start timing again from here
            self._hold_fired = False
            return []
        if not self._hold_fired and t - self._hold_anchor[0] >= c.hold_s \
                and t - self._last_swipe_t >= c.swipe_cooldown_s:
            self._hold_fired = True
            return [GestureEvent("palm_hold", self._xy())]
        return []

    # --------------------------------------------------------------- helpers

    def _to_screen(self, x: float, y: float) -> tuple[float, float]:
        c = self.cfg
        sx = (x - c.active_left) / (c.active_right - c.active_left)
        sy = (y - c.active_top) / (c.active_bottom - c.active_top)
        return min(max(sx, 0.0), 1.0), min(max(sy, 0.0), 1.0)

    def _xy(self) -> dict[str, float]:
        return {"x": round(self._pos[0], 4), "y": round(self._pos[1], 4)}

    def _reset_hand(self) -> None:
        self._hand_present = False
        self._missing = 0
        self._pos = (0.5, 0.5)
        self._pinching = False
        self._pinch_frames = 0
        self._release_frames = 0
        self._history: deque[tuple[float, float, float]] = deque()
        self._not_open_frames = 0
        self._hold_anchor: tuple[float, float, float] | None = None
        self._hold_fired = False
        self._last_pointer_t = -1e9
        self._last_move_t = -1e9
        self._filter.reset()

    @property
    def pinching(self) -> bool:
        return self._pinching
