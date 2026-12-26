import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import { computeStats, type Session } from "../src/model";
import { Store } from "../src/store";

const SECOND = 1_000;
const MINUTE = 60_000;
const BASE = 1_700_000_000_000;
const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "total-ide-hours-"));
    tempDirs.push(dir);
    return dir;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readHistoryFile(dir: string): Promise<{ version: number; sessions: Session[] }> {
    const text = await fs.readFile(path.join(dir, "history.json"), "utf8");
    return JSON.parse(text) as { version: number; sessions: Session[] };
}

async function listActiveFiles(dir: string): Promise<string[]> {
    try {
        return (await fs.readdir(path.join(dir, "active"))).filter((name) => name.endsWith(".json"));
    } catch {
        return [];
    }
}

async function pathExists(target: string): Promise<boolean> {
    try {
        await fs.access(target);
        return true;
    } catch {
        return false;
    }
}

afterEach(async () => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop();
        if (dir !== undefined) {
            await fs.rm(dir, { recursive: true, force: true });
        }
    }
});

describe("Store sessions and persistence", () => {
    it("persists a finalized session across activations and keeps the gap out", async () => {
        const dir = await makeTempDir();
        let clock = BASE;
        const first = new Store(dir, { now: () => clock, autoHeartbeat: false });
        const session = await first.startSession();
        assert.equal(session.startedAt, BASE);
        assert.equal(session.lastSeenAt, BASE);
        assert.equal((await listActiveFiles(dir)).length, 1);

        clock = BASE + 10 * SECOND;
        const completed = await first.finalizeCurrent();
        assert.deepEqual(completed, { id: session.id, startedAt: BASE, lastSeenAt: BASE + 10 * SECOND });
        assert.deepEqual(await listActiveFiles(dir), []);
        const stored = await readHistoryFile(dir);
        assert.equal(stored.version, 1);
        assert.deepEqual(stored.sessions, [{ id: session.id, startedAt: BASE, lastSeenAt: BASE + 10 * SECOND }]);

        clock = BASE + 10 * SECOND + 5 * MINUTE;
        const second = new Store(dir, { now: () => clock, autoHeartbeat: false });
        const before = await second.getSnapshot();
        assert.deepEqual(before.history, stored.sessions);
        assert.deepEqual(before.active, []);

        const nextSession = await second.startSession();
        assert.notEqual(nextSession.id, session.id);
        assert.equal(nextSession.startedAt, clock);
        clock += 20 * SECOND;
        await second.finalizeCurrent();

        const after = await second.getSnapshot();
        assert.equal(after.history.length, 2);
        const stats = computeStats({ history: after.history, active: after.active, now: clock });
        assert.equal(stats.completedMs, 30 * SECOND);
        assert.equal(stats.totalMs, 30 * SECOND);
        assert.equal(stats.sessionCount, 2);
    });

    it("updates lastSeenAt on heartbeat and never moves it backwards", async () => {
        const dir = await makeTempDir();
        let clock = BASE;
        const store = new Store(dir, { now: () => clock, autoHeartbeat: false });
        const started = await store.startSession();

        clock = BASE + 15 * SECOND;
        const hb = await store.heartbeat();
        assert.equal(hb?.lastSeenAt, BASE + 15 * SECOND);
        const fileAfterHeartbeat = JSON.parse(
            await fs.readFile(path.join(dir, "active", `${started.id}.json`), "utf8")
        ) as { lastSeenAt: number; startedAt: number };
        assert.equal(fileAfterHeartbeat.lastSeenAt, BASE + 15 * SECOND);

        clock = BASE + 5 * SECOND;
        const backwards = await store.heartbeat();
        assert.equal(backwards?.lastSeenAt, BASE + 15 * SECOND);

        clock = BASE + 30 * SECOND;
        const finalized = await store.finalizeCurrent();
        assert.equal(finalized?.lastSeenAt, BASE + 30 * SECOND);
        const stored = await readHistoryFile(dir);
        assert.equal(stored.sessions.length, 1);
        assert.equal(stored.sessions[0].lastSeenAt, BASE + 30 * SECOND);
    });

    it("drops a zero-length session and removes its active file", async () => {
        const dir = await makeTempDir();
        const store = new Store(dir, { now: () => BASE, autoHeartbeat: false });
        await store.startSession();
        const finalized = await store.finalizeCurrent();
        assert.equal(finalized, null);
        assert.equal(await pathExists(path.join(dir, "history.json")), false);
        assert.deepEqual(await listActiveFiles(dir), []);
        const snapshot = await store.getSnapshot();
        assert.deepEqual(snapshot.history, []);
        assert.deepEqual(snapshot.active, []);
    });

    it("runs the heartbeat on a timer and persists progress", async () => {
        const dir = await makeTempDir();
        const store = new Store(dir, {
            now: () => Date.now(),
            heartbeatIntervalMs: 15,
            autoHeartbeat: true,
            sweepOnHeartbeat: false
        });
        const started = await store.startSession();
        await sleep(90);
        store.stopHeartbeat();
        const raw = JSON.parse(
            await fs.readFile(path.join(dir, "active", `${started.id}.json`), "utf8")
        ) as { lastSeenAt: number };
        assert.ok(raw.lastSeenAt > started.lastSeenAt, "heartbeat timer should advance lastSeenAt");
        await store.finalizeCurrent();
    });

    it("handles a clock that goes back before the session start", async () => {
        const dir = await makeTempDir();
        let clock = BASE;
        const store = new Store(dir, { now: () => clock, autoHeartbeat: false });
        await store.startSession();
        clock = BASE - 5 * SECOND;
        const hb = await store.heartbeat();
        assert.equal(hb?.lastSeenAt, BASE);
        const finalized = await store.finalizeCurrent();
        assert.equal(finalized, null);
        assert.deepEqual(await listActiveFiles(dir), []);

        clock = BASE;
        const second = new Store(dir, { now: () => clock, autoHeartbeat: false });
        const session = await second.startSession();
        clock = BASE + 10 * SECOND;
        await second.heartbeat();
        clock = BASE + 3 * SECOND;
        const result = await second.finalizeCurrent();
        assert.deepEqual(result, { id: session.id, startedAt: BASE, lastSeenAt: BASE + 10 * SECOND });
        const stats = computeStats({ history: (await second.getSnapshot()).history, now: clock });
        assert.equal(stats.completedMs, 10 * SECOND);
    });

    it("does not leave an active file behind when heartbeat overlaps finalize", async () => {
        const dir = await makeTempDir();
        let clock = BASE;
        const store = new Store(dir, { now: () => clock, autoHeartbeat: false });
        await store.startSession();
        const internals = store as unknown as { writeActiveFile(record: unknown): Promise<void> };
        const original = internals.writeActiveFile.bind(store);
        internals.writeActiveFile = async (record: unknown): Promise<void> => {
            await sleep(25);
            await original(record);
        };
        clock = BASE + 5 * SECOND;
        const heartbeat = store.heartbeat();
        clock = BASE + 6 * SECOND;
        const finalize = store.finalizeCurrent();
        await Promise.all([heartbeat, finalize]);
        assert.deepEqual(await listActiveFiles(dir), []);
        const stored = await readHistoryFile(dir);
        assert.equal(stored.sessions.length, 1);
        assert.equal(stored.sessions[0].lastSeenAt, BASE + 6 * SECOND);
    });

    it("ignores finalize and heartbeat calls without an active session", async () => {
        const dir = await makeTempDir();
        const store = new Store(dir, { now: () => BASE, autoHeartbeat: false });
        assert.equal(await store.finalizeCurrent(), null);
        assert.equal(await store.heartbeat(), null);
        assert.equal(store.getCurrentSession(), null);
        const started = await store.startSession();
        const again = await store.startSession();
        assert.deepEqual(again, started);
        await store.finalizeCurrent();
    });
});

