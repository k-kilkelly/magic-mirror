"""Tools Claude can call to control the mirror.

How tool use works
------------------
We send Claude a list of tools: a name, a description and a JSON Schema for the
arguments. When Claude decides a tool would help ("turn it up a bit"), its reply
contains a `tool_use` block such as:

    {"type": "tool_use", "name": "change_volume", "input": {"delta": 10}, "id": "toolu_..."}

Our code (not Claude) runs the tool, then sends the result back as a
`tool_result` block. Claude uses that result to write its spoken answer. The
loop lives in brain.py; this file holds the tool definitions and their Python
implementations.

`strict: True` makes the API guarantee the arguments match the schema. We still
clamp numbers, because the schema can't express ranges in strict mode.

Adding a tool: write a method below, add its schema to `schemas()`, and add a
line to `run()`'s dispatch table.
"""

from __future__ import annotations

import datetime as dt
import json
import logging
import threading
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any, Callable

from mirror_common.bus import MirrorBus, MirrorUnavailable

log = logging.getLogger(__name__)


class ToolError(Exception):
    """A failure Claude should hear about (sent back with is_error=True)."""


@dataclass
class ToolSettings:
    latitude: float = 0.0
    longitude: float = 0.0
    temperature_unit: str = "fahrenheit"   # or "celsius"
    wind_speed_unit: str = "mph"           # or "kmh"


def _tool(name: str, description: str, properties: dict | None = None) -> dict:
    properties = properties or {}
    return {
        "name": name,
        "description": description,
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": properties,
            "required": list(properties),
            "additionalProperties": False,
        },
    }


# WMO weather codes returned by Open-Meteo, collapsed to short phrases.
_WEATHER_CODES = {
    0: "clear", 1: "mostly clear", 2: "partly cloudy", 3: "overcast", 45: "foggy", 48: "foggy",
    51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 61: "light rain", 63: "rain",
    65: "heavy rain", 66: "freezing rain", 67: "freezing rain", 71: "light snow", 73: "snow",
    75: "heavy snow", 77: "snow grains", 80: "rain showers", 81: "rain showers",
    82: "heavy rain showers", 85: "snow showers", 86: "heavy snow showers",
    95: "thunderstorms", 96: "thunderstorms with hail", 99: "thunderstorms with hail",
}


