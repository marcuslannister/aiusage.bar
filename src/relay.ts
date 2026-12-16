import {
  currentLang,
  errorText,
  fetchWithTimeout,
  formatDate,
  readJSON,
  sanitizeErrorText,
  t,
  writeJSON,
  type Lang,
} from "./shared/kit.ts";
import {
  DAY,
  HOUR,
  type ExtraMetric,
  type ProviderUsage,
  type RelayConfig,
  type RelayType,
  type Window,
} from "./types.ts";

export const OPENROUTER_DEFAULT_BASE_URL = "https://openrouter.ai";
export const RELAYS_STORAGE_KEY = "aiusage:relays:v1";
export const RELAY_TOKENS_SECRET = "relayTokens";

const NEWAPI_QUOTA_PER_USD = 500_000;
const MAX_SECRET_BYTES = 2560;

export const STATIC_NETWORK_ORIGINS = new Set([
  "https://api.anthropic.com",
  "https://platform.claude.com",
  "https://chatgpt.com",
  "https://auth.openai.com",
  "https://cloudcode-pa.googleapis.com",
  "https://cli-chat-proxy.grok.com",
  "https://openrouter.ai",
]);

export interface RelayMeta {
  type: RelayType;
  label: string;
  zhLabel: string;
  defaultPath: string;
  defaultBaseUrl?: string;
}

export const RELAY_META: Record<RelayType, RelayMeta> = {
  sub2api: {
    type: "sub2api",
    label: "sub2api",
    zhLabel: "sub2api",
    defaultPath: "/v1/usage",
  },
  newapi: {
    type: "newapi",
    label: "New API",
    zhLabel: "new-api / one-api",
    defaultPath: "/api/user/self",
  },
  openrouter: {
    type: "openrouter",
    label: "OpenRouter",
    zhLabel: "OpenRouter",
    defaultPath: "/api/v1/key",
    defaultBaseUrl: OPENROUTER_DEFAULT_BASE_URL,
  },
  generic: {
    type: "generic",
    label: "Generic",
    zhLabel: "通用",
    defaultPath: "/v1/usage",
  },
};

export const RELAY_TYPES: RelayType[] = ["sub2api", "newapi", "openrouter", "generic"];

function asNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

function asTime(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < 10_000_000_000 ? value * 1000 : value;
  }
  if (typeof value !== "string" || !value.trim()) return undefined;
  const n = Number(value);
  if (Number.isFinite(n) && n > 0) return n < 10_000_000_000 ? n * 1000 : n;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function readText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function clampPct(value: number): number {
  return Math.round(Math.max(0, Math.min(100, value)) * 100) / 100;
}

function pctOf(used: number | undefined, limit: number | undefined): number | undefined {
  if (limit === undefined || limit <= 0) return undefined;
  return clampPct(((used ?? 0) / limit) * 100);
}

export function currencySymbol(unit: string): string | null {
  switch (unit.trim().toUpperCase()) {
    case "USD":
    case "$":
      return "$";
    case "CNY":
    case "RMB":
    case "CN¥":
    case "¥":
      return "¥";
    case "EUR":
    case "€":
      return "€";
    case "GBP":
    case "£":
      return "£";
    default:
      return null;
  }
}

export function formatAmount(value: number, unit = "USD"): string {
  const formatted = value.toFixed(2);
  const symbol = currencySymbol(unit);
  return symbol ? `${symbol}${formatted}` : `${formatted} ${unit.trim() || "USD"}`;
}

function formatDateShort(ts: number): string {
  return formatDate(ts);
}

function parseWindowSpan(raw: string): number | undefined {
  const s = raw.trim().toLowerCase();
  if (s === "daily" || s === "day") return DAY;
  if (s === "weekly" || s === "week") return 7 * DAY;
  if (s === "monthly" || s === "month") return 30 * DAY;
  const match = /^(\d+(?:\.\d+)?)\s*(m|min|h|hr|d|w)$/.exec(s);
  if (!match) return undefined;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return undefined;
  switch (match[2]) {
    case "m":
    case "min":
      return amount * 60_000;
    case "h":
    case "hr":
      return amount * HOUR;
    case "d":
      return amount * DAY;
    case "w":
      return amount * 7 * DAY;
    default:
      return undefined;
  }
}

export interface ParsedRelayUrl {
  baseUrl: string;
  origin: string;
  hostname: string;
  isHttp: boolean;
}

