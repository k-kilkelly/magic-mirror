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

WRIST, THUMB_TIP, INDEX_TIP, INDEX_MCP, MIDDLE_MCP, PINKY_MCP = 0, 4, 8, 5, 9, 17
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


def outline(lm: Sequence[Point], aspect: float) -> list[list[float]]:
    """The landmarks for drawing: from the middle of the palm, in hand sizes, in true proportions
    (`aspect` is the image's width / height). The same near or far, wherever the hand is."""
    cx, cy = palm_center(lm)
    pts = [((p[0] - cx) * aspect, p[1] - cy) for p in lm]
    size = max(dist(pts[WRIST], pts[MIDDLE_MCP]), 1e-6)
    return [[round(x / size, 3), round(y / size, 3)] for x, y in pts]


def is_fist(lm: Sequence[Point], curl: float = 0.9) -> bool:
    """All four fingertips folded back toward the wrist, past their middle knuckles.

    In a pinch the index finger still reaches forward to meet the thumb, so a pinch isn't
    a fist even when the other three fingers are curled.
    """
    w = lm[WRIST]
    return all(dist(w, lm[tip]) < curl * dist(w, lm[pip])
               for tip, pip in zip(FINGER_TIPS, FINGER_PIPS))


def points_up(lm: Sequence[Point]) -> bool:
    """The hand is upright: from the wrist, the knuckles are more up than sideways."""
    dx, dy = lm[MIDDLE_MCP][0] - lm[WRIST][0], lm[MIDDLE_MCP][1] - lm[WRIST][1]
    return -dy > abs(dx)


def palm_turn(lm: Sequence[Point]) -> float:
    """Which way the hand is turned, from the order of its knuckles around the wrist.

    With palms toward the mirror and fingers up, your index fingers are on the inside
    (toward each other) and your little fingers on the outside. Show the backs of your
    hands and that flips. In our mirrored image, the hand on the left gives a positive
    number when its palm faces the camera, and the hand on the right a negative one.
    Near 0 = edge-on. It's an area divided by hand size squared, so distance and tilt
    don't matter.
    """
    wx, wy = lm[WRIST][0], lm[WRIST][1]
    ix, iy = lm[INDEX_MCP][0] - wx, lm[INDEX_MCP][1] - wy
    px, py = lm[PINKY_MCP][0] - wx, lm[PINKY_MCP][1] - wy
    return (iy * px - ix * py) / hand_size(lm) ** 2


def rotation(before: Sequence[Point], now: Sequence[Point], aspect: float) -> float:
    """How far the hand has turned between two frames, in degrees. Clockwise is positive.

    Finds the single turn that best lines up the wrist and knuckles of both frames. That
    works whether you tilt an upright hand or twist one that points at the mirror. The
    fingertips are left out, because they move when you pinch. `aspect` is the image's
    width / height: without it a turn would look squashed.
    """
    (ax, ay), (bx, by) = palm_center(before), palm_center(now)
    dot = cross = 0.0
    for i in PALM_POINTS:
        px, py = (before[i][0] - ax) * aspect, before[i][1] - ay
        qx, qy = (now[i][0] - bx) * aspect, now[i][1] - by
        dot += px * qx + py * qy
        cross += px * qy - py * qx
    return math.degrees(math.atan2(cross, dot))
