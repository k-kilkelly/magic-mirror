"""Gesture recognizer for one hand: its positions over time -> gesture events.
(two_hands.py runs two of these and adds the two-handed resize.)

This file knows nothing about cameras or MediaPipe. It receives one
`HandObservation` per frame (or None when no hand is visible) and returns a list
of events. That makes it easy to unit-test with made-up hands (tests/).

Think of the gesture service as a "hand mouse driver". It reports WHAT the hand
did; the mirror (MMM-MirrorBridge) decides what that MEANS, because only the
mirror knows where the widgets are on screen.

Events produced (x, y are 0..1 screen coordinates, already mirrored):
    pointer      {x, y, visible, pinch}  hand position, throttled to `pointer_hz`
    click        {x, y}           quick pinch: thumb and index finger touched and let go
    pinch_start  {x, y}           pinch held for `grab_hold_s`; x, y is where the pinch began
    pinch_move   {x, y, angle}    moved or turned while holding (drag a widget / adjust volume);
                                  angle = degrees turned since the pinch began, clockwise > 0
    pinch_end    {x, y}           fingers released (or hand lost)
    swipe        {direction}      fast open-hand sweep, "left" or "right"

How accidental triggers are avoided (debouncing):
    * Detections below `min_score` confidence are ignored.
    * A pinch must be seen for `quick_frames` frames in a row to start. Letting go of a
      widget takes `confirm_frames` frames, so a tracking hiccup doesn't drop it. Hysteresis also helps: it starts
      below `pinch_on` and ends only above the larger `pinch_off`, so a value
      hovering near one threshold can't flicker on and off.
    * A pinch that begins outside the active area (plus `pinch_margin`) is ignored until the
      fingers open again, so a hand resting at the edge of the picture does nothing.
      A pinch that begins inside may still move out.
    * After a swipe, `swipe_cooldown_s` must pass before another.
    * A quick pinch that moved more than `click_radius`, or turned more
      than `click_angle`, is neither a click nor a drag.
"""

from __future__ import annotations

import logging
from collections import deque
from dataclasses import dataclass
from typing import Any, Sequence

from . import features as F
from .smoothing import OneEuroFilter, PointFilter

log = logging.getLogger("gestures")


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
    # need to reach the frame edges to reach the screen edges. This is where your palm
    # goes: leave room for the fingers above it, because a hand partly out of view is lost.
    # Used as it is only when reach_width is 0; otherwise unlocking places it (lock.py).
    active_left: float = 0.25
    active_right: float = 0.75
    active_top: float = 0.30
    active_bottom: float = 0.70
    reach_width: float = 5.0          # size of that region in hand sizes (wrist to middle knuckle),
    reach_height: float = 3.0         # so it suits you near or far. 0 = use the fixed one above
    pinch_margin: float = 0.10        # pinches may begin this far outside that region
    pointer_hz: float = 20.0
    smoothing_min_cutoff: float = 1.0
    smoothing_beta: float = 5.0
    pinch_on: float = 0.35
    pinch_off: float = 0.55
    confirm_frames: int = 3
    grab_hold_s: float = 0.7          # pinch shorter than this = click, longer = grab
    quick_frames: int = 2             # frames for a pinch to start, or for a click to let go
    double_pinch_s: float = 1.1       # this soon after a click, one frame is enough for both
    quick_off: float = 0.50           # like pinch_off, for clicks: fast pinches open less
    click_radius: float = 0.06        # a click may move this far (fraction of the screen)
    click_angle: float = 15.0         # ...and turn this far (degrees)
    open_fingers: int = 4             # fingers that must be straight for an "open hand" (unlocking)
    swipe_window_s: float = 0.4       # slower than this is pointing, not swiping
    swipe_min_distance: float = 0.15  # fraction of the camera image width
    swipe_max_slope: float = 0.8      # |dy|/|dx| above this is not horizontal enough
    swipe_cooldown_s: float = 0.8
    swipe_open_fingers: int = 3       # a fast hand blurs, so swipes accept one curled-looking finger
    swipe_open_share: float = 0.5     # share of the sweep the hand must look open (it blurs)
    swipe_return_s: float = 1.5       # this soon after a swipe, the other way is just the hand coming back
    edge_warn: float = 0.25           # warn when a hand is this close to leaving the view, in hand sizes (0 = never)
    # The lock (lock.py)
    unlock_hold_s: float = 2.0        # an open palm facing the mirror this long = unlock
    facing_min: float = 0.3           # how squarely the palm must face the mirror (0 = edge-on)
    fist_hold_s: float = 0.5          # a fist this long = lock
    fist_curl: float = 0.8            # lower = fingers must be curled tighter to be a fist
    idle_lock_s: float = 10.0         # no hands in view this long = lock (0 = never)


