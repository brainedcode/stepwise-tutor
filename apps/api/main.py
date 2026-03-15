import asyncio
import json
import logging
import os
import time
import uuid
import wave
import io
import base64
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Dict, Literal, Optional
from google.genai import types

from dotenv import load_dotenv
from fastapi import FastAPI, Query, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ValidationError

load_dotenv()

try:
    from apps.api.firestore import db, flush_session
except ImportError:
    try:
        from .firestore import db, flush_session
    except ImportError:
        try:
            from firestore import db, flush_session
        except ImportError:
            db = None
            def flush_session(*args, **kwargs): pass  # type: ignore[misc]

try:
    from apps.api.agent import tutor_agent
except ImportError:
    try:
        from .agent import tutor_agent
    except ImportError:
        from agent import tutor_agent

from google.adk.agents.live_request_queue import LiveRequest, LiveRequestQueue
from google.adk.agents.llm_agent import LlmAgent
from google.adk.agents.run_config import RunConfig
from google.adk.runners import InMemoryRunner
from google.adk.utils.context_utils import Aclosing

logging.basicConfig(level=logging.WARNING)
logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)
# Silence chatty third-party loggers that fire on every audio chunk
logging.getLogger("google_adk").setLevel(logging.WARNING)
logging.getLogger("google.adk").setLevel(logging.WARNING)
logging.getLogger("google.genai").setLevel(logging.WARNING)

DEFAULT_ADK_MODEL = "gemini-2.5-flash"
ADK_MODEL = os.getenv("GEMINI_ADK_MODEL", os.getenv("GEMINI_MODEL_NAME", DEFAULT_ADK_MODEL))
LlmAgent.set_default_model(ADK_MODEL)

app = FastAPI(title="StepWise Tutor API (ADK Bidi)")

allowed_origins = os.getenv("ALLOWED_ORIGINS", "*")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in allowed_origins.split(",") if o.strip()] or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

adk_runner = InMemoryRunner(app_name="stepwise-tutor", agent=tutor_agent)


class ComponentStatus(BaseModel):
    status: Literal["ok", "degraded", "error"]
    latency_ms: float | None = None
    detail: str | None = None


class HealthResponse(BaseModel):
    healthy: bool
    timestamp: str
    uptime_seconds: float
    components: Dict[str, ComponentStatus]


@dataclass
class SessionState:
    session_id: str
    user_id: str
    grade_level: int = 6
    level_type: str = "standard"  # "standard" | "olympiad"
    speak: bool = False
    mic_enabled: bool = False
    current_problem_text: Optional[str] = None
    current_method: Optional[str] = None
    attempt_count: int = 0
    has_greeted: bool = False


def _grade_context(state: SessionState) -> str:
    """Build grade/level string for prompts."""
    if state.level_type == "olympiad":
        return f"Olympiad level {state.grade_level} (equivalent to grade {state.grade_level})"
    return f"Grade {state.grade_level}"


SESSIONS: Dict[str, SessionState] = {}
_start_time = time.monotonic()


async def _send_status(websocket: WebSocket, state: str, detail: Optional[str] = None):
    payload: Dict[str, Any] = {"state": state}
    if detail:
        payload["detail"] = detail
    await websocket.send_json({"type": "status", "payload": payload})


async def _send_tutor_text(websocket: WebSocket, text: str, phase: str = "teach"):
    await websocket.send_json(
        {
            "type": "tutor.text",
            "payload": {"text": text, "role": "tutor", "phase": phase},
        }
    )


async def _send_tutor_board(websocket: WebSocket, board_payload: Dict[str, Any]):
    await websocket.send_json(
        {
            "type": "tutor.board",
            "payload": board_payload,
        }
    )


async def _send_tutor_audio(websocket: WebSocket, mime_type: str, data_b64: str):
    await websocket.send_json(
        {
            "type": "tutor.audio",
            "payload": {"mime": mime_type, "data_b64": data_b64},
        }
    )


