"""Voice command tests, with results like Vosk's."""

import pytest

from commands.listener import command_in
from mirror_common.switch import allow_gestures, gestures_allowed


def heard(text, *conf):
    return {"text": text, "result": [{"conf": c} for c in conf]}


@pytest.mark.parametrize("result, wanted", [
    (heard("gestures on", 1.0, 0.95), True),
    (heard("gestures off", 1.0, 1.0), False),
    (heard("gestures on", 1.0, 0.82), None),            # really was "off", in loud noise
    (heard("[unk] gestures on [unk]", 1, 1, 1, 1), None),
    (heard("[unk] off", 1, 1), None),
    ({"text": ""}, None),
])
def test_only_a_clear_command_counts(result, wanted):
    assert command_in(result) is wanted


def test_switch_is_on_until_turned_off(tmp_path):
    path = tmp_path / "new" / "gestures-off"
    assert gestures_allowed(path)
    allow_gestures(True, path)      # already on
    for on in (False, False, True):
        allow_gestures(on, path)
        assert gestures_allowed(path) is on
