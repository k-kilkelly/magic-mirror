"""MirrorBus: a small WebSocket client that talks to the MMM-MirrorBridge module.

How it works
------------
MagicMirror² runs in Electron/Node. The MMM-MirrorBridge module starts a
WebSocket server (default ws://127.0.0.1:8765). Every Python service (voice,
gestures) connects to it as a client and sends JSON messages such as:

    {"type": "voice.state", "state": "listening"}
    {"type": "gesture.swipe", "direction": "left"}

Some messages need an answer (for example "which widgets exist?"). Those carry
an "id"; the bridge sends back {"type": "reply", "id": ..., "ok": true, "data": ...}.
`request()` sends a message and waits for the matching reply.

The bus never crashes the service if the mirror isn't running: it logs a
warning, drops the message and keeps trying to reconnect in the background.
That lets you develop the voice/gesture code without MagicMirror² installed
(or use `python -m mirror_common.fake_mirror` to see the messages).
"""

from __future__ import annotations

import json
import logging
import threading
import time
import uuid
from typing import Any, Callable

from websockets.exceptions import WebSocketException
from websockets.sync.client import ClientConnection, connect

log = logging.getLogger(__name__)

Handler = Callable[[dict[str, Any]], None]


class MirrorUnavailable(RuntimeError):
    """Raised by request() when the mirror can't be reached or doesn't answer."""


class MirrorBus:
    def __init__(self, url: str = "ws://127.0.0.1:8765", client_name: str = "service",
                 reconnect_s: float = 3.0) -> None:
        self.url = url
        self.client_name = client_name
        self.reconnect_s = reconnect_s
        self._ws: ClientConnection | None = None
        self._lock = threading.Lock()          # guards _ws and sending
        self._pending: dict[str, tuple[threading.Event, dict]] = {}
        self._handlers: list[Handler] = []
        self._warned = False
        # Connecting happens on its own thread: a failed connect can take a second or
        # more (especially on Windows), and send() is called from the camera/audio loops.
        self._closed = threading.Event()
        threading.Thread(target=self._connect_loop, daemon=True,
                         name=f"{client_name}-bus-connect").start()

    # ------------------------------------------------------------------ public

    def on_message(self, handler: Handler) -> None:
        """Register a callback for messages the bridge broadcasts to us."""
        self._handlers.append(handler)

    @property
    def connected(self) -> bool:
        return self._ws is not None

    def send(self, message: dict[str, Any]) -> bool:
        """Fire-and-forget. Returns False if the mirror isn't connected. Never blocks on connecting."""
        ws = self._ws
        if ws is None:
            return False
        try:
            with self._lock:
                ws.send(json.dumps(message))
            return True
        except (WebSocketException, OSError) as exc:
            log.warning("Lost connection to mirror: %s", exc)
            self._drop()
            return False

    def request(self, message: dict[str, Any], timeout: float = 2.0) -> Any:
        """Send a message and wait for the bridge's reply. Returns reply['data']."""
        msg_id = uuid.uuid4().hex[:8]
        event = threading.Event()
        slot: dict = {}
        self._pending[msg_id] = (event, slot)
        try:
            if not self.send({**message, "id": msg_id}):
                raise MirrorUnavailable("The mirror display is not connected.")
            if not event.wait(timeout):
                raise MirrorUnavailable("The mirror display did not answer in time.")
            reply = slot["reply"]
            if not reply.get("ok", False):
                raise MirrorUnavailable(reply.get("error", "The mirror rejected the request."))
            return reply.get("data")
        finally:
            self._pending.pop(msg_id, None)

    def close(self) -> None:
        self._closed.set()
        self._drop()

    # ---------------------------------------------------------------- internal

    def _connect_loop(self) -> None:
        """Background thread: (re)connect whenever there's no connection."""
        while not self._closed.is_set():
            if self._ws is None:
                self._try_connect()
            self._closed.wait(self.reconnect_s)

    def _try_connect(self) -> None:
        try:
            ws = connect(self.url, open_timeout=3.0)
            ws.send(json.dumps({"type": "hello", "client": self.client_name}))
        except (WebSocketException, OSError) as exc:
            if not self._warned:
                log.warning("Mirror not reachable at %s (%s). Messages will be dropped "
                            "until it is; retrying every %.0fs.", self.url, exc, self.reconnect_s)
                self._warned = True
            return
        if self._closed.is_set():  # close() was called while we were connecting
            ws.close()
            return
        log.info("Connected to mirror at %s", self.url)
        self._warned = False
        with self._lock:
            self._ws = ws
        threading.Thread(target=self._reader, args=(ws,), daemon=True,
                         name=f"{self.client_name}-bus-reader").start()

    def _reader(self, ws: ClientConnection) -> None:
        try:
            for raw in ws:
                try:
                    msg = json.loads(raw)
                except (TypeError, ValueError):
                    continue
                if msg.get("type") == "reply" and msg.get("id") in self._pending:
                    event, slot = self._pending[msg["id"]]
                    slot["reply"] = msg
                    event.set()
                    continue
                for handler in self._handlers:
                    try:
                        handler(msg)
                    except Exception:  # a bad handler must not kill the reader
                        log.exception("Message handler failed for %s", msg.get("type"))
        except (WebSocketException, OSError):
            pass
        if self._ws is ws:
            log.warning("Mirror connection closed.")
            self._drop()

    def _drop(self) -> None:
        with self._lock:
            ws, self._ws = self._ws, None
        if ws is not None:
            try:
                ws.close()
            except Exception:
                pass