async def _send_session_state(websocket: WebSocket, state: SessionState):
    await websocket.send_json(
        {
            "type": "session.state",
            "payload": {
                "current_problem_text": state.current_problem_text,
                "current_method": state.current_method,
                "attempt_count": state.attempt_count,
                "mic_enabled": state.mic_enabled,
                "speak": state.speak,
            },
        }
    )


def _typed_to_live_request(msg_type: str, payload: Dict[str, Any]) -> Optional[LiveRequest]:
    return None


def _extract_text_from_event(event_dict: Dict[str, Any]) -> Optional[str]:
    # Check for text in standard parts
    parts: list[dict] = []
    content = event_dict.get("content")
    if isinstance(content, dict):
        parts.extend([p for p in content.get("parts", []) if isinstance(p, dict)])

    server_content = event_dict.get("serverContent") or event_dict.get("server_content")
    if isinstance(server_content, dict):
        model_turn = server_content.get("modelTurn") or server_content.get("model_turn")
        if isinstance(model_turn, dict):
            parts.extend([p for p in model_turn.get("parts", []) if isinstance(p, dict)])

    texts = [p.get("text", "").strip() for p in parts if p.get("text")]
    
    # Check for native-audio transcription events
    transcription = event_dict.get("outputAudioTranscription") or event_dict.get("output_audio_transcription")
    if isinstance(transcription, dict) and transcription.get("text"):
        texts.append(transcription.get("text").strip())

    joined = "\n".join(t for t in texts if t).strip()
    return joined or None


def _pcm_to_wav_b64(pcm_data: bytes, sample_rate: int = 24000) -> str:
    """Wraps raw 16-bit PCM into a valid WAV file in base64, so the browser can play it natively."""
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav_file:
        wav_file.setnchannels(1)  # Mono
        wav_file.setsampwidth(2)  # 16-bit
        wav_file.setframerate(sample_rate)
        wav_file.writeframes(pcm_data)
    return base64.b64encode(buffer.getvalue()).decode("utf-8")

def _extract_audio_parts(event_dict: Dict[str, Any]) -> list[dict]:
    """Extract audio inline_data parts from event. Checks both content and server_content.model_turn."""
    parts_list: list[dict] = []
    parts_to_scan: list[dict] = []

    content = event_dict.get("content")
    if isinstance(content, dict):
        parts_to_scan.extend([p for p in content.get("parts", []) if isinstance(p, dict)])

    server_content = event_dict.get("serverContent") or event_dict.get("server_content")
    if isinstance(server_content, dict):
        model_turn = server_content.get("modelTurn") or server_content.get("model_turn")
        if isinstance(model_turn, dict):
            parts_to_scan.extend([p for p in model_turn.get("parts", []) if isinstance(p, dict)])

    for part in parts_to_scan:
        if not isinstance(part, dict):
            continue
            
        # Pydantic model_dump(by_alias=True) uses camelCase keys for genai types
        inline_data = part.get("inlineData") or part.get("inline_data")
        if not isinstance(inline_data, dict):
            continue
            
        mime_type = inline_data.get("mimeType") or inline_data.get("mime_type", "")
        data_raw = inline_data.get("data")
        
        # logger.debug(f"Extracting audio part: mime_type={mime_type}, has_data={bool(data_raw)}")
        
        if mime_type.startswith("audio/") and data_raw:
            # Handle both raw bytes and base64 strings
            if isinstance(data_raw, str):
                raw_pcm = base64.b64decode(data_raw)
            else:
                raw_pcm = data_raw

            # Gemini typically outputs at 24000Hz (Bidi native)
            sample_rate = 24000 
            if "rate=" in mime_type:
                try:
                    sample_rate = int(mime_type.split("rate=")[1])
                except ValueError:
                    pass
            # Send raw PCM to the browser for seamless playback using AudioContext
            b64_raw = base64.b64encode(raw_pcm).decode("utf-8")
            parts_list.append({"mime_type": f"audio/pcm;rate={sample_rate}", "data": b64_raw})
            
    return parts_list


