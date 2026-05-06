# CLAUDE.md — LiveKit Interview Preparation Coach

## MCP Configuration

This project uses the **LiveKit MCP server**. Before writing any code, use the LiveKit MCP to reference current documentation, API signatures, and SDK patterns — especially for the Agents framework. Do not rely on training data alone for LiveKit-specific APIs as the framework evolves quickly.

---

## Project Overview

An AI-powered interview preparation coach built with LiveKit Agents and TypeScript. Users submit their resume and a job description (text or file upload) before starting a voice session with an AI coach. The coach conducts a realistic interview tailored to the role and candidate, then delivers structured written feedback at the end.

---

## Tech Stack

### Backend
- **Runtime**: Node.js with TypeScript (ESM), `tsx` for dev
- **HTTP Server**: Express with CORS
- **Voice Agent**: `@livekit/agents` v1.x (Node.js SDK)
- **STT**: Deepgram (`deepgram/nova-3`) via `@livekit/agents-plugin-deepgram`
- **LLM**: OpenAI GPT-4o via `@livekit/agents-plugin-openai` and `inference.LLM`
- **TTS**: Cartesia (`cartesia/sonic-2:9626c31c-bec5-4cca-baa8-f8ba9e84c8bc`)
- **VAD**: Silero via `@livekit/agents-plugin-silero`
- **Turn Detection**: MultilingualModel via `@livekit/agents-plugin-livekit`
- **File Parsing**: Apache Tika (external service) for PDF/DOCX/TXT/MD extraction
- **Room dispatch**: `@livekit/protocol` (`RoomAgentDispatch`, `RoomConfiguration`)
- **Token generation**: `livekit-server-sdk`
- **Validation**: `zod`
- **File uploads**: `multer`
- **Package manager**: `pnpm`

### Frontend
- **Framework**: Lit (web components, light DOM for Tailwind compatibility)
- **Build tool**: Vite (port 5173 in dev)
- **Styling**: Tailwind CSS v4 via `@tailwindcss/vite`, `@tailwindcss/typography` for prose
- **LiveKit client**: `livekit-client` v2.x
- **Markdown rendering**: `marked` + `dompurify` (sanitization)
- **Package manager**: `pnpm`

---

## Project Structure

```
/
├── backend/
│   ├── src/
│   │   ├── server/
│   │   │   ├── index.ts              # Express entry point, /health, /capabilities
│   │   │   ├── routes/
│   │   │   │   └── session.ts        # All /session routes (text + file upload)
│   │   │   ├── services/
│   │   │   │   └── tika.ts           # Apache Tika text extraction
│   │   │   └── store/
│   │   │       └── sessionStore.ts   # In-memory store with TTL sweep + SessionStore interface
│   │   ├── agent/
│   │   │   ├── index.ts              # Agent worker entry point (defineAgent + cli.runApp)
│   │   │   ├── coach.ts              # CoachAgent (voice.Agent subclass, endInterview tool)
│   │   │   └── prompt.ts             # buildCoachInstructions, buildSummaryInstructions
│   │   └── shared/
│   │       └── types.ts              # SessionContext, CreateSessionResponse, JobMetadata, SUMMARY_STREAM_TOPIC
│   ├── .env / .env.example
│   ├── package.json
│   └── tsconfig.json
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── app-shell.ts          # Root Lit component, screen router (pre/live/done)
│   │   │   ├── pre-session-view.ts   # Job description + resume (paste/upload toggle, drag-and-drop)
│   │   │   ├── live-session-view.ts  # In-session UI, status orb, end button
│   │   │   └── post-session-view.ts  # Markdown feedback display (DOMPurify sanitized)
│   │   ├── lib/
│   │   │   └── session-client.ts     # createSession(), fetchCapabilities(), LiveSession class, LiveStatus
│   │   ├── main.ts                   # Imports all components
│   │   ├── styles.css                # Tailwind entry + typography plugin
│   │   └── vite-env.d.ts
│   ├── index.html
│   ├── .env / .env.example           # VITE_BACKEND_URL
│   ├── package.json
│   ├── tsconfig.json
│   └── vite.config.ts
├── bruno/                            # Bruno API collection for manual testing
│   ├── Health Check.yml
│   ├── Get All Sessions.yml
│   ├── Create Session.yml
│   ├── Get Session by Id.yml
│   ├── Delete Session by Id.yml
│   ├── Get Capabilities.yml
│   └── Environments/Development.yml  # {{host}} variable
├── README.md                         # Project overview and setup instructions
└── CLAUDE.md
```

