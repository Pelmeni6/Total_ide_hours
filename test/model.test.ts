import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    HEARTBEAT_INTERVAL_MS,
    MAX_SAFE_MS,
    STALE_AFTER_MS,
    computeActiveElapsed,
    computeStats,
    convertToMilliseconds,
    formatActiveDuration,
    formatCompletedDuration,
    formatSessionCount,
    formatTotalDuration,
    normalizeActiveSessions,
    normalizeDuration,
    normalizeSessions,
    parseDurationString,
    unionDuration
} from "../src/model";

const SECOND = 1_000;
const MINUTE = 60_000;
const HOUR = 3_600_000;

describe("constants", () => {
    it("uses a ~15s heartbeat and a sensible stale threshold", () => {
        assert.equal(HEARTBEAT_INTERVAL_MS, 15_000);
        assert.ok(STALE_AFTER_MS >= HEARTBEAT_INTERVAL_MS * 2);
        assert.equal(MAX_SAFE_MS, Number.MAX_SAFE_INTEGER);
    });
});

describe("formatTotalDuration", () => {
    it("returns a dash for missing or invalid values", () => {
        assert.equal(formatTotalDuration(undefined), "—");
        assert.equal(formatTotalDuration(null), "—");
        assert.equal(formatTotalDuration(Number.NaN), "—");
        assert.equal(formatTotalDuration(Number.POSITIVE_INFINITY), "—");
        assert.equal(formatTotalDuration(Number.NEGATIVE_INFINITY), "—");
        assert.equal(formatTotalDuration(-1), "—");
    });

    it("formats zero, tiny and regular totals", () => {
        assert.equal(formatTotalDuration(0), "0h");
        assert.equal(formatTotalDuration(1), "<0.1h");
        assert.equal(formatTotalDuration(0.1 * HOUR - 1), "<0.1h");
        assert.equal(formatTotalDuration(0.1 * HOUR), "0.1h");
        assert.equal(formatTotalDuration(1.5 * HOUR), "1.5h");
        assert.equal(formatTotalDuration(2 * HOUR), "2.0h");
        assert.equal(formatTotalDuration(10 * HOUR + 30 * MINUTE), "10.5h");
    });

    it("handles the maximum safe value", () => {
        assert.equal(formatTotalDuration(MAX_SAFE_MS), `${(MAX_SAFE_MS / HOUR).toFixed(1)}h`);
    });
});

describe("formatCompletedDuration", () => {
    it("returns a dash for invalid values", () => {
        assert.equal(formatCompletedDuration(undefined), "—");
        assert.equal(formatCompletedDuration(Number.NaN), "—");
        assert.equal(formatCompletedDuration(Number.POSITIVE_INFINITY), "—");
        assert.equal(formatCompletedDuration(-10), "—");
    });

    it("formats minutes and hours", () => {
        assert.equal(formatCompletedDuration(0), "0m");
        assert.equal(formatCompletedDuration(1), "<1m");
        assert.equal(formatCompletedDuration(MINUTE - 1), "<1m");
        assert.equal(formatCompletedDuration(MINUTE), "1m");
        assert.equal(formatCompletedDuration(59 * MINUTE + 59 * SECOND), "59m");
        assert.equal(formatCompletedDuration(HOUR), "1h");
        assert.equal(formatCompletedDuration(HOUR + 30 * MINUTE), "1h 30m");
        assert.equal(formatCompletedDuration(2 * HOUR + 5 * MINUTE), "2h 5m");
    });
});