class GestureRecognizer:
    def __init__(self, cfg: RecognizerConfig | None = None, aspect: float = 4 / 3) -> None:
        self.cfg = cfg or RecognizerConfig()
        self.aspect = aspect                   # camera width / height
        self._angle_filter = OneEuroFilter(min_cutoff=1.5, beta=0.02)
        self._filter = PointFilter(self.cfg.smoothing_min_cutoff, self.cfg.smoothing_beta)
        self._reset_hand()
        self._last_swipe_t = -1e9
        self._last_swipe_dir = ""
        self._near_miss: tuple[float, str] | None = None

    # ------------------------------------------------------------------ main

    def update(self, obs: HandObservation | None, t: float) -> list[GestureEvent]:
        """Feed one frame. `t` is the frame time in seconds (monotonic)."""
        c = self.cfg
        events: list[GestureEvent] = []
        self._log_near_miss(t)

        if obs is None or obs.score < c.min_score:
            self._missing += 1
            if self._missing == c.lost_frames and self._hand_present:
                if self._grabbing:
                    events.append(GestureEvent("pinch_end", self._xy()))
                events.append(GestureEvent("pointer", {**self._xy(), "visible": False, "pinch": False}))
                self._reset_hand()
            return events

        self._missing = 0
        self._hand_present = True
        lm = obs.landmarks
        raw_x, raw_y = F.palm_center(lm)
        sx, sy = self._filter(*self._to_screen(raw_x, raw_y), t)
        self._pos = (sx, sy)

        # A closing fist brings thumb and index together too. Don't let that start a pinch.
        fist = not self._pinching and F.is_fist(lm, c.fist_curl)
        if self._pinching:
            self._update_angle(lm, t)
        ratio = 1.0 if fist else F.pinch_ratio(lm)
        if not self._pinching:
            if ratio < c.pinch_on and not self._in_reach(raw_x, raw_y):
                self._pinch_blocked = True
            elif ratio > c.quick_off:         # fingers open: the next pinch is a new one
                self._pinch_blocked = False
        events += self._update_pinch(1.0 if self._pinch_blocked else ratio, t)
        if self._pinching:
            if self._pinch_hand is None:      # the pinch began this frame
                self._pinch_hand = lm
            if self._grabbing:      # holding a widget: no swipes until it ends
                self._history.clear()
            if self._grabbing and t - self._last_move_t >= 1.0 / c.pointer_hz:
                events.append(GestureEvent("pinch_move", {**self._xy(), "angle": round(self._angle, 1)}))
                self._last_move_t = t
        if not self._grabbing:
            is_open = (not self._pinching and not self._pinch_blocked and not fist
                       and F.extended_fingers(lm) >= c.swipe_open_fingers)
            events += self._update_swipe(raw_x, raw_y, t, is_open)

        if t - self._last_pointer_t >= 1.0 / c.pointer_hz:
            events.append(GestureEvent("pointer", {**self._xy(), "visible": True, "pinch": self._pinching}))
            self._last_pointer_t = t
        return events

    # ------------------------------------------------------------- gestures

    def _update_pinch(self, ratio: float, t: float) -> list[GestureEvent]:
        c = self.cfg
        # Someone who just clicked is probably pinching again, so be quicker to believe it.
        again = t - self._last_click_t <= c.double_pinch_s
        if not self._pinching:
            self._pinch_frames = self._pinch_frames + 1 if ratio < c.pinch_on else 0
            if self._pinch_frames >= (1 if again else c.quick_frames):
                self._pinching, self._grabbing, self._release_frames = True, False, 0
                self._pinch_t, self._pinch_pos = t, self._xy()   # a click or a grab? wait and see
                self._pinch_hand, self._raw_angle, self._angle, self._most_turned = None, 0.0, 0.0, 0.0
                self._angle_filter.reset()
        else:
            off, needed = ((c.pinch_off, c.confirm_frames) if self._grabbing
                           else (c.quick_off, 1 if again else c.quick_frames))
            self._release_frames = self._release_frames + 1 if ratio > off else 0
            if self._release_frames >= needed:
                was_grabbing = self._grabbing
                self._pinching, self._grabbing, self._pinch_frames = False, False, 0
                if was_grabbing:
                    return [GestureEvent("pinch_end", self._xy())]
                start, now = self._pinch_pos, self._xy()
                if F.dist((start["x"], start["y"]), (now["x"], now["y"])) <= c.click_radius \
                        and self._most_turned <= c.click_angle:
                    self._last_click_t = t
                    return [GestureEvent("click", start)]
            elif not self._grabbing and not self._release_frames and t - self._pinch_t >= c.grab_hold_s:
                self._grabbing = True
                return [GestureEvent("pinch_start", self._pinch_pos)]
        return []

    def _update_angle(self, lm: Sequence[Sequence[float]], t: float) -> None:
        turned = F.rotation(self._pinch_hand, lm, self.aspect)
        # rotation() can't tell 190 degrees from -170. Pick whichever is nearer to last time.
        self._raw_angle += (turned - self._raw_angle + 180) % 360 - 180
        self._angle = self._angle_filter(self._raw_angle, t)
        self._most_turned = max(self._most_turned, abs(self._angle))

    def _update_swipe(self, x: float, y: float, t: float, is_open: bool) -> list[GestureEvent]:
        c = self.cfg
        self._history.append((t, x, y, is_open))
        while t - self._history[0][0] > c.swipe_window_s:
            self._history.popleft()
        if t - self._last_swipe_t < c.swipe_cooldown_s:
            return []

        # Go back to the last open-hand moment that is far enough away to be a swipe. (Not
        # simply the oldest: people swing back a little first.)
        path = list(self._history)
        start = next((i for i in range(len(path) - 1, -1, -1)
                      if path[i][3] and abs(x - path[i][1]) >= c.swipe_min_distance), None)
        if start is None:
            return []
        dx, dy = x - path[start][1], y - path[start][2]
        direction = "right" if dx > 0 else "left"
        # A sweeping hand turns side-on and blurs, so some frames look closed or pinched.
        # Only a hand that is closed or pinched most of the way isn't swiping.
        open_share = sum(p[3] for p in path[start:]) / (len(path) - start)
        if abs(dy) > c.swipe_max_slope * abs(dx):
            return self._no_swipe(f"too diagonal ({abs(dy / dx):.1f})", t)
        if open_share < c.swipe_open_share:
            return self._no_swipe(f"hand open in only {open_share:.0%} of frames", t)
        if self._last_swipe_dir not in ("", direction) and t - self._last_swipe_t < c.swipe_return_s:
            return self._no_swipe("hand coming back after the last one", t)
        log.info("Swept %.2f of the picture in %.2f s, slope %.1f", abs(dx), t - path[start][0], abs(dy / dx))
        self._last_swipe_t, self._last_swipe_dir = t, direction
        self._history.clear()
        self._near_miss = None
        self._pinching, self._pinch_frames = False, 0     # the blur looked like a pinch; it wasn't
        return [GestureEvent("swipe", {"direction": direction})]

    def _no_swipe(self, why: str, t: float) -> list[GestureEvent]:
        self._near_miss = (t, why)      # logged later, unless the next frames make it a swipe
        return []

    def _log_near_miss(self, t: float) -> None:
        """Say why a sweep didn't count, to help with tuning."""
        if self._near_miss and t - self._near_miss[0] > 0.3:
            log.info("Not a swipe: %s", self._near_miss[1])
            self._near_miss = None

    # --------------------------------------------------------------- helpers

    def _to_screen(self, x: float, y: float) -> tuple[float, float]:
        c = self.cfg
        sx = (x - c.active_left) / (c.active_right - c.active_left)
        sy = (y - c.active_top) / (c.active_bottom - c.active_top)
        return min(max(sx, 0.0), 1.0), min(max(sy, 0.0), 1.0)

    def _in_reach(self, x: float, y: float) -> bool:
        """Is this camera position inside the active area, give or take `pinch_margin`?"""
        c = self.cfg
        return (c.active_left - c.pinch_margin <= x <= c.active_right + c.pinch_margin
                and c.active_top - c.pinch_margin <= y <= c.active_bottom + c.pinch_margin)

    def _xy(self) -> dict[str, float]:
        return {"x": round(self._pos[0], 4), "y": round(self._pos[1], 4)}

    def _reset_hand(self) -> None:
        self._hand_present = False
        self._missing = 0
        self._pos = (0.5, 0.5)
        self._pinching = False            # thumb and index finger are together
        self._grabbing = False            # ...and have been for long enough to grab
        self._pinch_blocked = False       # together, but it began outside the active area
        self._pinch_t = 0.0
        self._last_click_t = -1e9
        self._pinch_pos = {"x": 0.5, "y": 0.5}
        self._pinch_hand: Sequence[Sequence[float]] | None = None   # landmarks when it began
        self._raw_angle = self._angle = self._most_turned = 0.0
        self._pinch_frames = 0
        self._release_frames = 0
        self._history: deque[tuple[float, float, float]] = deque()
        self._not_open_frames = 0
        self._last_pointer_t = -1e9
        self._last_move_t = -1e9
        self._filter.reset()

    def start_cooldown(self, t: float) -> None:
        """Ignore swipes for `swipe_cooldown_s` from now."""
        self._last_swipe_t, self._last_swipe_dir = t, ""
        self._history.clear()

    @property
    def pinching(self) -> bool:
        return self._pinching

    @property
    def present(self) -> bool:
        return self._hand_present

    @property
    def position(self) -> dict[str, float]:
        return self._xy()
