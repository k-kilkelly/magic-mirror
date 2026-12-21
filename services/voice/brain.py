"""The "brain": sends what the user said to Claude and runs any tools it asks for.

The tool loop
-------------
1. Append the user's words to the conversation and call the Messages API.
2. If Claude's reply stops with `stop_reason == "tool_use"`, run each requested
   tool (see tools.py), send all the results back in ONE user message, and call
   the API again.
3. Repeat until Claude stops with `end_turn`; its text is what we speak.

Other details
-------------
* The conversation is kept in `self.messages` so follow-ups work ("and tomorrow?").
  It's reset after `conversation_timeout_s` of silence, so each new session starts
  fresh and requests stay small and cheap.
* We append Claude's full `response.content` to the history unchanged, never just
  its text. The API needs the exact blocks back (including thinking blocks), and
  editing past turns breaks prompt caching.
* `stop_reason == "refusal"` means Claude's safety system declined; with
  `fallbacks="default"` the API first retries on a fallback model by itself.
* The current time is NOT in the system prompt (that would change every request
  and defeat prompt caching). Claude calls the `get_time` tool when it needs it.
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from typing import Any

import anthropic

from .tools import MirrorTools, ToolError

log = logging.getLogger(__name__)

SYSTEM_PROMPT = """\
You are the voice assistant built into a smart mirror in {owner}'s home. \
Your replies are converted to speech and played through the mirror's speakers, \
so write the way a person talks:
- Usually one to three short sentences. Answer first; offer more detail only if asked.
- Plain spoken text only: no markdown, bullet points, emoji, URLs, or code.
- Write numbers, times and units the way they're said aloud ("seventy two degrees", "ten thirty").

You can control the mirror with your tools: volume, showing and hiding widgets, \
switching pages, timers, and music on Spotify. When the user asks for one of those, use the tool, then \
confirm briefly ("Done, volume is at forty."). If a tool fails, say so plainly.

Use get_time for anything about today's date or time, and get_weather for weather \
instead of guessing. The mirror is located near {location}.

The user's words come from speech recognition and may contain mistakes. If a request \
is unclear, make the most likely interpretation; ask a short question only if you really can't tell.\
"""


@dataclass
class BrainSettings:
    model: str = "claude-opus-5-5"
    effort: str = "low"              # low keeps spoken replies quick; raise for harder questions
    max_tokens: int = 4096
    max_tool_rounds: int = 6
    conversation_timeout_s: float = 120.0
    web_search: bool = True          # lets Claude look up news, scores, facts it doesn't know
    fallbacks: bool = True           # retry declined requests on a fallback model, server-side
    owner: str = "the owner"
    location: str = "an unspecified location"


class Brain:
    def __init__(self, tools: MirrorTools, settings: BrainSettings,
                 client: Any | None = None) -> None:
        self.tools = tools
        self.s = settings
        # anthropic.Anthropic() finds credentials by itself: ANTHROPIC_API_KEY, or a
        # profile from `ant auth login`. Never hard-code a key in this repo.
        self.client = client if client is not None else anthropic.Anthropic()
        self.system = [{"type": "text", "text": SYSTEM_PROMPT.format(
            owner=settings.owner, location=settings.location)}]
        self.tool_defs: list[dict] = tools.schemas()
        if settings.web_search:
            # A server tool: it runs on Anthropic's side, we don't implement anything.
            self.tool_defs.append({"type": "web_search_20260318", "name": "web_search", "max_uses": 3})
        self.messages: list[Any] = []
        self._last_activity = 0.0

    def reset(self) -> None:
        self.messages = []

    def ask(self, text: str) -> str:
        """Answer one thing the user said. Always returns something speakable."""
        now = time.monotonic()
        if now - self._last_activity > self.s.conversation_timeout_s:
            self.reset()
        self._last_activity = now

        self.messages.append({"role": "user", "content": text})
        try:
            return self._run_loop()
        except anthropic.AuthenticationError:
            self.reset()
            return "I can't reach my brain: the Claude API credentials are missing or invalid."
        except anthropic.RateLimitError:
            self.reset()
            return "I'm being rate limited right now. Try again in a minute."
        except anthropic.APIStatusError as exc:
            log.error("Claude API error %s: %s", exc.status_code, exc.message)
            self.reset()
            return "Sorry, something went wrong talking to Claude."
        except anthropic.APIConnectionError:
            self.reset()
            return "I can't reach the internet right now."
        finally:
            self._last_activity = time.monotonic()

    # ------------------------------------------------------------------ loop

    def _create(self):
        kwargs: dict[str, Any] = dict(
            model=self.s.model,
            max_tokens=self.s.max_tokens,
            system=self.system,
            tools=self.tool_defs,
            messages=self.messages,
            output_config={"effort": self.s.effort},
            cache_control={"type": "ephemeral"},   # cache the growing conversation prefix
        )
        if self.s.fallbacks:
            return self.client.beta.messages.create(
                betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kwargs)
        return self.client.messages.create(**kwargs)

    def _run_loop(self) -> str:
        rounds = 0
        while True:
            response = self._create()

            if response.stop_reason == "refusal":
                # Declined even after the fallback. Start over so the declined turn
                # isn't carried into the next question.
                log.info("Refusal: %s", getattr(response, "stop_details", None))
                self.reset()
                return "Sorry, I can't help with that one."

            self.messages.append({"role": "assistant", "content": response.content})

            if response.stop_reason == "pause_turn":
                # A long server-side web search paused; sending the turn back resumes it.
                continue

            if response.stop_reason != "tool_use":
                # end_turn (normal), or max_tokens (speak what we have).
                return _speakable_text(response) or "Done."

            rounds += 1
            if rounds > self.s.max_tool_rounds:
                self.reset()
                return "Sorry, that took too many steps. Could you ask it a simpler way?"

            results = []
            for block in response.content:
                if block.type != "tool_use":
                    continue
                log.info("Tool call: %s(%s)", block.name, block.input)
                try:
                    output, is_error = self.tools.run(block.name, dict(block.input)), False
                except ToolError as exc:
                    output, is_error = str(exc), True
                except Exception as exc:  # a bug in a tool shouldn't crash the assistant
                    log.exception("Tool %s crashed", block.name)
                    output, is_error = f"Internal error: {exc}", True
                log.info("Tool result%s: %s", " (error)" if is_error else "", output[:200])
                results.append({"type": "tool_result", "tool_use_id": block.id,
                                "content": output, "is_error": is_error})
            # All results go back in a single user message.
            self.messages.append({"role": "user", "content": results})


def _speakable_text(response: Any) -> str:
    parts = [b.text for b in response.content if b.type == "text"]
    return " ".join(p.strip() for p in parts if p.strip())
