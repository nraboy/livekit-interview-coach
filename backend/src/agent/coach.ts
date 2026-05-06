import { voice, llm, inference, type JobContext } from '@livekit/agents';
import { z } from 'zod';
import { SUMMARY_STREAM_TOPIC, STATUS_STREAM_TOPIC } from '../shared/types.js';
import { buildSummaryInstructions } from './prompt.js';

/** LiveKit Room type, extracted from JobContext for convenience. */
type Room = JobContext['room'];

/**
 * Configuration passed when constructing a CoachAgent.
 * - instructions: The system prompt built from the job description and resume.
 * - room: The LiveKit room instance for publishing the summary stream.
 * - sessionId: Used for cleanup — passed back to the Express server on delete.
 * - onEnd: Callback invoked after the summary is delivered, triggering session
 *   teardown (session deletion + room shutdown).
 */
interface CoachAgentOptions {
    instructions: string;
    room: Room;
    sessionId: string;
    onEnd: () => Promise<void> | void;
}

/**
 * Coach agent. Conducts the interview and exposes a single `endInterview`
 * tool the LLM calls when the user signals they want to stop. The tool
 * generates a Markdown summary from the conversation history, streams it
 * to the room on a dedicated text topic, and triggers session shutdown.
 */
export class CoachAgent extends voice.Agent {
    constructor(opts: CoachAgentOptions) {
        super({
            instructions: opts.instructions,
            tools: {
                endInterview: llm.tool({
                    description:
                        'Call this as soon as the candidate signals they want to end the interview (e.g. "that\'s all", "end the interview", "I\'m done", "stop here") or when the interview has naturally concluded. Do not verbally acknowledge the request before calling — call this tool directly. This tool will emit the written summary to the candidate and disconnect. Do not end the interview any other way.',
                    parameters: z.object({}),
                    execute: async (_args, { ctx: runCtx }) => {
                        // Prevent the candidate from interrupting while the
                        // summary is being generated and delivered.
                        runCtx.speechHandle.allowInterruptions = false;

                        // Signal the frontend that summary generation has started.
                        await opts.room.localParticipant?.sendText('generating-summary', {
                            topic: STATUS_STREAM_TOPIC,
                        });

                        const summary = await generateSummary(this);
                        await publishSummary(opts.room, summary);
                        await opts.onEnd();

                        return 'Interview ended. Summary delivered.';
                    },
                }),
            },
        });
    }
}

/**
 * Builds a plain-text transcript from the agent's chat history.
 * Filters to items that carry a role+content (i.e. user/assistant messages),
 * skipping function call records which don't add narrative value to the summary.
 */
function buildTranscript(agent: voice.Agent): string {
    return agent.chatCtx.items
        .filter((item): item is llm.ChatMessage => item.type === 'message')
        .map(({ role, content }) => {
            const text = Array.isArray(content)
                ? content.filter((c): c is string => typeof c === 'string').join(' ')
                : typeof content === 'string'
                    ? content
                    : '';
            return text ? `${role}: ${text}` : null;
        })
        .filter((line): line is string => line !== null)
        .join('\n');
}

/**
 * Generates a structured Markdown summary of the interview by feeding the
 * full transcript to GPT-4o with a dedicated summary prompt. Uses a lower
 * temperature (0.4) for more consistent, focused feedback. Falls back to a
 * placeholder message if generation fails.
 */
async function generateSummary(agent: voice.Agent): Promise<string> {
    const transcript = buildTranscript(agent);

    const chatCtx = llm.ChatContext.empty();
    chatCtx.addMessage({ role: 'system', content: buildSummaryInstructions() });
    chatCtx.addMessage({
        role: 'user',
        content: `Here is the full interview transcript:\n\n${transcript}`,
    });

    const summaryLLM = new inference.LLM({
        model: 'openai/gpt-4o',
        provider: 'openai',
        modelOptions: { temperature: 0.4 },
    });

    try {
        const stream = summaryLLM.chat({ chatCtx });
        let out = '';
        for await (const chunk of stream) {
            if (chunk.delta?.content) out += chunk.delta.content;
        }
        return out.trim() || '# Interview Feedback\n\n_Empty summary._';
    } catch (err) {
        console.error('[agent] summary generation failed', err);
        return '# Interview Feedback\n\n_Sorry — we were unable to generate your written summary. Please try another session._';
    }
}

/**
 * Publishes the interview summary as a text stream on the dedicated
 * SUMMARY_STREAM_TOPIC so the frontend can receive and render it.
 * Errors are logged but not re-thrown — a failed publish should not
 * prevent session cleanup.
 */
async function publishSummary(room: Room, summary: string): Promise<void> {
    try {
        await room.localParticipant?.sendText(summary, {
            topic: SUMMARY_STREAM_TOPIC,
        });
    } catch (err) {
        console.error('[agent] failed to publish summary', err);
    }
}
