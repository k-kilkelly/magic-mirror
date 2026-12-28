"""Two-hand tests with synthetic hands (no camera or MediaPipe needed)."""

from gestures.recognizer import RecognizerConfig
from gestures.two_hands import TwoHandRecognizer
from test_recognizer import DT, make_hand


def run(rec, frames, t0=0.0):
    """Feed frames (lists of hands). Returns (non-pointer types without repeats, events, end time)."""
    events, t = [], t0
    for hands in frames:
        events += rec.update(hands, t)
        t += DT
    types = []
    for e in events:
        if e.type != "pointer" and (not types or types[-1] != e.type):
            types.append(e.type)
    return types, events, t


def pinched(x, y=0.5):
    return make_hand(x, y, pinch=True)


def relaxed(x, y=0.5):
    """Fingers half bent, thumb well away from them: not a pinch, a fist or an open hand."""
    hand = make_hand(x, y)
    for tip, pip in zip((8, 12, 16, 20), (6, 10, 14, 18)):
        hand.landmarks[tip] = hand.landmarks[pip]
    hand.landmarks[4] = (x - 0.15, y)
    return hand


def test_one_hand_still_drags():
    types, _, _ = run(TwoHandRecognizer(), [[pinched(0.5 + i * 0.003)] for i in range(35)] + [[relaxed(0.6)]] * 5)
    assert types == ["pinch_start", "pinch_move", "pinch_end"]


def test_both_hands_pinched_and_spread_resizes():
    rec = TwoHandRecognizer()
    frames = [[pinched(0.4 - i * 0.005), pinched(0.6 + i * 0.005)] for i in range(25)]
    types, events, _ = run(rec, frames + [[relaxed(0.28), relaxed(0.72)]] * 5)
    assert types == ["resize_start", "resize_move", "resize_end"]
    spreads = [e.data["spread"] for e in events if e.type.startswith("resize_") and e.data]
    # 0.2 -> 0.44 apart in the image: a bit more than twice as far
    assert 1.8 < spreads[-1] / spreads[0] < 2.4


def test_resting_hand_does_not_turn_a_drag_into_a_resize():
    resting = pinched(0.15, 0.95)       # bottom left, fingers together
    types, _, _ = run(TwoHandRecognizer(), [[pinched(0.6), resting]] * 40 + [[relaxed(0.6), resting]] * 6)
    assert types == ["pinch_start", "pinch_move", "pinch_end"]


def test_second_hand_joining_ends_the_drag_first():
    frames = [[pinched(0.4)]] * 30 + [[pinched(0.4), pinched(0.6)]] * 10
    types, _, _ = run(TwoHandRecognizer(), frames)
    assert types == ["pinch_start", "pinch_move", "pinch_end", "resize_start", "resize_move"]


def test_letting_go_with_one_hand_does_not_start_a_drag():
    rec = TwoHandRecognizer()
    _, _, t = run(rec, [[pinched(0.4), pinched(0.6)]] * 10)
    types, _, t = run(rec, [[pinched(0.4), relaxed(0.6)]] * 20, t)
    assert types == ["resize_move", "resize_end"] or types == ["resize_end"]
    # ...but a fresh pinch works again
    _, _, t = run(rec, [[relaxed(0.4), relaxed(0.6)]] * 5, t)
    types, _, _ = run(rec, [[pinched(0.4), relaxed(0.6)]] * 30, t)
    assert types[0] == "pinch_start"


def test_losing_a_hand_ends_the_resize():
    types, _, _ = run(TwoHandRecognizer(), [[pinched(0.4), pinched(0.6)]] * 10 + [[pinched(0.4)]] * 8)
    assert types[-1] == "resize_end"


def test_order_of_detected_hands_does_not_matter():
    frames = [[pinched(0.4 - i * 0.005), pinched(0.6 + i * 0.005)][:: 1 if i % 2 else -1] for i in range(25)]
    types, events, _ = run(TwoHandRecognizer(), frames)
    assert types == ["resize_start", "resize_move"]
    first = [e.data["x"] for e in events if e.type == "pointer" and e.data["hand"] == 0]
    assert max(first) - min(first) < 0.25   # the cursor never jumps to the other hand


def test_the_same_hand_seen_twice_counts_once():
    types, events, _ = run(TwoHandRecognizer(), [[pinched(0.5), pinched(0.505)]] * 30)
    assert types == ["pinch_start", "pinch_move"]
    assert all(e.data["hand"] == 0 for e in events if e.type == "pointer")


def test_hands_springing_apart_after_a_resize_is_not_a_swipe():
    rec = TwoHandRecognizer()
    _, _, t = run(rec, [[pinched(0.45), pinched(0.6)]] * 10)
    types, _, _ = run(rec, [[make_hand(0.45 - i * 0.03, 0.5), make_hand(0.6 + i * 0.03, 0.5)] for i in range(12)], t)
    assert "swipe" not in types


def test_two_hands_sweeping_together_is_one_swipe():
    frames = [[make_hand(0.2 + i * 0.05, 0.4), make_hand(0.45 + i * 0.05, 0.6)] for i in range(9)]
    _, events, _ = run(TwoHandRecognizer(), frames)
    assert [e.type for e in events if e.type != "pointer"] == ["swipe"]


def test_letting_go_after_a_quick_resize_is_not_a_click():
    rec = TwoHandRecognizer()
    frames = [[pinched(0.4), pinched(0.6)]] * 5 + [[pinched(0.4), relaxed(0.6)]] * 5 + [[relaxed(0.4), relaxed(0.6)]] * 6
    types, _, _ = run(rec, frames)
    assert types[0] == "resize_start" and types[-1] == "resize_end" and "click" not in types


def test_either_hand_can_click():
    rec = TwoHandRecognizer()
    for left, right, x in ((pinched, relaxed, 0.3), (relaxed, pinched, 0.7)):
        frames = [[relaxed(0.3), relaxed(0.7)]] * 5 + [[left(0.3), right(0.7)]] * 6 + [[relaxed(0.3), relaxed(0.7)]] * 6
        _, events, _ = run(rec, frames)
        clicks = [e.data["x"] for e in events if e.type == "click"]
        assert len(clicks) == 1 and (clicks[0] < 0.5) == (x < 0.5)
        rec = TwoHandRecognizer()


def test_other_hand_takes_over_when_the_first_leaves():
    rec = TwoHandRecognizer(RecognizerConfig(lost_frames=3))
    _, _, t = run(rec, [[relaxed(0.3), relaxed(0.7)]] * 5)
    _, events, _ = run(rec, [[relaxed(0.7)]] * 15, t)
    last = [e.data for e in events if e.type == "pointer"][-1]
    assert last["hand"] == 0 and last["visible"] and last["x"] > 0.6


def test_pinch_is_alone_only_when_no_other_hand_was_just_in_view():
    rec, t, alone = TwoHandRecognizer(), 0.0, []
    one, two = [pinched(0.3)], [pinched(0.3), relaxed(0.7)]
    for hands in [[relaxed(0.3)]] * 5 + [one] * 40 + [two] * 15 + [one] * 60:
        alone += [e.data["alone"] for e in rec.update(hands, t) if e.type == "pinch_move"]
        t += 1 / 30
    changes = [a for i, a in enumerate(alone) if i == 0 or a != alone[i - 1]]
    assert changes == [True, False, True]
