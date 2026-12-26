"""How often the tracker looks for a second hand."""

from gestures.tracker import HandSearch


def looks(search, in_view, frames, want_two=True):
    """How many hands it looks for in each frame, with `in_view` hands really there."""
    out = []
    for _ in range(frames):
        n = search.next(want_two)
        search.found(min(n, in_view))
        out.append(n)
    return out


def test_one_hand_looks_for_a_second_every_few_frames():
    assert looks(HandSearch(5), 1, 11) == [1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 2]


def test_two_hands_are_followed_in_every_frame():
    assert looks(HandSearch(3), 2, 7) == [1, 1, 1, 2, 2, 2, 2]


def test_goes_back_to_one_when_the_second_hand_leaves():
    search = HandSearch(3)
    looks(search, 2, 6)
    assert looks(search, 1, 5) == [2, 1, 1, 2, 1]


def test_never_looks_for_two_with_no_hands_or_while_locked():
    assert looks(HandSearch(3), 0, 9) == [1] * 9
    assert looks(HandSearch(3), 2, 9, want_two=False) == [1] * 9
