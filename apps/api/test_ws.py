"""
WebSocket debug client for /ws/session
---------------------------------------
Usage:
    python test_ws.py
    python test_ws.py --session my-session --user alice
    python test_ws.py --once  # send one message and exit

Sends a text LiveRequest to the server, prints all events it receives back.
Press Ctrl+C to disconnect cleanly.
"""
import asyncio
import argparse
import json
import sys

try:
    import websockets
except ImportError:
    print("Install websockets: pip install websockets")
    sys.exit(1)


async def debug_session(host: str, session_id: str, user_id: str, once: bool):
    url = f"ws://{host}/ws/session?session_id={session_id}&user_id={user_id}"
    print(f"\n{'='*60}")
    print(f"  Connecting to: {url}")
    print(f"{'='*60}\n")

    async with websockets.connect(url) as ws:
        print("[connected]")

        # ── receive first status frame ────────────────────────────────
        first = await ws.recv()
        print(f"[server → ] {_pretty(first)}")

        # ── send a simple text LiveRequest ────────────────────────────
        # Minimal LiveRequest that ADK accepts for text input:
        msg = json.dumps({
            "client_content": {
                "turns": [
                    {
                        "role": "user",
                        "parts": [{"text": "Hello! Can you give me a simple addition problem?"}]
                    }
                ],
                "turn_complete": True
            }
        })
        print(f"\n[client → ] {_pretty(msg)}\n")
        await ws.send(msg)

        if once:
            # Just read a few events then exit
            for _ in range(5):
                try:
                    evt = await asyncio.wait_for(ws.recv(), timeout=10)
                    print(f"[server → ] {_pretty(evt)}")
                except asyncio.TimeoutError:
                    print("[timeout waiting for event]")
                    break
            return

        # ── interactive loop ──────────────────────────────────────────
        async def recv_loop():
            async for message in ws:
                print(f"\n[server → ] {_pretty(message)}")

        async def send_loop():
            while True:
                line = await asyncio.get_event_loop().run_in_executor(
                    None, lambda: input("\n[you] > ")
                )
                if line.lower() in ("exit", "quit", "q"):
                    await ws.close()
                    return
                payload = json.dumps({
                    "client_content": {
                        "turns": [{"role": "user", "parts": [{"text": line}]}],
                        "turn_complete": True
                    }
                })
                await ws.send(payload)
                print(f"[client → ] {_pretty(payload)}")

        print("Type a message and press Enter. Type 'quit' to exit.\n")
        await asyncio.gather(recv_loop(), send_loop())


def _pretty(raw: str) -> str:
    """Pretty-print JSON if possible, else return as-is."""
    try:
        return json.dumps(json.loads(raw), indent=2)
    except Exception:
        return raw


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="WebSocket debug client")
    parser.add_argument("--host",    default="127.0.0.1:8000")
    parser.add_argument("--session", default="debug-session")
    parser.add_argument("--user",    default="debug-user")
    parser.add_argument("--once",    action="store_true",
                        help="Send one message, print a few responses, then exit")
    args = parser.parse_args()

    try:
        asyncio.run(debug_session(args.host, args.session, args.user, args.once))
    except KeyboardInterrupt:
        print("\n[disconnected]")
