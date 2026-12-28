"""Gesture lock tests with synthetic hands."""

from gestures import features as F
from gestures.lock import GestureLock, reach_box
from gestures.recognizer import RecognizerConfig
from test_recognizer import DT, FPS, make_hand
from test_two_hands import pinched, relaxed


def flip(hand):
    """Mirror a hand left-right about its own center (the other hand, or the same hand turned round)."""
    cx = sum(p[0] for p in hand.landmarks) / 21
    hand.landmarks = [(2 * cx - p[0], p[1]) for p in hand.landmarks]
    return hand


def palms(gap=0.4):
    # make_hand puts the index finger on its left: a right hand, palm forward.
    return [flip(make_hand(0.5 - gap / 2, 0.5)), make_hand(0.5 + gap / 2, 0.5)]


def fist(x=0.5):
    return make_hand(x, 0.5, open_hand=False)


def run(lock, frames, t0=0.0):
    """Returns (events other than pointer/lock, all events, end time)."""
    events, t = [], t0
    for hands in frames:
        events += lock.update(hands, t)
        t += DT
    return [e.type for e in events if e.type not in ("pointer", "lock")], events, t


def unlock(**cfg):
    lock = GestureLock(RecognizerConfig(**cfg))
    _, _, t = run(lock, [palms()] * int(2.2 * FPS))
    assert lock.unlocked
    return lock, t


def test_hand_shapes():
    assert F.is_fist(fist().landmarks)
    for other in (make_hand(0.5, 0.5), pinched(0.5), relaxed(0.5)):
        assert not F.is_fist(other.landmarks)


def test_pinch_with_the_other_fingers_curled_is_not_a_fist():
    hand = fist()
    hand.landmarks[8] = hand.landmarks[4] = (0.46, 0.5 - 0.95 * 0.15)
    assert not F.is_fist(hand.landmarks)


def test_nothing_gets_through_while_locked():
    lock = GestureLock()
    swipe = [[make_hand(0.3 + i * 0.05, 0.5)] for i in range(9)]
    hold = [[make_hand(0.5, 0.5)]] * 45
    pinch = [[pinched(0.5 + i * 0.003)] for i in range(20)]
    resize = [[pinched(0.4 - i * 0.005), pinched(0.6 + i * 0.005)] for i in range(25)]
    _, events, _ = run(lock, swipe + hold + pinch + resize)
    assert not lock.unlocked and {e.type for e in events} <= {"lock"}


def test_one_palm_for_two_seconds_unlocks():
    for hands in ([make_hand(0.5, 0.5)], [flip(make_hand(0.5, 0.5))], palms()):
        lock = GestureLock()
        _, events, t = run(lock, [hands] * int(1.8 * FPS))
        assert not lock.unlocked and {e.data["state"] for e in events} == {"arming"}
        run(lock, [hands] * int(0.4 * FPS), t)
        assert lock.unlocked


def reshape(hand, x, y):
    """Move every point: x and y are functions of its offset from the wrist."""
    wx, wy = hand.landmarks[0]
    hand.landmarks = [(wx + x(px - wx, py - wy), wy + y(px - wx, py - wy)) for px, py in hand.landmarks]
    return hand


def test_other_hands_do_not_unlock():
    edge_on = reshape(make_hand(0.5, 0.5), lambda x, y: 0.2 * x, lambda x, y: y)
    sideways = reshape(make_hand(0.5, 0.5), lambda x, y: -y, lambda x, y: x)
    hanging = reshape(make_hand(0.5, 0.5), lambda x, y: -x, lambda x, y: -y)
    for hand in (edge_on, sideways, hanging, fist(), pinched(0.5)):
        lock = GestureLock()
        run(lock, [[hand]] * (4 * FPS))
        assert not lock.unlocked


def test_short_dropout_is_forgiven_but_a_real_break_restarts():
    lock = GestureLock()
    _, _, t = run(lock, [palms()] * FPS + [[]] * 4 + [palms()] * int(1.1 * FPS))
    assert lock.unlocked
    lock = GestureLock()
    run(lock, [palms()] * int(1.5 * FPS) + [[]] * FPS + [palms()] * FPS)
    assert not lock.unlocked


def test_keeping_palms_up_after_unlocking_does_nothing():
    lock, t = unlock()
    types, _, _ = run(lock, [palms()] * (3 * FPS), t)
    assert types == []


