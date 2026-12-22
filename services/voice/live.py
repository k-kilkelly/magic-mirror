"""Voice assistant backend using Gemini Live (speech in, speech out, one model).

How it differs from the Claude backend
--------------------------------------
The Claude backend is a pipeline: Whisper turns your voice into text on the device,
Claude answers in text, Piper reads the answer aloud. Here a single Gemini Live
session does all three: we stream microphone audio to Gemini over a WebSocket and
it streams spoken audio back. Replies start sooner, the voice sounds natural, and
you can interrupt it.

What stays the same: the wake word still runs locally (nothing is sent until you
say it), and Gemini uses the same mirror tools (tools.py) as Claude.

One conversation
----------------
1. The wake word fires (or you press Enter). We start recording straight away and
   keep the audio while the session connects, so nothing you say is lost.
2. Mic audio streams to Gemini in 80 ms chunks. Gemini decides when you've finished
   a sentence, answers, and calls tools when it needs them.
3. Reply audio (24 kHz) goes into a buffer that the speaker drains.
4. When nobody has spoken for `idle_end_s`, we close the session and go back to
   listening for the wake word.

Echo
----
With an open mic, Gemini can hear its own voice through the speakers and answer
itself. `half_duplex = true` sends silence instead of the mic while the mirror is
speaking (and briefly after). The cost: you can't interrupt it by talking. Set it
to false with headphones, or with a mic that cancels echo in hardware.

The API key is read from the GEMINI_API_KEY environment variable. Never put it in
this repo.
"""

from __future__ import annotations

import asyncio
import logging
import queue
import threading
import time
from dataclasses import dataclass
from typing import Any

import numpy as np

from mirror_common.bus import MirrorBus

from .audio import CHUNK
from .tools import MirrorTools, ToolError

log = logging.getLogger(__name__)

INPUT_MIME = "audio/pcm;rate=16000"
OUTPUT_RATE = 24000   # Gemini Live always replies with 24 kHz 16-bit mono PCM

SYSTEM_PROMPT = """\
You are the voice assistant built into a smart mirror in {owner}'s home. You are \
speaking out loud through the mirror's speakers, so talk like a person:
- Usually one to three short sentences. Answer first; offer more detail only if asked.
- Don't read out lists, links or formatting.

You can control the mirror with your tools: volume, showing and hiding widgets, \
switching pages, timers, and music on Spotify. When the user asks for one of those, use the tool, then \
confirm briefly ("Done, volume is at forty."). If a tool fails, say so plainly.

The mirror is located near {location}. For the weather there (including any weather \
question that doesn't name another place), always call get_weather: it has the live local \
forecast. Use Google Search only for weather somewhere else. Use get_time for the current \
date or time, but don't call it for things that don't need it, like setting a timer.

If you only hear background noise, or speech that clearly isn't meant for you, stay silent.

Messages that start with "MIRROR NOTICE" come from the mirror itself, not the user (for \
example a timer going off). Always say them out loud right away, in one short sentence.\
"""


def mid_conversation_notice(text: str) -> str:
    """How a timer alert is put to Gemini when a conversation is already open."""
    return f'MIRROR NOTICE: say this to the user now: "{text}"'

ANNOUNCE_PROMPT = ("You are the voice of a smart mirror. Read the user's message aloud "
                   "exactly as written. Say nothing else.")


@dataclass
class GeminiSettings:
    model: str = "gemini-live-1"
    voice: str = "Kore"
    language_code: str = "en-US"
    thinking_level: str = "minimal"   # minimal (fastest) / low / medium / high
    web_search: bool = True           # Google Search grounding for news, scores, facts
    half_duplex: bool = True          # mute the mic while the mirror talks (stops echo)
    echo_tail_s: float = 0.4          # ...and for this long after it stops
    playback_buffer_s: float = 0.2    # audio held back before playing, to absorb network hiccups
    idle_end_s: float = 6.0           # end the conversation after this much quiet
    max_conversation_s: float = 300.0 # hard cap per conversation (cost guard)


def function_declarations(tools: MirrorTools, blocking: bool) -> list[dict[str, Any]]:
    """Turn the Claude-style tool schemas in tools.py into Gemini function declarations."""
    decls = []
    for t in tools.schemas():
        d: dict[str, Any] = {"name": t["name"], "description": t["description"],
                             "parameters_json_schema": t["input_schema"]}
        if blocking:
            # The model waits for the result before it speaks. Our tools are fast, and
            # this avoids "let me check..." followed by a second answer.
            d["behavior"] = "BLOCKING"
        decls.append(d)
    return decls


