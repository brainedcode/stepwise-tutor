# StepWise Tutor

> A real-time AI math tutor for Grades 1–12 that **sees your homework**, **hears your voice**, and **teaches step-by-step on a live blackboard** — powered by Gemini Live API and Google ADK.

## What It Does

StepWise Tutor breaks the "chat box" paradigm. The student:

1. **Shows** their notebook via webcam or photo upload
2. **Speaks** naturally — asking questions, giving answers, or just saying "I don't get it"
3. **Watches** a live blackboard update in real time as the AI tutor writes each step
4. **Gets corrected** when the tutor sees a wrong step via snapshot check

The AI tutor is always live — it can be interrupted mid-sentence, adapts its language to the grade level (Grade 1 uses simple words; Olympiad uses proof-oriented notation), and guides through one micro-step at a time using Socratic questioning.

---

## Architecture

```mermaid
graph TB
    subgraph Student["👨‍🎓 Student — Browser"]
        A[Webcam / Photo Upload]
        B[Microphone\n16 kHz Int16 PCM]
        C[React + TypeScript\nWeb Audio API]
    end

    subgraph CloudRun["☁️ Google Cloud Run — Backend"]
        D[FastAPI WebSocket\n/ws/session]
        E[ADK InMemoryRunner]
        F[LiveRequestQueue\nper connection]
    end

    subgraph Gemini["🤖 Gemini 2.5 Flash — Live API"]
        G[Bidi Streaming\nVoice + Vision + Tools]
    end

    H[(Firestore\nMistake Log\nSession Summary)]

    A -->|JPEG snapshot| C
    B -->|AudioWorklet chunk| C
    C <-->|WebSocket JSON messages| D
    D --> F
    F --> E
    E <-->|Bidi gRPC stream| G
    G -->|tool call: update_blackboard| E
    G -->|tool call: request_student_action| E
    E --> D
    D -->|tutor.board| C
    D -->|tutor.student_prompt| C
    G -->|24 kHz PCM audio| E
    E --> D
    D -->|tutor.audio base64| C
    C -->|Gapless AudioContext playback| Student
    D -->|on mistake / disconnect| H
```



**Key flows:**

- **Audio IN**: Browser captures mic at native rate → `AudioWorkletProcessor` downsamples to 16 kHz Int16 PCM → base64 → WS `audio.chunk` → Gemini bidi stream
- **Audio OUT**: Gemini streams 24 kHz PCM → WS `tutor.audio` → `AudioPlayer` gapless scheduling → `AudioContext` playback
- **Board sync**: Gemini tool call `update_blackboard` → WS `tutor.board` → `AudioPlayer.enqueueBoardUpdate()` renders ~300 ms after audio starts (visual/audio sync)
- **Vision**: JPEG snapshot → WS `snapshot.capture_problem` / `snapshot.check_step` → Gemini multimodal vision
- **Student prompt**: Gemini tool call `request_student_action` → WS `tutor.student_prompt` → "Your Turn!" card on frontend

---

## Technology Stack


| Layer            | Technology                                                     |
| ---------------- | -------------------------------------------------------------- |
| AI Model         | Gemini 2.5 Flash (Live / Bidi API)                             |
| Agent Framework  | Google ADK (`InMemoryRunner` + `LiveRequestQueue`)             |
| Backend          | Python 3.11, FastAPI, WebSocket                                |
| Frontend         | React 18, TypeScript, Vite, Web Audio API                      |
| Math Rendering   | KaTeX (via `react-katex`)                                      |
| Storage          | Firestore (mistake tags + session summaries)                   |
| Cloud Hosting    | Google Cloud Run (`--timeout=3600` for persistent WS)          |
| IaC / Deployment | `infra/cloudrun/deploy.sh` — automated via `gcloud run deploy` |


---

## Spin-Up Instructions

### Prerequisites

