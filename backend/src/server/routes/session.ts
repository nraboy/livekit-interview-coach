import { Router, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import multer from 'multer';
import { AccessToken } from 'livekit-server-sdk';
import { RoomAgentDispatch, RoomConfiguration } from '@livekit/protocol';
import { sessionStore } from '../store/sessionStore.js';
import { extractText } from '../services/tika.js';
import type { CreateSessionResponse } from '../../shared/types.js';

const router = Router();

// Multer configured for in-memory storage with a 5 MB size limit per file.
// Files are kept in memory since they are forwarded directly to Tika for
// text extraction — no need to persist them to disk.
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB
});

// Supported MIME types and file extensions for uploaded documents.
// Used to reject unsupported formats before forwarding to Tika.
const ALLOWED_MIME_TYPES = new Set([
    'text/plain',
    'text/markdown',
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

const ALLOWED_EXTENSIONS = new Set(['.txt', '.md', '.pdf', '.docx']);

const {
    LIVEKIT_API_KEY,
    LIVEKIT_API_SECRET,
    LIVEKIT_URL,
    AGENT_NAME = 'interview-assistant',
} = process.env;

// Fail fast at startup rather than on the first request.
if (!LIVEKIT_API_KEY || !LIVEKIT_API_SECRET || !LIVEKIT_URL) {
    throw new Error('LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET must be set');
}

/**
 * Resolves a field value from the multipart request.
 * If a file was uploaded, it takes priority and is processed through Tika.
 * Otherwise falls back to the raw text field (trimmed).
 */
async function resolveField(
    textField: string | undefined,
    file: Express.Multer.File | undefined,
): Promise<string | undefined> {
    if (file) {
        return extractText(file.buffer, file.originalname);
    }
    return textField?.trim() || undefined;
}

/**
 * Creates a new interview session. Accepts job description and resume as either
 * pasted text or uploaded files (pdf, docx, txt, md). Extracts text, stores the
 * session context, generates a LiveKit access token with an agent dispatch
 * configuration, and returns everything the frontend needs to connect to the room.
 */
router.post(
    '/session',
    upload.fields([
        { name: 'jobDescriptionFile', maxCount: 1 },
        { name: 'resumeFile', maxCount: 1 },
    ]),
    async (req: Request, res: Response) => {
        const files = req.files as
            | { [fieldname: string]: Express.Multer.File[] }
            | undefined;

        const jobDescriptionText = req.body.jobDescription as string | undefined;
        const resumeText = req.body.resume as string | undefined;
        const jobDescriptionFile = files?.jobDescriptionFile?.[0];
        const resumeFile = files?.resumeFile?.[0];

        // Validate uploaded file types
        for (const file of [jobDescriptionFile, resumeFile]) {
            if (!file) continue;
            const ext = '.' + file.originalname.split('.').pop()?.toLowerCase();
            if (!ALLOWED_EXTENSIONS.has(ext) && !ALLOWED_MIME_TYPES.has(file.mimetype)) {
                return res.status(400).json({
                    error: `Unsupported file type: ${file.originalname}. Accepted: .txt, .md, .pdf, .docx`,
                });
            }
        }

        const [jobDescription, resume] = await Promise.all([
            resolveField(jobDescriptionText, jobDescriptionFile),
            resolveField(resumeText, resumeFile),
        ]);

        if (!jobDescription) {
            return res.status(400).json({
                error: 'jobDescription is required (text or file upload)',
            });
        }
        if (!resume) {
            return res.status(400).json({
                error: 'resume is required (text or file upload)',
            });
        }

        const sessionId = randomUUID();
        const roomName = `interview-${sessionId}`;
        const participantIdentity = `candidate-${sessionId}`;

        sessionStore.create(sessionId, { jobDescription, resume });

        // Build a LiveKit access token for the candidate. The TTL matches the
        // session store's eviction window so the token doesn't outlive the data.
        const at = new AccessToken(LIVEKIT_API_KEY!, LIVEKIT_API_SECRET!, {
            identity: participantIdentity,
            ttl: '30m',
        });
        at.addGrant({
            room: roomName,
            roomJoin: true,
            canPublish: true,
            canSubscribe: true,
            canPublishData: true,
        });

        // Embed an agent dispatch in the room config so LiveKit automatically
        // assigns the interview-coach worker to this room when the candidate joins.
        // The sessionId is passed as dispatch metadata so the agent can look up
        // the session context from the store.
        at.roomConfig = new RoomConfiguration({
            agents: [
                new RoomAgentDispatch({
                    agentName: AGENT_NAME,
                    metadata: JSON.stringify({ sessionId }),
                }),
            ],
        });

        const token = await at.toJwt();

        const body: CreateSessionResponse = {
            sessionId,
            token,
            roomName,
            serverUrl: LIVEKIT_URL!,
        };
        return res.status(201).json(body);
    },
);

// Dev/debug endpoint — lists all active sessions. Not intended for production exposure.
router.get('/session', (_req: Request, res: Response) => {
    return res.json(sessionStore.list());
});

/**
 * Internal endpoint used by the agent worker to load session context.
 */
router.get('/session/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    if (!id) return res.status(400).json({ error: 'missing session id' });
    const ctx = sessionStore.get(id);
    if (!ctx) return res.status(404).json({ error: 'session not found' });
    return res.json({
        jobDescription: ctx.jobDescription,
        resume: ctx.resume,
        createdAt: ctx.createdAt,
    });
});

/**
 * Deletes a session from the in-memory store. Called by the agent worker
 * after the interview ends and the summary has been delivered, or as a
 * manual cleanup endpoint. Returns 204 on success, 404 if the session
 * was already removed or never existed.
 */
router.delete('/session/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    if (!id) return res.status(400).json({ error: 'missing session id' });
    const deleted = sessionStore.delete(id);
    return res.status(deleted ? 204 : 404).end();
});

export default router;