---

## Architecture

### Two Co-Located Processes

1. **Express HTTP Server** — Pre-session setup (session store, token generation, file parsing, internal API for agent)
2. **LiveKit Agent Worker** — Long-running process connecting to LiveKit, waits for dispatched room jobs

Both are started from the backend package. They are conceptually distinct but share types.

### Session Flow

1. Frontend calls `GET /capabilities` to check if file upload is available (depends on `TIKA_URL` env var)
2. User provides job description and resume via paste or file upload (both required)
3. Frontend POSTs to `POST /session` as `multipart/form-data`
4. Express extracts text from uploaded files via Tika (if files), stores session context in-memory with 30-min TTL
5. Express builds an `AccessToken` with `RoomAgentDispatch` carrying `sessionId` as dispatch metadata
6. Frontend receives `{ sessionId, token, roomName, serverUrl }` and connects to the LiveKit room
7. LiveKit dispatches the room job; `sessionId` arrives in `ctx.job.metadata` (JSON)
8. Agent calls `GET /session/:id` to fetch session context
9. Agent constructs system prompt, creates `voice.AgentSession` with turn detection, starts session
10. Agent calls `generateReply` with initial greeting instruction
11. On session end: agent calls `endInterview` tool → generates summary via `inference.LLM` → streams via `room.localParticipant.sendText()` on topic `interview.summary` → calls `DELETE /session/:id` → shuts down
12. Frontend receives summary text stream and transitions to post-session screen

---

## In-Memory Session Store

```
sessionId -> { jobDescription: string, resume: string, createdAt: Date }
```

Defined as `SessionStore` interface in `sessionStore.ts`. `InMemorySessionStore` implements it with a periodic sweep that evicts sessions older than 30 minutes. The agent accesses the store **indirectly via HTTP** to keep processes decoupled.

---

## Express Endpoints

### `POST /session`
Creates session. Accepts `multipart/form-data` with any combination of:
- `jobDescription` (text) or `jobDescriptionFile` (file: pdf, docx, txt, md)
- `resume` (text) or `resumeFile` (file)

**Response (201):**
```json
{ "sessionId": "string", "token": "string", "roomName": "string", "serverUrl": "string" }
```

### `GET /session` — All active sessions
### `GET /session/:id` — Session context (used internally by agent)
### `DELETE /session/:id` — Removes session (204 on success)
### `GET /health` — `{ ok: true }`
### `GET /capabilities` — `{ fileUpload: boolean }` based on `TIKA_URL` env var

---

## Agent Implementation

### Entry Point (`agent/index.ts`)
- Loads Silero VAD in `prewarm`
- Parses `sessionId` from `ctx.job.metadata` (JSON `{ sessionId }`)
- Fetches session context from internal Express API
- Creates `voice.AgentSession` with shorthand provider strings, MultilingualModel turn detection, and tuned endpointing/interruption thresholds for interview cadence
- Instantiates `CoachAgent`, calls `session.start()`, then `generateReply()` with greeting

### Voice Pipeline
```ts
new voice.AgentSession({
  vad,                                              // Silero VAD (prewarmed)
  stt: 'deepgram/nova-3',
  llm: 'openai/gpt-4o',
  tts: 'cartesia/sonic-2:9626c31c-bec5-4cca-baa8-f8ba9e84c8bc',
  turnHandling: {
    turnDetection: new livekit.turnDetector.MultilingualModel(),
    // Interview answers need more pause room than casual chat.
    endpointing: {
      minDelay: 1200,   // 1.2 s gives candidates time to collect thoughts
      maxDelay: 4000,
    },
    // Require at least 2 words before treating speech as an interruption,
    // reducing false positives from filler sounds.
    interruption: {
      minWords: 2,
      resumeFalseInterruption: true,
      falseInterruptionTimeout: 2000,
    },
  },
})
```

