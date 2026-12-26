import { randomBytes, randomUUID } from "node:crypto";
import * as vscode from "vscode";
import {
    computeStats,
    formatActiveDuration,
    formatCompletedDuration,
    formatTotalDuration,
    type AppLanguage,
    type SessionStats
} from "./model";
import { Store, type ActiveSessionRecord, type StoreSnapshot } from "./store";
import {
    buildWebviewHtml,
    toWebviewState,
    type WebviewState,
    type WebviewStrings
} from "./webview";

export interface TimeInIdeApi {
    readonly storageDir: string;
    getSnapshot(): Promise<StoreSnapshot>;
    getStats(): Promise<SessionStats>;
    getCurrentSession(): ActiveSessionRecord | null;
}

const TICK_INTERVAL_MS = 1_000;
const OPEN_PANEL_COMMAND = "totalIdeHours.openPanel";

let activeController: TimeInIdeController | undefined;

function currentLanguage(): AppLanguage {
    return vscode.env.language.toLowerCase().startsWith("ru") ? "ru" : "en";
}

function localizedStrings(): WebviewStrings {
    return {
        totalLabel: vscode.l10n.t("Total time in IDE"),
        completedLabel: vscode.l10n.t("Completed"),
        thisSessionLabel: vscode.l10n.t("This session"),
        currentWindowHint: vscode.l10n.t("Current window"),
        infoTitle: vscode.l10n.t("How time is counted"),
        infoText: vscode.l10n.t("Time between launches is not counted. If several windows are open at once, overlapping time is counted once."),
        storageHint: vscode.l10n.t("Stored locally on this device"),
        liveLabel: vscode.l10n.t("Live"),
        inactiveLabel: vscode.l10n.t("Inactive")
    };
}

function createNonce(): string {
    return randomBytes(16).toString("hex");
}

function isReadyMessage(message: unknown): boolean {
    return typeof message === "object"
        && message !== null
        && (message as { type?: unknown }).type === "ready";
}

class TimeInIdeController implements vscode.WebviewViewProvider, vscode.Disposable {
    static readonly viewType = "timeInIde.view";

    private readonly store: Store;
    private readonly statusBar: vscode.StatusBarItem;
    private readonly lang: AppLanguage = currentLanguage();
    private readonly strings: WebviewStrings = localizedStrings();
    private readonly viewDisposables: vscode.Disposable[] = [];
    private view: vscode.WebviewView | undefined;
    private viewStates = new WeakSet<vscode.WebviewView>();
    private current: ActiveSessionRecord | null = null;
    private lastSnapshot: StoreSnapshot = { history: [], active: [] };
    private ticker: NodeJS.Timeout | undefined;
    private refreshSeq = 0;
    private disposed = false;
    private shutdownPromise: Promise<void> | undefined;
    private lastStatusText = "";

    constructor(private readonly context: vscode.ExtensionContext, storageDir: string) {
        this.store = new Store(storageDir);
        this.statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
        this.statusBar.name = vscode.l10n.t("Time in IDE");
        this.statusBar.command = OPEN_PANEL_COMMAND;
        this.statusBar.text = "$(clock) —";
    }

    get storageDir(): string {
        return this.store.storageDir;
    }

    async initialize(): Promise<void> {
        try {
            await this.store.recoverStaleSessions();
        } catch (error) {
            console.error("Time in IDE: failed to recover stale sessions", error);
        }
        try {
            this.current = await this.store.startSession();
        } catch (error) {
            console.error("Time in IDE: failed to start session", error);
            const now = Date.now();
            this.current = {
                id: randomUUID(),
                startedAt: now,
                lastSeenAt: now,
                pid: process.pid
            };
        }
        this.statusBar.show();
        await this.refresh();
        this.ticker = setInterval(() => {
            void this.refresh();
        }, TICK_INTERVAL_MS);
        this.ticker.unref?.();
    }

