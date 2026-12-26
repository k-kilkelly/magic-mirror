"""Gesture lock tests with synthetic hands."""

from gestures import features as F
from gestures.lock import GestureLock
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
