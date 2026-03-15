# StepWise Tutor — SPEC.md (Hackathon MVP)
**Category:** Live Agent (Gemini Live / ADK Bidi Streaming)
**Stack:** Python (ADK) + FastAPI + WebSocket + React (webcam/mic) + Firestore + Cloud Run
**Goal:** Ship a demo-quality Live Math Tutor (Grades 1–8) that sees a notebook via webcam, listens via mic, teaches step-by-step like a human tutor, and can intercept mistakes via “Check My Step”.

---

## 1) Product Overview

### 1.1 Elevator pitch
StepWise Tutor is a real-time math tutor for Grades 1–8 that uses webcam + microphone to observe a student’s notebook and guide them step-by-step like a human teacher. It supports interactive problem-solving, checkpoint-based step validation, and gentle mistake interception—while staying strictly math-only.

### 1.2 Primary user
- Student (Grades 1–8) doing homework/practice on paper.
- Parent nearby (optional).

### 1.3 Success criteria (MVP “done”)
A 2–3 minute demo must show:
1. **Live session** starts (mic+cam connect).
2. Student shows a notebook math problem and asks for help → tutor responds.
3. Tutor **reads the problem slowly** and teaches **one step at a time**.
4. Student writes a step → clicks **Check My Step**.
5. Tutor **detects a real mistake** (or confirms correctness) and guides a retry.
6. Tutor refuses non-math requests and redirects to math.

---

## 2) Scope

### 2.1 In-scope (MVP)
**Modes**
- **Live Tutor Mode:** free-form voice conversation with camera context.
- **Capture Problem:** user clicks button to send a snapshot; tutor extracts and restates the problem.
- **Check My Step:** user clicks button to send a snapshot; tutor validates the student’s latest step and intervenes if wrong.

**Math coverage (demo-focused)**
Implement “hero” topics sufficient for Grades 1–8 demo:
- Multi-digit multiplication (place value / ×10 error)
- Fraction addition (common denominators)
- Distributive property (3(x+4), sign mistakes)
- Geometry area/perimeter (wrong formula)

**Memory**
- Session-level memory (current problem, method, expected next step).
- Lightweight persistent memory in Firestore (mistake tags & mastery counters).

**Guardrails**
- Math-only policy enforced.
- “Teach, don’t just answer” tutoring style.

### 2.2 Out-of-scope (MVP)
- Continuous handwriting tracking without user checkpoints.
- Full curriculum, lesson library, accounts, payments.
- Perfect OCR for messy handwriting.
- Multi-subject tutoring (ELA/science).
- Advanced parental dashboards.

---

## 3) User Experience

### 3.1 Single-page web app UI
**Controls**
- Start Session (connect mic+cam)
- End Session
- Grade selector: 1–8 (default 6 or “Auto” optional)
- Buttons:
  - Capture Problem
  - Check My Step
- Toggle: “Speak responses” (on/off)

**Panels**
- Camera preview
- Transcript (student speech)
- Tutor response (text)
- “Next step” prompt
- “Mistake explanation” (only when needed)
- Status (Connected / Listening / Processing / Error)

### 3.2 Interaction loop (teacher-like)
1. Tutor restates the problem slowly.
2. Tutor asks 1 short guiding question.
3. Tutor explains one step.
4. Tutor asks student to do the next step.
5. Student clicks “Check My Step”.
6. Tutor confirms or intervenes and repeats step 3.

---

## 4) System Design

### 4.1 High-level architecture
- **Frontend (React)**
  - Captures webcam + mic using `getUserMedia`.
  - Maintains WebSocket connection to backend.
  - Sends:
    - audio stream chunks (optional in v1; can start with text input if needed)
    - periodic video frames OR snapshots for Capture/Check
    - user events (start, stop, capture, check-step)
  - Receives tutor responses (text + optional audio).

- **Backend (Python FastAPI)**
  - WebSocket endpoint for real-time session.
  - Runs **ADK Bidi Streaming Agent** session per connection.
  - Calls Gemini (Live/multimodal) through ADK tools.
  - Maintains `SessionState` for tutoring flow.
  - Uses Firestore for simple persistent memory.

- **Google Cloud**
  - Cloud Run: host backend (required)
  - Firestore: store student memory (required Google Cloud service)
  - (Optional) Cloud Storage: store snapshots (if needed)
  - Logging: Cloud Logging (basic)

