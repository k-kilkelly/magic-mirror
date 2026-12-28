"""Whether gestures may be used at all: a file that is there while they are switched off.

The voice commands write it and the gesture service watches it. Being a file, it still
holds after a restart, whichever service starts first.
"""

from __future__ import annotations

from pathlib import Path

GESTURES_OFF = Path.home() / ".magic-mirror" / "gestures-off"


def gestures_allowed(path: Path = GESTURES_OFF) -> bool:
    return not path.exists()


def allow_gestures(on: bool, path: Path = GESTURES_OFF) -> None:
    if on:
        path.unlink(missing_ok=True)
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.touch()
