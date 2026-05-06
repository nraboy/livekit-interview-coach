import { LitElement, html } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { createSession, fetchCapabilities, type MixedSessionParams } from '../lib/session-client';

/** Whether a field accepts pasted text or an uploaded file. */
type InputMode = 'paste' | 'upload';

/** Tracks the current input mode, value, selected file, and drag state for one form field. */
interface FieldState {
    mode: InputMode;
    textValue: string;
    file: File | null;
    dragging: boolean;
}

/**
 * Pre-session form where the user provides a job description and resume.
 * Each field supports paste (textarea) and upload (drag-and-drop file) modes.
 * On submit, creates a session via the backend API and dispatches a
 * session-created event so app-shell transitions to the live session screen.
 */
@customElement('pre-session-view')
export class PreSessionView extends LitElement {
    protected createRenderRoot() {
        return this;
    }

    @state() private loading = false;
    @state() private error = '';
    @state() private fileUploadSupported = false;

    @state() private jd: FieldState = {
        mode: 'paste',
        textValue: '',
        file: null,
        dragging: false,
    };
    @state() private resume: FieldState = {
        mode: 'paste',
        textValue: '',
        file: null,
        dragging: false,
    };

    /** Fetches server capabilities on mount to determine if file upload is available. */
    override connectedCallback(): void {
        super.connectedCallback();
        fetchCapabilities()
            .then((caps) => {
                this.fileUploadSupported = caps.fileUpload;
                if (caps.fileUpload) {
                    this.jd = { ...this.jd, mode: 'upload' };
                    this.resume = { ...this.resume, mode: 'upload' };
                }
            })
            .catch(() => {
                // Capabilities fetch failed — default to paste-only
            });
    }

    /** Returns true when both fields have valid content and no request is in flight. */
    private canSubmit(): boolean {
        const jdOk = this.jd.mode === 'paste'
            ? this.jd.textValue.trim().length > 0
            : this.jd.file !== null;
        const resumeOk = this.resume.mode === 'paste'
            ? this.resume.textValue.trim().length > 0
            : this.resume.file !== null;
        return jdOk && resumeOk && !this.loading;
    }

    /** Switches a field between paste and upload modes. */
    private setMode(field: 'jd' | 'resume', mode: InputMode) {
        if (field === 'jd') {
            this.jd = { ...this.jd, mode };
        } else {
            this.resume = { ...this.resume, mode };
        }
    }

    /** Updates the text value for a field and clears any selected file. */
    private setText(field: 'jd' | 'resume', value: string) {
        if (field === 'jd') {
            this.jd = { ...this.jd, textValue: value, file: null };
        } else {
            this.resume = { ...this.resume, textValue: value, file: null };
        }
    }

    /** Sets the selected file for a field and clears any pasted text. */
    private setFile(field: 'jd' | 'resume', file: File | null) {
        if (field === 'jd') {
            this.jd = { ...this.jd, file, textValue: '' };
        } else {
            this.resume = { ...this.resume, file, textValue: '' };
        }
        this.error = '';
    }

    /** Updates the drag-active visual state for a field's drop zone. */
    private setDragging(field: 'jd' | 'resume', dragging: boolean) {
        if (field === 'jd') {
            this.jd = { ...this.jd, dragging };
        } else {
            this.resume = { ...this.resume, dragging };
        }
    }

    /** Collects field values, calls createSession, and dispatches session-created on success. */
    private async onStart() {
        if (!this.canSubmit()) return;
        this.loading = true;
        this.error = '';

        const params: MixedSessionParams = {};
        if (this.jd.mode === 'paste') {
            params.jobDescription = this.jd.textValue;
        } else if (this.jd.file) {
            params.jobDescriptionFile = this.jd.file;
        }
        if (this.resume.mode === 'paste') {
            params.resume = this.resume.textValue;
        } else if (this.resume.file) {
            params.resumeFile = this.resume.file;
        }

        try {
            const session = await createSession(params);
            this.dispatchEvent(
                new CustomEvent('session-created', { detail: session, bubbles: true, composed: true }),
            );
        } catch (err) {
            this.error = err instanceof Error ? err.message : String(err);
            this.loading = false;
        }
    }

    /** Renders the Paste/Upload toggle buttons for a field. Hidden when file upload is unsupported. */
    private renderModeToggle(field: 'jd' | 'resume') {
        if (!this.fileUploadSupported) return html``;
        const state = field === 'jd' ? this.jd : this.resume;
        const base = 'px-3 py-1.5 text-xs font-medium rounded-md transition-colors';
        const active = 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40';
        const inactive = 'text-slate-400 hover:text-slate-300 border border-transparent';
        return html`
            <div class="flex gap-1 bg-slate-900/80 rounded-lg p-1">
                <button
                    class="${base} ${state.mode === 'paste' ? active : inactive}"
                    @click=${() => this.setMode(field, 'paste')}
                >Paste</button>
                <button
                    class="${base} ${state.mode === 'upload' ? active : inactive}"
                    @click=${() => this.setMode(field, 'upload')}
                >Upload</button>
            </div>
        `;
    }

