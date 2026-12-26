import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import type { SessionStats } from "../src/model";
import {
    DEFAULT_WEBVIEW_STRINGS,
    PLACEHOLDER,
    buildWebviewHtml,
    escapeHtml,
    toWebviewState,
    type WebviewStrings
} from "../src/webview";

const ROOT = path.resolve(__dirname, "..", "..");

const RUSSIAN_STRINGS: WebviewStrings = {
    totalLabel: "Общее время в IDE",
    completedLabel: "Завершённые",
    thisSessionLabel: "Эта сессия",
    currentWindowHint: "Текущее окно",
    infoTitle: "Как считается время",
    infoText: "Время между запусками не учитывается. Если открыто несколько окон одновременно, пересекающееся время считается один раз.",
    storageHint: "Хранится локально на этом устройстве",
    liveLabel: "Активно",
    inactiveLabel: "Не активно"
};

function makeStats(overrides: Partial<SessionStats> = {}): SessionStats {
    return {
        totalMs: 0,
        completedMs: 0,
        activeMs: null,
        sessionCount: 0,
        completedCount: 0,
        liveCount: 0,
        hasActive: false,
        ...overrides
    };
}

function buildHtml(overrides: Partial<Parameters<typeof buildWebviewHtml>[0]> = {}): string {
    return buildWebviewHtml({
        cspSource: "https://example.vscode-cdn.net",
        nonce: "testnonce123",
        cssUri: "https://example.vscode-cdn.net/media/main.css",
        scriptUri: "https://example.vscode-cdn.net/media/main.js",
        state: toWebviewState(makeStats(), DEFAULT_WEBVIEW_STRINGS, "en"),
        strings: DEFAULT_WEBVIEW_STRINGS,
        lang: "en",
        ...overrides
    });
}

describe("toWebviewState", () => {
    it("renders a clean empty state without NaN or undefined", () => {
        const state = toWebviewState(makeStats(), DEFAULT_WEBVIEW_STRINGS, "en");
        assert.deepEqual(state, {
            total: "0h",
            sessionCount: "0 sessions",
            completed: "0m",
            completedCount: "0 sessions",
            active: PLACEHOLDER,
            liveLabel: "Inactive",
            isLive: false
        });
        const serialized = JSON.stringify(state);
        assert.equal(serialized.includes("NaN"), false);
        assert.equal(serialized.includes("undefined"), false);
    });

    it("renders a live session with formatted values and counts", () => {
        const stats = makeStats({
            totalMs: 5_400_000,
            completedMs: 1_800_000,
            activeMs: 65_000,
            sessionCount: 3,
            completedCount: 2,
            liveCount: 1,
            hasActive: true
        });
        assert.deepEqual(toWebviewState(stats, DEFAULT_WEBVIEW_STRINGS, "en"), {
            total: "1.5h",
            sessionCount: "3 sessions",
            completed: "30m",
            completedCount: "2 sessions",
            active: "1m 5s",
            liveLabel: "Live",
            isLive: true
        });
    });

    it("uses Russian plurals and labels", () => {
        const stats = makeStats({
            totalMs: 3_600_000,
            completedMs: 3_600_000,
            activeMs: 0,
            sessionCount: 3,
            completedCount: 2,
            liveCount: 1,
            hasActive: true
        });
        const state = toWebviewState(stats, RUSSIAN_STRINGS, "ru");
        assert.equal(state.total, "1.0h");
        assert.equal(state.completed, "1h");
        assert.equal(state.active, "0s");
        assert.equal(state.sessionCount, "3 сессии");
        assert.equal(state.completedCount, "2 сессии");
        assert.equal(state.liveLabel, "Активно");
        assert.equal(state.isLive, true);
    });

    it("handles active sessions whose elapsed time is zero or negative", () => {
        const zero = toWebviewState(
            makeStats({ activeMs: 0, hasActive: true, totalMs: 0, sessionCount: 1, liveCount: 1 }),
            DEFAULT_WEBVIEW_STRINGS
        );
        assert.equal(zero.active, "0s");
        assert.equal(zero.isLive, true);
        assert.equal(zero.sessionCount, "1 session");
    });
});

