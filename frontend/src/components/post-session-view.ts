import { LitElement, html } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

/**
 * Post-session feedback display. Receives the interview summary as Markdown,
 * sanitizes it with DOMPurify, renders it with Tailwind Typography styling,
 * and provides a button to start a new session.
 */
@customElement('post-session-view')
export class PostSessionView extends LitElement {
    protected createRenderRoot() {
        return this;
    }

    @property({ type: String }) summary = '';

    /** Parses the raw Markdown summary and sanitizes the resulting HTML. */
    private renderMarkdown(): string {
        return DOMPurify.sanitize(marked.parse(this.summary, { async: false }) as string);
    }

    /** Dispatches a restart event so app-shell resets to the pre-session screen. */
    private onRestart() {
        this.dispatchEvent(new CustomEvent('restart', { bubbles: true, composed: true }));
    }

    render() {
        return html`
            <section class="space-y-8">
                <header class="space-y-2">
                    <p class="text-xs uppercase tracking-widest text-emerald-400">Session complete</p>
                    <h2 class="text-3xl font-semibold tracking-tight">Your interview feedback</h2>
                </header>

                <article
                    class="rounded-xl border border-slate-800 bg-slate-900/40 p-8
                           prose prose-invert prose-slate max-w-none
                           prose-headings:tracking-tight prose-headings:text-slate-100
                           prose-h1:text-2xl prose-h2:text-xl prose-h3:text-lg
                           prose-p:text-slate-300 prose-li:text-slate-300
                           prose-strong:text-slate-100 prose-code:text-emerald-300"
                    .innerHTML=${this.renderMarkdown()}
                ></article>

                <div class="flex gap-3">
                    <button
                        @click=${this.onRestart}
                        class="px-6 py-3 rounded-lg bg-emerald-500 hover:bg-emerald-400
                               text-slate-950 font-semibold text-sm transition-colors"
                    >
                        Start a New Session
                    </button>
                </div>
            </section>
        `;
    }
}
