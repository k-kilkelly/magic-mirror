"""Two hands: runs one GestureRecognizer per hand and combines the results.

One hand works exactly as before. The second hand adds a second cursor, and when
BOTH hands pinch, a resize begins at once (no need to hold), ending any drag:
    resize_start {x, y, x2, y2, spread}
    resize_move  {x, y, x2, y2, spread}   moved while both hands pinch
    resize_end   {}                       either hand let go (or was lost)

`spread` is how far apart the hands are, as a fraction of the camera image's height.
The mirror only uses its ratio: hands twice as far apart = widget twice as big.

Pointer events carry `hand`: 0 for the hand in charge (the one that points, drags and
clicks), 1 for the other. Whichever hand pinches first takes charge.

pinch_move carries `alone`: no other hand has been in view for ALONE_S. The mirror changes the
volume only then, so getting ready to resize can't.

Keeping track of which hand is which: MediaPipe may list the hands in a different order
every frame, so each detected hand is matched to the closest one from the last frame.
One that is too far away to have got there (MAX_JUMP) is a different hand, or something in the
room that looks like one. Without that check, such a jump reads as a very fast swipe.
"""

from __future__ import annotations

import math
from typing import Sequence

from . import features as F
from .recognizer import GestureEvent, GestureRecognizer, HandObservation, RecognizerConfig


ALONE_S = 1.0       # after a second hand was last seen, before a pinch may change the volume
MAX_JUMP = 0.25     # fraction of the picture, between one sighting and the next


def distinct_hands(observations: Sequence[HandObservation], min_score: float) -> list[HandObservation]:
    """The (at most two) hands worth using, most certain first."""
    found: list[HandObservation] = []
    for o in sorted(observations, key=lambda o: -o.score):
        palm = F.palm_center(o.landmarks)
        # MediaPipe sometimes reports the same hand twice, almost on top of itself.
        twice = any(F.dist(palm, F.palm_center(f.landmarks)) < 0.3 * F.hand_size(o.landmarks) for f in found)
        if o.score >= min_score and len(found) < 2 and not twice:
            found.append(o)
    return found


