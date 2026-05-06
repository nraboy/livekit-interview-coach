import 'dotenv/config';
import {
    type JobContext,
    type JobProcess,
    ServerOptions,
    cli,
    defineAgent,
    voice,
} from '@livekit/agents';
import * as silero from '@livekit/agents-plugin-silero';
import * as livekit from '@livekit/agents-plugin-livekit';
import { fileURLToPath } from 'node:url';
import { CoachAgent } from './coach.js';
import { buildCoachInstructions } from './prompt.js';
import type { JobMetadata, SessionContext } from '../shared/types.js';

// Agent name registered with the LiveKit server. Must match the name used in
// the RoomAgentDispatch configuration on the access token so the server knows
// which worker pool to route room jobs to.
const AGENT_NAME = process.env.AGENT_NAME ?? 'interview-coach';

// Base URL for the Express server's internal API. The agent uses this to fetch
// and delete session context (job description + resume) from the session store.
const INTERNAL_API_URL = process.env.INTERNAL_API_URL ?? 'http://localhost:3000';

// Retrieves the session context (job description and resume) from the Express
// server by session ID. Uses a 10-second AbortController timeout to avoid
// hanging indefinitely if the server is unavailable. Throws if the response
// is not OK so the caller can handle missing or expired sessions.
async function fetchSessionContext(
    sessionId: string,
): Promise<Pick<SessionContext, 'jobDescription' | 'resume'>> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
        const res = await fetch(`${INTERNAL_API_URL}/session/${sessionId}`, {
            signal: controller.signal,
        });
        if (!res.ok) {
            throw new Error(
                `failed to load session ${sessionId}: ${res.status} ${await res.text()}`,
            );
        }
        return (await res.json()) as Pick<SessionContext, 'jobDescription' | 'resume'>;
    } finally {
        clearTimeout(timeout);
    }
}

// Removes the session context from the Express server after the interview ends.
// Uses the same 10-second AbortController timeout as fetchSessionContext.
// Errors are logged but not re-thrown — cleanup failure should not crash the
// agent or prevent the room from shutting down.
async function deleteSessionContext(sessionId: string): Promise<void> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
        await fetch(`${INTERNAL_API_URL}/session/${sessionId}`, {
            method: 'DELETE',
            signal: controller.signal,
        });
    } catch (err) {
        console.error('[agent] failed to delete session', sessionId, err);
    } finally {
        clearTimeout(timeout);
    }
}

// Defines the LiveKit agent worker for the interview coach.
//
// prewarm: Loads the Silero VAD model once per worker process before any room
//   jobs arrive, so the model is warm and ready when the first candidate connects.
//
// entry: Called once per dispatched room job. It:
//   1. Extracts the sessionId from the room's dispatch metadata (set on the token
//      by the Express server when the frontend calls POST /session).
//   2. Fetches the candidate's job description and resume from the session store
//      via the internal Express API, then builds the LLM system prompt.
//   3. Constructs a voice.AgentSession with Deepgram STT, GPT-4o LLM, Cartesia
//      TTS, and MultilingualModel turn detection. Endpointing and interruption
//      thresholds are tuned for interview cadence: longer pauses, fewer false
//      interruptions.
//   4. Registers an endSession callback (used by CoachAgent when the interview
//      concludes) and a shutdown callback (safety net for unexpected disconnects)
//      — both ensure the session is deleted from the store exactly once.
//   5. Starts the agent session, connects the worker to the room, and triggers
//      the opening greeting via generateReply so the coach speaks first.
export default defineAgent({
    prewarm: async (proc: JobProcess) => {
        proc.userData.vad = await silero.VAD.load();
    },
    entry: async (ctx: JobContext) => {
        const vad = ctx.proc.userData.vad as silero.VAD;

        // Session ID comes from the dispatch metadata set on the token.
        let sessionId: string | undefined;
        try {
            const meta = ctx.job.metadata ? (JSON.parse(ctx.job.metadata) as JobMetadata) : undefined;
            sessionId = meta?.sessionId;
        } catch {
            // ignore — validated below
        }

        if (!sessionId) {
            console.error('[agent] missing sessionId in job metadata — aborting');
            await ctx.shutdown();
            return;
        }

        const { jobDescription, resume } = await fetchSessionContext(sessionId);
        const instructions = buildCoachInstructions(jobDescription, resume);

        const session = new voice.AgentSession({
            vad,
            stt: 'deepgram/nova-3',
            llm: 'openai/gpt-4o',
            tts: 'cartesia/sonic-2:9626c31c-bec5-4cca-baa8-f8ba9e84c8bc',
            turnHandling: {
                turnDetection: new livekit.turnDetector.MultilingualModel(),
                // Interview answers need more pause room than casual chat.
                // 1.2 s min gives candidates time to collect thoughts mid-sentence.
                endpointing: {
                    minDelay: 1200,
                    maxDelay: 4000,
                },
                // Require at least 2 words before treating user speech as an
                // interruption, reducing false positives from filler sounds.
                interruption: {
                    minWords: 2,
                    resumeFalseInterruption: true,
                    falseInterruptionTimeout: 2000,
                },
            },
        });

        // `endSession` is called by the CoachAgent when the interview concludes normally.
        // The shutdown callback is a safety net for unexpected disconnects — it ensures
        // the session is cleaned up even if `endSession` was never called.
        let ended = false;
        const endSession = async () => {
            if (ended) return;
            ended = true;
            await deleteSessionContext(sessionId!);
            ctx.shutdown();
        };

        ctx.addShutdownCallback(async () => {
            if (!ended) await deleteSessionContext(sessionId!);
        });

        const agent = new CoachAgent({
            instructions,
            room: ctx.room,
            sessionId,
            onEnd: endSession,
        });

        // session.start() initialises the voice pipeline (STT/LLM/TTS/VAD) and
        // binds it to the room object, but the agent has not joined LiveKit yet.
        // ctx.connect() then physically connects the agent as a WebRTC participant
        // so it can send and receive media. Starting the pipeline first ensures it
        // is ready to handle audio the moment the agent appears in the room.
        await session.start({ agent, room: ctx.room });
        await ctx.connect();

        session.generateReply({
            instructions:
                'Greet the candidate warmly, confirm the role being practiced (from the job description in your system prompt), briefly explain that you will ask a mix of behavioral and role-specific questions one at a time, and ask your first question.',
        });
    },
});

// Starts the LiveKit Agents CLI runner. `agent` points to this file (converted
// from an ESM import.meta.url to a filesystem path) so the worker knows which
// module to load for each job. `agentName` must match the name configured in
// the LiveKit project so the server knows which worker pool to dispatch jobs to.
cli.runApp(
    new ServerOptions({
        agent: fileURLToPath(import.meta.url),
        agentName: AGENT_NAME,
    }),
);