describe("Store crash recovery and stale sessions", () => {
    it("recovers a crashed session only up to lastSeenAt without idle time", async () => {
        const dir = await makeTempDir();
        let crashClock = BASE;
        const deadPids = new Set<number>([4242]);
        const crashed = new Store(dir, {
            now: () => crashClock,
            pid: 4242,
            isProcessAlive: (pid) => !deadPids.has(pid),
            autoHeartbeat: false
        });
        const started = await crashed.startSession();
        crashClock = BASE + 20 * SECOND;
        await crashed.heartbeat();
        crashed.dispose();
        assert.deepEqual(await listActiveFiles(dir), [`${started.id}.json`]);

        const reopenTime = BASE + 200 * SECOND;
        const revived = new Store(dir, {
            now: () => reopenTime,
            pid: 5555,
            isProcessAlive: (pid) => pid === 5555,
            autoHeartbeat: false
        });
        const recovered = await revived.recoverStaleSessions();
        assert.deepEqual(recovered, [{ id: started.id, startedAt: BASE, lastSeenAt: BASE + 20 * SECOND }]);
        assert.deepEqual(await listActiveFiles(dir), []);

        const next = await revived.startSession();
        assert.equal(next.startedAt, reopenTime);
        let currentTime = reopenTime + 5 * SECOND;
        const reopened = new Store(dir, {
            now: () => currentTime,
            pid: 5555,
            isProcessAlive: (pid) => pid === 5555,
            autoHeartbeat: false
        });
        const snapshot = await reopened.getSnapshot();
        assert.equal(snapshot.history.length, 1);
        assert.equal(snapshot.history[0].lastSeenAt, BASE + 20 * SECOND);
        assert.equal(snapshot.active.length, 1);
        assert.equal(snapshot.active[0].id, next.id);
        const stats = computeStats({
            history: snapshot.history,
            active: snapshot.active,
            currentId: next.id,
            currentStartedAt: next.startedAt,
            now: currentTime
        });
        assert.equal(stats.completedMs, 20 * SECOND);
        assert.equal(stats.activeMs, 5 * SECOND);
        assert.equal(stats.totalMs, 25 * SECOND);
        assert.equal(stats.sessionCount, 2);
        currentTime += SECOND;
    });

    it("discards a crashed session that never left its start time", async () => {
        const dir = await makeTempDir();
        const crashed = new Store(dir, {
            now: () => BASE,
            pid: 4242,
            isProcessAlive: () => false,
            autoHeartbeat: false
        });
        await crashed.startSession();
        const revived = new Store(dir, {
            now: () => BASE + 60 * SECOND,
            pid: 5555,
            isProcessAlive: (pid) => pid === 5555,
            autoHeartbeat: false
        });
        const recovered = await revived.recoverStaleSessions();
        assert.deepEqual(recovered, []);
        assert.deepEqual(await listActiveFiles(dir), []);
        assert.deepEqual((await revived.getSnapshot()).history, []);
    });

    it("recovers stale heartbeats even when the recorded process id is still alive", async () => {
        const dir = await makeTempDir();
        let clock = BASE;
        const first = new Store(dir, {
            now: () => clock,
            pid: 1001,
            isProcessAlive: () => true,
            autoHeartbeat: false
        });
        const started = await first.startSession();
        clock = BASE + 15 * SECOND;
        await first.heartbeat();
        first.dispose();

        clock = BASE + 15 * SECOND + 46 * SECOND;
        const second = new Store(dir, {
            now: () => clock,
            pid: 1002,
            isProcessAlive: () => true,
            autoHeartbeat: false
        });
        const recovered = await second.recoverStaleSessions();
        assert.deepEqual(recovered, [{ id: started.id, startedAt: BASE, lastSeenAt: BASE + 15 * SECOND }]);
        assert.deepEqual(await listActiveFiles(dir), []);
    });

    it("does not finalize or remove live windows owned by other windows", async () => {
        const dir = await makeTempDir();
        let clock = BASE;
        const alive = new Set<number>([111, 222]);
        const options = { now: () => clock, isProcessAlive: (pid: number) => alive.has(pid), autoHeartbeat: false };
        const windowA = new Store(dir, { ...options, pid: 111 });
        const windowB = new Store(dir, { ...options, pid: 222 });

        const sessionA = await windowA.startSession();
        clock = BASE + 20 * SECOND;
        const sessionB = await windowB.startSession();
        clock = BASE + 25 * SECOND;

        assert.deepEqual(await windowB.recoverStaleSessions(), []);
        await windowB.heartbeat();
        assert.equal(await pathExists(path.join(dir, "active", `${sessionA.id}.json`)), true);
        assert.equal(await pathExists(path.join(dir, "history.json")), false);

        const snapshotB = await windowB.getSnapshot();
        assert.equal(snapshotB.active.length, 2);
        assert.deepEqual(snapshotB.active.map((entry) => entry.id).sort(), [sessionA.id, sessionB.id].sort());

        clock = BASE + 30 * SECOND;
        const finalizedA = await windowA.finalizeCurrent();
        assert.equal(finalizedA?.id, sessionA.id);
        const afterA = await windowB.getSnapshot();
        assert.equal(afterA.history.length, 1);
        assert.equal(afterA.history[0].id, sessionA.id);
        assert.equal(afterA.active.length, 1);
        assert.equal(afterA.active[0].id, sessionB.id);
        assert.equal(await pathExists(path.join(dir, "active", `${sessionA.id}.json`)), false);

        clock = BASE + 60 * SECOND;
        await windowB.finalizeCurrent();
        const finalHistory = await readHistoryFile(dir);
        assert.equal(finalHistory.sessions.length, 2);
        assert.deepEqual(await listActiveFiles(dir), []);
    });

    it("unions overlapping windows without double counting", async () => {
        const dir = await makeTempDir();
        let clock = BASE;
        const alive = (): boolean => true;
        const windowA = new Store(dir, { now: () => clock, pid: 111, isProcessAlive: alive, autoHeartbeat: false });
        const windowB = new Store(dir, { now: () => clock, pid: 222, isProcessAlive: alive, autoHeartbeat: false });

        const sessionA = await windowA.startSession();
        clock = BASE + 30 * SECOND;
        const sessionB = await windowB.startSession();

        clock = BASE + 60 * SECOND;
        await windowA.heartbeat();
        await windowA.finalizeCurrent();

        clock = BASE + 90 * SECOND;
        await windowB.heartbeat();
        const liveSnapshot = await windowB.getSnapshot();
        const liveStats = computeStats({
            history: liveSnapshot.history,
            active: liveSnapshot.active,
            currentId: sessionB.id,
            currentStartedAt: sessionB.startedAt,
            now: clock
        });
        assert.equal(liveStats.completedMs, 60 * SECOND);
        assert.equal(liveStats.activeMs, 60 * SECOND);
        assert.equal(liveStats.totalMs, 90 * SECOND);
        assert.equal(liveStats.sessionCount, 2);
        assert.equal(liveStats.liveCount, 1);

        await windowB.finalizeCurrent();
        const stored = await readHistoryFile(dir);
        assert.equal(stored.sessions.length, 2);
        const stats = computeStats({ history: stored.sessions, active: [], now: clock });
        assert.equal(stats.completedMs, 90 * SECOND);
        assert.equal(stats.totalMs, 90 * SECOND);
        assert.equal(stats.sessionCount, 2);
        assert.ok(stored.sessions.some((entry) => entry.id === sessionA.id));
        assert.ok(stored.sessions.some((entry) => entry.id === sessionB.id));
    });
});

