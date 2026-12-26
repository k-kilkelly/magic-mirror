"""Gesture recognizer tests using synthetic hands (no camera or MediaPipe needed)."""

import math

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
              + [make_hand(0.5 + i * 0.005, 0.5, pinch=True) for i in range(30)]
              + [make_hand(0.65, 0.5)] * 5)
    types, _, _ = run(rec, frames)
    assert types[0] == "pinch_start"
    assert "pinch_move" in types
    assert types[-1] == "pinch_end"
    assert types.count("pinch_start") == 1 and types.count("pinch_end") == 1


def test_single_frame_pinch_flicker_is_ignored():
    rec = GestureRecognizer()
    frames = [make_hand(0.5, 0.5)] * 5 + [make_hand(0.5, 0.5, pinch=True)] * 1 + [make_hand(0.5, 0.5)] * 5
    types, _, _ = run(rec, frames)
    assert types == []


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


def test_quick_pinch_is_a_click():
    rec = GestureRecognizer()
    frames = [make_hand(0.5, 0.5)] * 5 + [make_hand(0.5, 0.5, pinch=True)] * 8 + [make_hand(0.5, 0.5)] * 5
    types, _, t = run(rec, frames)
    assert types == ["click"]
    types, _, _ = run(rec, frames, t)      # and again
    assert types == ["click"]


def test_held_pinch_grabs_where_it_began_and_does_not_click():
    rec = GestureRecognizer()
    frames = ([make_hand(0.5, 0.5, pinch=True)] * 5
              + [make_hand(0.5 + i * 0.006, 0.5, pinch=True) for i in range(30)] + [make_hand(0.68, 0.5)] * 5)
    types, events, _ = run(rec, frames)
    assert "click" not in types and types[0] == "pinch_start" and types[-1] == "pinch_end"
    pointer = next(e for e in events if e.type == "pointer").data
    assert abs(next(e for e in events if e.type == "pinch_start").data["x"] - pointer["x"]) < 0.01


def turned(degrees, aspect=4 / 3, **kw):
    """A pinching hand turned clockwise about its wrist, as a camera with this aspect sees it."""
    hand = make_hand(0.5, 0.5, pinch=True, **kw)
    wx, wy = hand.landmarks[0]
    a = math.radians(degrees)
    # make_hand works in image units, so go to square units, turn, and come back.
    hand.landmarks = [(wx + ((x - wx) * aspect * math.cos(a) - (y - wy) * math.sin(a)) / aspect,
                       wy + (x - wx) * aspect * math.sin(a) + (y - wy) * math.cos(a))
                      for x, y in hand.landmarks]
    return hand


def test_rotation_is_measured_in_real_degrees():
    for degrees in (-90, -30, 0, 45, 120):
        assert abs(F.rotation(turned(0).landmarks, turned(degrees).landmarks, 4 / 3) - degrees) < 0.01


def test_turning_a_held_pinch_reports_the_angle():
    for sign in (1, -1):
        frames = [turned(0)] * 25 + [turned(sign * i * 3) for i in range(31)] + [turned(sign * 90)] * 20
        types, events, _ = run(GestureRecognizer(), frames)
        assert types[0] == "pinch_start"
        angles = [e.data["angle"] for e in events if e.type == "pinch_move"]
        assert abs(angles[0]) < 1 and abs(angles[-1] - sign * 90) < 3


def test_angle_keeps_counting_past_half_a_turn():
    frames = [turned(0)] * 25 + [turned(i * 5) for i in range(41)] + [turned(200)] * 20
    _, events, _ = run(GestureRecognizer(), frames)
    assert abs([e.data["angle"] for e in events if e.type == "pinch_move"][-1] - 200) < 3


def test_quick_twist_is_not_a_click():
    frames = [turned(i * 5) for i in range(10)] + [make_hand(0.5, 0.5)] * 5
    types, _, _ = run(GestureRecognizer(RecognizerConfig(click_radius=1.0)), frames)
    assert "click" not in types


def test_fast_double_and_triple_pinches_all_count():
    # Closed and open for only 2 frames each, then 1 each: as fast as anyone can pinch at 20 FPS.
    shut, spread = make_hand(0.5, 0.5, pinch=True), make_hand(0.5, 0.5)
    for n in (2, 3):
        for frames in ([shut, shut, spread, spread] * n, [shut, shut, spread, spread] + [shut, spread] * (n - 1)):
            types, _, _ = run(GestureRecognizer(), [spread] * 5 + frames + [spread] * 5)
            assert types == ["click"] * n


def test_quick_pinch_that_moves_is_not_a_click():
    rec = GestureRecognizer()
    frames = [make_hand(0.4 + i * 0.02, 0.5, pinch=True) for i in range(10)] + [make_hand(0.6, 0.5)] * 5
    types, _, _ = run(rec, frames)
    assert "click" not in types and "pinch_start" not in types


def test_open_hand_held_still_does_nothing():
    types, _, _ = run(GestureRecognizer(), [make_hand(0.5, 0.5)] * 90)
    assert types == []


def test_hand_lost_ends_pinch_and_hides_pointer():
    rec = GestureRecognizer()
    frames = [make_hand(0.5, 0.5, pinch=True)] * 30 + [None] * 6
    _, events, _ = run(rec, frames)
    types = [e.type for e in events]
    assert "pinch_end" in types
    last_pointer = [e for e in events if e.type == "pointer"][-1]
    assert last_pointer.data["visible"] is False