export function normalizeRelayUrl(raw: string, type: RelayType): ParsedRelayUrl | null {
  const trimmed = raw.trim();
  const candidate = !trimmed && type === "openrouter" ? OPENROUTER_DEFAULT_BASE_URL : trimmed;
  if (!candidate) return null;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (!parsed.hostname || parsed.username || parsed.password) return null;
  const pathname = parsed.pathname.replace(/\/+$/, "");
  const baseUrl = `${parsed.origin}${pathname}`;
  return {
    baseUrl,
    origin: parsed.origin,
    hostname: parsed.hostname,
    isHttp: parsed.protocol === "http:",
  };
}

export function normalizeRelayPath(raw: string, type: RelayType): string {
  const trimmed = raw.trim();
  const value = trimmed || RELAY_META[type].defaultPath;
  return value.startsWith("/") ? value : `/${value}`;
}

export function isStaticRelayOrigin(baseUrl: string): boolean {
  try {
    return STATIC_NETWORK_ORIGINS.has(new URL(baseUrl).origin);
  } catch {
    return false;
  }
}

export function permissionSpecForRelay(parsed: ParsedRelayUrl) {
  return {
    network: [
      {
        origin: parsed.origin,
        fromURL: true,
        ...(parsed.isHttp ? { allowHTTP: true } : {}),
      },
    ],
  };
}

export function relayProviderId(id: string): `relay:${string}` {
  return `relay:${id}`;
}

export function relayDisplayName(relay: RelayConfig): string {
  if (relay.name.trim()) return relay.name.trim();
  if (relay.type === "openrouter") return "OpenRouter";
  try {
    return new URL(relay.baseUrl).hostname;
  } catch {
    return relay.baseUrl || RELAY_META[relay.type].label;
  }
}

export function newRelayId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function loadRelayConfigs(): RelayConfig[] {
  const raw = readJSON<unknown>(RELAYS_STORAGE_KEY, []);
  if (!Array.isArray(raw)) return [];
  const out: RelayConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const type = rec.type;
    if (type !== "sub2api" && type !== "newapi" && type !== "openrouter" && type !== "generic") {
      continue;
    }
    const id = readText(rec.id);
    const parsed = normalizeRelayUrl(readText(rec.baseUrl) ?? "", type);
    if (!id || !parsed) continue;
    out.push({
      id,
      type,
      name: readText(rec.name) ?? "",
      baseUrl: parsed.baseUrl,
      path: normalizeRelayPath(readText(rec.path) ?? "", type),
      userId: readText(rec.userId) ?? "",
    });
  }
  return out;
}

export function saveRelayConfigs(relays: RelayConfig[]): void {
  writeJSON(RELAYS_STORAGE_KEY, relays);
}

export function readRelayTokens(): Record<string, string> {
  try {
    const raw = $metrix.secret(RELAY_TOKENS_SECRET);
    if (!raw || !raw.trim()) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const map: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) map[k] = v.trim();
    }
    return map;
  } catch {
    return {};
  }
}

export async function writeRelayTokens(
  tokens: Record<string, string>,
  lang: Lang = currentLang(),
): Promise<void> {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(tokens)) {
    const trimmed = v.trim();
    if (trimmed) clean[k] = trimmed;
  }
  if (Object.keys(clean).length === 0) {
    if (typeof $metrix.deleteSecret === "function") {
      await $metrix.deleteSecret(RELAY_TOKENS_SECRET);
    }
    return;
  }
  const encoded = JSON.stringify(clean);
  if (new TextEncoder().encode(encoded).byteLength > MAX_SECRET_BYTES) {
    throw new RangeError(
      t(
        lang,
        "中转站密钥总大小超出系统钥匙串上限（2560 字节）",
        "Relay keys exceed the system keychain limit (2560 bytes)",
      ),
    );
  }
  if (typeof $metrix.setSecret !== "function") {
    throw new Error(
      t(
        lang,
        "当前 Metrix.Bar 版本不支持保存密钥",
        "This Metrix.Bar version does not support saving secrets",
      ),
    );
  }
  await $metrix.setSecret(RELAY_TOKENS_SECRET, encoded);
}