- Python 3.11+
- Node.js 18+
- A [Gemini API key](https://aistudio.google.com/app/apikey) from Google AI Studio
- Chrome browser (required for `AudioWorklet` support)

### 1. Clone the repository

```bash
git clone <repo-url>
cd StepWiseTutor
```

### 2. Backend setup

```bash
cd apps/api

# Create and activate a virtual environment
python -m venv venv
source venv/bin/activate      # Windows: venv\Scripts\activate

# Install dependencies
pip install -r requirements.txt

# Configure environment variables
cp .env.example .env
# Edit .env and set:
#   GEMINI_API_KEY=your_key_here
#   GEMINI_ADK_MODEL=gemini-2.5-flash    (optional, this is the default)

# Start the backend
uvicorn main:app --reload --port 8000
```

Backend starts at `http://localhost:8000`. WebSocket endpoint: `ws://localhost:8000/ws/session`.

### 3. Frontend setup

In a **new terminal**:

```bash
cd apps/web

# Install dependencies
npm install

# Configure environment
cp .env.example .env
# Edit .env and set:
#   VITE_WS_URL=ws://localhost:8000/ws/session

# Start the dev server
npm run dev
```

Frontend starts at `http://localhost:5173`.

### 4. Use the tutor

1. Open `http://localhost:5173` in Chrome
2. Select your **Grade** and **Level** (top-right dropdowns)
3. Click **Start Session** — allow microphone access when prompted
4. Show a math problem to the camera, click **Capture Problem**, or type one in the problem box
5. Speak your answers naturally; use **Check My Step** to validate written work

> **Demo shortcut**: If the session is active and no problem is set, a "Demo: 36×12" button appears for instant demo setup without camera.

> **Camera**: Off by default to avoid the indicator light. Click **Video On** to enable.

---

## Cloud Deployment (Google Cloud Run)

### Prerequisites

- Google Cloud project with billing enabled
- `gcloud` CLI installed and authenticated (`gcloud auth login`)
- Secret Manager API enabled; `GEMINI_API_KEY` stored as a secret named `GEMINI_API_KEY`

### Deploy backend (automated — IaC bonus)

```bash
cd infra/cloudrun
chmod +x deploy.sh
./deploy.sh YOUR_GCP_PROJECT_ID
```

This single script runs `gcloud run deploy` with all required flags:

- `--timeout=3600` — mandatory for long-lived WebSocket connections (default 60 s would drop all sessions)
- `--concurrency=80`, `--max-instances=3` — sensible production limits
- `--set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest` — injects API key from Secret Manager
- Dockerfile uses `uvicorn --workers 1` — single-worker required for in-process WebSocket state

### Deploy frontend

After backend deployment, copy the Cloud Run URL into `.env.production`:

```bash
cd apps/web
# Edit .env.production:
#   VITE_WS_URL=wss://YOUR_CLOUD_RUN_URL/ws/session

npm run build
# Deploy the dist/ directory to Firebase Hosting, Cloud Storage, or any static host
```

---

## Project Structure

```
StepWiseTutor/
├── apps/
│   ├── api/                         # FastAPI backend
│   │   ├── main.py                  # WebSocket endpoint, session lifecycle, audio gating
│   │   ├── agent.py                 # ADK Agent, system prompt, two tools
│   │   ├── tutor_schema.py          # Pydantic models (BlackboardUpdate, etc.)
│   │   ├── firestore.py             # Mistake logging + session flush
│   │   └── Dockerfile               # python:3.11-slim, uvicorn --workers 1
│   └── web/                         # React frontend
│       ├── src/
│       │   ├── App.tsx              # Main orchestrator
│       │   ├── components/
│       │   │   ├── MathText.tsx                         # KaTeX renderer
│       │   │   ├── teacher-board/TeacherBoardSection.tsx # Live blackboard
│       │   │   └── problem-panel/                       # Problem display
│       │   ├── hooks/
│       │   │   ├── useTutorSession.ts   # WebSocket management
│       │   │   └── useStepwiseBoard.ts  # Board state with dedup
│       │   └── lib/audio/AudioPlayer.ts # Gapless 24 kHz playback + board sync
│       └── public/audio-processor.js   # AudioWorklet: 16 kHz PCM capture off-thread
├── infra/cloudrun/
│   ├── deploy.sh                    # Automated Cloud Run deployment (IaC)
│   └── setup-gcp.md                 # GCP prerequisites guide
└── docs/
    ├── SPEC.md                      # Product specification
    └── demo-script.md               # Demo walkthrough
```

---

## Agent Architecture

StepWise uses **Google ADK** (`InMemoryRunner` + `LiveRequestQueue`) with two custom tools:

### `update_blackboard`

Called by the AI on **every** response turn. Sends the current problem statement and new teaching steps to the frontend blackboard in real time. An **audio-gating pattern** prevents double-speech: audio is buffered until this tool fires, then pre-tool audio is discarded and only the clean post-tool speech plays.

### `request_student_action`

Called when the AI wants the student to perform a specific action (write a step, verify an answer, draw a diagram). Sends a prominent "Your Turn!" prompt card to the frontend, making the tutoring loop explicit and visible.

---

## Google Cloud Services Used


| Service              | Usage                                                         |
| -------------------- | ------------------------------------------------------------- |
| **Gemini 2.5 Flash** | Live bidi streaming — voice, vision, and tool calls           |
| **Google ADK**       | Agent orchestration — `InMemoryRunner`, `LiveRequestQueue`    |
| **Google Cloud Run** | Backend hosting with WebSocket persistence (`--timeout=3600`) |
| **Firestore**        | Mistake event logging, session summary storage                |
| **Secret Manager**   | `GEMINI_API_KEY` injection at runtime                         |


---

## Bonus Points

- **Automated deployment (IaC)**: `infra/cloudrun/deploy.sh` fully automates backend deployment with a single command — see [deploy.sh](infra/cloudrun/deploy.sh)
- **Interruptible voice**: Student can speak or tap mic at any time to interrupt the AI mid-sentence
- **Grade-adaptive language**: System prompt rules for Grades 1–3, 4–5, 6–8, 9–12, and Olympiad level
- **Audio/board sync**: `AudioPlayer.enqueueBoardUpdate()` schedules board updates ~300 ms into audio playback so students see and hear steps in sync
- **KaTeX math rendering**: All steps and problem statements render LaTeX via KaTeX, including inline `$...$` and raw LaTeX expressions

