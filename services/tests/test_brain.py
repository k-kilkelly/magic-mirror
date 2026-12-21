"""Tests for the Claude tool loop and the mirror tools, using fakes (no network, no API key)."""

from types import SimpleNamespace as NS

import pytest

from mirror_common.bus import MirrorUnavailable
from voice.brain import Brain, BrainSettings
from voice.tools import MirrorTools, ToolError, ToolSettings


class FakeBus:
    def __init__(self, connected=True):
        self.sent, self.requests, self.connected = [], [], connected

    def send(self, msg):
        self.sent.append(msg)
        return self.connected

    def request(self, msg, timeout=2.0):
        if not self.connected:
            raise MirrorUnavailable("The mirror display is not connected.")
        self.requests.append(msg)
        if msg["type"] == "volume.change":
            return {"level": 50 + msg["delta"]}
        return {"ok": True}


class FakeMessages:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def create(self, **kwargs):
        # snapshot the history so later appends don't change what we recorded
        self.calls.append({**kwargs, "messages": list(kwargs["messages"])})
        return self.responses.pop(0)


def fake_client(*responses):
    messages = FakeMessages(responses)
    return NS(messages=messages, beta=NS(messages=messages)), messages


def text(t):
    return NS(type="text", text=t)


def tool_use(name, inp, id="toolu_1"):
    return NS(type="tool_use", name=name, input=inp, id=id)


def resp(stop_reason, *content):
    return NS(stop_reason=stop_reason, content=list(content), stop_details=None)


def make_brain(client, bus=None, **settings):
    tools = MirrorTools(bus or FakeBus(), ToolSettings(), announce=lambda t: None)
    return Brain(tools, BrainSettings(web_search=False, **settings), client=client)


def test_plain_answer():
    client, msgs = fake_client(resp("end_turn", text("It's sunny.")))
    brain = make_brain(client)
    assert brain.ask("Weather?") == "It's sunny."
    call = msgs.calls[0]
    assert call["model"] == "claude-opus-5-5"
    assert call["fallbacks"] == "default"
    assert call["output_config"] == {"effort": "low"}


def test_tool_round_trip():
    bus = FakeBus()
    client, msgs = fake_client(
        resp("tool_use", text("Turning it up."), tool_use("change_volume", {"delta": 10})),
        resp("end_turn", text("Volume is at sixty.")),
    )
    brain = make_brain(client, bus)
    assert brain.ask("louder") == "Volume is at sixty."
    assert bus.requests == [{"type": "volume.change", "delta": 10}]
    # second request carries: user, assistant(tool_use), user(tool_result)
    history = msgs.calls[1]["messages"]
    assert [m["role"] for m in history] == ["user", "assistant", "user"]
    result = history[2]["content"][0]
    assert result["type"] == "tool_result" and result["tool_use_id"] == "toolu_1"
    assert result["is_error"] is False and '"level": 60' in result["content"]


def test_parallel_tool_calls_return_in_one_message():
    client, msgs = fake_client(
        resp("tool_use", tool_use("hide_widget", {"name": "news"}, "a"),
             tool_use("show_widget", {"name": "calendar"}, "b")),
        resp("end_turn", text("Done.")),
    )
    make_brain(client).ask("hide the news and show my calendar")
    results = msgs.calls[1]["messages"][-1]["content"]
    assert [r["tool_use_id"] for r in results] == ["a", "b"]


def test_tool_error_is_reported_to_claude():
    client, msgs = fake_client(
        resp("tool_use", tool_use("set_volume", {"level": 30})),
        resp("end_turn", text("The mirror isn't connected.")),
    )
    make_brain(client, FakeBus(connected=False)).ask("volume 30")
    result = msgs.calls[1]["messages"][-1]["content"][0]
    assert result["is_error"] is True and "not connected" in result["content"]


def test_refusal_resets_conversation():
    client, _ = fake_client(resp("refusal"))
    brain = make_brain(client)
    assert "can't help" in brain.ask("something")
    assert brain.messages == []


def test_too_many_tool_rounds():
    loops = [resp("tool_use", tool_use("get_time", {}, f"t{i}")) for i in range(5)]
    client, _ = fake_client(*loops)
    brain = make_brain(client, max_tool_rounds=3)
    assert "too many steps" in brain.ask("loop forever")


def test_conversation_resets_after_timeout():
    client, msgs = fake_client(resp("end_turn", text("a")), resp("end_turn", text("b")))
    brain = make_brain(client, conversation_timeout_s=60)
    brain.ask("one")
    brain._last_activity -= 61   # pretend a minute of silence passed
    brain.ask("two")
    assert len(msgs.calls[1]["messages"]) == 1


def test_fallbacks_off_uses_plain_endpoint():
    client, msgs = fake_client(resp("end_turn", text("hi")))
    make_brain(client, fallbacks=False).ask("hi")
    assert "fallbacks" not in msgs.calls[0] and "betas" not in msgs.calls[0]


def test_tools_validation():
    tools = MirrorTools(FakeBus(), ToolSettings(), announce=lambda t: None)
    with pytest.raises(ToolError):
        tools.run("nope", {})
    with pytest.raises(ToolError):
        tools.run("set_volume", {"wrong": 1})
    with pytest.raises(ToolError, match="location"):
        tools.run("get_weather", {})
    assert tools.run("set_volume", {"level": 500}) == '{"ok": true}'
    names = [t["name"] for t in tools.schemas()]
    assert len(names) == len(set(names))
    for t in tools.schemas():
        assert t["input_schema"]["additionalProperties"] is False
        assert set(t["input_schema"]["required"]) == set(t["input_schema"]["properties"])


def test_set_timer_announces():
    said = []
    bus = FakeBus()
    tools = MirrorTools(bus, ToolSettings(), announce=said.append)
    tools.run("set_timer", {"minutes": 0.02, "label": "tea"})   # 1.2 s
    assert bus.sent[-1] == {"type": "timer.start", "seconds": 1, "label": "tea"}
    import time
    time.sleep(1.5)
    assert said == ["Your tea timer is done."]


def test_music_tools_send_bridge_commands():
    bus = FakeBus()
    tools = MirrorTools(bus, ToolSettings(), announce=lambda t: None)
    tools.run("control_music", {"action": "pause"})
    tools.run("play_music", {"query": "Dreams", "kind": "track"})
    assert bus.requests == [
        {"type": "music.command", "action": "pause"},
        {"type": "music.command", "action": "search", "query": "Dreams", "kind": "track"},
    ]


def test_reminder_tools_send_bridge_commands():
    bus = FakeBus()
    tools = MirrorTools(bus, ToolSettings(), announce=lambda t: None)
    tools.run("add_reminder", {"text": "Buy milk"})
    tools.run("complete_reminder", {"text": "Buy milk"})
    tools.run("list_reminders", {})
    assert bus.requests == [
        {"type": "reminders.command", "action": "add", "text": "Buy milk"},
        {"type": "reminders.command", "action": "finish", "text": "Buy milk"},
        {"type": "reminders.command", "action": "list"},
    ]