describe("formatActiveDuration", () => {
    it("returns a dash for invalid values", () => {
        assert.equal(formatActiveDuration(undefined), "—");
        assert.equal(formatActiveDuration(null), "—");
        assert.equal(formatActiveDuration(Number.NaN), "—");
        assert.equal(formatActiveDuration(Number.NEGATIVE_INFINITY), "—");
        assert.equal(formatActiveDuration(-500), "—");
    });

    it("formats seconds, minutes and hours", () => {
        assert.equal(formatActiveDuration(0), "0s");
        assert.equal(formatActiveDuration(1), "<1s");
        assert.equal(formatActiveDuration(SECOND - 1), "<1s");
        assert.equal(formatActiveDuration(SECOND), "1s");
        assert.equal(formatActiveDuration(59 * SECOND + 999), "59s");
        assert.equal(formatActiveDuration(MINUTE), "1m");
        assert.equal(formatActiveDuration(MINUTE + SECOND), "1m 1s");
        assert.equal(formatActiveDuration(59 * MINUTE + 59 * SECOND), "59m 59s");
        assert.equal(formatActiveDuration(HOUR), "1h");
        assert.equal(formatActiveDuration(HOUR + MINUTE), "1h 1m");
        assert.equal(formatActiveDuration(HOUR + 59 * MINUTE + 59 * SECOND), "1h 59m");
    });
});

describe("formatSessionCount", () => {
    it("uses English plural forms by default", () => {
        assert.equal(formatSessionCount(0), "0 sessions");
        assert.equal(formatSessionCount(1), "1 session");
        assert.equal(formatSessionCount(2), "2 sessions");
        assert.equal(formatSessionCount(21), "21 sessions");
    });

    it("uses Russian plural forms", () => {
        assert.equal(formatSessionCount(0, "ru"), "0 сессий");
        assert.equal(formatSessionCount(1, "ru"), "1 сессия");
        assert.equal(formatSessionCount(2, "ru"), "2 сессии");
        assert.equal(formatSessionCount(5, "ru"), "5 сессий");
        assert.equal(formatSessionCount(11, "ru"), "11 сессий");
        assert.equal(formatSessionCount(21, "ru"), "21 сессия");
        assert.equal(formatSessionCount(22, "ru"), "22 сессии");
        assert.equal(formatSessionCount(25, "ru"), "25 сессий");
    });

    it("sanitizes invalid counts", () => {
        assert.equal(formatSessionCount(Number.NaN), "0 sessions");
        assert.equal(formatSessionCount(-3), "0 sessions");
        assert.equal(formatSessionCount(Number.POSITIVE_INFINITY), "0 sessions");
        assert.equal(formatSessionCount("3"), "0 sessions");
    });
});