async def _check_adk() -> ComponentStatus:
    t0 = time.monotonic()
    try:
        _ = adk_runner.agent
        _ = adk_runner.session_service
        latency = (time.monotonic() - t0) * 1000
        return ComponentStatus(status="ok", latency_ms=round(latency, 2), detail=f"model={ADK_MODEL}")
    except Exception as exc:
        return ComponentStatus(status="error", detail=str(exc))


async def _check_firestore() -> ComponentStatus:
    t0 = time.monotonic()
    try:
        if db is None:
            return ComponentStatus(status="degraded", detail="Firestore stub mode")
        await asyncio.to_thread(lambda: db.collection("_health").document("ping").get())
        latency = (time.monotonic() - t0) * 1000
        return ComponentStatus(status="ok", latency_ms=round(latency, 2))
    except Exception as exc:
        return ComponentStatus(status="error", detail=str(exc))


@app.get("/health", response_model=HealthResponse)
async def health_check(response: Response):
    adk_status, firestore_status = await asyncio.gather(_check_adk(), _check_firestore())
    components = {
        "adk_runner": adk_status,
        "firestore": firestore_status,
    }
    healthy = all(c.status != "error" for c in components.values())
    if not healthy:
        response.status_code = 503
    return HealthResponse(
        healthy=healthy,
        timestamp=datetime.now(timezone.utc).isoformat(),
        uptime_seconds=round(time.monotonic() - _start_time, 2),
        components=components,
    )


