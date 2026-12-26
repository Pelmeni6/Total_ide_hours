import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import {
    HEARTBEAT_INTERVAL_MS,
    MAX_SAFE_MS,
    STALE_AFTER_MS,
    normalizeActiveSessions,
    normalizeSessions,
    type Session
} from "./model";

export interface StoreOptions {
    now?: () => number;
    pid?: number;
    isProcessAlive?: (pid: number) => boolean;
    autoHeartbeat?: boolean;
    heartbeatIntervalMs?: number;
    staleAfterMs?: number;
    lockTimeoutMs?: number;
    lockStaleMs?: number;
    sweepOnHeartbeat?: boolean;
}

export interface ActiveSessionRecord extends Session {
    id: string;
    startedAt: number;
    lastSeenAt: number;
    pid: number;
}

export interface StoreSnapshot {
    history: Session[];
    active: ActiveSessionRecord[];
}

interface HistoryReadResult {
    sessions: Session[];
    corrupted: boolean;
    exists: boolean;
}

interface ActiveEntry {
    filePath: string;
    record: ActiveSessionRecord | null;
}

const HISTORY_FILE = "history.json";
const ACTIVE_DIR = "active";
const LOCK_DIR = ".lock";
const HISTORY_VERSION = 1;
const ACTIVE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultIsProcessAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) {
        return false;
    }
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
}

export class Store {
    private readonly dir: string;
    private readonly historyPath: string;
    private readonly activeDir: string;
    private readonly lockPath: string;
    private readonly now: () => number;
    private readonly pid: number;
    private readonly isProcessAlive: (pid: number) => boolean;
    private readonly autoHeartbeat: boolean;
    private readonly heartbeatIntervalMs: number;
    private readonly staleAfterMs: number;
    private readonly lockTimeoutMs: number;
    private readonly lockStaleMs: number;
    private readonly sweepOnHeartbeat: boolean;
    private current: ActiveSessionRecord | null = null;
    private timer: NodeJS.Timeout | null = null;

    constructor(storageDir: string, options: StoreOptions = {}) {
        this.dir = path.resolve(storageDir);
        this.historyPath = path.join(this.dir, HISTORY_FILE);
        this.activeDir = path.join(this.dir, ACTIVE_DIR);
        this.lockPath = path.join(this.dir, LOCK_DIR);
        this.now = options.now ?? (() => Date.now());
        this.pid = options.pid ?? process.pid;
        this.isProcessAlive = options.isProcessAlive ?? defaultIsProcessAlive;
        this.autoHeartbeat = options.autoHeartbeat ?? true;
        this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;
        this.staleAfterMs = options.staleAfterMs ?? STALE_AFTER_MS;
        this.lockTimeoutMs = options.lockTimeoutMs ?? 10_000;
        this.lockStaleMs = options.lockStaleMs ?? 5_000;
        this.sweepOnHeartbeat = options.sweepOnHeartbeat ?? true;
    }

    get storageDir(): string {
        return this.dir;
    }

    getCurrentSession(): ActiveSessionRecord | null {
        return this.current === null ? null : { ...this.current };
    }

    async startSession(): Promise<ActiveSessionRecord> {
        if (this.current !== null) {
            return { ...this.current };
        }
        const time = this.currentTime();
        const record: ActiveSessionRecord = {
            id: randomUUID(),
            startedAt: time,
            lastSeenAt: time,
            pid: this.pid
        };
        this.current = record;
        try {
            await this.writeActiveFile(record);
        } catch (error) {
            this.current = null;
            throw error;
        }
        this.startTimer();
        return { ...record };
    }

    async heartbeat(): Promise<ActiveSessionRecord | null> {
        const record = this.current;
        if (record === null) {
            return null;
        }
        this.advanceLastSeen(record);
        await this.writeActiveFile(record);
        if (this.current !== record) {
            await fs.rm(this.activeFilePath(record.id), { force: true }).catch(() => undefined);
            return null;
        }
        if (this.sweepOnHeartbeat) {
            await this.recoverStaleSessions();
        }
        return { ...record };
    }