describe("duration normalization", () => {
    it("parses duration strings such as 1h 30m", () => {
        assert.equal(parseDurationString("1h 30m"), HOUR + 30 * MINUTE);
        assert.equal(parseDurationString("1h30m"), HOUR + 30 * MINUTE);
        assert.equal(parseDurationString("2h 5m 10s"), 2 * HOUR + 5 * MINUTE + 10 * SECOND);
        assert.equal(parseDurationString("500ms"), 500);
        assert.equal(parseDurationString("1.5h"), 1.5 * HOUR);
        assert.equal(parseDurationString("2 hours, 15 minutes"), 2 * HOUR + 15 * MINUTE);
        assert.equal(parseDurationString(" 45s "), 45 * SECOND);
        assert.equal(parseDurationString("-30m"), -30 * MINUTE);
        assert.equal(parseDurationString("+10s"), 10 * SECOND);
    });

    it("rejects malformed duration strings", () => {
        assert.equal(parseDurationString(""), null);
        assert.equal(parseDurationString("   "), null);
        assert.equal(parseDurationString("abc"), null);
        assert.equal(parseDurationString("30"), null);
        assert.equal(parseDurationString("1h foo"), null);
        assert.equal(parseDurationString("1h 30"), null);
        assert.equal(parseDurationString("1h -30m"), null);
        assert.equal(parseDurationString("1x"), null);
    });

    it("clamps overflowing duration strings to MAX_SAFE_INTEGER", () => {
        assert.equal(parseDurationString("999999999999999999999999999999h"), MAX_SAFE_MS);
        assert.equal(parseDurationString("999999999999999999999999999999h 30m"), MAX_SAFE_MS);
    });

    it("converts milliseconds, seconds, minutes and hours", () => {
        assert.equal(convertToMilliseconds(1500), 1500);
        assert.equal(convertToMilliseconds(2, "s"), 2 * SECOND);
        assert.equal(convertToMilliseconds(3, "m"), 3 * MINUTE);
        assert.equal(convertToMilliseconds(2, "h"), 2 * HOUR);
        assert.equal(convertToMilliseconds(1, "hours"), HOUR);
        assert.equal(convertToMilliseconds(1, "MIN"), MINUTE);
        assert.equal(convertToMilliseconds(1, "bogus"), null);
        assert.equal(convertToMilliseconds(Number.NaN), null);
        assert.equal(convertToMilliseconds(Number.POSITIVE_INFINITY), null);
        assert.equal(convertToMilliseconds("5"), null);
        assert.equal(convertToMilliseconds(1e308, "h"), MAX_SAFE_MS);
    });

    it("normalizes numbers, strings, {value, unit} and durations with units", () => {
        assert.equal(normalizeDuration(500), 500);
        assert.equal(normalizeDuration(5, "s"), 5 * SECOND);
        assert.equal(normalizeDuration(2, "m"), 2 * MINUTE);
        assert.equal(normalizeDuration("1h 30m"), HOUR + 30 * MINUTE);
        assert.equal(normalizeDuration("30", "m"), 30 * MINUTE);
        assert.equal(normalizeDuration({ value: 30, unit: "m" }), 30 * MINUTE);
        assert.equal(normalizeDuration({ value: "45", unit: "s" }), 45 * SECOND);
        assert.equal(normalizeDuration({ value: "1h 30m" }), HOUR + 30 * MINUTE);
        assert.equal(normalizeDuration({ value: 2, unit: "h" }), 2 * HOUR);
        assert.equal(normalizeDuration({ value: 500 }), 500);
        assert.equal(normalizeDuration(0), 0);
        assert.equal(normalizeDuration("0s"), 0);
        assert.equal(normalizeDuration("-0s"), 0);
        assert.equal(normalizeDuration("100000000000000000000h"), MAX_SAFE_MS);
    });

    it("rejects negative, non-finite and unknown durations", () => {
        assert.equal(normalizeDuration(-5), null);
        assert.equal(normalizeDuration("-1h"), null);
        assert.equal(normalizeDuration({ value: -1, unit: "h" }), null);
        assert.equal(normalizeDuration(Number.NaN), null);
        assert.equal(normalizeDuration(Number.POSITIVE_INFINITY), null);
        assert.equal(normalizeDuration("abc"), null);
        assert.equal(normalizeDuration("30"), null);
        assert.equal(normalizeDuration({}), null);
        assert.equal(normalizeDuration(null), null);
        assert.equal(normalizeDuration(undefined), null);
        assert.equal(normalizeDuration(true), null);
        assert.equal(normalizeDuration(5, "parsec"), null);
    });
});

