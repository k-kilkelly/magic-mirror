"""Gesture recognizer tests using synthetic hands (no camera or MediaPipe needed)."""

from gestures import features as F
from gestures.recognizer import GestureRecognizer, HandObservation, RecognizerConfig

FPS = 30
DT = 1 / FPS


def make_hand(cx: float, cy: float, *, pinch: bool = False, open_hand: bool = True,
              s: float = 0.15) -> HandObservation:
    """Build 21 landmarks for a fake upright hand centered near (cx, cy)."""
    lm = [(cx, cy)] * 21
    lm = list(lm)
    lm[0] = (cx, cy + 0.5 * s)                                  # wrist
    for i, ox in zip((5, 9, 13, 17), (-0.3, -0.1, 0.1, 0.3)):   # knuckles
        lm[i] = (cx + ox * s, cy - 0.5 * s)
    for pip, tip, ox in zip((6, 10, 14, 18), (8, 12, 16, 20), (-0.3, -0.1, 0.1, 0.3)):
        lm[pip] = (cx + ox * s, cy - 0.9 * s)
        lm[pip + 1] = (cx + ox * s, cy - 1.15 * s)
        lm[tip] = (cx + ox * s, cy - (1.4 if open_hand else 0.4) * s)
    lm[1], lm[2], lm[3] = (cx - 0.4 * s, cy + 0.2 * s), (cx - 0.5 * s, cy), (cx - 0.55 * s, cy - 0.1 * s)
    lm[4] = lm[8] if pinch else (cx - 0.6 * s, cy - 0.2 * s)    # thumb tip
    return HandObservation(landmarks=lm, score=0.9)


def run(rec, frames, t0=0.0):
    """Feed (hand or None) frames; return (event types, events, end time)."""
    events, t = [], t0
    for obs in frames:
        events += rec.update(obs, t)
        t += DT
    return [e.type for e in events if e.type != "pointer"], events, t


def test_features():
    open_hand = make_hand(0.5, 0.5).landmarks
    assert F.extended_fingers(open_hand) == 4
    assert F.extended_fingers(make_hand(0.5, 0.5, open_hand=False).landmarks) == 0
    assert F.pinch_ratio(open_hand) > 1.0
    assert F.pinch_ratio(make_hand(0.5, 0.5, pinch=True).landmarks) < 0.05


def test_pinch_start_move_end():
    rec = GestureRecognizer()
    frames = ([make_hand(0.5, 0.5)] * 5
              + [make_hand(0.5 + i * 0.005, 0.5, pinch=True) for i in range(20)]
              + [make_hand(0.6, 0.5)] * 5)
    types, _, _ = run(rec, frames)
    assert types[0] == "pinch_start"
    assert "pinch_move" in types
    assert types[-1] == "pinch_end"
    assert types.count("pinch_start") == 1 and types.count("pinch_end") == 1


def test_single_frame_pinch_flicker_is_ignored():
    rec = GestureRecognizer()
    frames = [make_hand(0.5, 0.5)] * 5 + [make_hand(0.5, 0.5, pinch=True)] * 2 + [make_hand(0.5, 0.5)] * 5
    types, _, _ = run(rec, frames)
    assert "pinch_start" not in types


def test_fast_swipe_right_fires_once():
    rec = GestureRecognizer()
    # 0.3 -> 0.7 of the image in 8 frames (~0.27 s): a quick sweep
    frames = [make_hand(0.3 + i * 0.05, 0.5) for i in range(9)] + [make_hand(0.7, 0.5)] * 3
    types, events, _ = run(rec, frames)
    assert types == ["swipe"]
    assert next(e for e in events if e.type == "swipe").data["direction"] == "right"


def test_swipe_left():
    rec = GestureRecognizer()
    types, events, _ = run(rec, [make_hand(0.7 - i * 0.05, 0.5) for i in range(9)])
    assert types == ["swipe"]
    assert next(e for e in events if e.type == "swipe").data["direction"] == "left"


def test_short_swipe_counts():
    rec = GestureRecognizer()
    # 0.4 -> 0.6 of the image in ~0.3 s: a short, relaxed flick
    types, _, _ = run(rec, [make_hand(0.4 + i * 0.022, 0.5) for i in range(10)])
    assert types == ["swipe"]


def test_motion_blur_mid_swipe_does_not_cancel_it():
    rec = GestureRecognizer()
    # Two frames in the middle look like a curled hand (blur), the rest are open.
    frames = [make_hand(0.3 + i * 0.05, 0.5, open_hand=i not in (3, 4)) for i in range(9)]
    types, _, _ = run(rec, frames)
    assert types == ["swipe"]


def test_slow_movement_is_not_a_swipe():
    rec = GestureRecognizer()
    # same distance over 2 seconds
    types, _, _ = run(rec, [make_hand(0.3 + i * 0.4 / 60, 0.5) for i in range(60)])
    assert "swipe" not in types


def test_closed_fist_swipe_is_ignored():
    rec = GestureRecognizer()
    types, _, _ = run(rec, [make_hand(0.3 + i * 0.05, 0.5, open_hand=False) for i in range(9)])
    assert "swipe" not in types


def test_palm_hold_fires_once_then_rearms_after_moving():
    rec = GestureRecognizer()
    types, _, t = run(rec, [make_hand(0.5, 0.5)] * 45)       # 1.5 s still
    assert types == ["palm_hold"]
    # keep holding: no repeat
    types, _, t = run(rec, [make_hand(0.5, 0.5)] * 45, t)
    assert types == []
    # move away slowly and hold again: fires again
    frames = [make_hand(0.5 + i * 0.002, 0.5) for i in range(30)] + [make_hand(0.56, 0.5)] * 45
    types, _, _ = run(rec, frames, t)
    assert types == ["palm_hold"]


def test_hand_lost_ends_pinch_and_hides_pointer():
    rec = GestureRecognizer()
    frames = [make_hand(0.5, 0.5, pinch=True)] * 10 + [None] * 6
    _, events, _ = run(rec, frames)
    types = [e.type for e in events]
    assert "pinch_end" in types
    last_pointer = [e for e in events if e.type == "pointer"][-1]
    assert last_pointer.data["visible"] is False


def test_low_confidence_is_treated_as_no_hand():
    rec = GestureRecognizer(RecognizerConfig(min_score=0.8))
    weak = make_hand(0.5, 0.5, pinch=True)
    weak.score = 0.5
    types, _, _ = run(rec, [weak] * 10)
    assert types == []


def test_pointer_maps_active_box_to_screen():
    rec = GestureRecognizer(RecognizerConfig(smoothing_beta=0, smoothing_min_cutoff=100))
    hand = make_hand(0.5, 0.5)
    _, events, _ = run(rec, [hand] * 3)
    pointer = [e for e in events if e.type == "pointer"][-1].data
    px, py = F.palm_center(hand.landmarks)
    c = rec.cfg
    assert abs(pointer["x"] - (px - c.active_left) / (c.active_right - c.active_left)) < 0.01
    assert abs(pointer["y"] - (py - c.active_top) / (c.active_bottom - c.active_top)) < 0.01
    assert pointer["visible"] is True
