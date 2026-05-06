# LiveKit Interview Assistant

A LiveKit AI Agent that acts as an interview coach. Upload a job description and a resume, then the assistant will give you a mock interview.

## Configuration Instructions

The project has been split into two parts, the frontend and the backend, with the backend being split into an Express Framework server and an agent.

After cloning the project, execute the following:

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Fill both **.env** files with your LiveKit details.

Before running the project, the dependencies must be installed. Execute the following commands:

```bash
cd backend && pnpm run install && pnpm run download-files
cd frontend && pnpm run install
```

The first will install the Node.js dependencies and any local models required by the project. The second will install the dependencies for the frontend project.

## Running the Project

You'll need two command line windows to run this application. In the first command line window, execute the following:

```bash
cd backend && pnpm run dev
```

The above command will run the agent and the Express Framework server. The server will accept job listings and resumes and the agent will interact with LiveKit and the uploaded data.

Next execute the following in a new command window:

```bash
cd frontend && pnpm run dev
```

The above command will run the frontend application that you can interact with from a web browser.

## How It Works

The project has four components that communicate in specific one-way paths:

- **Frontend** — Lit web app that the user interacts with
- **Express Server** — Handles session creation, file parsing, and token generation
- **LiveKit** — Cloud service that brokers real-time audio and data between the frontend and agent
- **Agent Worker** — Connects to LiveKit, conducts the interview, and generates the summary

### Communication Flow

```
Frontend ──HTTP──▶ Express Server    (POST /session, GET /capabilities)
Agent ────HTTP──▶ Express Server    (GET /session/:id, DELETE /session/:id)

Frontend ──WebRTC──▶ LiveKit        (audio, data messages)
Agent ────SDK─────▶ LiveKit         (audio, data messages)
```

The frontend and agent never communicate directly. LiveKit brokers all real-time interaction between them. The Express server does not call LiveKit's API — it generates a signed JWT locally that the frontend presents to LiveKit when connecting.

### Session Flow

**Setup Phase:**

1. The user provides a job description and resume (paste or file upload) in the frontend
2. The frontend sends both to the Express server as `multipart/form-data`
3. If files were uploaded, Express extracts text via Apache Tika
4. Express stores the extracted text in memory with a unique session ID
5. Express generates a LiveKit access token that embeds a `RoomAgentDispatch` with the session ID as metadata
6. Express returns `{ sessionId, token, roomName, serverUrl }` to the frontend

**Live Session Phase:**

7. The frontend connects to the LiveKit room using the token
8. LiveKit reads the `RoomAgentDispatch` in the token and automatically dispatches the agent worker to the room
9. The agent extracts the session ID from the dispatch metadata and calls the Express server to retrieve the job description and resume
10. The agent builds a tailored system prompt and starts the voice session with a greeting
11. During the interview, audio flows through LiveKit in both directions — the user speaks into their mic, and the agent responds with synthesized speech

**End Phase:**

12. When the LLM decides the interview is over (user signals it or it concludes naturally), it calls an `endInterview` tool
13. The agent passes the interview transcript to GPT-4o to generate a Markdown summary
14. The summary is published to the LiveKit room on a named data topic (`interview.summary`)
15. The frontend receives the summary and renders it as formatted Markdown
16. The agent cleans up the session from the Express store and shuts down

### Key Concepts

- **RoomAgentDispatch** — Configuration embedded in the access token that tells LiveKit which agent to dispatch to the room, along with metadata the agent can read at startup
- **Topics** — Named data channels within a LiveKit room. The agent publishes on a topic and anyone in the room subscribed to that topic receives it (e.g., `interview.summary` for the summary, `lk.chat` for text messages)
- **Voice Pipeline** — The agent uses Deepgram for speech-to-text, GPT-4o as the LLM, Cartesia for text-to-speech, and Silero for voice activity detection, with interview-specific tuning for endpointing and interruption thresholds
- **In-Memory Store** — Sessions are stored in memory with a 30-minute TTL. The store is accessed via HTTP so the agent and server remain decoupled

## Optional Tools

If you'd like to upload files, Apache Tika must be available, otherwise only Markdown can be pasted. With Tika available, include the web address within the **.env** file of the project. Doing this will automatically enable a file upload option in the frontend.