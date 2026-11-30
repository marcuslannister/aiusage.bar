import { readJSON, writeJSON } from "./shared/kit.ts";
import {
  DAY,
  HOUR,
  type CycleSample,
  type Forecast,
  type PastPeriod,
  type ProviderId,
  type ProviderUsage,
  type Window,
  type WindowTrend,
} from "./types.ts";

const WEEK = 7 * DAY;
const KEEP_MS = 35 * DAY;
const CYCLE_SLACK = 15 * 60_000;
const HISTORY_KEY = "aiusage:history:v1";
const TRENDS_KEY = "aiusage:trends:v1";
const DB_NAME = "aiusage";

export interface Sample {
  t: number;
  used: number;
}

export let history: Record<string, Sample[]> = readJSON(HISTORY_KEY, {});
export let trends: Record<string, WindowTrend> = readJSON(TRENDS_KEY, {});

let sqliteConn: MetrixSqlite | null | undefined;

export function windowKey(id: ProviderId, window: Window): string {
  if (window.span !== undefined || window.name !== undefined) {
    return `${id}:${window.span ?? ""}:${window.name ?? ""}`;
  }
  return `${id}::${window.key ?? ""}`;
}

export function isTrendable(window: Window | undefined, now = Date.now()): boolean {
  return Boolean(
    window &&
    typeof window.span === "number" &&
    window.span > 0 &&
    typeof window.resetsAt === "number" &&
    Number.isFinite(window.resetsAt) &&
    window.resetsAt > now,
  );
}

export function sameCycle(a: number | undefined, b: number): boolean {
  if (a === undefined) return false;
  if (a === 0 && b === 0) return true;
  return Math.abs(a - b) <= CYCLE_SLACK;
}

async function openDatabase(): Promise<MetrixSqlite | null> {
  if (sqliteConn !== undefined) return sqliteConn;
  sqliteConn = null;
  try {
    const sqlite = $metrix.sqlite as { open?: (name: string) => Promise<MetrixSqlite> } | undefined;
    const hasOpen = typeof sqlite?.open === "function";
    const canUse =
      typeof $metrix.caniuse === "function" ? await $metrix.caniuse("sqlite") : hasOpen;
    if (!canUse || !hasOpen) return null;
    const conn = await sqlite.open!(DB_NAME);
    await conn
      .prepare(
        "CREATE TABLE IF NOT EXISTS samples (win TEXT NOT NULL, cycle INTEGER NOT NULL, ts INTEGER NOT NULL, used REAL NOT NULL, PRIMARY KEY (win, ts))",
      )
      .run();
    sqliteConn = conn;
  } catch {
    sqliteConn = null;
  }
  return sqliteConn;
}

function pastLimit(span: number): number {
  return span >= DAY ? 6 : 8;
}

function updateFallbackTrend(key: string, window: Window, now: number): void {
  if (!isTrendable(window, now)) return;
  const resetsAt = window.resetsAt!;
  const span = window.span!;
  const prev = trends[key];
  let cycle = resetsAt;
  let samples: CycleSample[] = [];
  let past: PastPeriod[] = prev?.past ? [...prev.past] : [];

  if (prev && sameCycle(prev.cycle, resetsAt)) {
    cycle = prev.cycle;
    samples = [...prev.samples];
  } else if (prev && prev.cycle < resetsAt - CYCLE_SLACK) {
    const peak = prev.samples.reduce((max, s) => Math.max(max, s.used), 0);
    if (peak > 0 && !past.some((p) => sameCycle(p.cycle, prev.cycle))) {
      past = [...past, { cycle: prev.cycle, used: peak }].slice(-pastLimit(span));
    }
  }

  const last = samples.at(-1);
  if (!last || last.used !== window.used) {
    samples.push({ ts: now, used: window.used });
    if (samples.length > 96) samples = samples.slice(-96);
  }
  trends[key] = { cycle, samples, past };
}

