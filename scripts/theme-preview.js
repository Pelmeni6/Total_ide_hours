"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { computeStats } = require("../out/src/model");
const { buildWebviewHtml, toWebviewState, DEFAULT_WEBVIEW_STRINGS } = require("../out/src/webview");

const root = path.resolve(__dirname, "..");
const outDir = path.join(root, ".preview");
const css = fs.readFileSync(path.join(root, "media", "main.css"), "utf8");

const themes = {
    light: {
        "sideBar.background": "#f8f8f8",
        "foreground": "#3b3b3b",
        "descriptionForeground": "#6c6c6c",
        "editorWidget.background": "#ffffff",
        "widget.border": "#d4d4d4",
        "panel.border": "#e5e5e5",
        "focusBorder": "#005fb8",
        "badge.background": "#005fb8",
        "badge.foreground": "#ffffff",
        "charts.green": "#388a34"
    },
    dark: {
        "sideBar.background": "#181818",
        "foreground": "#cccccc",
        "descriptionForeground": "#9d9d9d",
        "editorWidget.background": "#202020",
        "widget.border": "#3c3c3c",
        "panel.border": "#2b2b2b",
        "focusBorder": "#0078d4",
        "badge.background": "#0078d4",
        "badge.foreground": "#ffffff",
        "charts.green": "#89d185"
    },
    "high-contrast": {
        "sideBar.background": "#000000",
        "foreground": "#ffffff",
        "descriptionForeground": "#ffffff",
        "editorWidget.background": "#000000",
        "widget.border": "#6fc3df",
        "panel.border": "#6fc3df",
        "focusBorder": "#f38518",
        "badge.background": "#000000",
        "badge.foreground": "#ffffff",
        "charts.green": "#3ff23f"
    }
};

function themeCss(theme) {
    const variables = Object.entries(themes[theme])
        .map(([name, value]) => `--vscode-${name.replace(/\./g, "-")}: ${value};`)
        .join("\n    ");
    return `:root {\n    ${variables}\n    --vscode-font-family: "Segoe UI", sans-serif;\n    --vscode-font-size: 13px;\n    --vscode-font-weight: 400;\n}\nhtml, body { background-color: var(--vscode-sideBar-background); }\nbody { display: flex; justify-content: flex-start; }\n`;
}

function renderPage(theme, width, stats, lang) {
    const strings = lang === "ru"
        ? {
            totalLabel: "Общее время в IDE",
            completedLabel: "Завершённые",
            thisSessionLabel: "Эта сессия",
            currentWindowHint: "Текущее окно",
            infoTitle: "Как считается время",
            infoText: "Время между запусками не учитывается. Если открыто несколько окон одновременно, пересекающееся время считается один раз.",
            storageHint: "Хранится локально на этом устройстве",
            liveLabel: "Активно",
            inactiveLabel: "Не активно"
        }
        : DEFAULT_WEBVIEW_STRINGS;
    let html = buildWebviewHtml({
        cspSource: "preview",
        nonce: "preview",
        cssUri: "main.css",
        scriptUri: "main.js",
        state: toWebviewState(stats, strings, lang),
        strings,
        lang
    });
    html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\s*/, "");
    html = html.replace(/<link rel="stylesheet"[^>]*>/, `<style>\n${css}\n${themeCss(theme)}\n.app { width: ${width}px; }\n</style>`);
    html = html.replace(/<script[^>]*><\/script>\s*/, "");
    return html;
}

const now = 1_700_100_000_000;
const liveStats = computeStats({
    history: [
        { id: "a", startedAt: now - 32_400_000, lastSeenAt: now - 28_200_000 },
        { id: "b", startedAt: now - 9_000_000, lastSeenAt: now - 7_100_000 }
    ],
    active: [{ id: "live", startedAt: now - 1_812_000, lastSeenAt: now - 15_000 }],
    currentId: "live",
    now
});
const emptyStats = computeStats({ history: [], active: [], now });

fs.mkdirSync(outDir, { recursive: true });
const outputs = [
    ["preview-light.html", "light", 300, liveStats, "en"],
    ["preview-dark.html", "dark", 300, liveStats, "en"],
    ["preview-high-contrast.html", "high-contrast", 300, liveStats, "en"],
    ["preview-light-ru-empty.html", "light", 200, emptyStats, "ru"],
    ["preview-dark-ru-empty.html", "dark", 200, emptyStats, "ru"]
];
for (const [file, theme, width, stats, lang] of outputs) {
    const html = renderPage(theme, width, stats, lang);
    fs.writeFileSync(path.join(outDir, file), html, "utf8");
    console.log(`wrote .preview/${file}`);
}
