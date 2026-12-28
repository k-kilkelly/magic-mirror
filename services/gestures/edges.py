"""Warns when a hand is about to leave the part of the picture where it can be followed.

    edge {sides: ["left", "top", ...]}     sides of the screen to warn at; [] = all clear

Sent when it changes, and repeated while a warning is up, so the mirror can hide it if the
service stops. A side counts when any part of the hand is within `edge_warn` hand sizes of it.

What doesn't warn:
    * a hand that has never been clear of the edges. That is one just being raised into view, or
      something in the corner of the room that looks like a hand.
    * a hand that is out again within CONFIRM_S, like the end of a swipe.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Sequence

from .recognizer import GestureEvent, HandObservation

log = logging.getLogger(__name__)

CONFIRM_S = 0.15     # this long near an edge before it warns
LINGER_S = 0.7       # keep warning this long after the hand is lost, to show where it went
HYSTERESIS = 0.15    # hand sizes to move back beyond `edge_warn` before the warning goes away
REPEAT_S = 0.5

Box = tuple[float, float, float, float]     # left, top, right, bottom


@dataclass
class _Hand:
    been_clear: bool = False
    near_since: float | None = None
    seen: float = -1e9
    sides: tuple[str, ...] = ()


class EdgeWatch:
    def __init__(self, margin: float, aspect: float) -> None:
        self.margin = margin            # in hand sizes; 0 = never warn
        self.aspect = aspect            # picture width / height
        self.sides: list[str] = []      # what the mirror was last told
        self._hands = [_Hand(), _Hand()]
        self._last_sent_t = -1e9

    def update(self, hands: Sequence[HandObservation | None], limits: Box, size: float, t: float) -> list[GestureEvent]:
        """`hands`: one per hand the recognizer follows, None if not in this frame. `size`: a hand's height."""
        if self.margin <= 0:
            return []
        for i, obs in enumerate(hands):
            if obs is not None:
                self._follow(self._hands[i], obs, limits, size, t)
            elif t - self._hands[i].seen > LINGER_S:
                self._hands[i] = _Hand()
        sides = sorted({s for h in self._hands for s in h.sides})
        if sides == self.sides and not (sides and t - self._last_sent_t >= REPEAT_S):
            return []
        if sides and sides != self.sides:
            log.info("Hand near the edge of view: %s", ", ".join(sides))
        self.sides, self._last_sent_t = sides, t
        return [GestureEvent("edge", {"sides": sides})]

    def clear(self) -> list[GestureEvent]:
        """Forget the hands, and take down any warning."""
        shown, self.sides, self._hands = self.sides, [], [_Hand(), _Hand()]
        return [GestureEvent("edge", {"sides": []})] if shown else []

    def _follow(self, hand: _Hand, obs: HandObservation, limits: Box, size: float, t: float) -> None:
        hand.seen = t
        xs, ys = [p[0] for p in obs.landmarks], [p[1] for p in obs.landmarks]
        left, top, right, bottom = limits
        # Room left on each side, in hand sizes.
        room = {"left": (min(xs) - left) * self.aspect / size, "right": (right - max(xs)) * self.aspect / size,
                "top": (min(ys) - top) / size, "bottom": (bottom - max(ys)) / size}
        near = tuple(s for s, r in room.items() if r < self.margin + (HYSTERESIS if s in hand.sides else 0.0))
        if not near:
            hand.been_clear, hand.near_since, hand.sides = True, None, ()
        elif hand.been_clear:
            if hand.near_since is None:
                hand.near_since = t
            if t - hand.near_since >= CONFIRM_S:
                hand.sides = near
