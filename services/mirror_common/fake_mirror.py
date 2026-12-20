"""A stand-in for MMM-MirrorBridge, for testing the services without MagicMirror².

Run:  python -m mirror_common.fake_mirror
Then start the voice or gesture service in another terminal. Every message they
send is printed here, and requests (list widgets, get volume...) get fake replies.
"""

from __future__ import annotations

import argparse
import json

from websockets.sync.server import ServerConnection, serve

WIDGETS = ["clock", "weather", "calendar", "newsfeed", "compliments"]
state = {"volume": 50, "hidden": set()}


def reply_for(msg: dict) -> dict:
    t = msg.get("type")
    if t == "modules.list":
        return {"ok": True, "data": [{"name": w, "visible": w not in state["hidden"]} for w in WIDGETS]}
    if t == "volume.get":
        return {"ok": True, "data": {"level": state["volume"]}}
    if t == "volume.set":
        state["volume"] = max(0, min(100, int(msg["level"])))
        return {"ok": True, "data": {"level": state["volume"]}}
    if t == "volume.change":
        state["volume"] = max(0, min(100, state["volume"] + int(msg["delta"])))
        return {"ok": True, "data": {"level": state["volume"]}}
    if t in ("widget.show", "widget.hide"):
        name = msg.get("name", "")
        if name not in WIDGETS:
            return {"ok": False, "error": f"No widget named '{name}'. Widgets: {', '.join(WIDGETS)}"}
        (state["hidden"].discard if t == "widget.show" else state["hidden"].add)(name)
        return {"ok": True, "data": {"name": name}}
    return {"ok": True, "data": None}


def handler(ws: ServerConnection) -> None:
    for raw in ws:
        msg = json.loads(raw)
        if msg.get("type") != "gesture.pointer":  # pointer spam is noisy; skip it
            print("<-", json.dumps(msg))
        if "id" in msg:
            ws.send(json.dumps({"type": "reply", "id": msg["id"], **reply_for(msg)}))


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8765)
    args = p.parse_args()
    with serve(handler, args.host, args.port) as server:
        print(f"Fake mirror listening on ws://{args.host}:{args.port}  (Ctrl+C to stop)")
        server.serve_forever()


if __name__ == "__main__":
    main()