describe("buildWebviewHtml", () => {
    it("uses a strict CSP with a nonce and never allows unsafe sources", () => {
        const html = buildHtml();
        assert.match(html, /<meta http-equiv="Content-Security-Policy" content="[^"]+">/);
        assert.ok(html.includes("default-src 'none'"));
        assert.ok(html.includes("script-src 'nonce-testnonce123'"));
        assert.ok(html.includes("style-src https://example.vscode-cdn.net"));
        assert.ok(html.includes("base-uri 'none'"));
        assert.ok(html.includes("form-action 'none'"));
        assert.equal(html.includes("unsafe-inline"), false);
        assert.equal(html.includes("unsafe-eval"), false);
        assert.equal(html.includes("http://"), false);
    });

    it("loads only external scripts with a nonce and no inline event handlers", () => {
        const html = buildHtml();
        const scripts = html.match(/<script\b[^>]*>/g) ?? [];
        assert.equal(scripts.length, 1);
        assert.ok(scripts[0].includes("nonce=\"testnonce123\""));
        assert.ok(scripts[0].includes("src=\"https://example.vscode-cdn.net/media/main.js\""));
        assert.equal(/<script\b[^>]*>\s*[^<\s]/.test(html), false);
        assert.equal(/\son[a-z]+\s*=/i.test(html), false);
        assert.equal(/javascript:/i.test(html), false);
        assert.ok(html.includes("<link rel=\"stylesheet\" href=\"https://example.vscode-cdn.net/media/main.css\">"));
    });

    it("contains all required UI hooks and labels", () => {
        const html = buildHtml();
        for (const id of [
            "total-label",
            "total-value",
            "total-sessions",
            "live-indicator",
            "live-label",
            "completed-value",
            "completed-sessions",
            "active-value",
            "note-title"
        ]) {
            assert.ok(html.includes(`id="${id}"`), `missing id="${id}"`);
        }
        for (const text of [
            "Total time in IDE",
            "Completed",
            "This session",
            "How time is counted",
            "Time between launches is not counted",
            "Stored locally on this device",
            "0h",
            "0m",
            "0 sessions",
            "Inactive"
        ]) {
            assert.ok(html.includes(text), `missing text: ${text}`);
        }
        assert.equal(html.includes("NaN"), false);
        assert.equal(html.includes("undefined"), false);
        assert.ok(html.includes("data-live=\"false\""));
    });

    it("renders localized Russian content and live state", () => {
        const stats = makeStats({
            totalMs: 2 * 3_600_000,
            completedMs: 3_600_000,
            activeMs: 3_661_000,
            sessionCount: 5,
            completedCount: 4,
            liveCount: 1,
            hasActive: true
        });
        const html = buildHtml({
            state: toWebviewState(stats, RUSSIAN_STRINGS, "ru"),
            strings: RUSSIAN_STRINGS,
            lang: "ru"
        });
        assert.ok(html.includes("lang=\"ru\""));
        assert.ok(html.includes("<title>Общее время в IDE</title>"));
        assert.ok(html.includes("Общее время в IDE"));
        assert.ok(html.includes("Завершённые"));
        assert.ok(html.includes("Эта сессия"));
        assert.ok(html.includes("Как считается время"));
        assert.ok(html.includes("Время между запусками не учитывается"));
        assert.ok(html.includes("Хранится локально на этом устройстве"));
        assert.ok(html.includes(">Активно<"));
        assert.ok(html.includes("data-live=\"true\""));
        assert.ok(html.includes("id=\"total-value\">2.0h<"));
        assert.ok(html.includes("id=\"active-value\">1h 1m<"));
        assert.ok(html.includes("id=\"total-sessions\">5 сессий<"));
        assert.ok(html.includes("id=\"completed-sessions\">4 сессии<"));
    });

    it("escapes dynamic strings and attributes", () => {
        const strings: WebviewStrings = {
            ...DEFAULT_WEBVIEW_STRINGS,
            totalLabel: "A & B <script>alert(1)</script>",
            infoText: "\"quoted\" 'single'"
        };
        const state = toWebviewState(makeStats(), strings, "en");
        const html = buildHtml({ strings, state });
        assert.equal(html.includes("<script>alert(1)</script>"), false);
        assert.ok(html.includes("A &amp; B &lt;script&gt;alert(1)&lt;/script&gt;"));
        assert.ok(html.includes("&quot;quoted&quot; &#39;single&#39;"));
        assert.equal(escapeHtml("<a href=\"x\">'&'</a>"), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
    });

    it("uses currentColor for inline SVG icons", () => {
        const html = buildHtml();
        const svgs = html.match(/<svg\b[^>]*>/g) ?? [];
        assert.ok(svgs.length >= 2);
        for (const svg of svgs) {
            assert.ok(svg.includes("stroke=\"currentColor\"") || svg.includes("fill=\"currentColor\""));
        }
        assert.equal(/fill="#[0-9a-fA-F]/.test(html), false);
        assert.equal(/stroke="#[0-9a-fA-F]/.test(html), false);
    });
});

describe("webview assets and manifest", () => {
    it("uses only VS Code CSS variables and no hardcoded colors", async () => {
        const css = await fs.readFile(path.join(ROOT, "media", "main.css"), "utf8");
        assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(css), false, "hex colors are not allowed");
        assert.equal(/\brgba?\s*\(/.test(css), false, "rgb()/rgba() colors are not allowed");
        assert.equal(/\bhsla?\s*\(/.test(css), false, "hsl()/hsla() colors are not allowed");
        const variables = Array.from(css.matchAll(/var\(\s*--([a-zA-Z0-9-]+)/g), (match) => match[1]);
        assert.ok(variables.length > 20);
        for (const name of variables) {
            assert.ok(name.startsWith("vscode-"), `non VS Code variable used: --${name}`);
        }
        for (const expected of [
            "--vscode-foreground",
            "--vscode-descriptionForeground",
            "--vscode-editorWidget-background",
            "--vscode-widget-border",
            "--vscode-focusBorder",
            "--vscode-badge-background",
            "--vscode-badge-foreground",
            "--vscode-charts-green"
        ]) {
            assert.ok(css.includes(expected), `missing theme variable ${expected}`);
        }
        assert.ok(css.includes("@container"));
        assert.ok(css.includes("prefers-reduced-motion"));
    });

    it("keeps the webview script free of HTML injection sinks", async () => {
        const script = await fs.readFile(path.join(ROOT, "media", "main.js"), "utf8");
        for (const forbidden of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function", "onclick"]) {
            assert.equal(script.includes(forbidden), false, `forbidden sink in main.js: ${forbidden}`);
        }
        assert.ok(script.includes("textContent"));
        assert.ok(script.includes("acquireVsCodeApi"));
        assert.ok(script.includes("addEventListener(\"message\""));
        assert.ok(script.includes("postMessage({ type: \"ready\" })"));
    });

    it("ships a single-color activity bar icon", async () => {
        const icon = await fs.readFile(path.join(ROOT, "media", "activity-icon.svg"), "utf8");
        assert.ok(icon.includes("currentColor"));
        assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(icon), false);
        assert.ok(icon.includes("viewBox=\"0 0 24 24\""));
    });

    it("declares activation, view, command and localizations in the manifest", async () => {
        const manifest = JSON.parse(await fs.readFile(path.join(ROOT, "package.json"), "utf8")) as {
            activationEvents: string[];
            main: string;
            contributes: {
                viewsContainers: { activitybar: Array<{ id: string; icon: string }> };
                views: Record<string, Array<{ id: string; type: string }>>;
                commands: Array<{ command: string }>;
            };
            scripts: Record<string, string>;
        };
        assert.deepEqual(manifest.activationEvents, ["onStartupFinished"]);
        assert.equal(manifest.contributes.views.timeInIde[0].type, "webview");
        assert.equal(manifest.contributes.views.timeInIde[0].id, "timeInIde.view");
        assert.ok(manifest.contributes.viewsContainers.activitybar.some((entry) => entry.id === "timeInIde"));
        assert.ok(manifest.contributes.commands.some((entry) => entry.command === "totalIdeHours.openPanel"));
        for (const script of ["compile", "watch", "test", "package"]) {
            assert.equal(typeof manifest.scripts[script], "string", `missing script ${script}`);
        }
        for (const asset of ["media/activity-icon.svg", "media/main.css", "media/main.js"]) {
            await fs.access(path.join(ROOT, asset));
        }
        await fs.access(path.join(ROOT, manifest.main));
    });

    it("provides Marketplace metadata and a 128x128 png icon", async () => {
        const manifest = JSON.parse(await fs.readFile(path.join(ROOT, "package.json"), "utf8")) as {
            publisher: string;
            icon: string;
            license: string;
            repository: { url: string };
        };
        assert.equal(typeof manifest.publisher, "string");
        assert.ok(manifest.publisher.length > 0);
        assert.notEqual(manifest.publisher, "local", "set a real Marketplace publisher id before publishing");
        assert.equal(manifest.license, "MIT");
        assert.ok(manifest.repository.url.includes("github.com"));
        const png = await fs.readFile(path.join(ROOT, manifest.icon));
        assert.deepEqual(Array.from(png.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        assert.equal(png.readUInt32BE(16), 128);
        assert.equal(png.readUInt32BE(20), 128);
    });

    it("keeps English and Russian manifest and runtime localization keys in sync", async () => {
        const packageJson = await fs.readFile(path.join(ROOT, "package.json"), "utf8");
        const placeholders = Array.from(packageJson.matchAll(/%([^%"]+)%/g), (match) => match[1]);
        assert.ok(placeholders.length > 0);
        const nlsEn = JSON.parse(await fs.readFile(path.join(ROOT, "package.nls.json"), "utf8")) as Record<string, string>;
        const nlsRu = JSON.parse(await fs.readFile(path.join(ROOT, "package.nls.ru.json"), "utf8")) as Record<string, string>;
        assert.deepEqual(Object.keys(nlsEn).sort(), Object.keys(nlsRu).sort());
        for (const key of placeholders) {
            assert.equal(typeof nlsEn[key], "string", `missing English manifest string ${key}`);
            assert.equal(typeof nlsRu[key], "string", `missing Russian manifest string ${key}`);
        }

        const bundleEn = JSON.parse(await fs.readFile(path.join(ROOT, "l10n", "bundle.l10n.json"), "utf8")) as Record<string, string>;
        const bundleRu = JSON.parse(await fs.readFile(path.join(ROOT, "l10n", "bundle.l10n.ru.json"), "utf8")) as Record<string, string>;
        assert.deepEqual(Object.keys(bundleEn).sort(), Object.keys(bundleRu).sort());
        const extensionSource = await fs.readFile(path.join(ROOT, "src", "extension.ts"), "utf8");
        const usedKeys = new Set(Array.from(extensionSource.matchAll(/l10n\.t\(\s*"([^"]+)"/g), (match) => match[1]));
        assert.ok(usedKeys.size >= 10);
        for (const key of usedKeys) {
            assert.equal(bundleEn[key], key, `default bundle must map ${key} to itself`);
            assert.equal(typeof bundleRu[key], "string", `missing Russian translation for ${key}`);
            assert.ok(bundleRu[key].length > 0);
        }
        for (const key of Object.keys(bundleEn)) {
            assert.ok(usedKeys.has(key), `unused localization key: ${key}`);
        }
    });
});
