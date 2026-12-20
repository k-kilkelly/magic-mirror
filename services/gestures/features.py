"""Hand geometry: turning 21 landmarks into simple, meaningful numbers.

MediaPipe gives 21 points per hand, each (x, y, z) with x and y normalized to 0..1
across the image (y grows downward). The indices we use:

        8   12  16  20        fingertips
        |   |   |   |
        6   10  14  18        middle knuckles (PIP joints)
    4   5   9   13  17        thumb tip, base knuckles (MCP joints)
     \\   \\  |   |  /
       ----- 0 -----          wrist

Distances are divided by the hand's own size (wrist to middle-finger base), so
the numbers are the same whether your hand is close to the camera or far away.
"""

from __future__ import annotations

import math
from typing import Sequence

Point = Sequence[float]  # (x, y) or (x, y, z); only x, y are used

WRIST, THUMB_TIP, INDEX_TIP, MIDDLE_MCP = 0, 4, 8, 9
FINGER_TIPS = (8, 12, 16, 20)
FINGER_PIPS = (6, 10, 14, 18)
PALM_POINTS = (0, 5, 9, 13, 17)


def dist(a: Point, b: Point) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def hand_size(lm: Sequence[Point]) -> float:
    return max(dist(lm[WRIST], lm[MIDDLE_MCP]), 1e-6)


def pinch_ratio(lm: Sequence[Point]) -> float:
    """Thumb tip to index tip, relative to hand size. ~0 when pinching, >1 when open."""
    return dist(lm[THUMB_TIP], lm[INDEX_TIP]) / hand_size(lm)


def extended_fingers(lm: Sequence[Point], ratio: float = 1.15) -> int:
    """How many of the four fingers (not the thumb) are straight.

    A finger is straight when its tip is clearly farther from the wrist than its
    middle knuckle; a curled finger folds the tip back toward the palm.
    """
    w = lm[WRIST]
    return sum(dist(w, lm[tip]) > ratio * dist(w, lm[pip])
               for tip, pip in zip(FINGER_TIPS, FINGER_PIPS))


def palm_center(lm: Sequence[Point]) -> tuple[float, float]:
    """Average of wrist and knuckles: a stable point that barely moves when fingers do."""
    xs = [lm[i][0] for i in PALM_POINTS]
    ys = [lm[i][1] for i in PALM_POINTS]
    return sum(xs) / len(xs), sum(ys) / len(ys)