describe("normalizeSessions", () => {
    it("normalizes canonical records and start/end aliases", () => {
        assert.deepEqual(normalizeSessions([{ id: "a", startedAt: 1_000, lastSeenAt: 5_000 }]), [
            { id: "a", startedAt: 1_000, lastSeenAt: 5_000 }
        ]);
        assert.deepEqual(normalizeSessions([{ start: 100, end: 200 }]), [
            { startedAt: 100, lastSeenAt: 200 }
        ]);
        assert.deepEqual(normalizeSessions([{ start: "1000", end: "2000" }]), [
            { startedAt: 1_000, lastSeenAt: 2_000 }
        ]);
    });

    it("builds the end from duration with unit, durationUnit or {value, unit}", () => {
        assert.deepEqual(normalizeSessions([{ id: "d1", start: 1_000, duration: 2, unit: "m" }]), [
            { id: "d1", startedAt: 1_000, lastSeenAt: 1_000 + 2 * MINUTE }
        ]);
        assert.deepEqual(normalizeSessions([{ start: 1_000, duration: 2, durationUnit: "s" }]), [
            { startedAt: 1_000, lastSeenAt: 3_000 }
        ]);
        assert.deepEqual(normalizeSessions([{ start: 1_000, duration: "1h 30m" }]), [
            { startedAt: 1_000, lastSeenAt: 1_000 + HOUR + 30 * MINUTE }
        ]);
        assert.deepEqual(normalizeSessions([{ start: 1_000, duration: { value: 5, unit: "m" } }]), [
            { startedAt: 1_000, lastSeenAt: 1_000 + 5 * MINUTE }
        ]);
        assert.deepEqual(normalizeSessions([{ start: 1_000, explicitMs: 250 }]), [
            { startedAt: 1_000, lastSeenAt: 1_250 }
        ]);
        assert.deepEqual(normalizeSessions([{ start: 1_000, explicitMs: 2, unit: "s" }]), [
            { startedAt: 1_000, lastSeenAt: 3_000 }
        ]);
    });

    it("prefers an explicit end over duration", () => {
        assert.deepEqual(normalizeSessions([{ start: 1_000, end: 5_000, duration: 2, unit: "s" }]), [
            { startedAt: 1_000, lastSeenAt: 5_000 }
        ]);
    });

    it("drops zero-length, negative, reversed and invalid durations", () => {
        assert.deepEqual(normalizeSessions([{ start: 1_000, end: 1_000 }]), []);
        assert.deepEqual(normalizeSessions([{ start: 1_000, duration: 0, unit: "s" }]), []);
        assert.deepEqual(normalizeSessions([{ start: 1_000, duration: -5, unit: "s" }]), []);
        assert.deepEqual(normalizeSessions([{ start: 1_000, end: 5_000, duration: -1, unit: "s" }]), []);
        assert.deepEqual(normalizeSessions([{ start: 1_000, end: 5_000, duration: 0, unit: "s" }]), []);
        assert.deepEqual(normalizeSessions([{ start: 1_000, duration: 3, unit: "parsec" }]), []);
        assert.deepEqual(normalizeSessions([{ start: 5_000, end: 1_000 }]), []);
    });

    it("drops records where the clock is earlier than the start", () => {
        assert.deepEqual(normalizeSessions([{ id: "clock", startedAt: 1_000_000, lastSeenAt: 999_000 }]), []);
        assert.deepEqual(normalizeSessions([{ start: 42, end: 41 }]), []);
    });

    it("drops zeros, negatives, NaN, Infinity and broken elements", () => {
        const broken: unknown[] = [
            null,
            undefined,
            0,
            42,
            "text",
            [],
            {},
            { start: 1_000 },
            { end: 2_000 },
            { start: 0, end: 1_000 },
            { start: -100, end: 1_000 },
            { start: 1_000, end: 0 },
            { start: 1_000, end: -5 },
            { start: Number.NaN, end: 2_000 },
            { start: 1_000, end: Number.NaN },
            { start: 1_000, end: Number.POSITIVE_INFINITY },
            { start: Number.NEGATIVE_INFINITY, end: 2_000 },
            { start: "bad", end: 2_000 },
            { start: 1_000, end: "bad" },
            { start: 1_000, duration: Number.NaN, unit: "s" },
            { start: 1_000, duration: Number.POSITIVE_INFINITY, unit: "s" },
            { start: 1_000, duration: { value: Number.NaN, unit: "s" } }
        ];
        assert.deepEqual(normalizeSessions(broken), []);
    });

    it("keeps valid records and skips broken ones in the same list", () => {
        const result = normalizeSessions([
            null,
            { start: 1_000, end: 2_000 },
            { start: "bad", end: 3_000 },
            { id: "ok", start: 5_000, duration: 1, unit: "s" },
            { start: 9_000, end: 8_000 }
        ]);
        assert.deepEqual(result, [
            { startedAt: 1_000, lastSeenAt: 2_000 },
            { id: "ok", startedAt: 5_000, lastSeenAt: 6_000 }
        ]);
    });

    it("handles empty, wrapped, stringified and corrupted history", () => {
        assert.deepEqual(normalizeSessions(undefined), []);
        assert.deepEqual(normalizeSessions(null), []);
        assert.deepEqual(normalizeSessions(""), []);
        assert.deepEqual(normalizeSessions("   "), []);
        assert.deepEqual(normalizeSessions("{not json"), []);
        assert.deepEqual(normalizeSessions("123"), []);
        assert.deepEqual(normalizeSessions(123), []);
        assert.deepEqual(normalizeSessions(true), []);
        assert.deepEqual(normalizeSessions({ sessions: "oops" }), []);
        assert.deepEqual(normalizeSessions({ sessions: [] }), []);
        assert.deepEqual(normalizeSessions({ foo: "bar" }), []);
        assert.deepEqual(normalizeSessions({ sessions: [{ start: 1_000, end: 2_000 }] }), [
            { startedAt: 1_000, lastSeenAt: 2_000 }
        ]);
        assert.deepEqual(
            normalizeSessions(JSON.stringify({ version: 1, sessions: [{ id: "s", startedAt: 1_000, lastSeenAt: 4_000 }] })),
            [{ id: "s", startedAt: 1_000, lastSeenAt: 4_000 }]
        );
        assert.deepEqual(normalizeSessions({ start: 1_000, end: 2_000 }), [{ startedAt: 1_000, lastSeenAt: 2_000 }]);
    });

    it("clamps overflowing end times and drops records that collapse to zero length", () => {
        assert.deepEqual(normalizeSessions([{ start: MAX_SAFE_MS - 10, duration: 100 }]), [
            { startedAt: MAX_SAFE_MS - 10, lastSeenAt: MAX_SAFE_MS }
        ]);
        assert.deepEqual(normalizeSessions([{ start: MAX_SAFE_MS, duration: 100 }]), []);
        assert.deepEqual(normalizeSessions([{ start: 1e20, end: 1e20 + 1_000 }]), []);
    });
});

