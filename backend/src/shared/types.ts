/**
 * Persisted session data stored in the in-memory session store.
 * Created by the Express server on POST /session and fetched by the agent
 * via GET /session/:id after it receives the sessionId from job dispatch metadata.
 */
export interface SessionContext {
    jobDescription: string;
    resume: string;
    createdAt: Date;
}

/**
 * Response returned to the frontend after POST /session succeeds.
 * The frontend uses the token and serverUrl to connect to the LiveKit room,
 * and the roomName/sessionId to identify the session during its lifecycle.
 */
export interface CreateSessionResponse {
    sessionId: string;
    token: string;
    roomName: string;
    serverUrl: string;
}

/**
 * Metadata embedded in the LiveKit room's RoomAgentDispatch configuration.
 * Serialized as JSON into the AccessToken so the agent worker receives it
 * via ctx.job.metadata when the room job is dispatched.
 */
export interface JobMetadata {
    sessionId: string;
}

/**
 * LiveKit data stream topic used to deliver the post-interview summary from the agent to the frontend.
 * The agent streams Markdown text on this topic via room.localParticipant.sendText(),
 * and the frontend registers a handler on this topic before connecting to the room.
 */
export const SUMMARY_STREAM_TOPIC = 'interview.summary';

/**
 * LiveKit data stream topic used to signal the frontend that summary generation
 * has started. The agent sends a short status message on this topic before
 * calling generateSummary(), so the frontend can show a spinner.
 */
export const STATUS_STREAM_TOPIC = 'interview.status';
