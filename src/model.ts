export const MAX_SAFE_MS = Number.MAX_SAFE_INTEGER;
export const HEARTBEAT_INTERVAL_MS = 15_000;
export const STALE_AFTER_MS = 45_000;

export type AppLanguage = "en" | "ru";

export interface Session {
    id?: string;
    startedAt: number;
    lastSeenAt: number;
}

export interface Interval {
    startedAt: number;
    lastSeenAt: number;
}

export interface SessionStats {
    totalMs: number;
    completedMs: number;
    activeMs: number | null;
    sessionCount: number;
    completedCount: number;
    liveCount: number;
    hasActive: boolean;
}

export interface StatsInput {
    history?: unknown;
    active?: unknown;
    currentId?: string;
    currentStartedAt?: number;
    now: number;
}

const UNIT_FACTORS: Readonly<Record<string, number>> = {
    ms: 1,
    msec: 1,
    msecs: 1,
    millisecond: 1,
    milliseconds: 1,
    s: 1_000,
    sec: 1_000,
    secs: 1_000,
    second: 1_000,
    seconds: 1_000,
    m: 60_000,
    min: 60_000,
    mins: 60_000,
    minute: 60_000,
    minutes: 60_000,
    h: 3_600_000,
    hr: 3_600_000,
    hrs: 3_600_000,
    hour: 3_600_000,
    hours: 3_600_000
};

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const SECOND_MS = 1_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampFinite(value: number): number {
    if (value > MAX_SAFE_MS) {
        return MAX_SAFE_MS;
    }
    if (value < -MAX_SAFE_MS) {
        return -MAX_SAFE_MS;
    }
    return value;
}

function safeAdd(left: number, right: number): number {
    if (left >= MAX_SAFE_MS || right >= MAX_SAFE_MS) {
        return MAX_SAFE_MS;
    }
    if (right > 0 && left > MAX_SAFE_MS - right) {
        return MAX_SAFE_MS;
    }
    return left + right;
}

function unitFactor(unit: unknown): number | undefined {
    if (typeof unit !== "string") {
        return undefined;
    }
    const key = unit.trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(UNIT_FACTORS, key) ? UNIT_FACTORS[key] : undefined;
}

export function parseDurationString(input: string): number | null {
    if (typeof input !== "string") {
        return null;
    }
    let text = input.trim();
    if (text === "") {
        return null;
    }
    let negative = false;
    if (text.startsWith("-")) {
        negative = true;
        text = text.slice(1).trim();
    } else if (text.startsWith("+")) {
        text = text.slice(1).trim();
    }
    if (text === "") {
        return null;
    }
    const tokenPattern = /(\d+(?:\.\d+)?|\.\d+)\s*([a-zA-Z]+)/g;
    let total = 0;
    let tokens = 0;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = tokenPattern.exec(text)) !== null) {
        const between = text.slice(lastIndex, match.index);
        if (between !== "" && !/^[\s,]+$/.test(between)) {
            return null;
        }
        lastIndex = tokenPattern.lastIndex;
        const amount = Number(match[1]);
        const factor = UNIT_FACTORS[match[2].toLowerCase()];
        if (!Number.isFinite(amount) || factor === undefined) {
            return null;
        }
        const piece = amount * factor;
        if (!Number.isFinite(piece)) {
            total = MAX_SAFE_MS;
        } else {
            total = Math.min(MAX_SAFE_MS, safeAdd(total, Math.min(MAX_SAFE_MS, piece)));
        }
        tokens += 1;
    }
    const trailing = text.slice(lastIndex);
    if (!/^[\s,]*$/.test(trailing)) {
        return null;
    }
    if (tokens === 0) {
        return null;
    }
    return negative ? -total : total;
}

export function convertToMilliseconds(value: unknown, unit?: unknown): number | null {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return null;
    }
    let factor = 1;
    if (unit !== undefined && unit !== null) {
        const resolved = unitFactor(unit);
        if (resolved === undefined) {
            return null;
        }
        factor = resolved;
    }
    const ms = value * factor;
    if (Number.isNaN(ms)) {
        return null;
    }
    return clampFinite(ms);
}