describe("Store damaged data handling", () => {
    it("survives a corrupted history file and backs it up before overwriting", async () => {
        const dir = await makeTempDir();
        const corruptedText = "{ this is not valid json";
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(path.join(dir, "history.json"), corruptedText, "utf8");

        let clock = BASE;
        const store = new Store(dir, { now: () => clock, autoHeartbeat: false });
        const empty = await store.getSnapshot();
        assert.deepEqual(empty.history, []);
        assert.deepEqual(empty.active, []);

        await store.startSession();
        clock = BASE + 7 * SECOND;
        await store.finalizeCurrent();

        const stored = await readHistoryFile(dir);
        assert.equal(stored.sessions.length, 1);
        assert.equal(stored.sessions[0].startedAt, BASE);
        const files = await fs.readdir(dir);
        const backups = files.filter((name) => name.startsWith("history.corrupt-"));
        assert.equal(backups.length, 1);
        assert.equal(await fs.readFile(path.join(dir, backups[0]), "utf8"), corruptedText);

        const reopened = new Store(dir, { now: () => clock, autoHeartbeat: false });
        assert.equal((await reopened.getSnapshot()).history.length, 1);
    });

    it("normalizes legacy and broken records when reading history", async () => {
        const dir = await makeTempDir();
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(
            path.join(dir, "history.json"),
            JSON.stringify({
                version: 1,
                sessions: [
                    null,
                    17,
                    { start: 5_000, end: 1_000 },
                    { start: 1_000_000, duration: 2, unit: "m" },
                    { id: "alias", start: 2_000_000, end: 2_100_000 },
                    { id: "bad", start: Number.NaN, end: 2_000 }
                ]
            }),
            "utf8"
        );
        const store = new Store(dir, { now: () => BASE, autoHeartbeat: false });
        const snapshot = await store.getSnapshot();
        assert.deepEqual(snapshot.history, [
            { startedAt: 1_000_000, lastSeenAt: 1_000_000 + 2 * MINUTE },
            { id: "alias", startedAt: 2_000_000, lastSeenAt: 2_100_000 }
        ]);

        const added = await store.appendCompletedSessions([{ startedAt: 3_000_000, lastSeenAt: 3_000_500 }]);
        assert.equal(added.length, 1);
        const stored = await readHistoryFile(dir);
        assert.equal(stored.sessions.length, 3);
    });

    it("ignores, removes and replaces corrupted active files without crashing", async () => {
        const dir = await makeTempDir();
        const activeDir = path.join(dir, "active");
        await fs.mkdir(activeDir, { recursive: true });
        await fs.writeFile(path.join(activeDir, "broken.json"), "{not json", "utf8");
        await fs.writeFile(path.join(activeDir, "wrong.json"), JSON.stringify({ id: "wrong", startedAt: 9_000, lastSeenAt: 1_000 }), "utf8");
        await fs.writeFile(path.join(activeDir, "ignored.tmp"), "partial", "utf8");

        const store = new Store(dir, { now: () => BASE, autoHeartbeat: false });
        const snapshot = await store.getSnapshot();
        assert.deepEqual(snapshot.active, []);

        const recovered = await store.recoverStaleSessions();
        assert.deepEqual(recovered, []);
        const remaining = await fs.readdir(activeDir);
        assert.deepEqual(remaining, ["ignored.tmp"]);
        assert.deepEqual((await store.getSnapshot()).history, []);
    });

    it("removes stale temporary files only by ignoring them and still records sessions", async () => {
        const dir = await makeTempDir();
        let clock = BASE;
        const store = new Store(dir, { now: () => clock, autoHeartbeat: false });
        await store.startSession();
        const activeDir = path.join(dir, "active");
        await fs.writeFile(path.join(activeDir, "leftover.tmp"), "junk", "utf8");
        clock = BASE + 4 * SECOND;
        await store.finalizeCurrent();
        const snapshot = await store.getSnapshot();
        assert.equal(snapshot.history.length, 1);
        assert.deepEqual(snapshot.active, []);
        assert.deepEqual((await fs.readdir(activeDir)).sort(), ["leftover.tmp"]);
    });
});