    async recoverStaleSessions(): Promise<Session[]> {
        const recovered: Session[] = [];
        const entries = await this.readActiveEntries();
        const now = this.currentTime();
        for (const entry of entries) {
            const record = entry.record;
            if (record === null) {
                await fs.rm(entry.filePath, { force: true }).catch(() => undefined);
                continue;
            }
            if (this.current !== null && record.id === this.current.id) {
                continue;
            }
            if (!this.shouldRecover(record, now)) {
                continue;
            }
            if (record.lastSeenAt > record.startedAt) {
                const session: Session = {
                    id: record.id,
                    startedAt: record.startedAt,
                    lastSeenAt: record.lastSeenAt
                };
                const added = await this.appendCompletedSessions([session]);
                recovered.push(...added);
            }
            await fs.rm(entry.filePath, { force: true }).catch(() => undefined);
        }
        return recovered;
    }

    async appendCompletedSessions(sessions: readonly Session[]): Promise<Session[]> {
        const incoming = normalizeSessions(sessions);
        if (incoming.length === 0) {
            return [];
        }
        return this.withLock(async () => {
            const existing = await this.readHistoryFile();
            if (existing.corrupted) {
                await this.backupCorruptedHistory();
            }
            const merged = normalizeSessions([...existing.sessions, ...incoming]);
            const added = merged.slice(existing.sessions.length);
            const changed = existing.corrupted
                || !existing.exists
                || JSON.stringify(merged) !== JSON.stringify(existing.sessions);
            if (changed) {
                await this.writeHistoryFile(merged);
            }
            return added;
        });
    }

    async finalizeCurrent(): Promise<Session | null> {
        const record = this.current;
        if (record === null) {
            return null;
        }
        this.stopTimer();
        this.current = null;
        this.advanceLastSeen(record);
        const session: Session = {
            id: record.id,
            startedAt: record.startedAt,
            lastSeenAt: record.lastSeenAt
        };
        try {
            if (record.lastSeenAt > record.startedAt) {
                await this.appendCompletedSessions([session]);
            }
        } catch (error) {
            this.current = record;
            this.startTimer();
            throw error;
        }
        await fs.rm(this.activeFilePath(record.id), { force: true }).catch(() => undefined);
        return record.lastSeenAt > record.startedAt ? session : null;
    }

    async getSnapshot(): Promise<StoreSnapshot> {
        const history = await this.readHistoryFile();
        const entries = await this.readActiveEntries();
        const byId = new Map<string, ActiveSessionRecord>();
        for (const entry of entries) {
            const record = entry.record;
            if (record === null) {
                continue;
            }
            const ownCurrent = this.current !== null && record.id === this.current.id;
            if (!this.isProcessAlive(record.pid) && !ownCurrent) {
                continue;
            }
            const existing = byId.get(record.id);
            if (existing === undefined || record.lastSeenAt > existing.lastSeenAt) {
                byId.set(record.id, record);
            }
        }
        if (this.current !== null) {
            const existing = byId.get(this.current.id);
            if (existing === undefined || this.current.lastSeenAt > existing.lastSeenAt) {
                byId.set(this.current.id, { ...this.current });
            }
        }
        return {
            history: history.sessions,
            active: Array.from(byId.values())
        };
    }

    stopHeartbeat(): void {
        this.stopTimer();
    }

    dispose(): void {
        this.stopTimer();
    }

    private currentTime(): number {
        const value = this.now();
        if (!Number.isFinite(value)) {
            return Date.now();
        }
        return Math.min(MAX_SAFE_MS, Math.max(0, Math.trunc(value)));
    }

    private advanceLastSeen(record: ActiveSessionRecord): void {
        const time = this.currentTime();
        if (time > record.lastSeenAt) {
            record.lastSeenAt = Math.min(MAX_SAFE_MS, time);
        }
        if (record.lastSeenAt < record.startedAt) {
            record.lastSeenAt = record.startedAt;
        }
    }

    private shouldRecover(record: ActiveSessionRecord, now: number): boolean {
        if (!this.isProcessAlive(record.pid)) {
            return true;
        }
        return now - record.lastSeenAt > this.staleAfterMs;
    }

    private startTimer(): void {
        this.stopTimer();
        if (!this.autoHeartbeat || this.heartbeatIntervalMs <= 0) {
            return;
        }
        this.timer = setInterval(() => {
            void this.heartbeat().catch(() => undefined);
        }, this.heartbeatIntervalMs);
        this.timer.unref?.();
    }