async function queryJson(
  baseUrl: string,
  path: string,
  headers: Record<string, string>,
  lang: Lang,
  timeoutMs = 12_000,
): Promise<Record<string, unknown>> {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const response = await fetchWithTimeout(
    `${baseUrl}${cleanPath}`,
    { method: "GET", headers },
    timeoutMs,
  );
  const text = await response.text().catch(() => "");
  let json: Record<string, unknown> | null = null;
  try {
    const parsed = text ? (JSON.parse(text) as unknown) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      json = parsed as Record<string, unknown>;
    }
  } catch {
    // Non-JSON error page (e.g. 502 HTML) handled below.
  }
  if (!response.ok) {
    const errObj = json?.error as Record<string, unknown> | string | undefined;
    const message =
      (typeof errObj === "object" ? readText(errObj?.message) : readText(errObj)) ??
      readText(json?.message) ??
      readText(json?.detail);
    throw new Error(
      message
        ? t(lang, `HTTP ${response.status}：${message}`, `HTTP ${response.status}: ${message}`)
        : `HTTP ${response.status}`,
    );
  }
  if (!json) {
    throw new Error(
      t(
        lang,
        "接口未返回有效 JSON，请检查地址与路径",
        "Endpoint did not return valid JSON. Check the URL and path.",
      ),
    );
  }
  return json;
}

export function parseSub2Api(
  relay: RelayConfig,
  json: Record<string, unknown>,
  lang: Lang = currentLang(),
): ProviderUsage {
  if (json.error || json.isValid === false) {
    const errObj = json.error as Record<string, unknown> | string | undefined;
    const msg =
      (typeof errObj === "object" ? readText(errObj?.message) : readText(errObj)) ??
      readText(json.message) ??
      t(lang, "API Key 无效或查询失败", "Invalid API key or request failed");
    throw new Error(msg);
  }

  const unit = readText(json.unit) ?? "USD";
  const windows: Window[] = [];
  const extras: ExtraMetric[] = [];
  let plan = readText(json.planName);

  // 1. Subscription mode
  if (json.subscription && typeof json.subscription === "object") {
    const sub = json.subscription as Record<string, unknown>;
    const weeklyStart = asTime(sub.weekly_window_start);
    const addSubWindow = (
      key: string,
      span: number,
      usedVal: unknown,
      limitVal: unknown,
      resetsAt?: number,
    ) => {
      const limit = asNumber(limitVal);
      const used = asNumber(usedVal) ?? 0;
      const pct = pctOf(used, limit);
      if (pct === undefined || limit === undefined) return;
      windows.push({
        key,
        span,
        used: pct,
        resetsAt,
        detail: `${formatAmount(used, unit)} / ${formatAmount(limit, unit)}`,
        remainingDetail: `${formatAmount(Math.max(0, limit - used), unit)} / ${formatAmount(limit, unit)}`,
      });
    };
    addSubWindow("sub-daily", DAY, sub.daily_usage_usd, sub.daily_limit_usd);
    addSubWindow(
      "sub-weekly",
      7 * DAY,
      sub.weekly_usage_usd,
      sub.weekly_limit_usd,
      weeklyStart ? weeklyStart + 7 * DAY : undefined,
    );
    addSubWindow("sub-monthly", 30 * DAY, sub.monthly_usage_usd, sub.monthly_limit_usd);

    const remaining = asNumber(json.remaining);
    if (remaining !== undefined && remaining < 0) {
      extras.push({
        id: "unlimited",
        labelZh: "订阅额度",
        labelEn: "Subscription",
        value: "∞",
        summary: true,
      });
    } else if (remaining !== undefined) {
      extras.push({
        id: "remaining",
        labelZh: "剩余额度",
        labelEn: "Remaining",
        value: formatAmount(remaining, unit),
        summary: true,
      });
    } else if (!windows.length) {
      extras.push({
        id: "unlimited",
        labelZh: "订阅额度",
        labelEn: "Subscription",
        value: "∞",
        summary: true,
      });
    }

    const expiresAt = asTime(sub.expires_at);
    if (expiresAt) {
      extras.push({
        id: "expires",
        labelZh: "有效期至",
        labelEn: "Expires",
        value: formatDateShort(expiresAt),
        tone: "muted",
      });
    }

    return buildRelayUsage(relay, { plan: plan ?? "Subscription", windows, extras });
  }

  // 2. Quota-limited key mode
  if (json.quota && typeof json.quota === "object") {
    const q = json.quota as Record<string, unknown>;
    const qUnit = readText(q.unit) ?? unit;
    const limit = asNumber(q.limit);
    const used = asNumber(q.used);
    const remaining = asNumber(q.remaining);
    const pct = pctOf(used, limit);
    if (pct !== undefined && limit !== undefined) {
      const rem =
        remaining !== undefined ? Math.max(0, remaining) : Math.max(0, limit - (used ?? 0));
      windows.push({
        key: "quota",
        name: "Quota",
        used: pct,
        detail: `${formatAmount(used ?? 0, qUnit)} / ${formatAmount(limit, qUnit)}`,
        remainingDetail: `${formatAmount(rem, qUnit)} / ${formatAmount(limit, qUnit)}`,
      });
    }
    if (remaining !== undefined) {
      extras.push({
        id: "remaining",
        labelZh: "剩余额度",
        labelEn: "Remaining",
        value: formatAmount(remaining, qUnit),
        summary: true,
      });
    } else if (!windows.length && used !== undefined) {
      extras.push({
        id: "used",
        labelZh: "已用额度",
        labelEn: "Used",
        value: formatAmount(used, qUnit),
        summary: true,
      });
    }
    return buildRelayUsage(relay, { plan: plan ?? "Quota", windows, extras });
  }

  // 3. Rate-limit windows mode
  if (Array.isArray(json.rate_limits) && json.rate_limits.length > 0) {
    for (const raw of json.rate_limits) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as Record<string, unknown>;
      const winName = readText(item.window) ?? "Limit";
      const span = parseWindowSpan(winName);
      const limit = asNumber(item.limit);
      const used = asNumber(item.used);
      const pct = pctOf(used, limit);
      if (pct !== undefined && limit !== undefined) {
        windows.push({
          key: `rl-${winName}`,
          span,
          name: span ? undefined : winName,
          used: pct,
          resetsAt: asTime(item.reset_at),
          detail: `${formatAmount(used ?? 0, unit)} / ${formatAmount(limit, unit)}`,
          remainingDetail: `${formatAmount(Math.max(0, limit - (used ?? 0)), unit)} / ${formatAmount(limit, unit)}`,
        });
      } else {
        extras.push({
          id: `rl-${winName}`,
          labelZh: winName,
          labelEn: winName,
          value: used !== undefined ? formatAmount(used, unit) : "∞",
          summary: !extras.length,
        });
      }
    }
    return buildRelayUsage(relay, { plan: plan ?? "Rate limit", windows, extras });
  }

  // 4. Wallet balance mode
  const remaining = asNumber(json.remaining ?? json.balance);
  if (remaining === undefined) {
    throw new Error(t(lang, "sub2api 未返回余额数据", "sub2api returned no balance data"));
  }
  if (plan === "钱包余额") plan = undefined;
  extras.push({
    id: "balance",
    labelZh: "余额",
    labelEn: "Balance",
    value: remaining < 0 ? "∞" : formatAmount(remaining, unit),
    summary: true,
  });
  return buildRelayUsage(relay, { plan, windows, extras });
}

