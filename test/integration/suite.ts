import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";

interface ActiveRecord {
    id: string;
    startedAt: number;
    lastSeenAt: number;
    pid: number;
}

interface Stats {
    totalMs: number;
    completedMs: number;
    activeMs: number | null;
    sessionCount: number;
    completedCount: number;
    liveCount: number;
    hasActive: boolean;
}

interface Api {
    storageDir: string;
    getSnapshot(): Promise<{ history: unknown[]; active: ActiveRecord[] }>;
    getStats(): Promise<Stats>;
    getCurrentSession(): ActiveRecord | null;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function run(): Promise<void> {
    const extension = vscode.extensions.getExtension<Api>("Pelmeni6.total-ide-hours");
    assert.ok(extension, "Time in IDE extension should be installed in the test host");
    const api = await extension.activate();
    assert.ok(api, "activate() should expose the API");
    assert.equal(extension.isActive, true);

    const commands = await vscode.commands.getCommands(true);
    assert.ok(commands.includes("totalIdeHours.openPanel"), "open panel command should be registered");

    const current = api.getCurrentSession();
    assert.ok(current !== null && typeof current.id === "string", "a live window session should exist");
    assert.ok(current.startedAt > 0 && current.lastSeenAt >= current.startedAt);

    const snapshot = await api.getSnapshot();
    assert.ok(snapshot.active.some((entry) => entry.id === current.id), "own session should be listed as active");
    assert.ok(path.isAbsolute(api.storageDir) && api.storageDir.length > 0);

    const stats = await api.getStats();
    assert.equal(stats.hasActive, true);
    assert.ok(stats.sessionCount >= 1);
    assert.ok(stats.liveCount >= 1);
    assert.ok(stats.activeMs !== null && stats.activeMs >= 0);
    assert.ok(stats.totalMs >= stats.activeMs);

    await vscode.commands.executeCommand("totalIdeHours.openPanel");
    await sleep(2500);

    const later = await api.getStats();
    assert.ok(later.activeMs !== null && stats.activeMs !== null);
    assert.ok(later.activeMs >= stats.activeMs, "live session should keep growing");
    assert.ok(later.totalMs >= stats.totalMs);

    const activeFiles = await fs.readdir(path.join(api.storageDir, "active"));
    assert.ok(activeFiles.includes(`${current.id}.json`), "active session file should be persisted");
}