### CoachAgent (`agent/coach.ts`)
Extends `voice.Agent`. Single `endInterview` LLM tool:
- LLM calls it when user signals end or interview naturally concludes
- Disables interruptions, generates Markdown summary via `inference.LLM`
- Streams summary to room via `room.localParticipant.sendText()` on topic `interview.summary`
- Calls `onEnd` callback for cleanup and shutdown

### Summary Stream
Published on topic `interview.summary` (constant `SUMMARY_STREAM_TOPIC`). Frontend registers handler **before** connecting.

---

## Frontend Components (Lit Web Components, Light DOM)

All components render into light DOM (`createRenderRoot() { return this; }`) for Tailwind compatibility.

### `app-shell`
Root component. Manages screen state (`pre` | `live` | `done`), session data, summary. Routes via custom events: `session-created`, `session-complete`, `restart`.

### `pre-session-view`
- Fetches capabilities on connect to determine if file upload is available
- Paste/upload mode toggle per field (only shown when file upload supported)
- Upload mode: drag-and-drop zones with file input fallback (accepts .txt, .md, .pdf, .docx)
- Calls `createSession()` with `MixedSessionParams` (FormData)
- Dispatches `session-created` on success

### `live-session-view`
- Creates `LiveSession` on `connectedCallback`, calls `join()`
- Status orb: `connecting` (amber), `listening` (emerald/ping), `agent-speaking` (sky/pulse), `disconnected` (slate)
- "End Interview" button sends `lk.chat` text message to trigger agent's `endInterview` tool
- Dispatches `session-complete` with summary

### `post-session-view`
- Renders summary via `marked.parse()` + `DOMPurify.sanitize()` into `<article>` with Tailwind Typography
- "Start a New Session" dispatches `restart`

### `session-client.ts`
- `fetchCapabilities()` — `GET /capabilities`
- `createSession(MixedSessionParams)` — `POST /session` as FormData
- `LiveSession` class — wraps Room lifecycle, registers summary handler before connect, tracks active speakers, manages audio elements, `endInterview()` sends text on `lk.chat` topic

---

## Environment Variables

### Backend (`backend/.env`)
```
LIVEKIT_URL=wss://your-project.livekit.cloud
LIVEKIT_API_KEY=
LIVEKIT_API_SECRET=
OPENAI_API_KEY=
DEEPGRAM_API_KEY=
PORT=3000
INTERNAL_API_URL=http://localhost:3000
AGENT_NAME=interview-assistant
TIKA_URL=http://localhost:9998
```

### Frontend (`frontend/.env`)
```
VITE_BACKEND_URL=http://localhost:3000
```

---

## Dev Commands

### Backend
```bash
cd backend
pnpm run dev        # Express server + agent worker concurrently (blue/magenta labels)
pnpm run server     # Express server only (tsx watch)
pnpm run agent:dev  # Agent worker only (tsx, passes "dev" arg)
```

### Frontend
```bash
cd frontend
pnpm run dev        # Vite dev server on http://localhost:5173
pnpm run build      # tsc + vite build → dist/
```

---

## Key Design Decisions

- **Agent dispatched via token `RoomConfiguration`**: `AccessToken` embeds `RoomAgentDispatch` so agent is auto-dispatched on room join.
- **Agent fetches context via HTTP**: Agent and server are separate processes; HTTP keeps storage layer swappable.
- **`endInterview` as an LLM tool**: Session ending modeled as a tool call — the LLM decides when to invoke it.
- **Text stream for summary delivery**: `room.localParticipant.sendText()` with named topic; handler registered before connect.
- **File upload with Tika**: Optional Apache Tika service for extracting text from uploaded documents. `GET /capabilities` advertises availability so the frontend adapts.
- **MultilingualModel turn detection**: More natural conversation flow than basic VAD-based turn detection.
- **Interview-tuned endpointing and interruption**: Longer min delay (1.2 s) gives candidates time to think mid-sentence; 2-word minimum before interruption prevents false positives from filler sounds.
- **TTL sweep on session store**: 30-minute eviction prevents unbounded memory growth.
- **DOMPurify sanitization**: Markdown rendered with `marked` is sanitized before injection.
- **Silero VAD prewarmed**: Loaded in `prewarm` so it's ready before first room job.
- **Lit + light DOM**: Web components in light DOM so Tailwind utilities apply directly.
- **In-memory store**: Intentional simplification. `SessionStore` interface makes it swappable.