describe("deduplication", () => {
    it("deduplicates records with an id and merges their interval", () => {
        const result = normalizeSessions([
            { id: "x", start: 1_000, end: 2_000 },
            { id: "x", start: 1_000, end: 2_000 },
            { id: "x", start: 1_000, end: 4_000 }
        ]);
        assert.deepEqual(result, [{ id: "x", startedAt: 1_000, lastSeenAt: 4_000 }]);
    });

    it("deduplicates records without an id by start|end|explicitMs", () => {
        const result = normalizeSessions([
            { start: 1_000, end: 4_000 },
            { startedAt: 1_000, lastSeenAt: 4_000 },
            { start: 1_000, end: 4_000, duration: 3, unit: "s" },
            { start: 1_000, end: 4_000, explicitMs: 3_000 },
            { start: 1_000, end: 4_000, duration: 2, unit: "s" }
        ]);
        assert.deepEqual(result, [
            { startedAt: 1_000, lastSeenAt: 4_000 },
            { startedAt: 1_000, lastSeenAt: 4_000 },
            { startedAt: 1_000, lastSeenAt: 4_000 }
        ]);
    });

    it("keeps different sessions of equal length", () => {
        assert.deepEqual(
            normalizeSessions([
                { start: 1_000, end: 4_000 },
                { start: 10_000, end: 13_000 }
            ]),
            [
                { startedAt: 1_000, lastSeenAt: 4_000 },
                { startedAt: 10_000, lastSeenAt: 13_000 }
            ]
        );
    });

    it("keeps same-length and even same-interval sessions when ids differ", () => {
        const result = normalizeSessions([
            { id: "a", start: 1_000, end: 4_000 },
            { id: "b", start: 10_000, end: 13_000 },
            { id: "c", start: 1_000, end: 4_000 }
        ]);
        assert.equal(result.length, 3);
        assert.deepEqual(result.map((session) => session.id), ["a", "b", "c"]);
    });

    it("deduplicates active sessions with an id and without an id", () => {
        assert.deepEqual(
            normalizeActiveSessions([
                { id: "w1", startedAt: 1_000, lastSeenAt: 2_000 },
                { id: "w1", startedAt: 1_000, lastSeenAt: 3_000 }
            ]),
            [{ id: "w1", startedAt: 1_000, lastSeenAt: 3_000 }]
        );
        assert.deepEqual(
            normalizeActiveSessions([
                { startedAt: 1_000, lastSeenAt: 2_000 },
                { startedAt: 1_000, lastSeenAt: 3_000 }
            ]),
            [{ startedAt: 1_000, lastSeenAt: 2_000 }]
        );
        assert.deepEqual(
            normalizeActiveSessions([
                { id: "w1", startedAt: 1_000, lastSeenAt: 1_000 },
                { id: "w2", startedAt: 1_000, lastSeenAt: 1_000 }
            ]),
            [
                { id: "w1", startedAt: 1_000, lastSeenAt: 1_000 },
                { id: "w2", startedAt: 1_000, lastSeenAt: 1_000 }
            ]
        );
    });

    it("drops invalid active sessions and accepts wrapped or stringified input", () => {
        assert.deepEqual(
            normalizeActiveSessions([
                null,
                { id: "bad", startedAt: 5_000, lastSeenAt: 4_000 },
                { id: "zero", startedAt: 0, lastSeenAt: 5_000 },
                { id: "ok", startedAt: 1_000 }
            ]),
            [{ id: "ok", startedAt: 1_000, lastSeenAt: 1_000 }]
        );
        assert.deepEqual(normalizeActiveSessions("{bad"), []);
        assert.deepEqual(
            normalizeActiveSessions({ active: [{ id: "a", startedAt: 1_000, lastSeenAt: 2_000 }] }),
            [{ id: "a", startedAt: 1_000, lastSeenAt: 2_000 }]
        );
    });
});