export function normalizeDuration(value: unknown, unit?: unknown): number | null {
    let ms: number | null = null;
    if (typeof value === "number") {
        ms = convertToMilliseconds(value, unit);
    } else if (typeof value === "string") {
        const trimmed = value.trim();
        if (trimmed === "") {
            return null;
        }
        if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)) {
            if (unit === undefined || unit === null) {
                return null;
            }
            ms = convertToMilliseconds(Number(trimmed), unit);
        } else {
            ms = parseDurationString(trimmed);
        }
    } else if (isPlainObject(value)) {
        if (!("value" in value)) {
            return null;
        }
        const innerUnit = value.unit !== undefined && value.unit !== null ? value.unit : unit;
        ms = normalizeDuration(value.value, innerUnit);
    }
    if (ms === null || !Number.isFinite(ms) || ms < 0) {
        return null;
    }
    const clamped = clampFinite(ms);
    return clamped === 0 ? 0 : clamped;
}

function toTimestamp(value: unknown): number | null {
    let amount: number;
    if (typeof value === "number") {
        amount = value;
    } else if (typeof value === "string" && /^[+-]?\d+(?:\.\d+)?$/.test(value.trim())) {
        amount = Number(value);
    } else {
        return null;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
        return null;
    }
    return Math.min(MAX_SAFE_MS, Math.trunc(amount));
}

function normalizeId(value: unknown): string | undefined {
    if (typeof value === "string") {
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : undefined;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
        return String(value);
    }
    return undefined;
}

function firstDefined(source: Record<string, unknown>, keys: readonly string[]): { present: boolean; value: unknown } {
    for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(source, key) && source[key] !== undefined && source[key] !== null) {
            return { present: true, value: source[key] };
        }
    }
    return { present: false, value: undefined };
}

interface ParsedSession {
    id?: string;
    startedAt: number;
    lastSeenAt: number;
    signature: string;
}

function parseSessionRecord(item: unknown): ParsedSession | null {
    if (!isPlainObject(item)) {
        return null;
    }
    const startField = firstDefined(item, ["startedAt", "start"]);
    if (!startField.present) {
        return null;
    }
    const startedAt = toTimestamp(startField.value);
    if (startedAt === null) {
        return null;
    }

    const durationField = firstDefined(item, ["duration", "explicitMs"]);
    let explicitMs: number | null = null;
    if (durationField.present) {
        const durationUnit = firstDefined(item, ["unit", "durationUnit"]);
        explicitMs = normalizeDuration(durationField.value, durationUnit.value);
        if (explicitMs === null || explicitMs <= 0) {
            return null;
        }
    }

    const endField = firstDefined(item, ["lastSeenAt", "end"]);
    let lastSeenAt: number;
    if (endField.present) {
        const parsedEnd = toTimestamp(endField.value);
        if (parsedEnd === null) {
            return null;
        }
        lastSeenAt = parsedEnd;
    } else if (explicitMs !== null) {
        lastSeenAt = safeAdd(startedAt, explicitMs);
    } else {
        return null;
    }

    if (lastSeenAt <= startedAt) {
        return null;
    }

    return {
        id: normalizeId(item.id),
        startedAt,
        lastSeenAt,
        signature: `${startedAt}|${lastSeenAt}|${explicitMs === null ? "" : explicitMs}`
    };
}

function extractList(input: unknown, keys: readonly string[], depth = 0): unknown[] | null {
    if (depth > 4) {
        return null;
    }
    if (typeof input === "string") {
        const trimmed = input.trim();
        if (trimmed === "") {
            return [];
        }
        try {
            return extractList(JSON.parse(trimmed), keys, depth + 1);
        } catch {
            return null;
        }
    }
    if (Array.isArray(input)) {
        return input;
    }
    if (isPlainObject(input)) {
        for (const key of keys) {
            if (Object.prototype.hasOwnProperty.call(input, key)) {
                return extractList(input[key], keys, depth + 1);
            }
        }
        return [input];
    }
    return null;
}

