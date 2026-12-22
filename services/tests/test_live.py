"""Tests for the Gemini Live backend, using a fake session (no network, key or audio)."""

import asyncio
from types import SimpleNamespace as NS

from voice.live import GeminiLiveAssistant, GeminiSettings, function_declarations
from voice.tools import MirrorTools, ToolSettings

from test_brain import FakeBus


def msg(server_content=None, tool_call=None):
    return NS(server_content=server_content, tool_call=tool_call, go_away=None)


def content(*, said=None, reply=None, audio=None, done=False, interrupted=False):
    parts = [NS(inline_data=NS(data=audio))] if audio else None
    return NS(interrupted=interrupted,
              input_transcription=NS(text=said) if said else None,
              output_transcription=NS(text=reply) if reply else None,
              model_turn=NS(parts=parts) if parts else None,
              turn_complete=done)


class FakeSession:
    """receive() yields one scripted turn per call, then the session 'closes'."""

    def __init__(self, turns):
        self.turns = list(turns)
        self.tool_responses = []

    async def receive(self):
        if not self.turns:
            return
        for m in self.turns.pop(0):
            yield m

    async def send_tool_response(self, *, function_responses):
        self.tool_responses.append(function_responses)


class FakePlayer:
    def __init__(self):
        self.played, self.cleared = [], 0

    def play(self, pcm):
        self.played.append(pcm)

    def clear(self):
        self.cleared += 1

    def busy(self, tail_s=0.0):
        return False


def make_assistant(bus=None, player=None):
    bus = bus or FakeBus()
    tools = MirrorTools(bus, ToolSettings(), announce=lambda text: None)
    return GeminiLiveAssistant(bus=bus, tools=tools, settings=GeminiSettings(), owner="Keegan",
                               location="home", player=player, client=object())


def test_function_declarations_reuse_claude_tool_schemas():
    tools = MirrorTools(FakeBus(), ToolSettings(), announce=lambda text: None)
    decls = function_declarations(tools, blocking=True)
    names = [d["name"] for d in decls]
    assert names == [t["name"] for t in tools.schemas()]
    vol = next(d for d in decls if d["name"] == "change_volume")
    assert vol["parameters_json_schema"]["properties"]["delta"]["type"] == "integer"
    assert vol["behavior"] == "BLOCKING"
    assert "behavior" not in function_declarations(tools, blocking=False)[0]


def test_config_is_accepted_by_the_sdk():
    cfg = make_assistant()._config()
    assert cfg.response_modalities == ["AUDIO"]
    assert any(t.google_search is not None for t in cfg.tools)
    decls = next(t.function_declarations for t in cfg.tools if t.function_declarations)
    assert len(decls) == 16


def test_tool_call_runs_mirror_tool_and_replies():
    bus = FakeBus()
    player = FakePlayer()
    a = make_assistant(bus, player)
    call = NS(function_calls=[NS(id="c1", name="change_volume", args={"delta": 10})])
    session = FakeSession([
        [msg(tool_call=call)],
        [msg(content(said="turn it up a bit")),
         msg(content(reply="Done, volume is at sixty.", audio=b"\x01\x00" * 4)),
         msg(content(done=True))],
    ])
    try:
        asyncio.run(a._receive(session))
    except ConnectionError:
        pass  # the fake session ran out of turns: that's how the real one ends too

    assert bus.requests == [{"type": "volume.change", "delta": 10}]
    (resp,), = session.tool_responses
    assert resp.id == "c1" and resp.name == "change_volume"
    assert "60" in resp.response["result"]
    assert player.played == [b"\x01\x00" * 4]
    transcripts = [m for m in bus.sent if m["type"] == "voice.transcript"]
    assert transcripts == [
        {"type": "voice.transcript", "role": "user", "text": "turn it up a bit"},
        {"type": "voice.transcript", "role": "assistant", "text": "Done, volume is at sixty."},
    ]


def test_tool_error_goes_back_to_gemini():
    bus = FakeBus(connected=False)   # mirror down: volume tools fail
    a = make_assistant(bus, FakePlayer())
    call = NS(function_calls=[NS(id="c2", name="get_volume", args={})])
    session = FakeSession([[msg(tool_call=call)]])
    try:
        asyncio.run(a._receive(session))
    except ConnectionError:
        pass
    (resp,), = session.tool_responses
    assert "not connected" in resp.response["error"]