describe("computeActiveElapsed", () => {
    it("returns now - startedAt and never goes below zero", () => {
        assert.equal(computeActiveElapsed(1_000, 6_000), 5_000);
        assert.equal(computeActiveElapsed(1_000, 1_000), 0);
        assert.equal(computeActiveElapsed(6_000, 1_000), 0);
        assert.equal(computeActiveElapsed(1_000, 0), 0);
    });

    it("handles non-finite input and overflow", () => {
        assert.equal(computeActiveElapsed(Number.NaN, 5_000), 0);
        assert.equal(computeActiveElapsed(1_000, Number.NaN), 0);
        assert.equal(computeActiveElapsed(1_000, Number.POSITIVE_INFINITY), 0);
        assert.equal(computeActiveElapsed(0, MAX_SAFE_MS), MAX_SAFE_MS);
        assert.equal(computeActiveElapsed(-MAX_SAFE_MS, MAX_SAFE_MS), MAX_SAFE_MS);
        assert.equal(computeActiveElapsed(MAX_SAFE_MS, -MAX_SAFE_MS), 0);
    });
});

describe("unionDuration", () => {
    it("returns zero for empty or invalid input", () => {
        assert.equal(unionDuration([]), 0);
        assert.equal(unionDuration(null as unknown as []), 0);
        assert.equal(
            unionDuration([
                { startedAt: 0, lastSeenAt: 1_000 },
                { startedAt: 1_000, lastSeenAt: 1_000 },
                { startedAt: 2_000, lastSeenAt: 1_000 },
                { startedAt: Number.NaN, lastSeenAt: 5_000 },
                { startedAt: 1_000, lastSeenAt: Number.POSITIVE_INFINITY }
            ]),
            0
        );
    });

    it("sums disjoint intervals", () => {
        assert.equal(
            unionDuration([
                { startedAt: 1_000, lastSeenAt: 2_000 },
                { startedAt: 5_000, lastSeenAt: 8_000 }
            ]),
            4_000
        );
    });

    it("counts overlapping and nested windows once", () => {
        assert.equal(
            unionDuration([
                { startedAt: 1_000, lastSeenAt: 5_000 },
                { startedAt: 3_000, lastSeenAt: 7_000 }
            ]),
            6_000
        );
        assert.equal(
            unionDuration([
                { startedAt: 1_000, lastSeenAt: 9_000 },
                { startedAt: 2_000, lastSeenAt: 3_000 },
                { startedAt: 4_000, lastSeenAt: 6_000 }
            ]),
            8_000
        );
    });

    it("merges touching intervals and accepts unsorted input", () => {
        assert.equal(
            unionDuration([
                { startedAt: 5_000, lastSeenAt: 8_000 },
                { startedAt: 1_000, lastSeenAt: 3_000 },
                { startedAt: 3_000, lastSeenAt: 4_000 },
                { startedAt: 7_000, lastSeenAt: 9_000 }
            ]),
            7_000
        );
    });

    it("caps the result at MAX_SAFE_INTEGER", () => {
        assert.equal(unionDuration([{ startedAt: 1, lastSeenAt: MAX_SAFE_MS }]), MAX_SAFE_MS - 1);
    });
});