def test_gestures_work_once_unlocked():
    lock, t = unlock()
    types, _, t = run(lock, [[relaxed(0.7)]] * 10 + [[pinched(0.7)]] * 30 + [[relaxed(0.7)]] * 6, t)
    assert types[0] == "pinch_start" and types[-1] == "pinch_end"
    types, _, _ = run(lock, [[make_hand(0.7 - i * 0.05, 0.5)] for i in range(9)], t)
    assert types == ["swipe"]


def test_fist_locks_without_grabbing_anything():
    lock, t = unlock()
    types, events, t = run(lock, [[fist(0.3), fist(0.7)]] * 20, t)
    assert not lock.unlocked and types == []
    assert [e.data["visible"] for e in events if e.type == "pointer"][-1] is False
    types, _, _ = run(lock, [[pinched(0.5)]] * 15, t)
    assert types == []


def test_fist_during_a_resize_ends_it():
    lock, t = unlock()
    _, _, t = run(lock, [[pinched(0.4), pinched(0.6)]] * 10, t)
    types, _, _ = run(lock, [[fist(0.4), fist(0.6)]] * 20, t)
    assert "resize_end" in types and not lock.unlocked


def test_brief_fist_lookalike_does_not_lock():
    lock, t = unlock()
    run(lock, [[fist()]] * 5 + [[relaxed(0.5)]] * 10, t)
    assert lock.unlocked


def test_locks_after_hands_are_gone_a_while():
    lock, t = unlock()
    _, _, t = run(lock, [[]] * (9 * FPS), t)
    assert lock.unlocked
    run(lock, [[]] * (2 * FPS), t)
    assert not lock.unlocked


def test_every_corner_is_in_reach_near_and_far():
    for size, x, y in ((0.06, 0.5, 0.5), (0.09, 0.54, 0.59), (0.09, 0.15, 0.8), (0.15, 0.6, 0.45), (0.25, 0.5, 0.6)):
        box = reach_box(RecognizerConfig(), (x, y), size, 4 / 3)
        assert 0 < box.active_left < box.active_right < 1
        # Room for the fingers above the palm, and for the wrist below it, inside a 16:9 picture.
        assert box.active_top - 1.4 * size >= 0.125 - 1e-9 or size > 0.2
        assert box.active_bottom + 0.5 * size <= 0.875 + 1e-9
    near, far = (reach_box(RecognizerConfig(), (0.5, 0.5), s, 4 / 3) for s in (0.12, 0.06))
    assert near.active_right - near.active_left > 1.9 * (far.active_right - far.active_left)


def test_unlocking_puts_the_area_around_the_hand():
    lock = GestureLock()
    assert lock.region is None
    run(lock, [[make_hand(0.4, 0.5, s=0.08)]] * int(2.2 * FPS))
    c = lock.recognizer.cfg
    assert c.active_left < 0.4 < c.active_right and c.active_right - c.active_left < 0.35
    left, top, right, bottom = lock.region
    assert left < c.active_left and top < c.active_top and right > c.active_right and bottom > c.active_bottom


def test_jumping_to_something_that_looks_like_a_hand_is_not_a_swipe():
    lock = GestureLock()
    hand, thing = make_hand(0.6, 0.5, s=0.08), make_hand(0.1, 0.8, s=0.06)
    _, _, t = run(lock, [[hand]] * int(3.2 * FPS))
    types, _, _ = run(lock, ([[thing]] * 3 + [[hand]] * 3 + [[thing]] * 15 + [[hand]] * 15) * 3, t)
    assert types == []


def test_sends_the_hand_to_draw_only_while_unlocking():
    drawn = []
    for x, y, s in [(0.4, 0.5, 0.15), (0.6, 0.6, 0.08)]:     # near and far
        _, events, _ = run(GestureLock(), [[make_hand(x, y, s=s)]] * int(2.5 * FPS))
        locks = [e.data for e in events if e.type == "lock"]
        assert {d["state"] for d in locks} == {"arming", "unlocked"}
        assert all(("hand" in d) == (d["state"] == "arming") for d in locks)
        assert sum(d["state"] == "arming" for d in locks) > 50     # smooth: nearly every frame
        drawn.append(locks[0]["hand"])
    assert len(drawn[0]) == 21
    assert all(abs(a - b) < 0.01 for p, q in zip(*drawn) for a, b in zip(p, q))
