import { LitElement, html, css } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import type { CreateSessionResponse } from '../lib/session-client';

/** Current screen shown by the app-shell screen router. */
type Screen = 'pre' | 'live' | 'done';

/**
 * Root application component. Manages top-level screen routing between
 * pre-session (input form), live-session (in-progress interview), and
 * post-session (feedback display). Holds the shared session data and
 * summary text, passing them down to child components via properties
 * and listening for custom events to transition between screens.
 */
@customElement('app-shell')
export class AppShell extends LitElement {
    // Render into light DOM so Tailwind utility classes apply to children.
    protected createRenderRoot() {
        return this;
    }

    @state() private screen: Screen = 'pre';
    @state() private session?: CreateSessionResponse;
    @state() private summary = '';

    static styles = css``;

    /** Handles the session-created event from pre-session-view. */
    private onSessionCreated = (e: CustomEvent<CreateSessionResponse>) => {
        this.session = e.detail;
        this.screen = 'live';
    };

    /** Handles the session-complete event from live-session-view. */
    private onSessionComplete = (e: CustomEvent<{ summary: string }>) => {
        this.summary = e.detail.summary;
        this.screen = 'done';
    };

    /** Resets all state and returns to the pre-session form. */
    private onRestart = () => {
        this.session = undefined;
        this.summary = '';
        this.screen = 'pre';
    };

    render() {
        return html`
            <main class="min-h-screen flex flex-col">
                <header class="border-b border-slate-800 bg-slate-900/60 backdrop-blur">
                    <div class="max-w-3xl mx-auto px-6 py-4 flex items-center justify-between">
                        <div class="flex items-center gap-3">
                            <div class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></div>
                            <h1 class="text-lg font-semibold tracking-tight">LiveKit Interview Assistant</h1>
                        </div>
                        <p class="text-xs text-slate-400 uppercase tracking-widest">AI Interview Coach</p>
                    </div>
                </header>

                <div class="flex-1 max-w-3xl w-full mx-auto px-6 py-10">
                    ${this.screen === 'pre'
                        ? html`<pre-session-view
                            @session-created=${this.onSessionCreated}
                        ></pre-session-view>`
                        : ''}
                    ${this.screen === 'live' && this.session
                        ? html`<live-session-view
                            .session=${this.session}
                            @session-complete=${this.onSessionComplete}
                        ></live-session-view>`
                        : ''}
                    ${this.screen === 'done'
                        ? html`<post-session-view
                            .summary=${this.summary}
                            @restart=${this.onRestart}
                        ></post-session-view>`
                        : ''}
                </div>

                <footer class="border-t border-slate-800 py-4 text-center text-xs text-slate-500">
                    Built with LiveKit Agents · Powered by LiveKit Inference
                </footer>
            </main>
        `;
    }
}
