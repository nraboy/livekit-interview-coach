import {
    Room,
    RoomEvent,
    Track,
    type RemoteTrack,
    type RemoteTrackPublication,
    type RemoteParticipant,
} from 'livekit-client';

/**
 * Response from POST /session. Contains everything the frontend needs to
 * connect to the LiveKit room and identify the session throughout its lifecycle.
 */
export interface CreateSessionResponse {
    sessionId: string;
    token: string;
    roomName: string;
    serverUrl: string;
}

/** LiveKit data stream topic used to deliver the post-interview summary from agent to frontend. */
export const SUMMARY_STREAM_TOPIC = 'interview.summary';

/** LiveKit data stream topic used to signal that summary generation has started. */
export const STATUS_STREAM_TOPIC = 'interview.status';

/** Base URL for the backend Express server, sourced from the VITE_BACKEND_URL env var. */
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL;

/**
 * Server capability flags. Currently only reports whether file upload is available,
 * which depends on whether the TIKA_URL env var is configured on the backend.
 */
export interface Capabilities {
    fileUpload: boolean;
}

/** Fetches the server's capability flags from GET /capabilities. */
export async function fetchCapabilities(): Promise<Capabilities> {
    const res = await fetch(`${BACKEND_URL}/capabilities`);
    if (!res.ok) throw new Error(`Failed to fetch capabilities: ${res.status}`);
    return res.json() as Promise<Capabilities>;
}

/**
 * Parameters for creating a session. Each field (job description, resume)
 * can be provided as either pasted text or an uploaded file — at least one
 * of each pair is required.
 */
export interface MixedSessionParams {
    jobDescription?: string;
    jobDescriptionFile?: File;
    resume?: string;
    resumeFile?: File;
}

/**
 * Creates a session using multipart/form-data. Supports text fields, file
 * uploads, or a mix of both for job description and resume.
 */
export async function createSession(
    params: MixedSessionParams,
): Promise<CreateSessionResponse> {
    const form = new FormData();

    if (params.jobDescription) {
        form.append('jobDescription', params.jobDescription);
    }
    if (params.jobDescriptionFile) {
        form.append('jobDescriptionFile', params.jobDescriptionFile);
    }
    if (params.resume) {
        form.append('resume', params.resume);
    }
    if (params.resumeFile) {
        form.append('resumeFile', params.resumeFile);
    }

    const res = await fetch(`${BACKEND_URL}/session`, {
        method: 'POST',
        body: form,
    });
    if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Server error ${res.status}`);
    }
    return (await res.json()) as CreateSessionResponse;
}

/** Represents the current state of the LiveKit room connection. */
export type LiveStatus = 'connecting' | 'listening' | 'agent-speaking' | 'disconnected';

/** Callbacks used by LiveSession to communicate state changes to the UI. */
export interface LiveSessionCallbacks {
    onStatus: (status: LiveStatus) => void;
    onSummary: (markdown: string) => void;
    onGeneratingSummary: () => void;
    onError: (message: string) => void;
}

/**
 * Thin wrapper around the livekit-client Room lifecycle. Exposes a single
 * join/leave API plus status callbacks, so the Lit components don't need to
 * touch the SDK directly.
 */
export class LiveSession {
    private room: Room;
    private summaryReceived = false;
    private audioElements: HTMLElement[] = [];

    constructor(private callbacks: LiveSessionCallbacks) {
        this.room = new Room({ adaptiveStream: true, dynacast: true });
    }

    /**
     * Connects to the LiveKit room. Registers event handlers for audio tracks,
     * active speaker changes, and disconnection before connecting. Also enables
     * the local microphone so the candidate's speech is transmitted to the agent.
     */
    async join(serverUrl: string, token: string): Promise<void> {
        this.callbacks.onStatus('connecting');

        // Register the summary text stream handler before connecting so we
        // don't miss the stream if the agent emits it quickly.
        this.room.registerTextStreamHandler(SUMMARY_STREAM_TOPIC, async (reader) => {
            this.summaryReceived = true;
            const md = await reader.readAll();
            this.callbacks.onSummary(md);
        });

        this.room.registerTextStreamHandler(STATUS_STREAM_TOPIC, async () => {
            this.callbacks.onGeneratingSummary();
        });

        // Fired when a remote participant publishes a track that this client has subscribed to.
        // In this app the only remote participant is the AI agent, so this is how the agent's
        // TTS voice audio arrives. Attaching it to a hidden <audio> element tells the browser
        // to play it; without this step the agent would speak but the user would hear nothing.
        this.room.on(
            RoomEvent.TrackSubscribed,
            (track: RemoteTrack, _pub: RemoteTrackPublication, _participant: RemoteParticipant) => {
                if (track.kind === Track.Kind.Audio) {
                    const el = track.attach();
                    el.style.display = 'none';
                    document.body.appendChild(el);
                    this.audioElements.push(el);
                }
            },
        );

        // Fired whenever the set of actively speaking participants changes (based on audio level
        // detection). The payload is the current list of speakers. Used here to distinguish
        // whether the agent or the user is speaking so the UI status orb can update accordingly.
        this.room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
            const agentSpeaking = speakers.some((p) => p !== this.room.localParticipant);
            this.callbacks.onStatus(agentSpeaking ? 'agent-speaking' : 'listening');
        });

        this.room.on(RoomEvent.Disconnected, () => {
            this.callbacks.onStatus('disconnected');
            if (!this.summaryReceived) {
                this.callbacks.onSummary(
                    '# Interview Ended\n\n_The session disconnected before a written summary was generated._',
                );
            }
        });

        try {
            await this.room.connect(serverUrl, token);
            await this.room.localParticipant.setMicrophoneEnabled(true);
            this.callbacks.onStatus('listening');
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            this.callbacks.onError(`Connection failed: ${message}`);
        }
    }

    /**
     * Signal the agent to end the interview via a text message on lk.chat.
     * The agent will generate a summary and publish it before disconnecting.
     */
    async endInterview(): Promise<void> {
        try {
            await this.room.localParticipant.sendText(
                'End the interview now.',
                { topic: 'lk.chat' },
            );
        } catch {
            // If sending fails, fall back to disconnect
            await this.leave();
        }
    }

    /** Disconnects from the room and removes any dangling audio elements from the DOM. */
    async leave(): Promise<void> {
        // Clean up audio elements from the DOM
        for (const el of this.audioElements) {
            el.remove();
        }
        this.audioElements = [];

        try {
            await this.room.disconnect();
        } catch {
            // swallow — Disconnected event handles UI transition
        }
    }
}