    private stopTimer(): void {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    private activeFilePath(id: string): string {
        return path.join(this.activeDir, `${id}.json`);
    }

    private parseActiveRecord(raw: unknown): ActiveSessionRecord | null {
        if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
            return null;
        }
        const source = raw as Record<string, unknown>;
        const normalized = normalizeActiveSessions([source]);
        if (normalized.length === 0) {
            return null;
        }
        const session = normalized[0];
        if (session.id === undefined || !ACTIVE_ID_PATTERN.test(session.id)) {
            return null;
        }
        const pid = typeof source.pid === "number" && Number.isInteger(source.pid) && source.pid > 0
            ? source.pid
            : -1;
        return {
            id: session.id,
            startedAt: session.startedAt,
            lastSeenAt: session.lastSeenAt,
            pid
        };
    }

    private async readActiveEntries(): Promise<ActiveEntry[]> {
        let names: string[];
        try {
            names = await fs.readdir(this.activeDir);
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code === "ENOENT" || code === "ENOTDIR") {
                return [];
            }
            return [];
        }
        const entries: ActiveEntry[] = [];
        for (const name of names) {
            if (!name.endsWith(".json")) {
                continue;
            }
            const filePath = path.join(this.activeDir, name);
            let record: ActiveSessionRecord | null = null;
            try {
                const text = await fs.readFile(filePath, "utf8");
                record = this.parseActiveRecord(JSON.parse(text));
            } catch {
                record = null;
            }
            entries.push({ filePath, record });
        }
        return entries;
    }

    private async writeActiveFile(record: ActiveSessionRecord): Promise<void> {
        await this.atomicWrite(this.activeFilePath(record.id), JSON.stringify(record));
    }

    private async readHistoryFile(): Promise<HistoryReadResult> {
        let text: string;
        try {
            text = await fs.readFile(this.historyPath, "utf8");
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code === "ENOENT") {
                return { sessions: [], corrupted: false, exists: false };
            }
            return { sessions: [], corrupted: true, exists: false };
        }
        try {
            const parsed: unknown = JSON.parse(text);
            return { sessions: normalizeSessions(parsed), corrupted: false, exists: true };
        } catch {
            return { sessions: [], corrupted: true, exists: true };
        }
    }

    private async backupCorruptedHistory(): Promise<void> {
        try {
            const stamp = new Date().toISOString().replace(/[:.]/g, "-");
            const backupName = `history.corrupt-${stamp}-${randomUUID().slice(0, 8)}.json`;
            await fs.copyFile(this.historyPath, path.join(this.dir, backupName));
        } catch {
            // A failed backup must not prevent recording new sessions.
        }
    }

    private async writeHistoryFile(sessions: Session[]): Promise<void> {
        const payload = JSON.stringify({ version: HISTORY_VERSION, sessions }, null, 2) + "\n";
        await this.atomicWrite(this.historyPath, payload);
    }

    private async atomicWrite(filePath: string, data: string): Promise<void> {
        const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        await fs.writeFile(tempPath, data, "utf8");
        let lastError: unknown;
        for (let attempt = 0; attempt < 5; attempt += 1) {
            try {
                await fs.rename(tempPath, filePath);
                return;
            } catch (error) {
                lastError = error;
                await delay(10 * (attempt + 1));
            }
        }
        await fs.rm(tempPath, { force: true }).catch(() => undefined);
        throw lastError instanceof Error ? lastError : new Error("Failed to replace file");
    }

    private async withLock<T>(task: () => Promise<T>): Promise<T> {
        await fs.mkdir(this.dir, { recursive: true });
        const deadline = Date.now() + this.lockTimeoutMs;
        let acquired = false;
        while (!acquired) {
            try {
                await fs.mkdir(this.lockPath);
                acquired = true;
            } catch (error) {
                const code = (error as NodeJS.ErrnoException).code;
                if (code !== "EEXIST") {
                    throw error;
                }
                try {
                    const stat = await fs.stat(this.lockPath);
                    if (Date.now() - stat.mtimeMs > this.lockStaleMs) {
                        await fs.rm(this.lockPath, { recursive: true, force: true });
                        continue;
                    }
                } catch {
                    continue;
                }
                if (Date.now() > deadline) {
                    throw new Error("Timed out waiting for the history lock");
                }
                await delay(5 + Math.floor(Math.random() * 10));
            }
        }
        try {
            return await task();
        } finally {
            await fs.rm(this.lockPath, { recursive: true, force: true }).catch(() => undefined);
        }
    }
}