function parseNewApiSubscriptionPayload(
  relay: RelayConfig,
  json: Record<string, unknown>,
  usedUsd: number | undefined,
  lang: Lang,
): ProviderUsage {
  const errObj = json.error as Record<string, unknown> | string | undefined;
  const err =
    (typeof errObj === "object" ? readText(errObj?.message) : readText(errObj)) ??
    readText(json.message);
  if (err) throw new Error(err);

  const total =
    asNumber(json.hard_limit_usd) ??
    asNumber(json.soft_limit_usd) ??
    asNumber(json.system_hard_limit_usd);
  if (total === undefined) {
    throw new Error(t(lang, "未返回订阅额度", "No subscription quota returned"));
  }

  const windows: Window[] = [];
  const extras: ExtraMetric[] = [];
  if (usedUsd !== undefined && total > 0) {
    const remaining = Math.max(0, total - usedUsd);
    windows.push({
      key: "subscription",
      name: "Subscription",
      used: clampPct((usedUsd / total) * 100),
      detail: `${formatAmount(usedUsd, "USD")} / ${formatAmount(total, "USD")}`,
      remainingDetail: `${formatAmount(remaining, "USD")} / ${formatAmount(total, "USD")}`,
    });
    extras.push({
      id: "remaining",
      labelZh: "剩余额度",
      labelEn: "Remaining",
      value: formatAmount(remaining, "USD"),
      summary: true,
    });
  } else {
    extras.push({
      id: "total",
      labelZh: "总额度",
      labelEn: "Total",
      value: formatAmount(total, "USD"),
      summary: true,
    });
  }

  const accessUntil = asTime(json.access_until);
  if (accessUntil) {
    extras.push({
      id: "expires",
      labelZh: "有效期至",
      labelEn: "Expires",
      value: formatDateShort(accessUntil),
      tone: "muted",
    });
  }
  return buildRelayUsage(relay, { plan: "Subscription", windows, extras });
}