export function normalizeSessions(input: unknown): Session[] {
    const items = extractList(input, ["sessions"]);
    if (items === null) {
        return [];
    }
    const sessions: Session[] = [];
    const byId = new Map<string, Session>();
    const signatures = new Set<string>();
    for (const item of items) {
        const parsed = parseSessionRecord(item);
        if (parsed === null) {
            continue;
        }
        if (parsed.id !== undefined) {
            const existing = byId.get(parsed.id);
            if (existing !== undefined) {
                existing.startedAt = Math.min(existing.startedAt, parsed.startedAt);
                existing.lastSeenAt = Math.max(existing.lastSeenAt, parsed.lastSeenAt);
                continue;
            }
            const session: Session = {
                id: parsed.id,
                startedAt: parsed.startedAt,
                lastSeenAt: parsed.lastSeenAt
            };
            byId.set(parsed.id, session);
            sessions.push(session);
        } else {
            if (signatures.has(parsed.signature)) {
                continue;
            }
            signatures.add(parsed.signature);
            sessions.push({
                startedAt: parsed.startedAt,
                lastSeenAt: parsed.lastSeenAt
            });
        }
    }
    return sessions;
}

export function normalizeActiveSessions(input: unknown): Session[] {
    const items = extractList(input, ["active", "sessions"]);
    if (items === null) {
        return [];
    }
    const sessions: Session[] = [];
    const byId = new Map<string, Session>();
    const signatures = new Set<string>();
    for (const item of items) {
        if (!isPlainObject(item)) {
            continue;
        }
        const startField = firstDefined(item, ["startedAt", "start"]);
        if (!startField.present) {
            continue;
        }
        const startedAt = toTimestamp(startField.value);
        if (startedAt === null) {
            continue;
        }
        const lastField = firstDefined(item, ["lastSeenAt", "end"]);
        let lastSeenAt = startedAt;
        if (lastField.present) {
            const parsedLast = toTimestamp(lastField.value);
            if (parsedLast === null || parsedLast < startedAt) {
                continue;
            }
            lastSeenAt = parsedLast;
        }
        const id = normalizeId(item.id);
        if (id !== undefined) {
            const existing = byId.get(id);
            if (existing !== undefined) {
                existing.lastSeenAt = Math.max(existing.lastSeenAt, lastSeenAt);
                continue;
            }
            const session: Session = { id, startedAt, lastSeenAt };
            byId.set(id, session);
            sessions.push(session);
        } else {
            const signature = `start:${startedAt}`;
            if (signatures.has(signature)) {
                continue;
            }
            signatures.add(signature);
            sessions.push({ startedAt, lastSeenAt });
        }
    }
    return sessions;
}

export function computeActiveElapsed(startedAt: number, now: number): number {
    if (!Number.isFinite(startedAt) || !Number.isFinite(now)) {
        return 0;
    }
    if (now <= startedAt) {
        return 0;
    }
    const diff = now - startedAt;
    if (!Number.isFinite(diff) || diff > MAX_SAFE_MS) {
        return MAX_SAFE_MS;
    }
    return diff;
}

export function unionDuration(intervals: readonly Interval[]): number {
    if (!Array.isArray(intervals)) {
        return 0;
    }
    const ranges: Array<[number, number]> = [];
    for (const item of intervals) {
        if (!isPlainObject(item)) {
            continue;
        }
        const startedAt = item.startedAt;
        const lastSeenAt = item.lastSeenAt;
        if (typeof startedAt !== "number" || typeof lastSeenAt !== "number") {
            continue;
        }
        if (!Number.isFinite(startedAt) || !Number.isFinite(lastSeenAt)) {
            continue;
        }
        if (startedAt <= 0 || lastSeenAt <= startedAt) {
            continue;
        }
        ranges.push([Math.min(startedAt, MAX_SAFE_MS), Math.min(lastSeenAt, MAX_SAFE_MS)]);
    }
    ranges.sort((left, right) => left[0] - right[0] || left[1] - right[1]);
    let total = 0;
    let currentStart = 0;
    let currentEnd = 0;
    let hasRange = false;
    for (const [start, end] of ranges) {
        if (!hasRange) {
            currentStart = start;
            currentEnd = end;
            hasRange = true;
            continue;
        }
        if (start <= currentEnd) {
            if (end > currentEnd) {
                currentEnd = end;
            }
        } else {
            total = safeAdd(total, currentEnd - currentStart);
            currentStart = start;
            currentEnd = end;
        }
    }
    if (hasRange) {
        total = safeAdd(total, currentEnd - currentStart);
    }
    return Math.min(total, MAX_SAFE_MS);
}

