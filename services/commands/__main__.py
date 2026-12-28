"""Listen for "Gestures on" and "Gestures off".

    python -m commands

Runs on the device: audio is never saved or sent anywhere.
"""

from __future__ import annotations

import argparse
import logging

from mirror_common.bus import MirrorBus
from mirror_common.config import setup_logging
from mirror_common.switch import allow_gestures, gestures_allowed
from voice.audio import Microphone

from .listener import CommandListener

log = logging.getLogger("commands")
SAY = {True: "Gestures on. Hold up an open palm to use them.", False: "Gestures off"}


def main() -> None:
    p = argparse.ArgumentParser(description="Voice commands that turn gestures on and off")
    p.add_argument("--mirror-url", default="ws://127.0.0.1:8765")
    args = p.parse_args()
    setup_logging()

    listener = CommandListener()
    mic = Microphone()
    bus = MirrorBus(args.mirror_url, client_name="commands")
    log.info("Listening. Gestures are %s.", "on" if gestures_allowed() else "off")
    try:
        while True:
            on = listener.feed(mic.read())
            if on is None:
                continue
            log.info("Heard: gestures %s", "on" if on else "off")
            allow_gestures(on)
            bus.send({"type": "voice.transcript", "role": "assistant", "text": SAY[on]})
    except KeyboardInterrupt:
        pass
    finally:
        mic.close()
        bus.close()


if __name__ == "__main__":
    main()