function isNewApiSubscriptionShape(json: Record<string, unknown>): boolean {
  return (
    json.hard_limit_usd !== undefined ||
    json.soft_limit_usd !== undefined ||
    json.system_hard_limit_usd !== undefined
  );
}

/**
 * QuantumNous/new-api's GET /api/usage/token returns raw internal quota units
 * (500,000 = $1) with `data.object === "token_usage"`. Some third-party forks
 * expose pre-divided USD floats without that marker, so scale only when the
 * standard marker is present or all positive values look like integer quota.
 */
function scaleTokenUsageAmount(
  value: number | undefined,
  useQuotaUnits: boolean,
): number | undefined {
  if (value === undefined) return undefined;
  return useQuotaUnits ? value / NEWAPI_QUOTA_PER_USD : value;
}

export function parseNewApiBody(
  relay: RelayConfig,
  json: Record<string, unknown>,
  subscriptionUsedUsd?: number,
  lang: Lang = currentLang(),
): ProviderUsage {
  if (isNewApiSubscriptionShape(json)) {
    return parseNewApiSubscriptionPayload(relay, json, subscriptionUsedUsd, lang);
  }

  const ok = json.success === true || json.code === true;
  if (!ok) {
    throw new Error(readText(json.message) ?? t(lang, "查询失败", "Request failed"));
  }
  const data = (json.data ?? {}) as Record<string, unknown>;
  const windows: Window[] = [];
  const extras: ExtraMetric[] = [];

  // /api/usage/token shape
  if (
    data.total_available !== undefined ||
    data.total_used !== undefined ||
    data.unlimited_quota !== undefined
  ) {
    const rawGranted = asNumber(data.total_granted);
    const rawUsed = asNumber(data.total_used);
    const rawAvailable = asNumber(data.total_available);
    const nums = [rawGranted, rawUsed, rawAvailable].filter(
      (n): n is number => n !== undefined && n > 0,
    );
    const useQuotaUnits =
      data.object === "token_usage" ||
      (nums.length > 0 && nums.every((n) => Number.isInteger(n)) && Math.max(...nums) >= 1000);

    const granted = scaleTokenUsageAmount(rawGranted, useQuotaUnits);
    const used = scaleTokenUsageAmount(rawUsed, useQuotaUnits);
    const available = scaleTokenUsageAmount(rawAvailable, useQuotaUnits);
    const unlimited = Boolean(data.unlimited_quota);
    const tokenName = readText(data.name);

    if (unlimited) {
      extras.push({
        id: "unlimited",
        labelZh: "剩余额度",
        labelEn: "Remaining",
        value: "∞",
        summary: true,
      });
      if (used !== undefined) {
        extras.push({
          id: "used",
          labelZh: "已用额度",
          labelEn: "Used",
          value: formatAmount(used, "USD"),
          tone: "muted",
        });
      }
    } else {
      const total =
        granted ?? (available !== undefined && used !== undefined ? available + used : undefined);
      const pct = pctOf(used, total);
      if (pct !== undefined && total !== undefined) {
        const rem =
          available !== undefined ? Math.max(0, available) : Math.max(0, total - (used ?? 0));
        windows.push({
          key: "token-quota",
          name: tokenName ?? "Token",
          used: pct,
          detail: `${formatAmount(used ?? 0, "USD")} / ${formatAmount(total, "USD")}`,
          remainingDetail: `${formatAmount(rem, "USD")} / ${formatAmount(total, "USD")}`,
        });
      }
      if (available !== undefined) {
        extras.push({
          id: "remaining",
          labelZh: "剩余额度",
          labelEn: "Remaining",
          value: formatAmount(available, "USD"),
          summary: true,
        });
      } else if (used !== undefined) {
        extras.push({
          id: "used",
          labelZh: "已用额度",
          labelEn: "Used",
          value: formatAmount(used, "USD"),
          summary: true,
        });
      }
    }

    const expiresAt = asTime(data.expires_at);
    if (expiresAt) {
      extras.push({
        id: "expires",
        labelZh: "有效期至",
        labelEn: "Expires",
        value: formatDateShort(expiresAt),
        tone: "muted",
      });
    }

    return buildRelayUsage(relay, { plan: tokenName, windows, extras });
  }

  // /api/user/self shape (account balance)
  const quota = asNumber(data.quota);
  const usedQuota = asNumber(data.used_quota);
  if (quota === undefined && usedQuota === undefined) {
    throw new Error(t(lang, "未返回账户额度信息", "No account quota returned"));
  }
  const statusOk = data.status === undefined || data.status === null || data.status === 1;
  if (!statusOk) {
    throw new Error(t(lang, "账户已被禁用", "Account is disabled"));
  }
  const group = readText(data.group);
  const plan = group && group.toLowerCase() !== "default" ? group : undefined;
  if (quota !== undefined) {
    extras.push({
      id: "balance",
      labelZh: "余额",
      labelEn: "Balance",
      value: formatAmount(quota / NEWAPI_QUOTA_PER_USD, "USD"),
      summary: true,
    });
  }
  if (usedQuota !== undefined) {
    extras.push({
      id: "used",
      labelZh: "已用",
      labelEn: "Used",
      value: formatAmount(usedQuota / NEWAPI_QUOTA_PER_USD, "USD"),
      tone: "muted",
      summary: quota === undefined,
    });
  }
  return buildRelayUsage(relay, { plan, windows, extras });
}