describe("Store deduplication and concurrent writes", () => {
    it("deduplicates appended sessions and extends an existing id", async () => {
        const dir = await makeTempDir();
        const store = new Store(dir, { now: () => BASE, autoHeartbeat: false });

        assert.deepEqual(await store.appendCompletedSessions([]), []);
        assert.deepEqual(await store.appendCompletedSessions([{ startedAt: 1_000, lastSeenAt: 500 }]), []);

        const first = await store.appendCompletedSessions([
            { id: "a", startedAt: 1_000, lastSeenAt: 2_000 },
            { startedAt: 3_000, lastSeenAt: 4_000 }
        ]);
        assert.equal(first.length, 2);

        const duplicate = await store.appendCompletedSessions([
            { id: "a", startedAt: 1_000, lastSeenAt: 2_000 },
            { startedAt: 3_000, lastSeenAt: 4_000 }
        ]);
        assert.deepEqual(duplicate, []);

        const extended = await store.appendCompletedSessions([{ id: "a", startedAt: 1_000, lastSeenAt: 5_000 }]);
        assert.deepEqual(extended, []);
        const stored = await readHistoryFile(dir);
        assert.equal(stored.sessions.length, 2);
        assert.equal(stored.sessions[0].lastSeenAt, 5_000);

        const sameLength = await store.appendCompletedSessions([{ startedAt: 10_000, lastSeenAt: 12_000 }]);
        assert.equal(sameLength.length, 1);
        const storedAgain = await readHistoryFile(dir);
        assert.equal(storedAgain.sessions.length, 3);
    });

    it("keeps all history when many windows finalize concurrently", async () => {
        const dir = await makeTempDir();
        const count = 8;
        const alive = new Set<number>();
        const stores: Store[] = [];
        const clocks: number[] = [];
        for (let index = 0; index < count; index += 1) {
            const pid = 3000 + index;
            alive.add(pid);
            clocks.push(BASE + index * SECOND);
            stores.push(new Store(dir, {
                now: () => clocks[index],
                pid,
                isProcessAlive: (value) => alive.has(value),
                autoHeartbeat: false,
                lockTimeoutMs: 10_000
            }));
        }
        const sessions = await Promise.all(stores.map((store) => store.startSession()));
        for (let index = 0; index < count; index += 1) {
            clocks[index] = BASE + index * SECOND + 5 * SECOND;
        }
        await Promise.all(stores.map((store) => store.finalizeCurrent()));

        const stored = await readHistoryFile(dir);
        assert.equal(stored.sessions.length, count);
        const storedIds = new Set(stored.sessions.map((entry) => entry.id));
        for (const session of sessions) {
            assert.ok(storedIds.has(session.id), `missing session ${session.id}`);
        }
        assert.deepEqual(await listActiveFiles(dir), []);
        assert.equal(await pathExists(path.join(dir, ".lock")), false);

        const stats = computeStats({ history: stored.sessions, active: [], now: BASE + 60 * SECOND });
        assert.equal(stats.totalMs, (count - 1) * SECOND + 5 * SECOND);
        assert.equal(stats.sessionCount, count);
    });

    it("serializes concurrent appends from independent stores without losing sessions", async () => {
        const dir = await makeTempDir();
        const count = 10;
        const stores = Array.from({ length: count }, () => new Store(dir, {
            now: () => BASE,
            autoHeartbeat: false,
            lockTimeoutMs: 10_000
        }));
        await Promise.all(stores.map((store, index) => store.appendCompletedSessions([
            { id: `session-${index}`, startedAt: BASE + index * SECOND, lastSeenAt: BASE + index * SECOND + 500 },
            { startedAt: BASE + 100_000 + index * SECOND, lastSeenAt: BASE + 100_000 + index * SECOND + 500 }
        ])));
        const stored = await readHistoryFile(dir);
        assert.equal(stored.sessions.length, count * 2);
        for (let index = 0; index < count; index += 1) {
            assert.ok(stored.sessions.some((session) => session.id === `session-${index}`));
        }
        assert.equal(await pathExists(path.join(dir, ".lock")), false);
    });

    it("removes a stale lock left by a crashed writer and times out on a fresh lock", async () => {
        const dir = await makeTempDir();
        const lockPath = path.join(dir, ".lock");
        await fs.mkdir(lockPath, { recursive: true });
        const oldSeconds = Date.now() / 1000 - 60;
        await fs.utimes(lockPath, oldSeconds, oldSeconds);

        const store = new Store(dir, { now: () => BASE, autoHeartbeat: false });
        const added = await store.appendCompletedSessions([{ id: "after-stale-lock", startedAt: BASE, lastSeenAt: BASE + 1_000 }]);
        assert.equal(added.length, 1);
        assert.equal(await pathExists(lockPath), false);

        await fs.mkdir(lockPath);
        const impatient = new Store(dir, {
            now: () => BASE,
            autoHeartbeat: false,
            lockTimeoutMs: 120,
            lockStaleMs: 5_000
        });
        await assert.rejects(
            impatient.appendCompletedSessions([{ id: "blocked", startedAt: BASE, lastSeenAt: BASE + 2_000 }]),
            /Timed out waiting for the history lock/
        );
        await fs.rm(lockPath, { recursive: true, force: true });
        const stored = await readHistoryFile(dir);
        assert.deepEqual(stored.sessions.map((session) => session.id), ["after-stale-lock"]);
    });

    it("recovers stale sessions while other windows write concurrently", async () => {
        const dir = await makeTempDir();
        const alive = new Set<number>([1, 2, 3]);
        let clock = BASE;
        const crashed = new Store(dir, {
            now: () => clock,
            pid: 900,
            isProcessAlive: (pid) => alive.has(pid),
            autoHeartbeat: false
        });
        const crashedSession = await crashed.startSession();
        clock = BASE + 12 * SECOND;
        await crashed.heartbeat();
        crashed.dispose();

        const liveStores = [1, 2, 3].map((pid) => new Store(dir, {
            now: () => clock,
            pid,
            isProcessAlive: (value) => alive.has(value),
            autoHeartbeat: false,
            lockTimeoutMs: 10_000
        }));
        clock = BASE + 20 * SECOND;
        const started = await Promise.all(liveStores.map((store) => store.startSession()));
        clock = BASE + 30 * SECOND;
        await Promise.all(liveStores.map((store) => store.heartbeat()));
        const recoveredLists = await Promise.all(liveStores.map((store) => store.recoverStaleSessions()));
        const recoveredIds = recoveredLists.flat().map((session) => session.id);
        assert.ok(recoveredIds.every((id) => id === crashedSession.id));
        await Promise.all(liveStores.map((store) => store.finalizeCurrent()));

        const stored = await readHistoryFile(dir);
        assert.equal(stored.sessions.length, 1 + started.length);
        assert.ok(stored.sessions.some((session) => session.id === crashedSession.id));
        for (const session of started) {
            assert.ok(stored.sessions.some((entry) => entry.id === session.id));
        }
        assert.deepEqual(await listActiveFiles(dir), []);
        const stats = computeStats({ history: stored.sessions, active: [], now: clock });
        assert.equal(stats.totalMs, 22 * SECOND);
        assert.equal(stats.sessionCount, 4);
    });
});