@app.websocket("/ws/session")
async def websocket_endpoint(
    websocket: WebSocket,
    user_id: str = Query(default="anon-user"),
):
    await websocket.accept()
    await _send_status(websocket, "connected")

    # Fresh UUID per connection — avoids stale ADK session state when the
    # frontend reconnects after End Session (same URL, same default session_id
    # would hit the previous run_live() session in an invalid state → 1007).
    session_id = str(uuid.uuid4())
    state = SessionState(session_id=session_id, user_id=user_id)
    SESSIONS[session_id] = state

    # Shared mutable container so both forward_events() and process_messages()
    # always reference the same (possibly refreshed) LiveRequestQueue after a reconnect.
    queue_container: list[LiveRequestQueue] = [LiveRequestQueue()]

    async def forward_events():
        # Gemini Live (Bidi) only accepts AUDIO as a response modality.
        # Tool/function calls still fire in AUDIO-only mode via ADK.
        run_config = RunConfig(
            response_modalities=[types.Modality.AUDIO],
            speech_config=types.SpeechConfig(
                voice_config=types.VoiceConfig(
                    prebuilt_voice_config=types.PrebuiltVoiceConfig(
                        voice_name="Kore"
                    )
                )
            )
        )

        MAX_RECONNECTS = 5
        reconnect_delay = 2.0  # seconds, grows with backoff

        for reconnect_attempt in range(MAX_RECONNECTS + 1):
            # Each attempt gets its own ADK sub-session ID.
            # Reusing the same session_id after a failed run_live() leaves stale
            # Gemini bidi-stream state that triggers 1007 on the next attempt.
            attempt_session_id = (
                session_id if reconnect_attempt == 0
                else f"{session_id}-r{reconnect_attempt}"
            )
            try:
                existing = await adk_runner.session_service.get_session(
                    app_name="stepwise-tutor", user_id=user_id, session_id=attempt_session_id
                )
                if not existing:
                    await adk_runner.session_service.create_session(
                        app_name="stepwise-tutor", user_id=user_id, session_id=attempt_session_id
                    )

                async with Aclosing(
                    adk_runner.run_live(
                        user_id=user_id,
                        session_id=attempt_session_id,
                        live_request_queue=queue_container[0],
                        run_config=run_config,
                    )
                ) as agen:
                    # Audio gating to eliminate double-speech.
                    #
                    # Problem: Gemini Live sometimes emits audio BEFORE calling the
                    # tool, then replays the same content after functionResponse.
                    # Interrupting cuts the explanation; not interrupting = double speech.
                    #
                    # Solution: buffer all audio until the tool call fires.
                    # When the tool call arrives, discard the buffer (pre-tool audio)
                    # and open the gate — only post-tool audio reaches the client.
                    # If a turn ends without any tool call, flush the buffer normally.
                    #
                    # Safety valve: if the buffer grows beyond MAX_BUFFER_CHUNKS the
                    # gate opens anyway (Gemini skipped the tool call this turn).
                    MAX_BUFFER_CHUNKS = 40   # ~5 s at 24 kHz / 4096-sample chunks
                    audio_buffer: list[dict] = []
                    audio_gate = False       # True once a tool call has been seen
                    # When request_student_action fires, the ADK function-response triggers a
                    # new Gemini micro-turn.  In that turn audio_gate resets to False, and if
                    # Gemini doesn't call update_blackboard the turn-end flush would play
                    # duplicate audio.  suppress_unfenced_flush carries across the turn boundary
                    # and discards the buffer on the next turn-end that has no board update.
                    suppress_unfenced_flush = False

                    async for event in agen:
                        event_dict = event.model_dump(exclude_none=True, by_alias=True)

                        # ── 1. Check for tool calls ──────────────────────────────
                        content = event_dict.get("content")
                        if isinstance(content, dict):
                            for part in content.get("parts", []):
                                fc = part.get("functionCall") or part.get("function_call")
                                if fc:
                                    name = fc.get("name")
                                    logger.info(f"Got tool call: {name}")
                                    if name == "update_blackboard":
                                        args = fc.get("args", {})
                                        board_payload = (
                                            args.get("board_update")
                                            or args.get("board_state")
                                            or args
                                        )
                                        logger.info(f"Sending tutor.board payload: {board_payload}")
                                        try:
                                            await _send_tutor_board(websocket, board_payload)
                                        except Exception as e:
                                            logger.error(f"Failed to send board payload: {e}")
                                        # Open gate; discard any pre-tool audio that was buffered.
                                        # Post-tool audio (the clean replay) will flow through.
                                        if audio_buffer:
                                            logger.info(f"Discarding {len(audio_buffer)} pre-tool audio chunks to prevent double-speech")
                                            audio_buffer.clear()
                                        audio_gate = True
                                        # A real board update cancels any pending flush suppression
                                        # because the normal gate mechanism handles this turn.
                                        suppress_unfenced_flush = False
                                    elif name == "request_student_action":
                                        args = fc.get("args", {})
                                        action_payload = args.get("action", args)
                                        logger.info(f"Sending tutor.student_prompt: {action_payload}")
                                        try:
                                            await websocket.send_json({
                                                "type": "tutor.student_prompt",
                                                "payload": {
                                                    "prompt": action_payload.get("prompt", ""),
                                                    "action_type": action_payload.get("action_type", "write_step"),
                                                    "hint": action_payload.get("hint", ""),
                                                }
                                            })
                                        except Exception as e:
                                            logger.error(f"Failed to send student prompt: {e}")
                                        # Treat identically to update_blackboard for audio gating:
                                        # discard any buffered pre-tool audio and open the gate so
                                        # post-tool audio plays cleanly.
                                        if audio_buffer:
                                            logger.info(f"Discarding {len(audio_buffer)} pre-tool audio chunks after request_student_action")
                                            audio_buffer.clear()
                                        audio_gate = True
                                        # The ADK function-response for this tool causes Gemini to
                                        # generate a new micro-turn.  In that turn audio_gate resets
                                        # and Gemini may speak a brief acknowledgment without calling
                                        # update_blackboard — which would be flushed as double-speech.
                                        # suppress_unfenced_flush prevents that flush.
                                        suppress_unfenced_flush = True

                        # ── 2. Route audio through the gate ──────────────────────
                        audio_parts = _extract_audio_parts(event_dict)
                        for audio_part in audio_parts:
                            if audio_gate:
                                await _send_tutor_audio(websocket, audio_part["mime_type"], audio_part["data"])
                            else:
                                audio_buffer.append(audio_part)
                                if len(audio_buffer) >= MAX_BUFFER_CHUNKS:
                                    # Safety valve: gate stuck open, flush buffer
                                    logger.info("Audio buffer safety valve: flushing without tool call")
                                    audio_gate = True
                                    for ap in audio_buffer:
                                        await _send_tutor_audio(websocket, ap["mime_type"], ap["data"])
                                    audio_buffer.clear()

                        # ── 3. Detect turn end → flush buffer + reset gate ───────
                        sc = event_dict.get("serverContent") or event_dict.get("server_content")
                        sc_dict = sc if isinstance(sc, dict) else {}
                        turn_complete = sc_dict.get("turnComplete") or sc_dict.get("turn_complete")
                        is_final = not event_dict.get("partial", True)  # partial=False → final event

                        if turn_complete or is_final:
                            if audio_buffer:
                                if suppress_unfenced_flush:
                                    # This is Gemini's auto-response to a request_student_action
                                    # function-response.  Discard to prevent double-speech.
                                    logger.info(f"Suppressing {len(audio_buffer)} unfenced audio chunks (post-request_student_action turn)")
                                    audio_buffer.clear()
                                    suppress_unfenced_flush = False  # consumed
                                else:
                                    # Turn ended without a tool call (e.g. clarifying question)
                                    for ap in audio_buffer:
                                        await _send_tutor_audio(websocket, ap["mime_type"], ap["data"])
                                    audio_buffer.clear()
                            # Do NOT reset suppress_unfenced_flush here if buffer was empty —
                            # the flag must survive to the next turn where it will be consumed.
                            audio_gate = False

                        # ── 4. Handle text transcript ────────────────────────────
                        text = _extract_text_from_event(event_dict)
                        if text:
                            await _send_tutor_text(websocket, text, phase="teach")

                        # ── 5. Student-triggered interruption ────────────────────
                        if event_dict.get("interrupted"):
                            audio_buffer.clear()
                            audio_gate = False
                            await websocket.send_json({"type": "tutor.audio.interrupt"})

                break  # clean exit from run_live — no reconnect needed

            except Exception as exc:
                exc_str = str(exc)
                # 1011 = server internal error; 1007 = invalid argument (often
                # stale session state after a previous run_live() failure).
                # Both are transient — a fresh ADK session resolves them.
                is_reconnectable = (
                    "1011" in exc_str
                    or "1007" in exc_str
                    or "Internal error occurred" in exc_str
                )

                if is_reconnectable and reconnect_attempt < MAX_RECONNECTS:
                    logger.warning(
                        "Gemini API error (attempt %d/%d) — %s — reconnecting in %.1fs…",
                        reconnect_attempt + 1, MAX_RECONNECTS, exc_str[:80], reconnect_delay,
                    )
                    try:
                        await _send_status(websocket, "processing", "Reconnecting to AI…")
                    except Exception:
                        pass

                    await asyncio.sleep(reconnect_delay)
                    reconnect_delay = min(reconnect_delay * 1.5, 10.0)  # exponential backoff, cap 10s

                    # Swap in a fresh queue — process_messages() picks it up via the shared container
                    queue_container[0] = LiveRequestQueue()

                    # Re-inject context so Gemini knows the current lesson state
                    if state.current_problem_text:
                        ctx = (
                            f"RECONNECTED after a brief interruption. Student is in {_grade_context(state)}. "
                            f"Current problem: {state.current_problem_text}. "
                            "Please continue teaching from where we left off. "
                            "Call update_blackboard to restore the board, then resume the lesson."
                        )
                    else:
                        ctx = (
                            f"RECONNECTED. Student is in {_grade_context(state)}. "
                            "Please greet the student again briefly and ask what problem they want to work on."
                        )
                    queue_container[0].send_content(
                        types.Content(role="user", parts=[types.Part(text=ctx)])
                    )

                    try:
                        await _send_status(websocket, "listening", "Reconnected")
                    except Exception:
                        pass
                else:
                    raise  # not a 1011, or exhausted retries — bubble up to websocket_endpoint

        # Frontend only uses tutor.text and tutor.audio, so we don't send raw adk.event (which may contain un-serializable bytes)


    async def process_messages():
        while True:
            raw = await websocket.receive_text()
            msg = json.loads(raw)
            msg_type = msg.get("type")
            payload = msg.get("payload", {})

            if msg_type == "session.start":
                state.grade_level = int(payload.get("grade_level", 6))
                state.level_type = str(payload.get("level_type", "standard")).lower()
                if state.level_type not in ("standard", "olympiad"):
                    state.level_type = "standard"
                state.speak = bool(payload.get("speak", False))
                student_id = payload.get("student_id") or user_id
                grade_ctx = _grade_context(state)
                context_prompt = (
                    f"Session started. Student is in {grade_ctx} (user_id: {student_id}). "
                    "You are a soft, friendly, and slow-speaking math tutor. "
                    "Please greet the student warmly right now, and ask them what math problem they would like to work on today. "
                    "Respond ONLY with a natural, friendly spoken greeting for this turn."
                )
                queue_container[0].send_content(types.Content(role="user", parts=[types.Part(text=context_prompt)]))
                await _send_session_state(websocket, state)
                await _send_status(websocket, "listening")
                continue

            if msg_type == "session.end":
                await _send_status(websocket, "connected", "Session ended by client")
                queue_container[0].close()
                await websocket.close(code=1000)
                return

            if msg_type == "audio.start":
                state.mic_enabled = True
                await _send_session_state(websocket, state)
                await _send_status(websocket, "listening", "Mic streaming enabled")
                continue

            if msg_type == "audio.stop":
                state.mic_enabled = False
                await _send_session_state(websocket, state)
                await _send_status(websocket, "listening", "Mic streaming paused")
                continue

            if msg_type == "snapshot.check_step":
                state.attempt_count += 1
                await _send_session_state(websocket, state)

            if msg_type == "audio.chunk":
                data_b64 = payload.get("data_b64")
                mime = payload.get("mime", "audio/pcm;rate=16000")
                if data_b64:
                    try:
                        raw_bytes = base64.b64decode(data_b64)
                        # We use raw PCM because that is universally supported by the Gemini Live API Bidi API.
                        queue_container[0].send_realtime(types.Blob(mime_type=mime, data=raw_bytes))
                    except Exception as e:
                        logger.error(f"Error sending realtime chunk: {e}")
                continue

            if msg_type == "text.user":
                text = str(payload.get("text", "")).strip()
                if text:
                    await _send_status(websocket, "processing")
                    prompt = (
                        f"{_grade_context(state)}. "
                        f"Student says: {text}. "
                        "Respond as the StepWise tutor using ONE short current teaching step on the blackboard "
                        "and a single next small action for the student."
                    )
                    content = types.Content(role="user", parts=[types.Part(text=prompt)])
                    queue_container[0].send_content(content)
                    await _send_status(websocket, "listening")
                continue

            if msg_type in {"snapshot.capture_problem", "snapshot.check_step"}:
                data_b64 = payload.get("data_b64")
                if data_b64:
                    await _send_status(websocket, "processing")
                    prompt = f"{_grade_context(state)}. Student attached an image. "
                    if msg_type == "snapshot.check_step":
                        prompt += (
                            "Check the student's attempt and provide the next blackboard action as ONE short step. "
                            "Keep the board text brief and focus on a single next move for the student."
                        )
                    else:
                        prompt += (
                            "Read the problem, update the blackboard, and begin teaching step by step. "
                            "For this turn, focus only on the first micro-step and keep the blackboard update short."
                        )

                    try:
                        raw_img = base64.b64decode(data_b64)
                        content = types.Content(
                            role="user",
                            parts=[
                                types.Part.from_bytes(data=raw_img, mime_type="image/jpeg"),
                                types.Part.from_text(text=prompt)
                            ]
                        )
                        queue_container[0].send_content(content)
                    except Exception as e:
                        logger.error(f"Error sending snapshot: {e}")
                    await _send_status(websocket, "listening")
                continue

            if msg_type == "student_action.hint":
                await _send_status(websocket, "processing")
                prompt = (
                    f"{_grade_context(state)}. "
                    "STUDENT ACTION: The student clicked 'Hint'. "
                    "Give a SHORT hint for the current step only. Do NOT reveal the full answer. "
                    "Call update_blackboard with ONE focused hint step (e.g. 'Hint: think about what happens when we multiply by 10'). "
                    "Speak the hint briefly and encouragingly."
                )
                queue_container[0].send_content(
                    types.Content(role="user", parts=[types.Part(text=prompt)])
                )
                await _send_status(websocket, "listening")
                continue

            if msg_type == "student_action.let_me_try":
                await _send_status(websocket, "processing")
                prompt = (
                    f"{_grade_context(state)}. "
                    "STUDENT ACTION: The student clicked 'Let Me Try'. "
                    "Tell the student it is their turn. Ask them to complete only the current micro-step. "
                    "Do NOT reveal the answer. "
                    "Call update_blackboard with a single short step like 'Your turn — try this step' or keep the current step text. "
                    "Speak briefly and encouragingly."
                )
                queue_container[0].send_content(
                    types.Content(role="user", parts=[types.Part(text=prompt)])
                )
                await _send_status(websocket, "listening")
                continue

            if msg_type == "student_action.show_visual":
                await _send_status(websocket, "processing")
                prompt = (
                    f"{_grade_context(state)}. "
                    "STUDENT ACTION: The student clicked 'Show Visual'. "
                    "Give a short, visual-friendly explanation for the current step (e.g. describe a simple picture or pattern). "
                    "Keep it concrete and brief. Call update_blackboard with ONE short step that summarizes the visual idea. "
                    "Speak your explanation clearly."
                )
                queue_container[0].send_content(
                    types.Content(role="user", parts=[types.Part(text=prompt)])
                )
                await _send_status(websocket, "listening")
                continue

            if msg_type == "ping":
                continue  # keep-alive; no response needed

            # Remove old legacy fallback
            logger.warning(f"Unknown or unhandled message type: {msg_type}")

    tasks = [
        asyncio.create_task(forward_events()),
        asyncio.create_task(process_messages()),
    ]

    try:
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_EXCEPTION)
        for task in done:
            task.result()
    except (WebSocketDisconnect, asyncio.CancelledError):
        logger.info("Client disconnected: session_id=%s user_id=%s", session_id, user_id)
    except ValidationError as exc:
        logger.exception("Validation error")
        try:
            await _send_status(websocket, "error", f"Validation error: {exc}")
        except Exception:
            pass
    except Exception as exc:
        logger.exception("Error during websocket communication")
        try:
            await _send_status(websocket, "error", f"Server error: {exc}")
            await websocket.close(code=1011, reason=str(exc)[:120])
        except Exception:
            pass
    finally:
        queue_container[0].close()
        SESSIONS.pop(session_id, None)
        for task in tasks:
            if not task.done():
                task.cancel()
        # Flush session summary to Firestore (fire-and-forget; errors are logged inside)
        try:
            await asyncio.to_thread(
                flush_session,
                session_id,
                user_id,
                state.grade_level,
                state.attempt_count,
                state.current_problem_text,
            )
        except Exception as exc:
            logger.error(f"flush_session error: {exc}")