export function parseOpenRouterPayload(
  relay: RelayConfig,
  json: Record<string, unknown>,
  creditsJson?: Record<string, unknown>,
  lang: Lang = currentLang(),
): ProviderUsage {
  if (json.error) {
    const errObj = json.error as Record<string, unknown> | string;
    const msg = typeof errObj === "object" ? readText(errObj.message) : readText(errObj);
    throw new Error(msg ?? t(lang, "OpenRouter 查询失败", "OpenRouter request failed"));
  }
  const data = json.data as Record<string, unknown> | undefined;
  if (!data || typeof data !== "object") {
    throw new Error(t(lang, "OpenRouter 未返回有效数据", "OpenRouter returned no valid data"));
  }

  const windows: Window[] = [];
  const extras: ExtraMetric[] = [];

  // /api/v1/credits shape directly
  if (data.total_credits !== undefined || data.total_usage !== undefined) {
    const total = asNumber(data.total_credits);
    const used = asNumber(data.total_usage);
    const remaining = total !== undefined && used !== undefined ? Math.max(0, total - used) : total;
    const pct = pctOf(used, total);
    if (pct !== undefined && total !== undefined) {
      windows.push({
        key: "credits",
        name: "Credits",
        used: pct,
        detail: `${formatAmount(used ?? 0, "USD")} / ${formatAmount(total, "USD")}`,
        remainingDetail:
          remaining !== undefined
            ? `${formatAmount(remaining, "USD")} / ${formatAmount(total, "USD")}`
            : undefined,
      });
    }
    if (remaining !== undefined) {
      extras.push({
        id: "remaining",
        labelZh: "余额",
        labelEn: "Remaining",
        value: formatAmount(remaining, "USD"),
        summary: true,
      });
    }
    return buildRelayUsage(relay, { plan: "Credits", windows, extras });
  }

  let limit = asNumber(data.limit);
  let remaining = asNumber(data.limit_remaining);
  let used = asNumber(data.usage);

  const creditsData = creditsJson?.data as Record<string, unknown> | undefined;
  if (limit === undefined && remaining === undefined && creditsData) {
    const totalCredits = asNumber(creditsData.total_credits);
    const totalUsage = asNumber(creditsData.total_usage);
    if (totalCredits !== undefined) {
      limit = totalCredits;
      if (totalUsage !== undefined) {
        used = totalUsage;
        remaining = Math.max(0, totalCredits - totalUsage);
      } else {
        remaining = totalCredits;
      }
    }
  }

  const resetSpan = parseWindowSpan(readText(data.limit_reset) ?? "");
  const isFree = Boolean(data.is_free_tier);
  // For period-reset keys, `limit - limit_remaining` reflects current-period usage
  // more accurately than lifetime cumulative `usage`.
  const windowUsed =
    limit !== undefined && remaining !== undefined ? Math.max(0, limit - remaining) : used;
  const pct = pctOf(windowUsed, limit);
  if (pct !== undefined && limit !== undefined) {
    const rem =
      remaining !== undefined ? Math.max(0, remaining) : Math.max(0, limit - (windowUsed ?? 0));
    windows.push({
      key: resetSpan ? `limit-${resetSpan}` : "limit",
      span: resetSpan,
      name: resetSpan ? undefined : "Limit",
      used: pct,
      detail: `${formatAmount(windowUsed ?? 0, "USD")} / ${formatAmount(limit, "USD")}`,
      remainingDetail: `${formatAmount(rem, "USD")} / ${formatAmount(limit, "USD")}`,
    });
  }

  if (remaining !== undefined) {
    extras.push({
      id: "remaining",
      labelZh: "剩余额度",
      labelEn: "Remaining",
      value: formatAmount(remaining, "USD"),
      summary: true,
    });
  } else {
    extras.push({
      id: "unlimited",
      labelZh: "剩余额度",
      labelEn: "Remaining",
      value: "∞",
      summary: true,
    });
  }
  if (used !== undefined && !windows.length) {
    extras.push({
      id: "used",
      labelZh: "已用",
      labelEn: "Used",
      value: formatAmount(used, "USD"),
      tone: "muted",
    });
  }

  return buildRelayUsage(relay, {
    plan: isFree ? "Free" : undefined,
    windows,
    extras,
  });
}

