"""One Euro filter: smooths a jittery signal without making it feel laggy.

Hand landmarks wobble a little every frame. A plain moving average fixes the
wobble but makes the cursor trail behind your hand. The One Euro filter adapts:
when the hand is still it smooths heavily (no jitter); when the hand moves fast
it smooths very little (no lag).

    min_cutoff: lower = smoother when still (but more lag)
    beta:       higher = less lag during fast movement

Reference: Casiez, Roussel & Vogel, "1€ Filter", CHI 2012.
"""

from __future__ import annotations

import math


class _LowPass:
    def __init__(self) -> None:
        self.value: float | None = None

    def __call__(self, x: float, alpha: float) -> float:
        self.value = x if self.value is None else alpha * x + (1 - alpha) * self.value
        return self.value


def _alpha(cutoff: float, dt: float) -> float:
    tau = 1.0 / (2 * math.pi * cutoff)
    return 1.0 / (1.0 + tau / dt)


class OneEuroFilter:
    def __init__(self, min_cutoff: float = 1.0, beta: float = 0.02, d_cutoff: float = 1.0) -> None:
        self.min_cutoff, self.beta, self.d_cutoff = min_cutoff, beta, d_cutoff
        self.reset()

    def reset(self) -> None:
        self._x, self._dx = _LowPass(), _LowPass()
        self._t: float | None = None
        self._prev: float | None = None

    def __call__(self, x: float, t: float) -> float:
        if self._t is None or t <= self._t:
            self._t, self._prev = t, x
            self._dx(0.0, 1.0)
            return self._x(x, 1.0)
        dt = t - self._t
        self._t = t
        dx = self._dx((x - self._prev) / dt, _alpha(self.d_cutoff, dt))
        self._prev = x
        cutoff = self.min_cutoff + self.beta * abs(dx)
        return self._x(x, _alpha(cutoff, dt))


class PointFilter:
    """One Euro filter for a 2D point."""

    def __init__(self, min_cutoff: float, beta: float) -> None:
        self.fx = OneEuroFilter(min_cutoff, beta)
        self.fy = OneEuroFilter(min_cutoff, beta)

    def reset(self) -> None:
        self.fx.reset()
        self.fy.reset()

    def __call__(self, x: float, y: float, t: float) -> tuple[float, float]:
        return self.fx(x, t), self.fy(y, t)
