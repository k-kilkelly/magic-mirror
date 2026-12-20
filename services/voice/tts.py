"""Text-to-speech.

* PiperTTS: Piper is a fast neural TTS that runs locally (good on a Pi). We run it
  as a subprocess (`python -m piper`) that writes a WAV file, then play the file.
  The subprocess CLI is the most stable interface across Piper versions.
* PrintTTS: prints instead of speaking. Handy while developing.
"""

from __future__ import annotations

import logging
import os
import subprocess
import sys
import tempfile
import time

from .audio import play_wav

log = logging.getLogger(__name__)


class PrintTTS:
    def say(self, text: str) -> None:
        print(f"\n  MIRROR: {text}\n", flush=True)


class PiperTTS:
    def __init__(self, voice_model: str, output_device: int | str | None = None) -> None:
        if not os.path.exists(voice_model):
            raise FileNotFoundError(
                f"Piper voice not found: {voice_model}. See services/README.md for how to download one.")
        self.voice_model = voice_model
        self.output_device = output_device

    def say(self, text: str) -> None:
        if not text:
            return
        fd, wav_path = tempfile.mkstemp(suffix=".wav")
        os.close(fd)
        try:
            start = time.monotonic()
            subprocess.run([sys.executable, "-m", "piper", "--model", self.voice_model,
                            "--output_file", wav_path],
                           input=text.encode("utf-8"), check=True,
                           stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
            log.debug("Piper synthesized in %.2fs", time.monotonic() - start)
            play_wav(wav_path, self.output_device)
        except subprocess.CalledProcessError as exc:
            log.error("Piper failed: %s", exc.stderr.decode(errors="replace")[-500:])
            PrintTTS().say(text)
        finally:
            os.remove(wav_path)