function liveInterval(session: Session, now: number): Interval | null {
    const elapsed = computeActiveElapsed(session.startedAt, now);
    if (elapsed <= 0) {
        return null;
    }
    return {
        startedAt: session.startedAt,
        lastSeenAt: safeAdd(session.startedAt, elapsed)
    };
}

export function computeStats(input: StatsInput): SessionStats {
    const now = typeof input.now === "number" && Number.isFinite(input.now) ? input.now : 0;
    const completed = normalizeSessions(input.history);
    const live = normalizeActiveSessions(input.active);
    const currentId = normalizeId(input.currentId);
    const currentStartedAt = input.currentStartedAt !== undefined ? toTimestamp(input.currentStartedAt) : null;

    let current: Session | undefined;
    if (currentId !== undefined) {
        current = live.find((session) => session.id === currentId);
    }
    if (current === undefined && currentStartedAt !== null) {
        if (currentId === undefined) {
            current = live.find((session) => session.id === undefined && session.startedAt === currentStartedAt);
        }
        if (current === undefined) {
            current = { id: currentId, startedAt: currentStartedAt, lastSeenAt: currentStartedAt };
        }
    }
    const allLive = live.slice();
    if (current !== undefined && !allLive.some((session) => session === current)) {
        allLive.push(current);
    }

    const totalIntervals: Interval[] = completed.slice();
    for (const session of allLive) {
        const interval = liveInterval(session, now);
        if (interval !== null) {
            totalIntervals.push(interval);
        }
    }

    const completedIds = new Set<string>();
    for (const session of completed) {
        if (session.id !== undefined) {
            completedIds.add(session.id);
        }
    }
    const effectiveLive = allLive.filter((session) => session.id === undefined || !completedIds.has(session.id));

    return {
        totalMs: unionDuration(totalIntervals),
        completedMs: unionDuration(completed),
        activeMs: current !== undefined ? computeActiveElapsed(current.startedAt, now) : null,
        sessionCount: completed.length + effectiveLive.length,
        completedCount: completed.length,
        liveCount: effectiveLive.length,
        hasActive: current !== undefined
    };
}

function isFormattable(ms: unknown): ms is number {
    return typeof ms === "number" && Number.isFinite(ms) && ms >= 0;
}

export function formatTotalDuration(ms: number | null | undefined): string {
    if (!isFormattable(ms)) {
        return "—";
    }
    if (ms === 0) {
        return "0h";
    }
    const value = Math.min(ms, MAX_SAFE_MS);
    if (value < 0.1 * HOUR_MS) {
        return "<0.1h";
    }
    return `${(value / HOUR_MS).toFixed(1)}h`;
}

export function formatCompletedDuration(ms: number | null | undefined): string {
    if (!isFormattable(ms)) {
        return "—";
    }
    if (ms === 0) {
        return "0m";
    }
    const value = Math.min(ms, MAX_SAFE_MS);
    if (value < MINUTE_MS) {
        return "<1m";
    }
    const totalMinutes = Math.floor(value / MINUTE_MS);
    if (totalMinutes < 60) {
        return `${totalMinutes}m`;
    }
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

export function formatActiveDuration(ms: number | null | undefined): string {
    if (!isFormattable(ms)) {
        return "—";
    }
    if (ms === 0) {
        return "0s";
    }
    const value = Math.min(ms, MAX_SAFE_MS);
    if (value < SECOND_MS) {
        return "<1s";
    }
    const totalSeconds = Math.floor(value / SECOND_MS);
    if (totalSeconds < 60) {
        return `${totalSeconds}s`;
    }
    const totalMinutes = Math.floor(totalSeconds / 60);
    if (totalMinutes < 60) {
        const seconds = totalSeconds % 60;
        return seconds === 0 ? `${totalMinutes}m` : `${totalMinutes}m ${seconds}s`;
    }
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

function ruPlural(count: number, forms: readonly [string, string, string]): string {
    const mod10 = count % 10;
    const mod100 = count % 100;
    if (mod10 === 1 && mod100 !== 11) {
        return forms[0];
    }
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
        return forms[1];
    }
    return forms[2];
}

export function formatSessionCount(count: unknown, lang: AppLanguage = "en"): string {
    const value = typeof count === "number" && Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
    if (lang === "ru") {
        return `${value} ${ruPlural(value, ["сессия", "сессии", "сессий"])}`;
    }
    return `${value} ${value === 1 ? "session" : "sessions"}`;
}