def test_wake_chime_is_short_and_not_clipped():
    from voice.audio import chime
    c = chime()
    assert 0.15 < len(c) / 24000 < 0.3          # long enough to notice, short enough not to talk over you
    assert abs(int(c[0])) < 500 and abs(int(c[-1])) < 500   # faded: no click at either end
    assert c.max() < 32767 * 0.3                # quiet-ish


def test_spoken_error_messages():
    from voice.live import spoken_error
    quota = Exception("1011 None. You exceeded your current quota, please check your plan")
    assert "usage limit" in spoken_error(quota)
    assert "API key" in spoken_error(Exception("403 PERMISSION_DENIED"))
    assert "internet" in spoken_error(OSError("getaddrinfo failed"))
    assert "can't reach Gemini" in spoken_error(Exception("something odd"))


def test_failed_session_is_announced_not_silent(monkeypatch):
    import time as _time

    import numpy as np

    import voice.audio

    class FailingLive:
        def connect(self, **kwargs):
            raise RuntimeError("1011 None. You exceeded your current quota")

    class FakeMic:
        def read(self):
            _time.sleep(0.01)
            return np.zeros(1280, np.int16)

    class FakeTTS:
        def __init__(self):
            self.said = []

        def say(self, text):
            self.said.append(text)

    sounds = []
    monkeypatch.setattr(voice.audio, "play_chime", lambda *a, **k: sounds.append(k.get("wait", False)))
    bus, tts = FakeBus(), FakeTTS()
    tools = MirrorTools(bus, ToolSettings(), announce=lambda text: None)
    a = GeminiLiveAssistant(bus=bus, tools=tools, settings=GeminiSettings(), owner="K", location="here",
                            mic=FakeMic(), player=FakePlayer(), fallback_tts=tts,
                            client=NS(aio=NS(live=FailingLive())))
    asyncio.run(a._conversation())
    assert sounds == [False, True]                  # wake chime, then the error tone
    assert tts.said == ["I've hit my Gemini usage limit for now. Try again in a little while."]
    assert bus.sent[-1] == {"type": "voice.state", "state": "idle"}


def test_interruption_stops_playback():
    player = FakePlayer()
    a = make_assistant(player=player)
    session = FakeSession([[msg(content(interrupted=True)), msg(content(done=True))]])
    try:
        asyncio.run(a._receive(session))
    except ConnectionError:
        pass
    assert player.cleared == 1


class RealtimeSession:
    def __init__(self, fail=False):
        self.texts, self.fail = [], fail

    async def send_realtime_input(self, *, text):
        if self.fail:
            raise ConnectionError("session closed")
        self.texts.append(text)


class BusyPlayer(FakePlayer):
    """Says it's speaking for the first `n` checks."""

    def __init__(self, n):
        super().__init__()
        self.n = n

    def busy(self, tail_s=0.0):
        self.n -= 1
        return self.n >= 0


async def run_for(coro, seconds):
    task = asyncio.create_task(coro)
    await asyncio.sleep(seconds)
    task.cancel()
    return await asyncio.gather(task, return_exceptions=True)


def test_timer_is_announced_during_an_open_conversation():
    a = make_assistant(player=FakePlayer())
    session = RealtimeSession()
    a.announce("Your timer is done.")
    asyncio.run(run_for(a._deliver_announcements(session, poll_s=0.01), 0.1))
    assert session.texts == ['MIRROR NOTICE: say this to the user now: "Your timer is done."']
    assert a.announcements.empty()
    assert "MIRROR NOTICE" in a.system_prompt


def test_announcement_waits_for_the_mirror_to_stop_talking():
    a = make_assistant(player=BusyPlayer(1000))
    session = RealtimeSession()
    a.announce("Your timer is done.")
    asyncio.run(run_for(a._deliver_announcements(session, poll_s=0.01), 0.1))
    assert session.texts == []                     # still speaking: not cut off
    a.player.n = 2
    asyncio.run(run_for(a._deliver_announcements(session, poll_s=0.01), 0.1))
    assert len(session.texts) == 1


def test_announcement_survives_a_broken_session():
    a = make_assistant(player=FakePlayer())
    a.announce("Your timer is done.")
    (result,) = asyncio.run(run_for(a._deliver_announcements(RealtimeSession(fail=True), poll_s=0.01), 0.1))
    assert isinstance(result, ConnectionError)
    assert a.announcements.get_nowait() == "Your timer is done."   # said after the conversation instead