### 4.2 Data flow
**Start Session**
1. UI opens WS to backend.
2. Backend creates session: `session_id`, initializes ADK agent.

**Capture Problem**
1. UI sends image snapshot event.
2. Backend calls Gemini vision to extract problem text.
3. Tutor restates problem slowly + chooses method + asks first question.
4. Backend updates `SessionState.current_problem`.

**Check My Step**
1. UI sends snapshot event with current work.
2. Backend extracts student step(s) + current visible problem.
3. Backend runs step validation logic.
4. Tutor responds:
   - correct → praise + next step request
   - incorrect → “Pause” + micro-explanation + ask retry
   - unclear → ask student to read step aloud / reframe image

**Memory update**
- Save mistake tags / mastery increments to Firestore.

---

## 5) Session & Memory Model

### 5.1 SessionState (in-memory)
- `session_id: str`
- `grade_level: int`
- `mode: enum {LIVE, CAPTURE, CHECK_STEP}`
- `current_topic: str | null`
- `current_problem_text: str | null`
- `current_method: str | null` (e.g., “standard multiplication”, “LCM denominators”, “distribute then isolate”)
- `expected_next_step: object | null` (structured)
- `attempt_count: int`
- `last_snapshot_ts: datetime`

### 5.2 Firestore document (minimal)
Collection: `students`
- `student_id` (use anonymous or session-based)
- `grade_level`
- `skills`: map `{ skill_name: mastery_level (0-3) }`
- `common_mistakes`: array of strings
- `recent_interventions`: array (max 5) of `{ts, topic, mistake_tag}`

---

## 6) Tutor Policy & Prompting

### 6.1 Hard constraints
- Only help with **Math Grades 1–8**.
- If request is non-math: refuse politely and redirect.
- Teach step-by-step; do not dump full solution immediately.
- Prefer Socratic guidance (questions + hints).
- Be kind, patient, encouraging; short sentences.

### 6.2 Teaching style
- “Read the question slowly” (restate clearly).
- “One step at a time.”
- “Ask the student to do the next step.”
- “Check and correct gently.”
- “End with recap of the method.”

### 6.3 Step-check behavior
When checking a step:
- If correct: praise + ask next step.
- If incorrect: identify mistake category and explain.
- If uncertain (low confidence): ask clarifying question or request re-capture.

### 6.4 Mistake tags (MVP)
- `place_value_x10`
- `carry_error`
- `wrong_operation`
- `fraction_common_denominator`
- `distribution_error`
- `sign_error`
- `geometry_formula_misuse`

---

## 7) Step Validation Strategy (Pragmatic MVP)

### 7.1 Checkpoint approach
We do NOT attempt continuous handwriting tracking.
We validate at checkpoints via “Check My Step” snapshot.

### 7.2 Extraction pipeline
For each snapshot:
1. Gemini vision extracts:
   - visible problem text (if present)
   - student’s latest written line(s)
2. Backend normalizes into a structured object:
   - `problem: str`
   - `student_steps: list[str]`
   - `student_latest: str`

### 7.3 Validation
Backend performs:
- Pattern-based checks for common mistake types (fast rules)
- Simple math verification for expected operations (compute & compare)
- If mismatch → produce `mistake_tag` + targeted correction script

---

## 8) APIs & Message Contracts

### 8.1 WebSocket endpoint
`WS /ws/session`

### 8.2 Client → Server message types
All messages JSON with `type` and `payload`.

- `session.start`
  - payload: `{ grade_level: int, student_id?: string, speak: boolean }`

- `session.end`
  - payload: `{}`

- `audio.chunk` (optional in earliest v1)
  - payload: `{ mime: "audio/webm", data_b64: string, seq: number }`

- `video.frame` (optional streaming; can be skipped in MVP)
  - payload: `{ mime: "image/jpeg", data_b64: string, seq: number }`

- `snapshot.capture_problem`
  - payload: `{ mime: "image/jpeg", data_b64: string }`

- `snapshot.check_step`
  - payload: `{ mime: "image/jpeg", data_b64: string }`

- `text.user` (fallback if audio not ready)
  - payload: `{ text: string }`

### 8.3 Server → Client message types
- `tutor.text`
  - payload: `{ text: string, role: "tutor", phase?: "teach|ask|check|correct|recap" }`

- `tutor.audio` (optional)
  - payload: `{ mime: "audio/wav", data_b64: string }`

- `status`
  - payload: `{ state: "connected|listening|processing|error", detail?: string }`