describe("computeStats", () => {
    it("returns clean zeros for empty or corrupted history", () => {
        for (const history of [undefined, null, "", "{broken", [], { sessions: "bad" }, [null, 1, "x", { start: 5, end: 1 }]]) {
            const stats = computeStats({ history, active: [], now: 100_000 });
            assert.deepEqual(stats, {
                totalMs: 0,
                completedMs: 0,
                activeMs: null,
                sessionCount: 0,
                completedCount: 0,
                liveCount: 0,
                hasActive: false
            });
        }
    });

    it("computes completed totals as a union of intervals", () => {
        const stats = computeStats({
            history: [
                { id: "a", startedAt: 1_000, lastSeenAt: 6_000 },
                { id: "b", startedAt: 4_000, lastSeenAt: 11_000 }
            ],
            active: [],
            now: 20_000
        });
        assert.equal(stats.completedMs, 10_000);
        assert.equal(stats.totalMs, 10_000);
        assert.equal(stats.completedCount, 2);
        assert.equal(stats.sessionCount, 2);
        assert.equal(stats.liveCount, 0);
        assert.equal(stats.activeMs, null);
        assert.equal(stats.hasActive, false);
    });

    it("tracks the live current session and adds it to the total", () => {
        const stats = computeStats({
            history: [{ id: "done", startedAt: 1_000, lastSeenAt: 10_000 }],
            active: [{ id: "me", startedAt: 20_000, lastSeenAt: 25_000 }],
            currentId: "me",
            currentStartedAt: 20_000,
            now: 26_500
        });
        assert.equal(stats.completedMs, 9_000);
        assert.equal(stats.activeMs, 6_500);
        assert.equal(stats.totalMs, 9_000 + 6_500);
        assert.equal(stats.hasActive, true);
        assert.equal(stats.completedCount, 1);
        assert.equal(stats.liveCount, 1);
        assert.equal(stats.sessionCount, 2);
    });

    it("deduplicates duplicate active sessions", () => {
        const stats = computeStats({
            history: [],
            active: [
                { id: "me", startedAt: 10_000, lastSeenAt: 11_000 },
                { id: "me", startedAt: 10_000, lastSeenAt: 12_000 }
            ],
            currentId: "me",
            now: 16_000
        });
        assert.equal(stats.liveCount, 1);
        assert.equal(stats.sessionCount, 1);
        assert.equal(stats.activeMs, 6_000);
        assert.equal(stats.totalMs, 6_000);

        const withoutIds = computeStats({
            history: [],
            active: [
                { startedAt: 10_000, lastSeenAt: 11_000 },
                { startedAt: 10_000, lastSeenAt: 12_000 }
            ],
            currentStartedAt: 10_000,
            now: 16_000
        });
        assert.equal(withoutIds.liveCount, 1);
        assert.equal(withoutIds.sessionCount, 1);
        assert.equal(withoutIds.activeMs, 6_000);
        assert.equal(withoutIds.totalMs, 6_000);
    });

    it("unions overlapping live windows with completed sessions without double counting", () => {
        const stats = computeStats({
            history: [{ id: "a", startedAt: 1_000, lastSeenAt: 5_000 }],
            active: [
                { id: "me", startedAt: 3_000, lastSeenAt: 6_000 },
                { id: "other", startedAt: 4_000, lastSeenAt: 6_500 }
            ],
            currentId: "me",
            now: 7_000
        });
        assert.equal(stats.completedMs, 4_000);
        assert.equal(stats.activeMs, 4_000);
        assert.equal(stats.totalMs, 6_000);
        assert.equal(stats.liveCount, 2);
        assert.equal(stats.sessionCount, 3);
    });

    it("does not count gaps between completed and live intervals", () => {
        const stats = computeStats({
            history: [{ startedAt: 1_000, lastSeenAt: 2_000 }],
            active: [{ id: "me", startedAt: 5_000, lastSeenAt: 7_000 }],
            currentId: "me",
            now: 8_000
        });
        assert.equal(stats.totalMs, 1_000 + 3_000);
        assert.equal(stats.completedMs, 1_000);
        assert.equal(stats.activeMs, 3_000);
    });

    it("adds the current session even if it is missing from the active list", () => {
        const stats = computeStats({
            history: [],
            active: [],
            currentId: "me",
            currentStartedAt: 3_000,
            now: 5_000
        });
        assert.equal(stats.hasActive, true);
        assert.equal(stats.liveCount, 1);
        assert.equal(stats.sessionCount, 1);
        assert.equal(stats.activeMs, 2_000);
        assert.equal(stats.totalMs, 2_000);
    });

    it("clamps a current session whose start is in the future", () => {
        const stats = computeStats({
            history: [],
            active: [],
            currentId: "me",
            currentStartedAt: 10_000,
            now: 7_000
        });
        assert.equal(stats.hasActive, true);
        assert.equal(stats.activeMs, 0);
        assert.equal(stats.totalMs, 0);
    });

    it("does not count a live session twice when its id was already finalized", () => {
        const stats = computeStats({
            history: [{ id: "x", startedAt: 1_000, lastSeenAt: 5_000 }],
            active: [{ id: "x", startedAt: 1_000, lastSeenAt: 6_000 }],
            currentId: "x",
            now: 6_000
        });
        assert.equal(stats.completedMs, 4_000);
        assert.equal(stats.totalMs, 5_000);
        assert.equal(stats.sessionCount, 1);
        assert.equal(stats.liveCount, 0);
        assert.equal(stats.activeMs, 5_000);
        assert.equal(stats.hasActive, true);
    });

    it("ignores invalid active entries while keeping valid ones", () => {
        const stats = computeStats({
            history: [],
            active: [
                null,
                { id: "bad", startedAt: 5_000, lastSeenAt: 1_000 },
                { id: "me", startedAt: 2_000, lastSeenAt: 3_000 }
            ],
            currentId: "me",
            now: 4_000
        });
        assert.equal(stats.liveCount, 1);
        assert.equal(stats.totalMs, 2_000);
        assert.equal(stats.activeMs, 2_000);
    });
});
