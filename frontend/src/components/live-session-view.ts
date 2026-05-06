import { LitElement, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import {
    LiveSession,
    type CreateSessionResponse,
    type LiveStatus,
} from '../lib/session-client';

/**
 * Live interview session UI. Creates a LiveSession on connect, displays a
 * status orb that reflects the current connection state, and provides an
 * "End Interview" button. Listens for the summary text stream from the agent
 * and dispatches a session-complete event when it arrives.
 */
@customElement('live-session-view')
export class LiveSessionView extends LitElement {
    protected createRenderRoot() {
        return this;
    }

    @property({ attribute: false }) session!: CreateSessionResponse;

    @state() private status: LiveStatus = 'connecting';
    @state() private error = '';
    @state() private ending = false;
    @state() private generating = false;

    private live?: LiveSession;
    /** Guards against updating Lit state after the component is removed from the DOM. */
    private isMounted = false;

    /** Creates the LiveSession, registers callbacks, and joins the LiveKit room. */
    connectedCallback(): void {
        super.connectedCallback();
        this.isMounted = true;
        this.live = new LiveSession({
            onStatus: (status) => {
                if (this.isMounted) this.status = status;
            },
            onSummary: (markdown) => {
                if (!this.isMounted) return;
                this.dispatchEvent(
                    new CustomEvent('session-complete', {
                        detail: { summary: markdown },
                        bubbles: true,
                        composed: true,
                    }),
                );
            },
            onGeneratingSummary: () => {
                if (this.isMounted) this.generating = true;
            },
            onError: (message) => {
                if (this.isMounted) this.error = message;
            },
        });
        void this.live.join(this.session.serverUrl, this.session.token);
    }

    /** Tears down the LiveKit room connection and cleans up audio elements. */
    disconnectedCallback(): void {
        this.isMounted = false;
        super.disconnectedCallback();
        void this.live?.leave();
    }

    /** Sends the end-interview signal to the agent and disables the button. */
    private async onEnd() {
        this.ending = true;
        await this.live?.endInterview();
    }

    /** Maps the current LiveStatus to a human-readable label shown below the orb. */
    private statusLabel(): string {
        switch (this.status) {
            case 'connecting':
                return 'Connecting to your coach…';
            case 'listening':
                return 'Listening';
            case 'agent-speaking':
                return 'Coach is speaking';
            case 'disconnected':
                return 'Disconnected';
        }
    }

    /** Maps the current LiveStatus to a Tailwind background color class for the status orb. */
    private statusColor(): string {
        switch (this.status) {
            case 'agent-speaking':
                return 'bg-sky-400';
            case 'listening':
                return 'bg-emerald-400';
            case 'connecting':
                return 'bg-amber-400';
            case 'disconnected':
                return 'bg-slate-500';
        }
    }

    render() {
        return html`
            <section class="space-y-10">
                <header class="space-y-2 text-center">
                    <p class="text-xs uppercase tracking-widest text-slate-500">Interview in progress</p>
                    <h2 class="text-2xl font-semibold tracking-tight">Speak naturally with your coach</h2>
                </header>

                <div class="flex flex-col items-center gap-6 py-10">
                    <div class="relative">
                        <div
                            class="w-40 h-40 rounded-full border border-slate-800 bg-slate-900/60 flex items-center justify-center"
                        >
                            <div
                                class="w-24 h-24 rounded-full ${this.statusColor()} ${this.status === 'agent-speaking'
                                    ? 'animate-pulse'
                                    : ''} opacity-80 transition-colors"
                            ></div>
                        </div>
                        ${this.status === 'listening'
                            ? html`<div
                                class="absolute inset-0 rounded-full border-2 border-emerald-400/40 animate-ping"
                            ></div>`
                            : ''}
                    </div>

                    <div class="text-center space-y-1">
                        <p class="text-lg font-medium">${this.statusLabel()}</p>
                        <p class="text-sm text-slate-400">
                            Say "end the interview" when you're done, or click below.
                        </p>
                    </div>

                    ${this.generating
                        ? html`<div class="flex items-center gap-2 text-sm text-slate-400">
                            <svg class="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
                                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                            </svg>
                            Generating your feedback…
                        </div>`
                        : ''}

                    ${this.error
                        ? html`<p class="text-sm text-rose-400 bg-rose-950/40 border border-rose-900/60 rounded-md px-4 py-3 max-w-md">
                            ${this.error}
                        </p>`
                        : ''}

                    <button
                        @click=${this.onEnd}
                        ?disabled=${this.ending || this.status === 'connecting'}
                        class="px-6 py-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100
                               font-medium text-sm transition-colors border border-slate-700
                               disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        ${this.ending ? 'Ending…' : 'End Interview'}
                    </button>
                </div>
            </section>
        `;
    }
}