- `session.state`
  - payload: `{ current_problem_text?: string, current_method?: string, attempt_count?: number }`

---

## 9) Deployment Requirements (Hackathon Compliance)

### 9.1 Required
- Use Gemini model via ADK / Gemini Live.
- Host backend on **Google Cloud** (Cloud Run).
- Use at least one Google Cloud service (**Firestore**).

### 9.2 Environments
- `dev`: local run
- `prod`: Cloud Run service

### 9.3 Secrets (never in frontend)
- Gemini API key / Vertex credentials
- Firestore service account / Application Default Credentials

Environment vars (backend):
- `GEMINI_API_KEY` (if using AI Studio key)
- `GOOGLE_CLOUD_PROJECT`
- `FIRESTORE_COLLECTION=students`
- `ALLOWED_ORIGINS` (for CORS if needed)

---

## 10) Milestones (Engineering Plan for MVP)

### M0 — Repo & scaffolding
- Monorepo structure
  - `/apps/web` (React)
  - `/apps/api` (FastAPI + ADK agent)
  - `/docs` (SPEC.md, demo script)

### M1 — Live connection
- Web UI connects camera & mic.
- WebSocket session established.
- Agent responds to text (fallback) and/or audio.

Acceptance:
- “Show something and ask it then should respond it.”

### M2 — Capture Problem
- Capture snapshot button.
- Gemini extracts math problem.
- Tutor restates problem slowly + starts teaching loop.

Acceptance:
- Can solve a notebook problem from image.

### M3 — Math-only guardrails
- Non-math requests refused.
- Topic selection limited to math.

Acceptance:
- Ask “tell me a story” → polite refusal + redirect.

### M4 — Check My Step (mistake interception)
- Snapshot of student work.
- Extract step(s), validate, intervene politely.
- Save mistake tag to Firestore.

Acceptance:
- Demonstrate at least one mistake caught live.

### M5 — Deploy
- Cloud Run deployment.
- Firestore configured.
- Demo URL available.

Acceptance:
- Publicly accessible demo endpoint + submission-ready.

---

## 11) Repo Structure (recommended)
stepwise-tutor/
apps/
web/ # React UI (camera/mic + WS client)
api/ # FastAPI + ADK agent + Firestore
docs/
SPEC.md
demo-script.md
architecture.png
infra/
cloudrun/ # (optional) deploy scripts / configs
README.md

---

## 12) Development Workflow (Antigravity vs Cursor)

### 12.1 Best practical approach
- Use **Cursor** for day-to-day coding speed (edits, refactors, debugging).
- Use **Antigravity** for Google-first setup tasks when helpful:
  - Cloud Run deploy scaffolding
  - GCP service wiring
  - following Google codelabs patterns

### 12.2 “Cursor-friendly” task list
1. Scaffold monorepo folders above.
2. Implement WS contract + dummy echo responses.
3. Add camera snapshot + send to backend.
4. Integrate ADK agent session.
5. Add Firestore persistence.
6. Deploy to Cloud Run.

### 12.3 “Antigravity-friendly” task list
1. Generate Cloud Run deployment artifacts.
2. Generate IAM/service account setup notes.
3. Generate boilerplate FastAPI + React templates.
4. Validate GCP configuration and deploy.

---

## 13) Demo Script (must be easy)
Demo must show:
1. Start Session (camera+mic)
2. Capture Problem: show “36 × 12”
3. Tutor reads slowly and asks first step
4. Student writes wrong step “36×1=36” (for ×10 line)
5. Check My Step → tutor interrupts (“Pause—×10 adds a zero…”)
6. Student fixes → tutor praises + recap

---

## 14) Open Questions (decide early)
1. Use **AI Studio API key** or **Vertex AI** for Live? (Either works; keep keys server-side.)
2. Audio streaming in v1 vs text fallback first? (Recommend: build text fallback immediately; add audio streaming next.)
3. Grade selection: manual (simpler) or auto (later).

---

## 15) Acceptance Tests (quick)
- [ ] Can open web page and see camera preview.
- [ ] Can start a WS session and receive tutor text responses.
- [ ] Capture Problem returns correct extracted problem and teaching begins.
- [ ] Non-math request is refused.
- [ ] Check My Step catches a known mistake in demo case.
- [ ] Firestore shows at least one stored `mistake_tag`.
- [ ] Backend runs on Cloud Run successfully.

---
End of SPEC.md