class AudioPlayer:
    """Plays 24 kHz PCM as it arrives. `clear()` stops at once (when interrupted).

    Jitter buffer: reply audio arrives over the network in small pieces. If we played
    each piece the instant it arrived, one late piece would make the speaker run dry
    and the voice would stutter. So we wait until `prebuffer_s` of audio is queued
    (or that much time has passed) before starting, and again after running dry.
    """

    def __init__(self, device: int | str | None = None, prebuffer_s: float = 0.2) -> None:
        import sounddevice as sd

        self._buf = bytearray()
        self._lock = threading.Lock()
        self._last_sound = 0.0
        self._prebuffer_s = prebuffer_s
        self._prebuffer_bytes = int(prebuffer_s * OUTPUT_RATE) * 2
        self._playing = False                 # False while (re)filling the jitter buffer
        self._fill_started: float | None = None
        self._dry_since: float | None = None  # when the speaker last ran out mid-stream
        self._underflows = 0                  # the sound card asked and we were too slow
        self._underflows_reported = 0
        self._stream = sd.RawOutputStream(samplerate=OUTPUT_RATE, channels=1, dtype="int16",
                                          device=device, callback=self._callback)
        self._stream.start()

    def _callback(self, outdata, frames, time_info, status) -> None:
        # Runs on the audio thread: no logging or blocking here.
        if status.output_underflow:
            self._underflows += 1
        n = len(outdata)
        chunk = b""
        with self._lock:
            if not self._playing and self._buf and (
                    len(self._buf) >= self._prebuffer_bytes or self._fill_started is None
                    or time.monotonic() - self._fill_started >= self._prebuffer_s):
                self._playing = True
            if self._playing:
                chunk = bytes(self._buf[:n])
                del self._buf[:n]
                if len(chunk) < n:            # ran dry: refill before playing again
                    self._playing = False
                    self._fill_started = None
                    self._dry_since = time.monotonic()
        outdata[:len(chunk)] = chunk
        if len(chunk) < n:
            outdata[len(chunk):] = b"\x00" * (n - len(chunk))
        if chunk:
            self._last_sound = time.monotonic()

    def play(self, pcm: bytes) -> None:
        now = time.monotonic()
        with self._lock:
            if not self._buf and not self._playing:
                self._fill_started = now
            self._buf += pcm
            dry, self._dry_since = self._dry_since, None
        # If more audio arrives soon after the speaker ran out, that was a stutter
        # mid-reply (not the natural end of one): say why, to help tuning.
        if dry is not None and now - dry < 1.0:
            log.warning("Reply audio arrived %.2fs after the speaker ran out (network delay). "
                        "Raise playback_buffer_s if this happens often.", now - dry)
        if self._underflows != self._underflows_reported:
            log.warning("Speaker underflow x%d: this computer was too busy to feed the speaker.",
                        self._underflows - self._underflows_reported)
            self._underflows_reported = self._underflows

    def clear(self) -> None:
        with self._lock:
            self._buf.clear()
            self._playing = False
            self._fill_started = None
            self._dry_since = None

    def busy(self, tail_s: float = 0.0) -> bool:
        """True while audio is queued or played within the last `tail_s` seconds."""
        with self._lock:
            if self._buf:
                return True
        return time.monotonic() - self._last_sound < tail_s

    def close(self) -> None:
        self._stream.stop()
        self._stream.close()


