import {
    formatActiveDuration,
    formatCompletedDuration,
    formatSessionCount,
    formatTotalDuration,
    type AppLanguage,
    type SessionStats
} from "./model";

export interface WebviewStrings {
    totalLabel: string;
    completedLabel: string;
    thisSessionLabel: string;
    currentWindowHint: string;
    infoTitle: string;
    infoText: string;
    storageHint: string;
    liveLabel: string;
    inactiveLabel: string;
}

export interface WebviewState {
    total: string;
    sessionCount: string;
    completed: string;
    completedCount: string;
    active: string;
    liveLabel: string;
    isLive: boolean;
}

export interface WebviewHtmlOptions {
    cspSource: string;
    nonce: string;
    cssUri: string;
    scriptUri: string;
    state: WebviewState;
    strings: WebviewStrings;
    lang: AppLanguage;
}

export const DEFAULT_WEBVIEW_STRINGS: WebviewStrings = {
    totalLabel: "Total time in IDE",
    completedLabel: "Completed",
    thisSessionLabel: "This session",
    currentWindowHint: "Current window",
    infoTitle: "How time is counted",
    infoText: "Time between launches is not counted. If several windows are open at once, overlapping time is counted once.",
    storageHint: "Stored locally on this device",
    liveLabel: "Live",
    inactiveLabel: "Inactive"
};

export const PLACEHOLDER = "—";

export function toWebviewState(stats: SessionStats, strings: WebviewStrings, lang: AppLanguage = "en"): WebviewState {
    const isLive = stats.hasActive && stats.activeMs !== null;
    return {
        total: formatTotalDuration(stats.totalMs),
        sessionCount: formatSessionCount(stats.sessionCount, lang),
        completed: formatCompletedDuration(stats.completedMs),
        completedCount: formatSessionCount(stats.completedCount, lang),
        active: isLive ? formatActiveDuration(stats.activeMs) : PLACEHOLDER,
        liveLabel: isLive ? strings.liveLabel : strings.inactiveLabel,
        isLive
    };
}

export function escapeHtml(value: string): string {
    return escapeAttribute(value).replace(/'/g, "&#39;");
}

function escapeAttribute(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

const INFO_ICON = "<svg class=\"note-icon\" viewBox=\"0 0 16 16\" width=\"16\" height=\"16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\"><circle cx=\"8\" cy=\"8\" r=\"6.25\"/><path d=\"M8 7.2v3.4\"/><circle cx=\"8\" cy=\"4.9\" r=\"0.7\" fill=\"currentColor\" stroke=\"none\"/></svg>";
const STORAGE_ICON = "<svg class=\"storage-icon\" viewBox=\"0 0 16 16\" width=\"12\" height=\"12\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M8 1.8 13.2 4.6v6.8L8 14.2 2.8 11.4V4.6L8 1.8Z\"/><path d=\"M2.8 4.6 8 7.4l5.2-2.8M8 7.4v6.8\"/></svg>";

export function buildWebviewHtml(options: WebviewHtmlOptions): string {
    const { cspSource, state, strings, lang } = options;
    const nonce = escapeAttribute(options.nonce);
    const source = escapeAttribute(cspSource);
    const cssUri = escapeAttribute(options.cssUri);
    const scriptUri = escapeAttribute(options.scriptUri);
    const langCode = escapeAttribute(lang);
    const csp = [
        "default-src 'none'",
        `style-src ${source}`,
        `script-src 'nonce-${nonce}'`,
        `img-src ${source} data:`,
        `font-src ${source}`,
        "base-uri 'none'",
        "form-action 'none'"
    ].join("; ");
    const live = state.isLive ? "true" : "false";

    return `<!DOCTYPE html>
<html lang="${langCode}">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="${escapeAttribute(csp)}">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <link rel="stylesheet" href="${cssUri}">
    <title>${escapeHtml(strings.totalLabel)}</title>
</head>
<body>
    <main class="app">
        <section class="hero" aria-labelledby="total-label">
            <div class="hero-top">
                <h1 class="hero-label" id="total-label">${escapeHtml(strings.totalLabel)}</h1>
                <div class="live-indicator" id="live-indicator" data-live="${live}" role="status">
                    <span class="live-dot" aria-hidden="true"></span>
                    <span class="live-text" id="live-label">${escapeHtml(state.liveLabel)}</span>
                </div>
            </div>
            <div class="hero-value" id="total-value">${escapeHtml(state.total)}</div>
            <div class="hero-meta">
                <span class="meta-pill" id="total-sessions">${escapeHtml(state.sessionCount)}</span>
            </div>
        </section>
        <section class="cards">
            <article class="card">
                <h2 class="card-label">${escapeHtml(strings.completedLabel)}</h2>
                <div class="card-value" id="completed-value">${escapeHtml(state.completed)}</div>
                <div class="card-hint" id="completed-sessions">${escapeHtml(state.completedCount)}</div>
            </article>
            <article class="card">
                <h2 class="card-label">${escapeHtml(strings.thisSessionLabel)}</h2>
                <div class="card-value" id="active-value">${escapeHtml(state.active)}</div>
                <div class="card-hint">${escapeHtml(strings.currentWindowHint)}</div>
            </article>
        </section>
        <section class="note" aria-labelledby="note-title">
            ${INFO_ICON}
            <div class="note-body">
                <h2 class="note-title" id="note-title">${escapeHtml(strings.infoTitle)}</h2>
                <p class="note-text">${escapeHtml(strings.infoText)}</p>
                <p class="note-storage">
                    ${STORAGE_ICON}
                    <span>${escapeHtml(strings.storageHint)}</span>
                </p>
            </div>
        </section>
    </main>
    <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>
`;
}