export function parseGenericPayload(
  relay: RelayConfig,
  json: Record<string, unknown>,
  lang: Lang = currentLang(),
): ProviderUsage {
  const isValid = json.is_active ?? json.isValid ?? true;
  if (isValid === false) {
    throw new Error(readText(json.message) ?? t(lang, "API Key 无效", "Invalid API key"));
  }
  const quota = (json.quota && typeof json.quota === "object" ? json.quota : {}) as Record<
    string,
    unknown
  >;
  const unit = readText(json.unit) ?? readText(quota.unit) ?? "USD";
  const remaining = asNumber(json.remaining ?? quota.remaining ?? json.balance);
  const used = asNumber(quota.used ?? json.used);
  const limit = asNumber(quota.limit ?? json.limit);
  const windows: Window[] = [];
  const extras: ExtraMetric[] = [];

  const pct = pctOf(used, limit);
  if (pct !== undefined && limit !== undefined) {
    const rem = remaining !== undefined ? Math.max(0, remaining) : Math.max(0, limit - (used ?? 0));
    windows.push({
      key: "quota",
      name: "Quota",
      used: pct,
      detail: `${formatAmount(used ?? 0, unit)} / ${formatAmount(limit, unit)}`,
      remainingDetail: `${formatAmount(rem, unit)} / ${formatAmount(limit, unit)}`,
    });
  }
  if (remaining !== undefined) {
    extras.push({
      id: "remaining",
      labelZh: "余额",
      labelEn: "Remaining",
      value: formatAmount(remaining, unit),
      summary: true,
    });
  } else if (used !== undefined && !windows.length) {
    extras.push({
      id: "used",
      labelZh: "已用",
      labelEn: "Used",
      value: formatAmount(used, unit),
      summary: true,
    });
  }
  const extraText = readText(json.extra);
  if (extraText) {
    extras.push({
      id: "extra",
      labelZh: "说明",
      labelEn: "Note",
      value: extraText,
      tone: "muted",
    });
  }
  if (!windows.length && !extras.length) {
    throw new Error(t(lang, "未解析到余额或额度字段", "No balance or quota fields found"));
  }
  return buildRelayUsage(relay, {
    plan: readText(json.planName),
    windows,
    extras,
  });
}

function buildRelayUsage(
  relay: RelayConfig,
  data: { plan?: string; windows: Window[]; extras: ExtraMetric[] },
): ProviderUsage {
  return {
    id: relayProviderId(relay.id),
    kind: "relay",
    name: relayDisplayName(relay),
    status: "ok",
    plan: data.plan,
    url: relay.baseUrl,
    relayId: relay.id,
    relayType: relay.type,
    windows: data.windows,
    extras: data.extras.length ? data.extras : undefined,
  };
}

async function fetchNewApiSubscriptionUsage(
  baseUrl: string,
  headers: Record<string, string>,
  lang: Lang,
): Promise<number | undefined> {
  try {
    const usageJson = await queryJson(baseUrl, "/dashboard/billing/usage", headers, lang, 10_000);
    const totalUsage = asNumber(usageJson.total_usage);
    return totalUsage !== undefined ? totalUsage / 100 : undefined;
  } catch {
    return undefined;
  }
}

