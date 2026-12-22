"""The voice assistant's main loop: a small state machine.

    IDLE ──wake word──▶ LISTENING ──silence──▶ THINKING ──reply──▶ SPEAKING
     ▲                      │                                          │
     └──── nothing heard ◀──┘          ◀── follow-up window ◀──────────┘

* IDLE: stream mic chunks into the wake word detector. Nothing leaves the device.
* LISTENING: record until the endpointer says the user stopped talking.
* THINKING: Whisper turns the audio into text; Claude (brain.py) answers it.
* SPEAKING: Piper reads the answer aloud.
* After speaking we listen once more for `followup_s` seconds without needing
  the wake word, so you can say "and tomorrow?" naturally.

Every state change is sent to the mirror ("voice.state"), so the MMM-MirrorBridge
module can show a listening / thinking / speaking indicator.
"""

from __future__ import annotations

import logging
import queue
from dataclasses import dataclass

import numpy as np

from mirror_common.bus import MirrorBus

from .brain import Brain
from .endpointer import Endpointer, EndpointerConfig, Status

log = logging.getLogger(__name__)


@dataclass
class LoopSettings:
    followup_s: float = 4.0     # 0 disables follow-ups
    show_transcript: bool = True
    wake_sound: bool = True     # chime when the wake word is heard (or Enter is pressed)
    output_device: int | str | None = None   # filled in from [audio], not set in [loop]


class VoiceAssistant:
    def __init__(self, *, bus: MirrorBus, brain: Brain, tts, settings: LoopSettings,
                 endpointer_cfg: EndpointerConfig, mic=None, wakeword=None,
                 transcriber=None) -> None:
        self.bus = bus
        self.brain = brain
        self.tts = tts
        self.s = settings
        self.endpointer_cfg = endpointer_cfg
        self.mic = mic
        self.wakeword = wakeword
        self.transcriber = transcriber
        self.announcements: queue.Queue[str] = queue.Queue()

    def announce(self, text: str) -> None:
        """Thread-safe: queue something to say when we're next idle (timers use this)."""
        self.announcements.put(text)

    # -------------------------------------------------------------- run modes

    def run_wake_word(self) -> None:
        assert self.mic and self.wakeword and self.transcriber
        self._state("idle")
        log.info("Listening for the wake word... (Ctrl+C to quit)")
        while True:
            self._speak_announcements()
            if self.wakeword.detect(self.mic.read()):
                self.converse()

    def run_push_to_talk(self) -> None:
        """Press Enter instead of saying the wake word. Good for first tests."""
        assert self.mic and self.transcriber
        while True:
            self._speak_announcements()
            input("\nPress Enter, then speak... ")
            self.mic.flush()
            self.converse()

    def run_text(self, speak: bool = False) -> None:
        """Type instead of talk: tests Claude + tools with no audio hardware at all."""
        print("Type a question for the mirror (Ctrl+C to quit).")
        while True:
            self._speak_announcements(speak)
            try:
                text = input("\nYOU: ").strip()
            except EOFError:
                return
            if not text:
                continue
            self._handle_text(text, speak=speak)

    # ---------------------------------------------------------------- helpers

    def converse(self) -> None:
        """One exchange, plus follow-ups while the user keeps talking."""
        no_speech_timeout = None  # first turn: use the configured default
        if self.s.wake_sound:
            from .audio import play_chime
            play_chime(self.s.output_device)
        while True:
            audio = self._record(no_speech_timeout)
            if audio is None:
                break
            self._state("thinking")
            text = self.transcriber.transcribe(audio)
            if not text:
                break
            self._handle_text(text, speak=True)
            self._speak_announcements()   # a timer that went off mid-conversation: say it now
            if self.s.followup_s <= 0:
                break
            no_speech_timeout = self.s.followup_s
        self._state("idle")
        self.mic.flush()
        if self.wakeword:
            self.wakeword.reset()

    def _handle_text(self, text: str, speak: bool) -> None:
        self._transcript("user", text)
        self._state("thinking")
        reply = self.brain.ask(text)
        self._transcript("assistant", reply)
        self._state("speaking")
        (self.tts.say if speak else _print_reply)(reply)
        self._state("idle")

    def _record(self, no_speech_timeout: float | None) -> np.ndarray | None:
        cfg = self.endpointer_cfg
        if no_speech_timeout is not None:
            cfg = EndpointerConfig(**{**cfg.__dict__, "no_speech_timeout_s": no_speech_timeout})
        ep = Endpointer(cfg)
        self.mic.flush()
        self._state("listening")
        chunks: list[np.ndarray] = []
        while True:
            chunk = self.mic.read()
            chunks.append(chunk)
            status = ep.feed(chunk)
            if status in (Status.DONE, Status.TOO_LONG):
                return np.concatenate(chunks)
            if status is Status.NO_SPEECH:
                log.info("No speech heard.")
                self._state("idle")
                return None

    def _speak_announcements(self, speak: bool = True) -> None:
        while not self.announcements.empty():
            text = self.announcements.get_nowait()
            self._transcript("assistant", text)
            self._state("speaking")
            (self.tts.say if speak else _print_reply)(text)
            self._state("idle")

    def _state(self, state: str) -> None:
        self.bus.send({"type": "voice.state", "state": state})

    def _transcript(self, role: str, text: str) -> None:
        if self.s.show_transcript:
            self.bus.send({"type": "voice.transcript", "role": role, "text": text})


def _print_reply(text: str) -> None:
    print(f"MIRROR: {text}", flush=True)
