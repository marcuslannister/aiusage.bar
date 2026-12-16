import { t, type Lang } from "./lang.ts";

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: string;
  minute: string;
}

let cachedTz: string | undefined;
let cachedFormatter: Intl.DateTimeFormat | null | undefined;

function getFormatter(): Intl.DateTimeFormat | null {
  const tz =
    typeof $metrix !== "undefined" && typeof $metrix.timeZone === "string"
      ? $metrix.timeZone.trim()
      : "";
  if (!tz) return null;
  if (cachedFormatter !== undefined && cachedTz === tz) return cachedFormatter;
  cachedTz = tz;
  try {
    cachedFormatter = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    cachedFormatter = null;
  }
  return cachedFormatter;
}

export function zonedParts(ts: number): ZonedParts {
  const date = new Date(ts);
  const fmt = getFormatter();
  if (fmt) {
    try {
      const map: Record<string, string> = {};
      for (const part of fmt.formatToParts(date)) {
        if (part.type !== "literal") map[part.type] = part.value;
      }
      if (map.year && map.month && map.day && map.hour && map.minute) {
        return {
          year: Number(map.year),
          month: Number(map.month),
          day: Number(map.day),
          hour: map.hour === "24" ? "00" : map.hour.padStart(2, "0"),
          minute: map.minute.padStart(2, "0"),
        };
      }
    } catch {
      // Fall back to Date local getters below.
    }
  }
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
    hour: String(date.getHours()).padStart(2, "0"),
    minute: String(date.getMinutes()).padStart(2, "0"),
  };
}

export function clock(ts: number): string {
  const p = zonedParts(ts);
  return `${p.hour}:${p.minute}`;
}

export function ago(ts: number, lang: Lang): string {
  if (!ts) return t(lang, "从未", "never");
  const seconds = Math.round((ts - Date.now()) / 1000);
  const abs = Math.abs(seconds);
  const later = seconds > 0;
  if (abs < 45) return t(lang, "刚刚", "just now");
  const [value, zh, en] =
    abs < 3600
      ? [Math.round(abs / 60), "分钟", "min"]
      : abs < 86_400
        ? [Math.round(abs / 3600), "小时", "hr"]
        : [Math.round(abs / 86_400), "天", "days"];
  return lang === "zh"
    ? `${value} ${zh}${later ? "后" : "前"}`
    : `${value} ${en} ${later ? "from now" : "ago"}`;
}

export function num(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

export function percent(used: unknown, limit: unknown): number {
  const max = num(limit);
  return max > 0 ? Math.min(100, Math.round((num(used) / max) * 100)) : 0;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatDate(ts: number): string {
  const p = zonedParts(ts);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export function formatDateTime(ts: number, lang: Lang): string {
  const p = zonedParts(ts);
  const hm = `${p.hour}:${p.minute}`;
  return t(
    lang,
    `${p.year}年${p.month}月${p.day}日 ${hm}`,
    `${MONTHS[Math.max(0, p.month - 1)]} ${p.day}, ${p.year} ${hm}`,
  );
}

// Absolute time for views that are not redrawn as time passes: "14:32" today,
// otherwise with the date.
export function when(ts: number, lang: Lang): string {
  const p = zonedParts(ts);
  const now = zonedParts(Date.now());
  const hm = `${p.hour}:${p.minute}`;
  if (p.year === now.year && p.month === now.month && p.day === now.day) return hm;
  return t(
    lang,
    `${p.month}月${p.day}日 ${hm}`,
    `${MONTHS[Math.max(0, p.month - 1)]} ${p.day}, ${hm}`,
  );
}