class TwoHandRecognizer:
    def __init__(self, cfg: RecognizerConfig | None = None, aspect: float = 4 / 3) -> None:
        self.cfg = cfg or RecognizerConfig()
        self.aspect = aspect                    # camera width / height
        self.hands = [GestureRecognizer(self.cfg, aspect), GestureRecognizer(self.cfg, aspect)]
        self._palms: list[tuple[float, float]] = [(0.0, 0.0), (0.0, 0.0)]
        self.seen: list[HandObservation | None] = [None, None]     # each hand in the last frame
        self._primary = 0
        self._dragging: int | None = None       # hand whose single pinch the mirror knows about
        self._ignored: set[int] = set()         # still pinching after a resize; wait for release
        self.resizing = False
        self._last_move_t = -1e9
        self._last_swipe_t = -1e9
        self._both_seen_t = -1e9

    def update(self, observations: Sequence[HandObservation], t: float) -> list[GestureEvent]:
        """Feed one frame: every hand the tracker found (0, 1 or 2)."""
        was_present = [h.present for h in self.hands]
        self.seen = self._assign(observations)
        per_hand = [h.update(o, t) for h, o in zip(self.hands, self.seen)]
        if all(h.present for h in self.hands):
            self._both_seen_t = t
        out: list[GestureEvent] = []

        # The hand in charge left but the other is still here: hand over.
        p = self._primary
        if was_present[p] and not self.hands[p].present and self.hands[1 - p].present \
                and self._dragging != p:
            self._primary = 1 - p

        pinching = [h.pinching for h in self.hands]

        if self.resizing:
            if all(pinching):
                if t - self._last_move_t >= 1.0 / self.cfg.pointer_hz:
                    out.append(self._resize_event("resize_move"))
                    self._last_move_t = t
            else:
                self.resizing = False
                self._ignored = {i for i in (0, 1) if pinching[i]}
                # Hands move apart when they relax. Don't read that as a swipe.
                self.start_cooldown(t)
                out.append(GestureEvent("resize_end", {}))
        elif all(pinching) and not self._ignored:
            if self._dragging is not None:
                out.append(GestureEvent("pinch_end", self.hands[self._dragging].position))
                self._dragging = None
            self.resizing = True
            self._last_move_t = t
            out.append(self._resize_event("resize_start"))
        else:
            out += self._single_hand_events(per_hand, any(pinching), t)
            # Only now: the frame where an ignored hand lets go must not count as a click.
            self._ignored = {i for i in self._ignored if pinching[i]}

        for i, events in enumerate(per_hand):
            role = 0 if i == self._primary else 1
            out += [GestureEvent("pointer", {**e.data, "hand": role}) for e in events if e.type == "pointer"]
        return out

    def start_cooldown(self, t: float) -> None:
        for h in self.hands:
            h.start_cooldown(t)

    def release(self) -> list[GestureEvent]:
        """End whatever is going on and hide the cursors."""
        out = []
        if self.resizing:
            out.append(GestureEvent("resize_end", {}))
        if self._dragging is not None:
            out.append(GestureEvent("pinch_end", self.hands[self._dragging].position))
        self.resizing, self._dragging = False, None
        return out + [GestureEvent("pointer", {**self.hands[self._primary].position, "visible": False, "pinch": False, "hand": 0}),
                      GestureEvent("pointer", {**self.hands[1 - self._primary].position, "visible": False, "pinch": False, "hand": 1})]

    # --------------------------------------------------------------- helpers

    def _single_hand_events(self, per_hand: list[list[GestureEvent]], any_pinch: bool,
                            t: float) -> list[GestureEvent]:
        out = []
        for i, events in enumerate(per_hand):
            for e in events:
                if e.type == "click" and i not in self._ignored:
                    self._primary = i
                    out.append(e)
                elif e.type == "pinch_start" and self._dragging is None and i not in self._ignored:
                    self._dragging = self._primary = i
                    out.append(e)
                elif e.type == "pinch_move" and self._dragging == i:
                    out.append(GestureEvent("pinch_move", {**e.data, "alone": t - self._both_seen_t > ALONE_S}))
                elif e.type == "pinch_end" and self._dragging == i:
                    self._dragging = None
                    out.append(e)
                elif e.type == "swipe" and not any_pinch \
                        and t - self._last_swipe_t >= self.cfg.swipe_cooldown_s:
                    self._last_swipe_t = t      # both hands sweeping = one swipe
                    out.append(e)
        return out

    def _assign(self, observations: Sequence[HandObservation]) -> list[HandObservation | None]:
        """Decide which detected hand is which. Returns one observation (or None) per hand."""
        found = [(o, F.palm_center(o.landmarks)) for o in distinct_hands(observations, self.cfg.min_score)]

        slots: list[HandObservation | None] = [None, None]
        known = [i for i in (0, 1) if self.hands[i].present]
        if len(known) == 2 and len(found) == 2:
            # Compare the two possible pairings as a whole, so close hands don't swap.
            straight = F.dist(found[0][1], self._palms[0]) + F.dist(found[1][1], self._palms[1])
            crossed = F.dist(found[0][1], self._palms[1]) + F.dist(found[1][1], self._palms[0])
            pairs = [(0, found[0]), (1, found[1])] if straight <= crossed else [(1, found[0]), (0, found[1])]
        else:
            pairs, left = [], list(found)
            order = known + [i for i in (self._primary, 1 - self._primary) if i not in known]
            if len(known) == 2 and len(left) == 1:   # one hand vanished: the closer one stayed
                order.sort(key=lambda i: F.dist(left[0][1], self._palms[i]))
            for i in order:
                if not left:
                    break
                if i in known:
                    left.sort(key=lambda f: F.dist(f[1], self._palms[i]))
                pairs.append((i, left.pop(0)))
        for i, (o, palm) in pairs:
            if self.hands[i].present and F.dist(palm, self._palms[i]) > MAX_JUMP:
                # Not this hand. It is a new one if there is room, and otherwise waits for room.
                other = 1 - i
                if self.hands[other].present or any(j == other for j, _ in pairs):
                    continue
                i = other
            slots[i], self._palms[i] = o, palm
        return slots

    def _resize_event(self, kind: str) -> GestureEvent:
        c = self.cfg
        a, b = self.hands[self._primary].position, self.hands[1 - self._primary].position
        # Back from screen to camera proportions, so diagonal and sideways count the same.
        dx = (a["x"] - b["x"]) * (c.active_right - c.active_left) * self.aspect
        dy = (a["y"] - b["y"]) * (c.active_bottom - c.active_top)
        return GestureEvent(kind, {**a, "x2": b["x"], "y2": b["y"], "spread": round(math.hypot(dx, dy), 4)})
