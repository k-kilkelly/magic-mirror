"""Start the voice assistant.

    python -m voice --text          # type questions; no mic/speaker needed
    python -m voice --ptt           # press Enter, then speak
    python -m voice                 # full mode: say the wake word
    python -m voice --list-devices  # find your mic/speaker device numbers
"""

from __future__ import annotations

import argparse
import logging
from pathlib import Path

from mirror_common.bus import MirrorBus
from mirror_common.config import build_dataclass, load_toml, setup_logging

from .assistant import LoopSettings, VoiceAssistant
from .brain import Brain, BrainSettings
from .endpointer import EndpointerConfig
from .tools import MirrorTools, ToolSettings
from .tts import PiperTTS, PrintTTS

log = logging.getLogger("voice")
DEFAULT_CONFIG = Path(__file__).with_name("config.toml")


def main() -> None:
    p = argparse.ArgumentParser(description="Smart mirror voice assistant")
    mode = p.add_mutually_exclusive_group()
    mode.add_argument("--text", action="store_true", help="type instead of talk")
    mode.add_argument("--ptt", action="store_true", help="push-to-talk with the Enter key")
    mode.add_argument("--list-devices", action="store_true", help="list audio devices and exit")
    p.add_argument("--speak", action="store_true", help="with --text: also speak replies aloud")
    p.add_argument("--config", default=str(DEFAULT_CONFIG))
    args = p.parse_args()

    cfg = load_toml(args.config)
    setup_logging(cfg.get("log_level", "INFO"))

    if args.list_devices:
        from .audio import list_devices
        print(list_devices())
        return

    audio_cfg = cfg.get("audio", {})
    bus = MirrorBus(cfg.get("mirror_url", "ws://127.0.0.1:8765"), client_name="voice")

    # Tools need a way to speak later (timers), and the assistant doesn't exist yet,
    # so hand them a small function that forwards to it once it does.
    holder: dict = {}
    tools = MirrorTools(bus, build_dataclass(ToolSettings, cfg.get("location")),
                        announce=lambda text: holder["assistant"].announce(text))
    brain = Brain(tools, build_dataclass(BrainSettings, cfg.get("claude")))

    tts_cfg = cfg.get("tts", {})
    needs_voice = not args.text or args.speak
    if needs_voice and tts_cfg.get("backend", "piper") == "piper":
        tts = PiperTTS(tts_cfg["voice_model"], audio_cfg.get("output_device"))
    else:
        tts = PrintTTS()

    mic = wakeword = transcriber = None
    if not args.text:
        from .audio import Microphone
        from .stt import Transcriber
        mic = Microphone(audio_cfg.get("input_device"))
        stt_cfg = cfg.get("stt", {})
        transcriber = Transcriber(stt_cfg.get("model", "base.en"), stt_cfg.get("compute_type", "int8"))
        if not args.ptt:
            from .wakeword import WakeWordDetector
            ww = cfg.get("wakeword", {})
            wakeword = WakeWordDetector(ww.get("model", "hey_jarvis"), ww.get("threshold", 0.5))

    assistant = VoiceAssistant(
        bus=bus, brain=brain, tts=tts,
        settings=build_dataclass(LoopSettings, cfg.get("loop")),
        endpointer_cfg=build_dataclass(EndpointerConfig, cfg.get("endpointer")),
        mic=mic, wakeword=wakeword, transcriber=transcriber)
    holder["assistant"] = assistant

    try:
        if args.text:
            assistant.run_text(speak=args.speak)
        elif args.ptt:
            assistant.run_push_to_talk()
        else:
            assistant.run_wake_word()
    except KeyboardInterrupt:
        print()
    finally:
        bus.send({"type": "voice.state", "state": "idle"})
        bus.close()
        if mic:
            mic.close()


if __name__ == "__main__":
    main()
