"""The warning when a hand is about to leave the view."""

from gestures.lock import GestureLock
from test_lock import fist, run, unlock
from test_recognizer import FPS, make_hand


def warnings(events):
    """Each different set of sides the mirror was told, in order."""
    out = []
    for e in events:
        if e.type == "edge" and (not out or out[-1] != e.data["sides"]):
            out.append(e.data["sides"])
    return out


def held(x, y, s=0.6):
    return [[make_hand(x, y)]] * int(s * FPS)


def slide(a, b, s=1.0):
    n = int(s * FPS)
    return [[make_hand(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)] for i in range(n + 1)]


def test_warns_at_the_side_the_hand_nears_and_stops_when_it_comes_back():
    for spot, side in [((0.05, 0.5), "left"), ((0.95, 0.5), "right"), ((0.5, 0.33), "top"), ((0.5, 0.8), "bottom")]:
        lock, t = unlock(reach_width=0)
        there, back = slide((0.5, 0.5), spot), slide(spot, (0.5, 0.5))
        _, events, _ = run(lock, held(0.5, 0.5) + there + held(*spot) + back, t)
        assert warnings(events) == [[side], []], side


def test_measures_from_the_area_being_searched():
    lock, t = unlock()
    right = lock.region[2]
    assert right < 0.95
    _, events, _ = run(lock, slide((0.5, 0.5), (right - 0.07, 0.5)) + held(right - 0.07, 0.5), t)
    assert warnings(events) == [["right"]]


def test_no_warning_while_reaching_the_sides_of_the_screen():
    lock = GestureLock()
    _, _, t = run(lock, held(0.5, 0.5, 2.2))
    c = lock.recognizer.cfg
    _, events, _ = run(lock, slide((0.5, 0.5), (c.active_left, 0.5)) + slide((c.active_left, 0.5), (c.active_right, 0.5), 2), t)
    assert warnings(events) == []


def test_a_hand_that_never_left_the_edge_is_ignored():
    lock, t = unlock(reach_width=0)
    _, _, t = run(lock, [[]] * FPS, t)
    _, events, _ = run(lock, held(0.05, 0.5, 2), t)
    assert warnings(events) == []


def test_sweeping_out_of_view_does_not_warn():
    lock, t = unlock(reach_width=0)
    _, events, _ = run(lock, held(0.5, 0.5) + slide((0.5, 0.5), (1.0, 0.5), 0.3) + [[]] * FPS, t)
    assert warnings(events) == []


def test_stays_a_moment_after_the_hand_is_lost():
    lock, t = unlock(reach_width=0)
    _, _, t = run(lock, slide((0.5, 0.5), (0.05, 0.5)) + held(0.05, 0.5), t)
    _, _, t = run(lock, [[]] * int(0.5 * FPS), t)
    assert lock.edges.sides == ["left"]
    _, events, _ = run(lock, [[]] * int(0.5 * FPS), t)
    assert warnings(events)[-1] == []


def test_repeats_while_shown_and_locking_clears_it():
    lock, t = unlock(reach_width=0)
    _, _, t = run(lock, slide((0.5, 0.5), (0.05, 0.5)) + held(0.05, 0.5), t)
    _, events, t = run(lock, held(0.05, 0.5, 2), t)
    assert 3 <= sum(e.type == "edge" for e in events) <= 5
    _, events, _ = run(lock, [[fist(0.05)]] * FPS, t)
    assert not lock.unlocked
    assert warnings(events)[-1] == []


def test_can_be_turned_off():
    lock, t = unlock(reach_width=0, edge_warn=0)
    _, events, _ = run(lock, slide((0.5, 0.5), (0.05, 0.5)) + held(0.05, 0.5), t)
    assert warnings(events) == []