    /** Renders a textarea input for paste mode. */
    private renderTextarea(field: 'jd' | 'resume', id: string, rows: number, placeholder: string) {
        const state = field === 'jd' ? this.jd : this.resume;
        return html`
            <textarea
                id="${id}"
                rows="${rows}"
                placeholder="${placeholder}"
                class="w-full rounded-lg bg-slate-900 border border-slate-800 px-4 py-3 text-sm font-mono
                       focus:outline-none focus:ring-2 focus:ring-emerald-400/50 focus:border-emerald-400/50
                       placeholder:text-slate-600 resize-y"
                .value=${state.textValue}
                @input=${(e: Event) => this.setText(field, (e.target as HTMLTextAreaElement).value)}
            ></textarea>
        `;
    }

    /** Renders a drag-and-drop file zone with a hidden file input fallback. */
    private renderDropZone(field: 'jd' | 'resume') {
        const state = field === 'jd' ? this.jd : this.resume;
        const border = state.dragging
            ? 'border-emerald-400 bg-emerald-500/5'
            : 'border-slate-700 bg-slate-900/50';
        return html`
            <div
                class="relative rounded-lg border-2 border-dashed ${border} px-4 py-8 text-center transition-colors cursor-pointer"
                @dragover=${(e: DragEvent) => { e.preventDefault(); this.setDragging(field, true); }}
                @dragleave=${() => this.setDragging(field, false)}
                @drop=${(e: DragEvent) => {
                    e.preventDefault();
                    this.setDragging(field, false);
                    const file = e.dataTransfer?.files[0];
                    if (file) this.setFile(field, file);
                }}
                @click=${() => {
                    const input = this.querySelector(`input[data-field="${field}"]`);
                    (input as HTMLInputElement)?.click();
                }}
            >
                ${state.file
                    ? html`
                        <p class="text-sm text-emerald-400 font-medium">${state.file.name}</p>
                        <p class="text-xs text-slate-500 mt-1">Click or drop to replace</p>
                    `
                    : html`
                        <p class="text-sm text-slate-400">Drag &amp; drop a file here, or click to browse</p>
                        <p class="text-xs text-slate-600 mt-1">Accepts .txt, .md, .pdf, .docx</p>
                    `}
                <input
                    type="file"
                    data-field="${field}"
                    accept=".txt,.md,.pdf,.docx"
                    class="hidden"
                    @change=${(e: Event) => {
                        const file = (e.target as HTMLInputElement).files?.[0];
                        if (file) this.setFile(field, file);
                    }}
                />
            </div>
        `;
    }

    /** Renders a labeled form field with its mode toggle and the active input (textarea or drop zone). */
    private renderField(
        field: 'jd' | 'resume',
        id: string,
        label: string,
        rows: number,
        placeholder: string,
    ) {
        const state = field === 'jd' ? this.jd : this.resume;
        return html`
            <div>
                <div class="flex items-center justify-between mb-2">
                    <label for="${id}" class="block text-sm font-medium text-slate-300">
                        ${label}
                    </label>
                    ${this.renderModeToggle(field)}
                </div>
                ${state.mode === 'paste'
                    ? this.renderTextarea(field, id, rows, placeholder)
                    : this.renderDropZone(field)}
            </div>
        `;
    }

    render() {
        return html`
            <section class="space-y-8">
                <header class="space-y-2">
                    <h2 class="text-3xl font-semibold tracking-tight">Practice your next interview</h2>
                    <p class="text-slate-400">
                        Provide the job description and your resume below — paste text or upload a file.
                        Your AI coach will tailor a mock interview to the role and give you written feedback
                        when you're done.
                    </p>
                </header>

                <div class="space-y-5">
                    ${this.renderField('jd', 'jd', 'Job Description', 6,
                        'Paste the job description (Markdown supported)…')}

                    ${this.renderField('resume', 'resume', 'Your Resume', 8,
                        'Paste your resume (Markdown supported)…')}

                    ${this.error
                        ? html`<p class="text-sm text-rose-400 bg-rose-950/40 border border-rose-900/60 rounded-md px-4 py-3">
                            ${this.error}
                        </p>`
                        : ''}

                    <button
                        @click=${this.onStart}
                        ?disabled=${!this.canSubmit()}
                        class="w-full sm:w-auto px-6 py-3 rounded-lg bg-emerald-500 hover:bg-emerald-400
                               text-slate-950 font-semibold text-sm transition-colors
                               disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed"
                    >
                        ${this.loading ? 'Starting…' : 'Start Interview'}
                    </button>
                </div>
            </section>
        `;
    }
}