    resolveWebviewView(webviewView: vscode.WebviewView): void {
        this.disposeView();
        this.view = webviewView;
        this.viewStates.add(webviewView);
        const mediaRoot = vscode.Uri.joinPath(this.context.extensionUri, "media");
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [mediaRoot]
        };
        const state = toWebviewState(this.computeFromSnapshot(this.lastSnapshot), this.strings, this.lang);
        webviewView.webview.html = buildWebviewHtml({
            cspSource: webviewView.webview.cspSource,
            nonce: createNonce(),
            cssUri: webviewView.webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, "main.css")).toString(),
            scriptUri: webviewView.webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, "main.js")).toString(),
            state,
            strings: this.strings,
            lang: this.lang
        });
        this.viewDisposables.push(
            webviewView.onDidChangeVisibility(() => {
                if (webviewView.visible) {
                    void this.refresh();
                }
            }),
            webviewView.onDidDispose(() => {
                if (this.view === webviewView) {
                    this.disposeView();
                }
            }),
            webviewView.webview.onDidReceiveMessage((message: unknown) => {
                if (isReadyMessage(message)) {
                    void this.refresh();
                }
            })
        );
        void this.refresh();
    }

    async getSnapshot(): Promise<StoreSnapshot> {
        return this.store.getSnapshot();
    }

    async getStats(): Promise<SessionStats> {
        const snapshot = await this.store.getSnapshot();
        return this.computeFromSnapshot(snapshot);
    }

    getCurrentSession(): ActiveSessionRecord | null {
        return this.current === null ? null : { ...this.current };
    }

    dispose(): void {
        if (this.shutdownPromise !== undefined) {
            return;
        }
        this.disposed = true;
        this.stopTicker();
        this.disposeView();
        this.store.stopHeartbeat();
        this.statusBar.hide();
    }

    shutdown(): Promise<void> {
        if (this.shutdownPromise === undefined) {
            this.shutdownPromise = this.performShutdown();
        }
        return this.shutdownPromise;
    }

    private async performShutdown(): Promise<void> {
        this.disposed = true;
        this.stopTicker();
        this.disposeView();
        this.statusBar.hide();
        this.store.stopHeartbeat();
        try {
            await this.store.finalizeCurrent();
        } catch (error) {
            console.error("Time in IDE: failed to finalize session", error);
        }
        this.statusBar.dispose();
    }

    private stopTicker(): void {
        if (this.ticker !== undefined) {
            clearInterval(this.ticker);
            this.ticker = undefined;
        }
    }

    private disposeView(): void {
        for (const disposable of this.viewDisposables.splice(0)) {
            disposable.dispose();
        }
        this.view = undefined;
    }

    private computeFromSnapshot(snapshot: StoreSnapshot): SessionStats {
        const current = this.current;
        return computeStats({
            history: snapshot.history,
            active: snapshot.active,
            currentId: current?.id,
            currentStartedAt: current?.startedAt,
            now: Date.now()
        });
    }

    private async refresh(): Promise<void> {
        if (this.disposed) {
            return;
        }
        const seq = ++this.refreshSeq;
        let snapshot: StoreSnapshot;
        try {
            snapshot = await this.store.getSnapshot();
        } catch (error) {
            console.error("Time in IDE: failed to read snapshot", error);
            return;
        }
        if (this.disposed || seq !== this.refreshSeq) {
            return;
        }
        this.lastSnapshot = snapshot;
        const stats = this.computeFromSnapshot(snapshot);
        this.updateStatusBar(stats);
        if (this.view !== undefined && this.view.visible) {
            this.postState(toWebviewState(stats, this.strings, this.lang));
        }
    }

    private updateStatusBar(stats: SessionStats): void {
        const total = formatTotalDuration(stats.totalMs);
        const text = `$(clock) ${total}`;
        if (text !== this.lastStatusText) {
            this.statusBar.text = text;
            this.lastStatusText = text;
        }
        const completed = formatCompletedDuration(stats.completedMs);
        const active = stats.hasActive && stats.activeMs !== null
            ? formatActiveDuration(stats.activeMs)
            : "—";
        this.statusBar.tooltip = vscode.l10n.t(
            "Time in IDE — Total: {0}, Completed: {1}, This session: {2}",
            total,
            completed,
            active
        );
    }

    private postState(state: WebviewState): void {
        const view = this.view;
        if (view === undefined || !this.viewStates.has(view)) {
            return;
        }
        void Promise.resolve(view.webview.postMessage({ type: "state", state })).catch(() => undefined);
    }
}

export async function activate(context: vscode.ExtensionContext): Promise<TimeInIdeApi> {
    const controller = new TimeInIdeController(context, context.globalStorageUri.fsPath);
    activeController = controller;
    await controller.initialize();
    context.subscriptions.push(
        controller,
        vscode.window.registerWebviewViewProvider(TimeInIdeController.viewType, controller, {
            webviewOptions: { retainContextWhenHidden: false }
        }),
        vscode.commands.registerCommand(OPEN_PANEL_COMMAND, async () => {
            await vscode.commands.executeCommand(`${TimeInIdeController.viewType}.focus`);
        })
    );
    return {
        storageDir: controller.storageDir,
        getSnapshot: () => controller.getSnapshot(),
        getStats: () => controller.getStats(),
        getCurrentSession: () => controller.getCurrentSession()
    };
}

export async function deactivate(): Promise<void> {
    const controller = activeController;
    activeController = undefined;
    if (controller !== undefined) {
        await controller.shutdown();
    }
}