export async function fetchRelay(
  relay: RelayConfig,
  token: string,
  lang: Lang = currentLang(),
): Promise<ProviderUsage> {
  const cleanToken = token.trim();
  if (!cleanToken) throw new Error(t(lang, "未配置 API Key", "API key not configured"));

  const parsed = normalizeRelayUrl(relay.baseUrl, relay.type);
  if (!parsed) throw new Error(t(lang, "中转站地址无效", "Invalid relay URL"));
  const path = normalizeRelayPath(relay.path, relay.type);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${cleanToken}`,
    Accept: "application/json",
  };
  if (relay.type === "newapi") {
    headers["Content-Type"] = "application/json";
    if (relay.userId.trim()) headers["New-Api-User"] = relay.userId.trim();
  }

  const subHeaders: Record<string, string> = { ...headers };
  delete subHeaders["New-Api-User"];

  try {
    const json = await queryJson(parsed.baseUrl, path, headers, lang);
    switch (relay.type) {
      case "sub2api":
        return parseSub2Api(relay, json, lang);
      case "newapi": {
        if (isNewApiSubscriptionShape(json)) {
          const usedUsd = await fetchNewApiSubscriptionUsage(parsed.baseUrl, subHeaders, lang);
          return parseNewApiBody(relay, json, usedUsd, lang);
        }
        return parseNewApiBody(relay, json, undefined, lang);
      }
      case "openrouter": {
        const data = (json.data ?? {}) as Record<string, unknown>;
        let creditsJson: Record<string, unknown> | undefined;
        if (
          data.total_credits === undefined &&
          data.total_usage === undefined &&
          data.limit == null &&
          data.limit_remaining == null
        ) {
          try {
            creditsJson = await queryJson(parsed.baseUrl, "/api/v1/credits", headers, lang, 8_000);
          } catch {
            // Standard OpenRouter API keys do not have access to /credits.
          }
        }
        return parseOpenRouterPayload(relay, json, creditsJson, lang);
      }
      case "generic":
        return parseGenericPayload(relay, json, lang);
    }
  } catch (firstError) {
    if (relay.type === "newapi" && path !== "/dashboard/billing/subscription") {
      try {
        const subJson = await queryJson(
          parsed.baseUrl,
          "/dashboard/billing/subscription",
          subHeaders,
          lang,
        );
        const usedUsd = await fetchNewApiSubscriptionUsage(parsed.baseUrl, subHeaders, lang);
        return parseNewApiBody(relay, subJson, usedUsd, lang);
      } catch {
        // Keep the error from the configured path so it matches the user's setup.
      }
    }
    throw firstError;
  }
}

export async function loadRelay(
  relay: RelayConfig,
  token: string,
  lang: Lang = currentLang(),
): Promise<ProviderUsage> {
  try {
    return await fetchRelay(relay, token, lang);
  } catch (error) {
    return {
      id: relayProviderId(relay.id),
      kind: "relay",
      name: relayDisplayName(relay),
      status: "error",
      url: relay.baseUrl,
      relayId: relay.id,
      relayType: relay.type,
      windows: [],
      error: sanitizeErrorText(errorText(error), token ? [token] : []),
    };
  }
}

function cleanSiteTitle(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
}

function extractHtmlTitle(html: string): string | null {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (title?.[1]) {
    const cleaned = cleanSiteTitle(title[1]);
    if (cleaned) return cleaned;
  }
  const og = /<meta[^>]+property=["']og:site_name["'][^>]*>/i.exec(html);
  const content = og ? /content=["']([^"']*)["']/i.exec(og[0]) : null;
  if (content?.[1]) {
    const cleaned = cleanSiteTitle(content[1]);
    if (cleaned) return cleaned;
  }
  return null;
}

export async function detectRelaySiteName(
  baseUrl: string,
  type: RelayType,
): Promise<string | null> {
  if (type === "openrouter") return "OpenRouter";
  const parsed = normalizeRelayUrl(baseUrl, type);
  if (!parsed) return null;

  const candidates: string[] = [];
  if (type === "newapi") candidates.push(`${parsed.baseUrl}/api/status`);
  candidates.push(`${parsed.baseUrl}/`);

  for (const url of candidates) {
    try {
      const response = await fetchWithTimeout(url, { method: "GET" }, 5_000);
      if (!response.ok) continue;
      const text = await response.text();
      if (!text.trim()) continue;
      if (url.endsWith("/api/status")) {
        try {
          const json = JSON.parse(text) as Record<string, unknown>;
          const data = json.data as Record<string, unknown> | undefined;
          const name = readText(data?.system_name) ?? readText(json.system_name);
          if (name) return cleanSiteTitle(name);
        } catch {
          // Fall through to HTML parsing.
        }
      }
      const htmlTitle = extractHtmlTitle(text);
      if (htmlTitle) return htmlTitle;
    } catch {
      // Detection is best-effort.
    }
  }
  return null;
}