def test_pinch_that_begins_outside_the_active_area_is_ignored():
    for x, y in ((0.5, 0.9), (0.05, 0.5), (0.95, 0.5), (0.5, 0.05)):
        for frames in (8, 40):      # a click and a grab
            types, _, _ = run(GestureRecognizer(), [make_hand(x, y, pinch=True)] * frames + [make_hand(x, y)] * 5)
            assert types == []


def test_ignored_pinch_stays_ignored_until_the_fingers_open():
    rec = GestureRecognizer()
    raising = [make_hand(0.5, 0.9 - i * 0.02, pinch=True) for i in range(21)]
    types, _, t = run(rec, raising + [make_hand(0.5, 0.5, pinch=True)] * 40)
    assert types == []
    types, _, _ = run(rec, [make_hand(0.5, 0.5)] * 5 + [make_hand(0.5, 0.5, pinch=True)] * 40, t)
    assert types[0] == "pinch_start"


def test_ignored_pinch_moving_fast_is_not_a_swipe():
    frames = [make_hand(0.3 + i * 0.05, 0.9, pinch=True) for i in range(9)] + [make_hand(0.7, 0.9)] * 20
    types, _, _ = run(GestureRecognizer(), frames)
    assert "swipe" not in types


def test_drag_may_leave_the_active_area():
    frames = ([make_hand(0.5, 0.6, pinch=True)] * 30
              + [make_hand(0.5, 0.6 + i * 0.015, pinch=True) for i in range(21)]
              + [make_hand(0.5, 0.9, pinch=True)] * 10)
    types, _, _ = run(GestureRecognizer(), frames)
    assert types[0] == "pinch_start" and "pinch_end" not in types


def test_pinch_just_past_the_edge_still_counts():
    # Palm centre lands at 0.72: outside the box (0.70) but within the margin.
    types, _, _ = run(GestureRecognizer(), [make_hand(0.5, 0.765, pinch=True)] * 30)
    assert types[0] == "pinch_start"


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


def sweep(x0, x1, n, **kw):
    return [make_hand(x0 + (x1 - x0) * i / (n - 1), 0.5, **kw) for i in range(n)]


def test_blur_that_looks_like_a_pinch_does_not_cancel_a_swipe():
    frames = sweep(0.3, 0.7, 10)
    for i in (3, 4, 5):
        frames[i] = make_hand(0.3 + 0.4 * i / 9, 0.5, pinch=True)
    types, _, _ = run(GestureRecognizer(), frames + [make_hand(0.7, 0.5)] * 5)
    assert types == ["swipe"]


def test_moving_a_pinched_hand_fast_is_not_a_swipe():
    frames = [make_hand(0.3, 0.5)] * 15 + sweep(0.3, 0.7, 10, pinch=True) + [make_hand(0.7, 0.5)] * 20
    types, _, _ = run(GestureRecognizer(), frames)
    assert "swipe" not in types


def test_swinging_back_first_still_swipes():
    types, events, _ = run(GestureRecognizer(), sweep(0.5, 0.58, 6) + sweep(0.58, 0.38, 6))
    assert types == ["swipe"]
    assert next(e for e in events if e.type == "swipe").data["direction"] == "left"


def test_bringing_the_hand_back_is_not_a_second_swipe():
    still = [make_hand(0.3, 0.5)] * 26           # longer than the cooldown
    rec = GestureRecognizer()
    types, _, t = run(rec, sweep(0.7, 0.3, 9) + still + sweep(0.3, 0.7, 9))
    assert types == ["swipe"]
    # Going on in the same direction is fine.
    rec = GestureRecognizer()
    types, _, _ = run(rec, sweep(0.7, 0.4, 9) + [make_hand(0.4, 0.5)] * 26 + sweep(0.4, 0.1, 9))
    assert types == ["swipe", "swipe"]


def test_pointing_across_the_screen_is_not_a_swipe():
    # 0.35 -> 0.65 of the picture in one second: brisk pointing, well short of a flick.
    types, _, _ = run(GestureRecognizer(), sweep(0.35, 0.65, 30))
    assert types == []


def test_every_corner_can_be_reached_and_clicked():
    c = RecognizerConfig()
    for x, sx in ((c.active_left - 0.01, 0), (c.active_right + 0.01, 1)):
        for y, sy in ((c.active_top - 0.01, 0), (c.active_bottom + 0.01, 1)):
            def hand(**kw):
                h = make_hand(x, y, s=0.1, **kw)
                px, py = F.palm_center(h.landmarks)
                h.landmarks = [(a + x - px, b + y - py) for a, b in h.landmarks]
                return h
            # Fingertips stay inside the wide picture, which fills 0.125..0.875 of the height.
            assert min(p[1] for p in hand().landmarks) > 0.125
            types, events, _ = run(GestureRecognizer(), [hand()] * 10 + [hand(pinch=True)] * 5 + [hand()] * 5)
            click = next(e for e in events if e.type == "click")
            assert (click.data["x"], click.data["y"]) == (sx, sy)


def test_wide_pictures_become_4_to_3():
    import numpy as np

    from gestures.camera import pad
    wide = pad(np.full((360, 640, 3), 255, np.uint8))
    assert wide.shape == (480, 640, 3)
    assert wide[59].max() == 0 and wide[60].min() == 255 and wide[419].min() == 255 and wide[420].max() == 0
    assert pad(np.zeros((480, 640, 3), np.uint8)).shape == (480, 640, 3)
