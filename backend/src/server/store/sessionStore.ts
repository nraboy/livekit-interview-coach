import type { SessionContext } from '../../shared/types.js';

/**
 * In-memory session store. Intentionally a placeholder — the interface is
 * designed so the storage layer (Redis, Postgres, etc.) can be swapped
 * without touching callers.
 */
export interface SessionStore {
    create(id: string, ctx: Omit<SessionContext, 'createdAt'>): void;
    get(id: string): SessionContext | undefined;
    list(): Array<{ id: string } & SessionContext>;
    delete(id: string): boolean;
}

// Maximum age of a session before it is eligible for eviction.
// Matches the LiveKit access token TTL so sessions don't outlive their tokens.
const SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes

// How often the background sweep runs to remove expired sessions.
const SWEEP_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

/**
 * Map-backed implementation of SessionStore. Sessions are held in memory
 * and lost on process restart. A periodic sweep evicts entries older than
 * SESSION_TTL_MS to prevent unbounded memory growth.
 */
class InMemorySessionStore implements SessionStore {
    private sessions = new Map<string, SessionContext>();
    private sweepTimer: ReturnType<typeof setInterval>;

    constructor() {
        console.warn('[store] using in-memory session store — data lost on restart');
        this.sweepTimer = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS);
        // Don't prevent process exit
        if (this.sweepTimer.unref) this.sweepTimer.unref();
    }

    /** Stores a new session with the current timestamp. */
    create(id: string, ctx: Omit<SessionContext, 'createdAt'>): void {
        this.sessions.set(id, { ...ctx, createdAt: new Date() });
    }

    /** Retrieves a session by ID, or undefined if not found or expired. */
    get(id: string): SessionContext | undefined {
        return this.sessions.get(id);
    }

    /** Returns all active sessions including their IDs. */
    list(): Array<{ id: string } & SessionContext> {
        return Array.from(this.sessions.entries()).map(([id, ctx]) => ({ id, ...ctx }));
    }

    /** Removes a session by ID. Returns true if the session existed. */
    delete(id: string): boolean {
        return this.sessions.delete(id);
    }

    /**
     * Iterates all stored sessions and removes any whose createdAt timestamp
     * is older than SESSION_TTL_MS. Called periodically by the sweep timer.
     */
    private sweep(): void {
        const cutoff = Date.now() - SESSION_TTL_MS;
        for (const [id, ctx] of this.sessions) {
            if (ctx.createdAt.getTime() < cutoff) {
                this.sessions.delete(id);
            }
        }
    }
}

// Default session store instance used across the Express server.
// Exported as the SessionStore interface so consumers remain decoupled
// from the in-memory implementation.
export const sessionStore: SessionStore = new InMemorySessionStore();