export async function recordHistory(next: ProviderUsage[], now = Date.now()): Promise<void> {
  for (const item of next) {
    if (item.status !== "ok") continue;
    for (const window of item.windows) {
      const key = windowKey(item.id, window);
      const list = (history[key] ?? []).filter((sample) => now - sample.t < WEEK);
      const last = list.at(-1);
      if (last && Math.floor(last.t / HOUR) === Math.floor(now / HOUR)) last.used = window.used;
      else list.push({ t: now, used: window.used });
      history[key] = list;
      updateFallbackTrend(key, window, now);
    }
  }
  writeJSON(HISTORY_KEY, history);

  const conn = await openDatabase();
  if (conn) {
    try {
      for (const item of next) {
        if (item.status !== "ok") continue;
        for (const window of item.windows) {
          if (!isTrendable(window, now)) continue;
          const key = windowKey(item.id, window);
          const resetsAt = window.resetsAt!;
          const last = await conn
            .prepare("SELECT cycle, used FROM samples WHERE win = ? ORDER BY ts DESC LIMIT 1")
            .bind(key)
            .first<{ cycle: number; used: number }>();
          const cycle = last && sameCycle(last.cycle, resetsAt) ? last.cycle : resetsAt;
          if (!last || last.cycle !== cycle || last.used !== window.used) {
            await conn
              .prepare("INSERT OR REPLACE INTO samples (win, cycle, ts, used) VALUES (?, ?, ?, ?)")
              .bind(key, cycle, now, window.used)
              .run();
          }
          const [sampleRows, pastRows] = await conn.batch<{
            ts?: number;
            cycle?: number;
            used: number;
          }>([
            conn
              .prepare("SELECT ts, used FROM samples WHERE win = ? AND cycle = ? ORDER BY ts")
              .bind(key, cycle),
            conn
              .prepare(
                "SELECT cycle, MAX(used) AS used FROM samples WHERE win = ? AND cycle < ? GROUP BY cycle ORDER BY cycle DESC LIMIT ?",
              )
              .bind(key, cycle - CYCLE_SLACK, pastLimit(window.span!)),
          ]);
          const samples: CycleSample[] = (sampleRows?.results ?? [])
            .filter((r): r is { ts: number; used: number } => typeof r.ts === "number")
            .map((r) => ({ ts: r.ts, used: r.used }));
          const past: PastPeriod[] = (pastRows?.results ?? [])
            .filter((r): r is { cycle: number; used: number } => typeof r.cycle === "number")
            .map((r) => ({ cycle: r.cycle, used: r.used }))
            .reverse();
          trends[key] = { cycle, samples, past };
        }
      }
      await conn
        .prepare("DELETE FROM samples WHERE ts < ?")
        .bind(now - KEEP_MS)
        .run();
    } catch {
      // History stays resilient via localStorage fallback when SQLite fails.
    }
  }
  writeJSON(TRENDS_KEY, trends);
}

export function windowTrend(id: ProviderId, window: Window): WindowTrend | undefined {
  return trends[windowKey(id, window)];
}

// Recent samples follow a change of pace sooner; the lookback grows with the
// window so a short burst doesn't swing a weekly forecast. A minimum observation
// threshold prevents false exhaustion alarms right after a cycle resets.
export function forecastWindow(id: ProviderId, window: Window, now = Date.now()): Forecast | null {
  if (!isTrendable(window, now)) return null;
  const resetsAt = window.resetsAt!;
  const span = window.span!;
  if (window.used >= 100) {
    return { full: true, rate: 0, atReset: 100 };
  }
  const start = resetsAt - span;
  const elapsedMs = Math.max(0, now - start);
  const elapsedRatio = span > 0 ? elapsedMs / span : 0;
  const minObservationMs = Math.min(30 * 60_000, span * 0.08);
  const confident = elapsedMs >= minObservationMs && (window.used >= 15 || elapsedRatio >= 0.12);
  if (!confident) {
    return { full: false, rate: 0, atReset: window.used };
  }
  const key = windowKey(id, window);
  const since = Math.max(start, now - Math.max(HOUR, span / 7));
  const cycleSamples = trends[key]?.samples;
  let base: { ts: number; used: number } | undefined;
  if (cycleSamples?.length) {
    base = cycleSamples.find((s) => s.ts >= since && s.ts <= now - 30 * 60_000);
  }
  if (!base) {
    const hourly = history[key] ?? [];
    const hit = hourly.find((s) => s.t >= since && s.t <= now - 30 * 60_000);
    if (hit) base = { ts: hit.t, used: hit.used };
  }
  const from = base ?? { ts: start, used: 0 };
  const rate = now > from.ts ? Math.max(0, (window.used - from.used) / (now - from.ts)) : 0;
  const out = rate > 0 ? now + (100 - window.used) / rate : Number.POSITIVE_INFINITY;
  const atReset = Math.min(100, Math.round((window.used + rate * (resetsAt - now)) * 100) / 100);
  return {
    full: false,
    rate,
    runsOutAt: out < resetsAt ? out : undefined,
    atReset,
  };
}

export interface WindowPair {
  item: ProviderUsage;
  window: Window;
}

// The window that blocks first: already full, then earliest projected run-out,
// then highest current usage.
export function sortByUrgency(pairs: WindowPair[], now = Date.now()): WindowPair[] {
  const urgency = ({ item, window }: WindowPair): number => {
    const fc = forecastWindow(item.id, window, now);
    if (!fc) return Number.POSITIVE_INFINITY;
    return fc.full ? Number.NEGATIVE_INFINITY : (fc.runsOutAt ?? Number.POSITIVE_INFINITY);
  };
  return pairs.slice().sort((a, b) => urgency(a) - urgency(b) || b.window.used - a.window.used);
}

export function resetHistoryForTest(): void {
  history = {};
  trends = {};
  sqliteConn = undefined;
}