class MirrorTools:
    def __init__(self, bus: MirrorBus, settings: ToolSettings,
                 announce: Callable[[str], None]) -> None:
        self.bus = bus
        self.settings = settings
        self.announce = announce   # speaks a sentence later (used by timers)
        self._timers: list[threading.Timer] = []

    # The tool list must stay byte-identical between requests so prompt caching works:
    # build it once, in a fixed order.
    def schemas(self) -> list[dict]:
        return [
            _tool("get_time", "Get the current local date and time."),
            _tool("get_weather", "Get current weather and a 3-day forecast for the mirror's location."),
            _tool("get_volume", "Get the current speaker volume (0-100)."),
            _tool("set_volume", "Set the speaker volume to an exact level.",
                  {"level": {"type": "integer", "description": "Volume from 0 (mute) to 100 (max)."}}),
            _tool("change_volume", "Raise or lower the volume relative to the current level. "
                  "Use about 10 for 'a bit' and 25 for 'a lot'.",
                  {"delta": {"type": "integer", "description": "Positive to raise, negative to lower."}}),
            _tool("list_widgets", "List the widgets (modules) on the mirror and whether each is visible."),
            _tool("show_widget", "Show a hidden widget on the mirror.",
                  {"name": {"type": "string", "description": "Widget header from list_widgets, or its name if it has no header."}}),
            _tool("hide_widget", "Hide a widget on the mirror.",
                  {"name": {"type": "string", "description": "Widget header from list_widgets, or its name if it has no header."}}),
            _tool("change_page", "Switch the mirror to the next or previous page of widgets.",
                  {"direction": {"type": "string", "enum": ["next", "previous"]}}),
            _tool("set_timer", "Start a countdown timer that shows on the mirror and is announced when done.",
                  {"minutes": {"type": "number", "description": "Duration in minutes (0.5 = 30 seconds)."},
                   "label": {"type": "string", "description": "Short name such as 'pasta'. Empty string if none."}}),
            _tool("get_now_playing", "Get the song playing on Spotify right now."),
            _tool("control_music", "Resume, pause or skip the music on Spotify.",
                  {"action": {"type": "string", "enum": ["play", "pause", "next", "previous"]}}),
            _tool("play_music", "Find a song, artist, album or playlist on Spotify and play it.",
                  {"query": {"type": "string", "description": "What to search for, e.g. 'Dreams Fleetwood Mac'."},
                   "kind": {"type": "string", "enum": ["any", "track", "artist", "album", "playlist"],
                            "description": "What the user asked for. 'any' if unclear."}}),
            _tool("list_reminders", "List the user's open reminders."),
            _tool("add_reminder", "Add a reminder to the list on the mirror. It is a to-do list: "
                  "it can't alert the user at a time (use set_timer for that).",
                  {"text": {"type": "string", "description": "Short, e.g. 'Buy milk'."}}),
            _tool("complete_reminder", "Check off a reminder.",
                  {"text": {"type": "string", "description": "The reminder, as worded in list_reminders."}}),
        ]

    def run(self, name: str, args: dict[str, Any]) -> str:
        """Run a tool. Returns text for Claude; raises ToolError on failure."""
        dispatch: dict[str, Callable[..., Any]] = {
            "get_time": self.get_time,
            "get_weather": self.get_weather,
            "get_volume": self.get_volume,
            "set_volume": self.set_volume,
            "change_volume": self.change_volume,
            "list_widgets": self.list_widgets,
            "show_widget": lambda name: self._mirror({"type": "widget.show", "name": name}),
            "hide_widget": lambda name: self._mirror({"type": "widget.hide", "name": name}),
            "change_page": lambda direction: self._mirror(
                {"type": "page.next" if direction == "next" else "page.prev"}),
            "set_timer": self.set_timer,
            "get_now_playing": lambda: self._music(action="now"),
            "control_music": lambda action: self._music(action=action),
            "play_music": lambda query, kind: self._music(action="search", query=query, kind=kind),
            "list_reminders": lambda: self._reminders(action="list"),
            "add_reminder": lambda text: self._reminders(action="add", text=text),
            "complete_reminder": lambda text: self._reminders(action="finish", text=text),
        }
        fn = dispatch.get(name)
        if fn is None:
            raise ToolError(f"Unknown tool {name}")
        try:
            result = fn(**args)
        except TypeError as exc:   # wrong/missing arguments
            raise ToolError(f"Bad arguments for {name}: {exc}") from exc
        except MirrorUnavailable as exc:
            raise ToolError(str(exc)) from exc
        return result if isinstance(result, str) else json.dumps(result)

    # ------------------------------------------------------------ the tools

    def get_time(self) -> str:
        return dt.datetime.now().strftime("%A, %B %d, %Y, %I:%M %p")

    def get_weather(self) -> dict:
        s = self.settings
        if s.latitude == 0.0 and s.longitude == 0.0:
            raise ToolError("The mirror's location isn't configured (set latitude/longitude "
                            "in voice/config.toml).")
        # Open-Meteo is free and needs no API key.
        query = urllib.parse.urlencode({
            "latitude": s.latitude, "longitude": s.longitude,
            "current": "temperature_2m,apparent_temperature,weather_code,wind_speed_10m",
            "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
            "temperature_unit": s.temperature_unit, "wind_speed_unit": s.wind_speed_unit,
            "timezone": "auto", "forecast_days": 3,
        })
        try:
            with urllib.request.urlopen(f"https://api.open-meteo.com/v1/forecast?{query}", timeout=8) as r:
                data = json.load(r)
        except OSError as exc:
            raise ToolError(f"Weather service unreachable: {exc}") from exc
        cur, daily = data["current"], data["daily"]
        return {
            "units": {"temperature": s.temperature_unit, "wind": s.wind_speed_unit},
            "now": {
                "temperature": cur["temperature_2m"],
                "feels_like": cur["apparent_temperature"],
                "conditions": _WEATHER_CODES.get(cur["weather_code"], "unknown"),
                "wind": cur["wind_speed_10m"],
            },
            "forecast": [
                {"date": daily["time"][i], "high": daily["temperature_2m_max"][i],
                 "low": daily["temperature_2m_min"][i],
                 "conditions": _WEATHER_CODES.get(daily["weather_code"][i], "unknown"),
                 "chance_of_precipitation_pct": daily["precipitation_probability_max"][i]}
                for i in range(len(daily["time"]))
            ],
        }

    def get_volume(self) -> dict:
        return self.bus.request({"type": "volume.get"})

    def set_volume(self, level: int) -> dict:
        return self.bus.request({"type": "volume.set", "level": max(0, min(100, int(level)))})

    def change_volume(self, delta: int) -> dict:
        return self.bus.request({"type": "volume.change", "delta": max(-100, min(100, int(delta)))})

    def list_widgets(self) -> Any:
        return self.bus.request({"type": "modules.list"})

    def set_timer(self, minutes: float, label: str) -> str:
        seconds = round(float(minutes) * 60)
        if not 1 <= seconds <= 24 * 3600:
            raise ToolError("Timers must be between 1 second and 24 hours.")
        label = label.strip()
        self.bus.send({"type": "timer.start", "seconds": seconds, "label": label})
        spoken = f"Your {label} timer is done." if label else "Your timer is done."
        timer = threading.Timer(seconds, self.announce, args=(spoken,))
        timer.daemon = True
        timer.start()
        self._timers = [t for t in self._timers if t.is_alive()] + [timer]
        return f"Timer started for {seconds} seconds."

    def _music(self, **command: str) -> Any:
        # Goes mirror -> Spotify -> mirror, sometimes several requests, so wait longer.
        return self.bus.request({"type": "music.command", **command}, timeout=15.0) or "ok"

    def _reminders(self, **command: str) -> Any:
        result = self.bus.request({"type": "reminders.command", **command})
        return "ok" if result is None else result    # an empty list is an answer too

    def _mirror(self, message: dict) -> Any:
        return self.bus.request(message) or "ok"