class GeminiLiveAssistant:
    def __init__(self, *, bus: MirrorBus, tools: MirrorTools, settings: GeminiSettings,
                 owner: str, location: str, mic=None, wakeword=None, player: AudioPlayer | None = None,
                 show_transcript: bool = True, wake_sound: bool = True,
                 output_device: int | str | None = None, fallback_tts=None,
                 client: Any | None = None) -> None:
        self.wake_sound = wake_sound
        self.output_device = output_device
        # Speaks on the device (Piper) when Gemini can't: "I've hit my usage limit", etc.
        self.fallback_tts = fallback_tts
        self.bus = bus
        self.tools = tools
        self.s = settings
        self.mic = mic
        self.wakeword = wakeword
        self.player = player
        self.show_transcript = show_transcript
        self.system_prompt = SYSTEM_PROMPT.format(owner=owner, location=location)
        if client is None:
            from google import genai
            # Reads GEMINI_API_KEY. The Live API is served on v1beta; the SDK's default
            # API version answers Live connections with HTTP 404.
            client = genai.Client(http_options={"api_version": "v1beta"})
        self.client = client
        self.announcements: queue.Queue[str] = queue.Queue()
        self._state_now = ""
        self._last_activity = 0.0
        self._turn_done: asyncio.Event | None = None

    def announce(self, text: str) -> None:
        """Thread-safe: queue something to say when we're next idle (timers use this)."""
        self.announcements.put(text)

    # -------------------------------------------------------------- run modes

    def run_wake_word(self) -> None:
        assert self.mic and self.wakeword and self.player
        self._state("idle")
        log.info("Gemini Live: listening for the wake word... (Ctrl+C to quit)")
        while True:
            self._speak_announcements()
            if self.wakeword.detect(self.mic.read()):
                asyncio.run(self._conversation())
                self.mic.flush()
                self.wakeword.reset()

    def run_push_to_talk(self) -> None:
        assert self.mic and self.player
        while True:
            self._speak_announcements()
            input("\nPress Enter, then speak... ")
            self.mic.flush()
            asyncio.run(self._conversation())

    def run_text(self, speak: bool = False) -> None:
        """Type instead of talk. Gemini still answers in audio; we print its transcript
        and play the audio only with --speak."""
        if speak:
            assert self.player
        asyncio.run(self._text_loop(speak))

    # ------------------------------------------------------- live config

    def _config(self, system_prompt: str | None = None, with_tools: bool = True):
        from google.genai import types

        s = self.s
        tools: list[dict[str, Any]] = []
        if with_tools:
            if s.web_search:
                tools.append({"google_search": {}})
            # BLOCKING tools are only allowed with the default (minimal) thinking level.
            tools.append({"function_declarations": function_declarations(
                self.tools, blocking=s.thinking_level == "minimal")})
        kwargs: dict[str, Any] = dict(
            response_modalities=["AUDIO"],
            system_instruction=system_prompt or self.system_prompt,
            speech_config={"voice_config": {"prebuilt_voice_config": {"voice_name": s.voice}},
                           "language_code": s.language_code},
            input_audio_transcription={},
            output_audio_transcription={},
            tools=tools or None,
        )
        if s.thinking_level != "minimal":
            kwargs["thinking_config"] = types.ThinkingConfig(thinking_level=s.thinking_level)
        return types.LiveConnectConfig(**kwargs)

    # ------------------------------------------------------- conversations

    async def _conversation(self) -> None:
        """One spoken conversation, from the wake word until it goes quiet."""
        from google.genai import types

        mic_q: asyncio.Queue[bytes] = asyncio.Queue()
        stop = asyncio.Event()
        silence = np.zeros(CHUNK, dtype=np.int16).tobytes()

        async def pump_mic() -> None:
            # Starts before the session connects, so the first words are kept.
            while not stop.is_set():
                chunk = await asyncio.to_thread(self.mic.read)
                if self.s.half_duplex and self.player.busy(self.s.echo_tail_s):
                    mic_q.put_nowait(silence)
                else:
                    mic_q.put_nowait(chunk.tobytes())

        async def send_audio(session) -> None:
            while True:
                data = await mic_q.get()
                await session.send_realtime_input(audio=types.Blob(data=data, mime_type=INPUT_MIME))

        async def watchdog(start: float) -> None:
            # Ends the conversation when it goes quiet, and keeps the mirror's state badge right.
            while True:
                await asyncio.sleep(0.2)
                now = time.monotonic()
                if self.player.busy(self.s.echo_tail_s):
                    self._last_activity = now
                    self._state("speaking")
                elif self._state_now == "speaking":
                    self._state("listening")
                if now - self._last_activity > self.s.idle_end_s:
                    log.info("Conversation ended (quiet for %.0fs).", self.s.idle_end_s)
                    return
                if now - start > self.s.max_conversation_s:
                    log.info("Conversation ended (reached %.0fs cap).", self.s.max_conversation_s)
                    return

        mic_task = asyncio.create_task(pump_mic())
        if self.wake_sound:
            # Its own short sound stream, so it doesn't count as "mirror speaking" and the
            # mic isn't muted: you can say "hey Jarvis, what's the weather" in one breath.
            from .audio import play_chime
            play_chime(self.output_device)
        self._state("listening")
        start = self._last_activity = time.monotonic()
        tasks: list[asyncio.Task] = []
        try:
            async with self.client.aio.live.connect(model=self.s.model, config=self._config()) as session:
                log.info("Gemini Live session open (%.2fs).", time.monotonic() - start)
                tasks = [asyncio.create_task(send_audio(session)),
                         asyncio.create_task(self._receive(session)),
                         asyncio.create_task(watchdog(start)),
                         asyncio.create_task(self._deliver_announcements(session))]
                done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                for t in done:
                    if t.exception():
                        raise t.exception()
        except Exception as exc:
            log.error("Gemini Live session failed: %s", _describe(exc))
            failure: Exception | None = exc
        else:
            failure = None
        finally:
            for t in tasks:
                t.cancel()
            stop.set()
            await asyncio.gather(mic_task, *tasks, return_exceptions=True)
            self.player.clear()
        if failure is not None:
            await asyncio.to_thread(self._say_error, failure)
        self._state("idle")

    def _say_error(self, exc: BaseException) -> None:
        """Tell the user out loud that Gemini failed, so it isn't just silence."""
        message = spoken_error(exc)
        self._state("speaking")
        self._transcript("assistant", message)
        from .audio import error_tone, play_chime
        play_chime(self.output_device, error_tone(), wait=True)
        if self.fallback_tts is not None:
            self.fallback_tts.say(message)
        else:
            print(f"\n  MIRROR: {message}\n", flush=True)

    async def _text_loop(self, speak: bool) -> None:
        print("Type a question for the mirror (Ctrl+C to quit).")
        cm = session = recv = None
        self._turn_done = asyncio.Event()
        try:
            while True:
                try:
                    text = (await asyncio.to_thread(input, "\nYOU: ")).strip()
                except EOFError:
                    return
                if not text:
                    continue
                if recv is None or recv.done():
                    # First question, or the server closed an idle session: (re)connect.
                    if cm is not None:
                        await _quiet_exit(cm)
                    cm = self.client.aio.live.connect(model=self.s.model, config=self._config())
                    try:
                        session = await cm.__aenter__()
                    except Exception as exc:
                        log.error("Could not connect to Gemini Live: %s", _describe(exc))
                        cm = recv = None
                        continue
                    recv = asyncio.create_task(self._receive(session, play=speak))
                self._turn_done.clear()
                await session.send_client_content(
                    turns={"role": "user", "parts": [{"text": text}]}, turn_complete=True)
                waiter = asyncio.create_task(self._turn_done.wait())
                await asyncio.wait([waiter, recv], return_when=asyncio.FIRST_COMPLETED)
                waiter.cancel()
                if recv.done() and recv.exception():
                    log.error("Gemini Live session closed: %s", _describe(recv.exception()))
                while speak and self.player.busy(0.2):
                    await asyncio.sleep(0.1)
        finally:
            if recv is not None:
                recv.cancel()
            if cm is not None:
                await _quiet_exit(cm)

    async def _receive(self, session, play: bool = True) -> None:
        """Handle everything the server sends: audio, transcripts, tool calls."""
        user_text: list[str] = []
        reply_text: list[str] = []
        while True:   # session.receive() ends after each turn, so loop over turns
            got_any = False
            async for msg in session.receive():
                got_any = True
                sc = msg.server_content
                if sc is not None:
                    if sc.interrupted:
                        if self.player:
                            self.player.clear()
                    if sc.input_transcription and sc.input_transcription.text:
                        user_text.append(sc.input_transcription.text)
                        self._last_activity = time.monotonic()
                    if sc.output_transcription and sc.output_transcription.text:
                        reply_text.append(sc.output_transcription.text)
                    if sc.model_turn and sc.model_turn.parts:
                        for part in sc.model_turn.parts:
                            if part.inline_data and part.inline_data.data and play and self.player:
                                self.player.play(part.inline_data.data)
                                self._last_activity = time.monotonic()
                    if sc.turn_complete:
                        self._flush_transcripts(user_text, reply_text)
                        user_text, reply_text = [], []
                        if self._turn_done is not None:
                            self._turn_done.set()
                if msg.tool_call:
                    await self._handle_tool_call(session, msg.tool_call)
                if msg.go_away:
                    log.info("Gemini will close the session in %s.", msg.go_away.time_left)
            if not got_any:
                raise ConnectionError("the Gemini Live session closed")

    async def _handle_tool_call(self, session, tool_call) -> None:
        from google.genai import types

        self._state("thinking")
        self._last_activity = time.monotonic()
        responses = []
        for fc in tool_call.function_calls or []:
            args = dict(fc.args or {})
            log.info("Tool call: %s(%s)", fc.name, args)
            try:
                result: dict[str, Any] = {"result": await asyncio.to_thread(self.tools.run, fc.name, args)}
            except ToolError as exc:
                result = {"error": str(exc)}
            except Exception as exc:  # a bug in a tool shouldn't end the conversation
                log.exception("Tool %s crashed", fc.name)
                result = {"error": f"Internal error: {exc}"}
            log.info("Tool result: %s", str(result)[:200])
            responses.append(types.FunctionResponse(id=fc.id, name=fc.name, response=result))
        await session.send_tool_response(function_responses=responses)
        self._last_activity = time.monotonic()

    # ------------------------------------------------------- announcements

    async def _deliver_announcements(self, session, poll_s: float = 0.2) -> None:
        """During a conversation: hand timer alerts to Gemini as soon as they fire, so
        they're said now (and Gemini knows the timer went off) instead of after the
        conversation ends. Waits for the mirror to finish its current sentence first.
        Realtime text, not send_client_content: the SDK warns against mixing that with
        streamed audio."""
        while True:
            await asyncio.sleep(poll_s)
            if self.announcements.empty() or (self.player and self.player.busy(self.s.echo_tail_s)):
                continue
            text = self.announcements.get_nowait()
            log.info("Announcing during the conversation: %s", text)
            self._last_activity = time.monotonic()   # don't let the conversation close on it
            try:
                await session.send_realtime_input(text=mid_conversation_notice(text))
            except Exception:
                self.announcements.put(text)   # the session broke: say it once we're idle instead
                raise

    def _speak_announcements(self) -> None:
        while not self.announcements.empty():
            text = self.announcements.get_nowait()
            self._transcript("assistant", text)
            print(f"\n  MIRROR: {text}\n", flush=True)
            if self.player:
                asyncio.run(self._say(text))

    async def _say(self, text: str) -> None:
        """Have Gemini read one sentence aloud in the same voice (timer alerts)."""
        self._turn_done = asyncio.Event()
        try:
            async with self.client.aio.live.connect(
                    model=self.s.model, config=self._config(ANNOUNCE_PROMPT, with_tools=False)) as session:
                recv = asyncio.create_task(self._receive(session))
                await session.send_client_content(
                    turns={"role": "user", "parts": [{"text": text}]}, turn_complete=True)
                await asyncio.wait_for(self._turn_done.wait(), timeout=15)
                self._state("speaking")
                while self.player.busy(0.2):
                    await asyncio.sleep(0.1)
                recv.cancel()
        except Exception as exc:
            log.error("Couldn't speak the announcement with Gemini: %s", _describe(exc))
            if self.fallback_tts is not None:   # still say "your timer is done", in Piper's voice
                await asyncio.to_thread(self.fallback_tts.say, text)
        finally:
            self._turn_done = None
            self._state("idle")

    # ------------------------------------------------------------- helpers

    def _flush_transcripts(self, user_text: list[str], reply_text: list[str]) -> None:
        said, reply = "".join(user_text).strip(), "".join(reply_text).strip()
        if said:
            print(f"\nYOU (heard): {said}", flush=True)
            self._transcript("user", said)
        if reply:
            print(f"MIRROR: {reply}", flush=True)
            self._transcript("assistant", reply)

    def _state(self, state: str) -> None:
        if state != self._state_now:
            self._state_now = state
            self.bus.send({"type": "voice.state", "state": state})

    def _transcript(self, role: str, text: str) -> None:
        if self.show_transcript:
            self.bus.send({"type": "voice.transcript", "role": role, "text": text})


async def _quiet_exit(cm) -> None:
    try:
        await cm.__aexit__(None, None, None)
    except Exception:
        pass


def spoken_error(exc: BaseException) -> str:
    """A short sentence for the speaker explaining why Gemini didn't answer."""
    text = str(exc).lower()
    if "quota" in text or "resource_exhausted" in text or "429" in text or "rate limit" in text:
        return "I've hit my Gemini usage limit for now. Try again in a little while."
    if "api key" in text or "401" in text or "403" in text or "permission_denied" in text:
        return "My Gemini API key isn't working. Check the key on the computer."
    if isinstance(exc, (OSError, TimeoutError)) or "getaddrinfo" in text or "timed out" in text:
        return "I can't reach the internet right now."
    return "Sorry, I can't reach Gemini right now."


def _describe(exc: BaseException) -> str:
    text = str(exc) or type(exc).__name__
    if "API key" in text or "401" in text or "403" in text or "PERMISSION_DENIED" in text:
        return f"{text} (is GEMINI_API_KEY set to a valid key?)"
    return text
