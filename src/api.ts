import { loadRelay } from "./relay.ts";
import {
  currentLang,
  errorText,
  fetchWithTimeout,
  sanitizeErrorText,
  t,
  type Lang,
} from "./shared/kit.ts";
import { errorLabel, SIGN_IN_AGAIN, TOKEN_EXPIRED } from "./shared/lang.ts";
import {
  DAY,
  HOUR,
  type BuiltinProviderId,
  type ExtraMetric,
  type ProviderUsage,
  type RelayConfig,
  type Window,
} from "./types.ts";

export type {
  BuiltinProviderId,
  ExtraMetric,
  ProviderId,
  ProviderUsage,
  RelayConfig,
  RelayType,
  Status,
  Window,
} from "./types.ts";

export interface BuiltinOptions {
  claudeCredentials?: string;
  claudeStatusLine?: boolean;
  codexAuth?: string;
}

type Credentials = {
  access: string;
  refresh?: string;
  expiresAt?: number;
  refreshExpiresAt?: number;
  plan?: string;
};

type CachedCredentials = { source: string; value: Credentials };

const CLAUDE_CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const CODEX_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
const DEFAULT_CLAUDE_PATH = "~/.claude/.credentials.json";
const DEFAULT_CODEX_PATH = "~/.codex/auth.json";

const CLAUDE_PLANS: Record<string, string> = {
  pro: "Pro",
  max: "Max",
  team: "Team",
  enterprise: "Enterprise",
};

const CODEX_PLANS: Record<string, string> = {
  free: "Free",
  go: "Go",
  plus: "Plus",
  pro: "Pro",
  prolite: "Pro Lite",
  team: "Team",
  business: "Business",
  enterprise: "Enterprise",
  edu: "Edu",
};

export const BUILTIN_IDS: BuiltinProviderId[] = ["claude", "codex", "gemini", "grok"];

export const NAMES: Record<BuiltinProviderId, string> = {
  claude: "Claude",
  codex: "Codex",
  gemini: "Gemini",
  grok: "Grok",
};

export const USAGE_URLS: Record<BuiltinProviderId, string> = {
  claude: "https://claude.ai/settings/usage",
  codex: "https://chatgpt.com/settings/usage?tab=overview",
  gemini: "https://gemini.google.com",
  grok: "https://grok.com",
};

function providerHint(id: BuiltinProviderId, lang: Lang): string {
  switch (id) {
    case "claude":
      return t(
        lang,
        "运行 claude 登录或在设置中粘贴凭据",
        "Run claude to sign in or paste credentials in settings",
      );
    case "codex":
      return t(lang, "运行 codex login", "Run codex login");
    case "gemini":
      return t(lang, "运行 gemini 登录", "Run gemini to sign in");
    case "grok":
      return t(lang, "运行 grok 登录", "Run grok to sign in");
  }
}

let claudeCache: CachedCredentials | undefined;
let codexCache: CachedCredentials | undefined;

export function clearBuiltinCaches(): void {
  claudeCache = undefined;
  codexCache = undefined;
}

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
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : undefined;
}

function readText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function clampPct(value: number): number {
  return Math.round(Math.max(0, Math.min(100, value)) * 100) / 100;
}

function formatCents(cents: number): string {
  const dollars = cents / 100;
  return `$${cents % 100 ? dollars.toFixed(2) : dollars.toFixed(0)}`;
}

function formatCodexPlan(raw: unknown): string | undefined {
  const key = (readText(raw) ?? "").toLowerCase().replace(/^chatgpt_/, "");
  if (!key) return undefined;
  return (
    CODEX_PLANS[key] ??
    key
      .split("_")
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ")
  );
}

async function readFileText(path: string, lang: Lang): Promise<string> {
  if (typeof $metrix.readFile === "function") {
    const text = await $metrix.readFile(path);
    if (!text.trim()) throw new Error(t(lang, `空文件：${path}`, `Empty file: ${path}`));
    return text;
  }
  if ($metrix.files && typeof $metrix.files.read === "function") {
    const bytes = await $metrix.files.read(path, { length: 1_048_576 });
    const text = new TextDecoder().decode(bytes);
    if (!text.trim()) throw new Error(t(lang, `空文件：${path}`, `Empty file: ${path}`));
    return text;
  }
  throw new Error(`ENOENT: ${path}`);
}

async function readJSONFile(path: string, lang: Lang): Promise<Record<string, unknown>> {
  const text = await readFileText(path, lang);
  return JSON.parse(text) as Record<string, unknown>;
}

class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

function httpStatus(error: unknown): number | undefined {
  return error instanceof HttpError ? error.status : undefined;
}

function isAuthRejection(error: unknown): boolean {
  const status = httpStatus(error);
  return status === 400 || status === 401 || status === 403;
}

async function requestJSON(
  url: string,
  init: RequestInit | undefined,
  lang: Lang,
  rateLimitMessage?: string,
  secrets: readonly string[] = [],
): Promise<Record<string, unknown>> {
  const response = await fetchWithTimeout(url, init, 15_000);
  if (response.status === 429 && rateLimitMessage) {
    throw new Error(rateLimitMessage);
  }
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    const snippet = body ? sanitizeErrorText(body, secrets).slice(0, 120) : "";
    throw new HttpError(
      response.status,
      `HTTP ${response.status}${snippet ? t(lang, `：${snippet}`, `: ${snippet}`) : ""}`,
    );
  }
  return (await response.json()) as Record<string, unknown>;
}

function providerError(
  id: BuiltinProviderId,
  error: unknown,
  lang: Lang,
  secrets: readonly string[] = [],
): ProviderUsage {
  const message = sanitizeErrorText(errorText(error), secrets);
  // An HTTP error body can say "not found", so only a local error can mean missing credentials.
  const missing =
    httpStatus(error) === undefined &&
    /ENOENT|空文件|empty file|not found|no such file|does not exist|cannot find the (file|path)|尚未登录|not signed in|未配置凭据|credentials not configured/i.test(
      message,
    );
  return {
    id,
    kind: "builtin",
    name: NAMES[id],
    url: USAGE_URLS[id],
    status: missing ? "missing" : "error",
    windows: [],
    error: missing ? t(lang, "尚未登录", "Not signed in") : message,
    hint: providerHint(id, lang),
  };
}

function parseClaude(raw: string): Credentials | undefined {
  const text = raw.trim();
  if (!text) return undefined;
  if (!text.startsWith("{")) return { access: text };
  try {
    const root = JSON.parse(text) as Record<string, unknown>;
    const inner =
      (root.claudeAiOauth as Record<string, unknown> | undefined) ??
      (root.claudeAiOAuth as Record<string, unknown> | undefined) ??
      root;
    const access = readText(inner.accessToken) ?? readText(inner.access_token);
    if (!access) return undefined;
    const subType = readText(inner.subscriptionType)?.toLowerCase();
    return {
      access,
      refresh: readText(inner.refreshToken) ?? readText(inner.refresh_token),
      expiresAt: asTime(inner.expiresAt ?? inner.expires_at ?? inner.expiry_date),
      refreshExpiresAt: asTime(inner.refreshTokenExpiresAt),
      plan: subType ? CLAUDE_PLANS[subType] : undefined,
    };
  } catch {
    return undefined;
  }
}

type ClaudeSource = {
  raw: string;
  // The record belongs to Claude Code, so the dashboard must not use its refresh token.
  accessOnly?: boolean;
  // The record is the default file, so a live Keychain token can replace it.
  isDefault?: boolean;
  // What the user must do, because Claude Code's record has no live token.
  message?: string;
};

async function readClaudeRaw(credPath: string, lang: Lang): Promise<ClaudeSource> {
  // 1. Manual secret override (highest priority)
  try {
    const secret = $metrix.secret("claude");
    if (secret && secret.trim()) return { raw: secret };
  } catch {
    // No manual override configured.
  }

  // 2. Local credentials file (~/.claude/.credentials.json or user-selected path)
  let fileText = "";
  if (credPath.trim()) {
    try {
      fileText = await readFileText(credPath.trim(), lang);
    } catch {
      // Fall through to Keychain on macOS.
    }
  }
  // Claude Code on macOS renews its token in the Keychain, so an old default file can stay behind.
  // A file that the user selected can be for another account, so it always wins.
  if (fileText) {
    // The host may expand `~` before the script gets the path.
    const isDefault = [
      DEFAULT_CLAUDE_PATH,
      DEFAULT_CLAUDE_PATH.replace("~", `/Users/${$metrix.userName}`),
    ].includes(credPath.trim());
    const cred = claudeCache?.source === fileText ? claudeCache.value : parseClaude(fileText);
    if (!isDefault || isLive(cred)) return { raw: fileText, isDefault };
  }

  // 3. macOS Keychain automatic read (Claude Code-credentials)
  const { raw, message } = await readClaudeKeychain(lang);
  if (raw) return { raw, accessOnly: true };

  // Nothing better than the expired file; its refresh token may still work.
  if (fileText) return { raw: fileText, isDefault: true, message };
  throw new Error(message ?? t(lang, "未配置凭据", "Credentials not configured"));
}

// The live record of Claude Code, or what the user must do because there is no live token.
async function readClaudeKeychain(lang: Lang): Promise<{ raw?: string; message?: string }> {
  let message: string | undefined;
  const allowKeychain = !$metrix.platform || $metrix.platform === "darwin";
  if (allowKeychain && typeof $metrix.readCredential === "function") {
    let allowed = true;
    if (typeof $metrix.caniuse === "function") {
      try {
        allowed = await $metrix.caniuse("readCredential");
      } catch {
        allowed = true;
      }
    }
    if (allowed) {
      const userName = $metrix.userName ?? "";
      const candidates = /^[a-zA-Z0-9._-]+$/.test(userName)
        ? [userName, "claude-code-user"]
        : ["claude-code-user"];
      for (const account of new Set(candidates)) {
        try {
          const item = await $metrix.readCredential("Claude Code-credentials", account);
          if (!item || !item.trim()) continue;
          // Use a live token only, and never Claude Code's refresh token:
          // renewing it from here could sign Claude Code out.
          const cred = parseClaude(item);
          if (isLive(cred)) return { raw: item };
          const renewable = cred?.refresh && (cred.refreshExpiresAt ?? Infinity) > Date.now();
          message ??= errorLabel(renewable ? TOKEN_EXPIRED : SIGN_IN_AGAIN, lang);
        } catch {
          // Try next account candidate.
        }
      }
    }
  }

  return { message };
}

// A token without an expiry time counts as live; a record without a token does not.
// Same one-minute margin as the renewal.
function isLive(cred: Credentials | undefined): boolean {
  return !!cred && (!cred.expiresAt || cred.expiresAt >= Date.now() + 60_000);
}

async function refreshClaude(
  cred: Credentials,
  lang: Lang,
  secrets: string[],
): Promise<Credentials> {
  if (!cred.refresh) throw new Error(errorLabel(SIGN_IN_AGAIN, lang));
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: cred.refresh,
    client_id: CLAUDE_CLIENT_ID,
  });
  const data = await requestJSON(
    "https://platform.claude.com/v1/oauth/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body,
    },
    lang,
    undefined,
    secrets,
  );
  const access = readText(data.access_token);
  if (!access) throw new Error(t(lang, "凭据刷新失败", "Failed to refresh credentials"));
  secrets.push(access);
  const nextRefresh = readText(data.refresh_token) ?? cred.refresh;
  if (nextRefresh) secrets.push(nextRefresh);
  return {
    access,
    refresh: nextRefresh,
    expiresAt: Date.now() + (asNumber(data.expires_in) ?? 3600) * 1000,
    plan: cred.plan,
  };
}

async function readClaudeStatusLine(lang: Lang): Promise<ProviderUsage> {
  const data = await readJSONFile("~/.cache/claude-code/rate-limits.json", lang).catch(
    () => undefined,
  );
  const now = Date.now();
  const updatedAt = asTime(data?.updated_at);
  const windows: Window[] = [];
  if (data && updatedAt && updatedAt <= now) {
    for (const [key, span] of [
      ["five_hour", 5 * HOUR],
      ["seven_day", 7 * DAY],
    ] as const) {
      const box = data[key] as Record<string, unknown> | undefined;
      const used = asNumber(box?.used_percentage);
      const resetsAt = asTime(box?.resets_at);
      if (used !== undefined && used >= 0 && used <= 100 && resetsAt && resetsAt > now) {
        windows.push({ key, span, used, resetsAt });
      }
    }
  }
  return {
    id: "claude",
    kind: "builtin",
    name: NAMES.claude,
    url: USAGE_URLS.claude,
    status: windows.length ? "ok" : "missing",
    reportedAt: windows.length ? updatedAt : undefined,
    windows,
  };
}

async function fetchClaude(
  options: BuiltinOptions,
  lang: Lang,
  secrets: string[],
  // Set only for the retry with Claude Code's record.
  replacement?: ClaudeSource,
): Promise<ProviderUsage> {
  // Status line mode returns before any credential read, so it never touches the Keychain.
  if (options.claudeStatusLine) return readClaudeStatusLine(lang);
  const { raw, accessOnly, isDefault, message } =
    replacement ?? (await readClaudeRaw(options.claudeCredentials || DEFAULT_CLAUDE_PATH, lang));
  // Claude Code's record can have the same text as the file, so it must not use the file's renewal.
  let cred = !accessOnly && claudeCache?.source === raw ? claudeCache.value : parseClaude(raw);
  if (!cred) throw new Error(message ?? t(lang, "凭据格式无效", "Invalid credentials format"));
  secrets.push(cred.access);
  if (cred.refresh) secrets.push(cred.refresh);
  if (accessOnly) cred = { ...cred, refresh: undefined };
  if (cred.expiresAt && cred.expiresAt < Date.now() + 60_000 && cred.refresh) {
    // A refused renewal of an old file matters less than the state of Claude Code's record.
    cred = await refreshClaude(cred, lang, secrets).catch((error: unknown) => {
      throw message && isAuthRejection(error) ? new Error(message) : error;
    });
    claudeCache = { source: raw, value: cred };
  }

  const load = (access: string) =>
    requestJSON(
      "https://api.anthropic.com/api/oauth/usage",
      {
        headers: {
          Authorization: `Bearer ${access}`,
          "anthropic-beta": "oauth-2025-04-20",
          Accept: "application/json",
        },
      },
      lang,
      t(
        lang,
        "Anthropic 正在限流，请稍后重试",
        "Anthropic is rate limiting requests. Try again later.",
      ),
      secrets,
    );

  let data: Record<string, unknown>;
  try {
    data = await load(cred.access);
  } catch (error) {
    if (httpStatus(error) !== 401) throw error;
    let renewed = false;
    try {
      cred = await refreshClaude(cred, lang, secrets);
      renewed = true;
      claudeCache = { source: raw, value: cred };
      data = await load(cred.access);
    } catch (retryError) {
      // The server refuses the renewal or the renewed token: forget it, so that the next poll
      // reads the file and the Keychain again. An outage keeps it.
      const refused = isAuthRejection(retryError);
      if (refused) claudeCache = undefined;
      // Only the default file gives way to the Keychain.
      // After a good renewal, only another 401 says that the token is dead.
      if (!isDefault || (renewed && httpStatus(retryError) !== 401)) throw retryError;
      // shortcut: each poll tries the rejected file again until it changes or expires;
      // remember the rejected text if these two extra requests cost too much.
      const keychain = await readClaudeKeychain(lang);
      if (keychain.raw) {
        return fetchClaude(options, lang, secrets, { raw: keychain.raw, accessOnly: true });
      }
      // An outage can pass. A refusal or a missing refresh token needs the user.
      if (cred.refresh && !refused) throw retryError;
      throw new Error(keychain.message ?? errorLabel(SIGN_IN_AGAIN, lang));
    }
  }

  const windows: Window[] = [];
  const add = (key: string, span: number, name?: string) => {
    const box = data[key] as Record<string, unknown> | undefined;
    const used = asNumber(box?.utilization);
    if (!box || used === undefined) return;
    windows.push({ key, span, name, used: clampPct(used), resetsAt: asTime(box.resets_at) });
  };
  add("five_hour", 5 * HOUR);
  add("seven_day", 7 * DAY);
  add("seven_day_opus", 7 * DAY, "Opus");
  add("seven_day_sonnet", 7 * DAY, "Sonnet");
  add("seven_day_oauth_apps", 7 * DAY, "OAuth apps");

  const extras: ExtraMetric[] = [];
  const extraRaw = data.extra_usage as Record<string, unknown> | undefined;
  const extraUsed = asNumber(extraRaw?.used_credits);
  const extraLimit = asNumber(extraRaw?.monthly_limit);
  if (
    extraRaw?.is_enabled === true &&
    extraUsed !== undefined &&
    extraLimit !== undefined &&
    extraLimit > 0
  ) {
    extras.push({
      id: "extra-usage",
      labelZh: "额外用量",
      labelEn: "Extra usage",
      remainingLabelZh: "额外余额",
      remainingLabelEn: "Extra left",
      used: clampPct((extraUsed / extraLimit) * 100),
      value: `${formatCents(extraUsed)} / ${formatCents(extraLimit)}`,
      remainingValue: `${formatCents(Math.max(0, extraLimit - extraUsed))} / ${formatCents(extraLimit)}`,
    });
  }

  if (!windows.length && !extras.length) {
    throw new Error(t(lang, "Claude 未返回配额", "Claude returned no quota data"));
  }
  return {
    id: "claude",
    kind: "builtin",
    name: NAMES.claude,
    url: USAGE_URLS.claude,
    status: "ok",
    plan: cred.plan,
    windows,
    extras: extras.length ? extras : undefined,
  };
}

async function refreshCodex(
  cred: Credentials,
  lang: Lang,
  secrets: string[],
): Promise<Credentials> {
  if (!cred.refresh) {
    throw new Error(
      t(lang, "Codex 登录已过期，运行 codex login", "Codex session expired. Run codex login."),
    );
  }
  const data = await requestJSON(
    "https://auth.openai.com/oauth/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: CODEX_CLIENT_ID,
        grant_type: "refresh_token",
        refresh_token: cred.refresh,
        scope: "openid profile email",
      }),
    },
    lang,
    undefined,
    secrets,
  );
  const access = readText(data.access_token);
  if (!access) {
    throw new Error(
      t(lang, "Codex 刷新失败，运行 codex login", "Codex token refresh failed. Run codex login."),
    );
  }
  secrets.push(access);
  const nextRefresh = readText(data.refresh_token) ?? cred.refresh;
  if (nextRefresh) secrets.push(nextRefresh);
  return {
    access,
    refresh: nextRefresh,
    expiresAt: Date.now() + (asNumber(data.expires_in) ?? 3600) * 1000,
  };
}

function parseCodexRateLimit(rate: unknown, prefix: string, name?: string): Window[] {
  if (!rate || typeof rate !== "object") return [];
  const boxMap = rate as Record<string, unknown>;
  const out: Window[] = [];
  for (const slot of ["primary_window", "secondary_window"]) {
    const box = boxMap[slot] as Record<string, unknown> | undefined;
    const used = asNumber(box?.used_percent);
    if (!box || used === undefined) continue;
    const seconds = asNumber(box.limit_window_seconds) ?? 0;
    const resetAfter = asNumber(box.reset_after_seconds);
    out.push({
      key: `${prefix}:${seconds || slot}`,
      span: seconds > 0 ? seconds * 1000 : undefined,
      name,
      used: clampPct(used),
      resetsAt:
        asTime(box.reset_at) ??
        (resetAfter !== undefined ? Date.now() + resetAfter * 1000 : undefined),
    });
  }
  return out;
}

async function fetchCodex(
  options: BuiltinOptions,
  lang: Lang,
  secrets: string[],
): Promise<ProviderUsage> {
  const path = (options.codexAuth || DEFAULT_CODEX_PATH).trim() || DEFAULT_CODEX_PATH;
  const file = await readJSONFile(path, lang);
  const tokens = (file.tokens ?? {}) as Record<string, unknown>;
  const access = readText(tokens.access_token);
  const account = readText(tokens.account_id);
  if (!access) {
    throw new Error(
      t(
        lang,
        "Codex 凭据不完整，运行 codex login",
        "Incomplete Codex credentials. Run codex login.",
      ),
    );
  }
  const source = JSON.stringify(tokens);
  let cred =
    codexCache?.source === source
      ? codexCache.value
      : { access, refresh: readText(tokens.refresh_token) };
  secrets.push(cred.access);
  if (cred.refresh) secrets.push(cred.refresh);

  const load = async (token: string) => {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    };
    if (account) headers["ChatGPT-Account-Id"] = account;
    return requestJSON(
      "https://chatgpt.com/backend-api/wham/usage",
      { headers },
      lang,
      t(
        lang,
        "ChatGPT 正在限流，请稍后重试",
        "ChatGPT is rate limiting requests. Try again later.",
      ),
      secrets,
    );
  };

  let data: Record<string, unknown>;
  try {
    data = await load(cred.access);
  } catch (error) {
    const status = httpStatus(error);
    if (status !== 401) {
      if (status === 403) {
        throw new Error(
          t(lang, "Codex 登录已过期，运行 codex login", "Codex session expired. Run codex login."),
        );
      }
      throw error;
    }
    cred = await refreshCodex(cred, lang, secrets);
    codexCache = { source, value: cred };
    data = await load(cred.access);
  }

  const windows: Window[] = [
    ...parseCodexRateLimit(data.rate_limit, "main"),
    ...parseCodexRateLimit(data.code_review_rate_limit, "review", "Code review"),
  ];
  if (Array.isArray(data.additional_rate_limits)) {
    for (const raw of data.additional_rate_limits) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as Record<string, unknown>;
      const limitName = readText(item.limit_name) ?? readText(item.metered_feature) ?? "Limit";
      windows.push(...parseCodexRateLimit(item.rate_limit, `extra-${limitName}`, limitName));
    }
  }

  const extras: ExtraMetric[] = [];
  const credits = data.credits as Record<string, unknown> | undefined;
  if (credits && typeof credits === "object") {
    if (credits.unlimited === true) {
      extras.push({
        id: "credits",
        labelZh: "积分",
        labelEn: "Credits",
        value: "∞",
      });
    } else {
      const balance = asNumber(credits.balance);
      if (credits.has_credits && balance !== undefined && balance > 0) {
        extras.push({
          id: "credits",
          labelZh: "积分",
          labelEn: "Credits",
          value: balance.toLocaleString("en-US", { maximumFractionDigits: 2 }),
        });
      }
    }
  }

  if (!windows.length && !extras.length) {
    throw new Error(t(lang, "Codex 未返回配额", "Codex returned no quota data"));
  }
  return {
    id: "codex",
    kind: "builtin",
    name: NAMES.codex,
    url: USAGE_URLS.codex,
    status: "ok",
    plan: formatCodexPlan(data.plan_type),
    windows,
    extras: extras.length ? extras : undefined,
  };
}

async function fetchGemini(
  _options: BuiltinOptions,
  lang: Lang,
  secrets: string[],
): Promise<ProviderUsage> {
  const path = "~/.gemini/oauth_creds.json";
  const file = await readJSONFile(path, lang);
  const access = readText(file.access_token);
  if (!access) {
    throw new Error(
      t(lang, "Gemini 凭据不完整，运行 gemini", "Incomplete Gemini credentials. Run gemini."),
    );
  }
  secrets.push(access);
  const expiry = asTime(file.expiry_date);
  if (expiry && expiry < Date.now()) throw new Error(t(lang, "登录已过期", "Session expired"));

  const headers = {
    Authorization: `Bearer ${access}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  let project = readText(file.project_id);
  let tier = "";
  try {
    const assist = await requestJSON(
      "https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist",
      { method: "POST", headers, body: "{}" },
      lang,
      undefined,
      secrets,
    );
    const projectValue = assist.cloudaicompanionProject;
    if (typeof projectValue === "string") project = projectValue;
    else if (projectValue && typeof projectValue === "object") {
      project = readText((projectValue as Record<string, unknown>).id) ?? project;
    }
    const currentTier = assist.currentTier as Record<string, unknown> | undefined;
    tier = readText(currentTier?.name) ?? readText(currentTier?.id) ?? "";
  } catch {
    // Quota may still be readable without the tier call.
  }

  const quota = await requestJSON(
    "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota",
    { method: "POST", headers, body: JSON.stringify(project ? { project } : {}) },
    lang,
    undefined,
    secrets,
  );
  const buckets = Array.isArray(quota.buckets) ? quota.buckets : [];
  const windows: Window[] = [];
  for (const raw of buckets) {
    const bucket = raw as Record<string, unknown>;
    const remaining = asNumber(bucket.remainingFraction);
    const model = readText(bucket.modelId);
    if (remaining === undefined || !model) continue;
    windows.push({
      name: model.replace(/^gemini-/i, ""),
      used: clampPct((1 - remaining) * 100),
      resetsAt: asTime(bucket.resetTime),
    });
  }
  if (!windows.length) {
    throw new Error(t(lang, "Gemini 未返回配额", "Gemini returned no quota data"));
  }
  windows.sort((a, b) => b.used - a.used);
  return {
    id: "gemini",
    kind: "builtin",
    name: NAMES.gemini,
    url: USAGE_URLS.gemini,
    status: "ok",
    plan: tier || undefined,
    windows,
  };
}

async function fetchGrok(
  _options: BuiltinOptions,
  lang: Lang,
  secrets: string[],
): Promise<ProviderUsage> {
  const path = "~/.grok/auth.json";
  const file = await readJSONFile(path, lang);
  let entry: Record<string, unknown> | undefined;
  for (const [scope, value] of Object.entries(file)) {
    if (!value || typeof value !== "object") continue;
    const item = value as Record<string, unknown>;
    if (!readText(item.key)) continue;
    if (scope.startsWith("https://auth.x.ai") || scope.includes("/sign-in")) entry = item;
  }
  const access = readText(entry?.key);
  if (!access) {
    throw new Error(
      t(
        lang,
        "Grok 凭据不完整，运行 grok 登录",
        "Incomplete Grok credentials. Run grok to sign in.",
      ),
    );
  }
  secrets.push(access);
  const expiry = asTime(entry?.expires_at);
  if (expiry && expiry < Date.now()) throw new Error(t(lang, "登录已过期", "Session expired"));

  const data = await requestJSON(
    "https://cli-chat-proxy.grok.com/v1/billing?format=credits",
    {
      headers: {
        Authorization: `Bearer ${access}`,
        "X-XAI-Token-Auth": "xai-grok-cli",
        Accept: "application/json",
      },
    },
    lang,
    undefined,
    secrets,
  );
  const config = (data.config ?? {}) as Record<string, unknown>;
  const used = asNumber(config.creditUsagePercent);
  if (used === undefined) {
    throw new Error(t(lang, "Grok 未返回配额", "Grok returned no quota data"));
  }
  const period = (config.currentPeriod ?? {}) as Record<string, unknown>;
  const start = asTime(period.start);
  const end = asTime(period.end) ?? asTime(config.billingPeriodEnd);
  const rawPlan = readText(config.subscriptionTier) ?? readText(data.subscriptionTier);
  const plan = rawPlan
    ? rawPlan
        .replace(/^grok[_-]?/i, "")
        .split(/[_-]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
        .join(" ") || "Grok"
    : undefined;
  return {
    id: "grok",
    kind: "builtin",
    name: NAMES.grok,
    url: USAGE_URLS.grok,
    status: "ok",
    plan,
    windows: [
      {
        span: start && end && end > start ? end - start : undefined,
        used: clampPct(used),
        resetsAt: end,
      },
    ],
  };
}

const FETCHERS: Record<
  BuiltinProviderId,
  (options: BuiltinOptions, lang: Lang, secrets: string[]) => Promise<ProviderUsage>
> = {
  claude: fetchClaude,
  codex: fetchCodex,
  gemini: fetchGemini,
  grok: fetchGrok,
};

export async function loadProvider(
  id: BuiltinProviderId,
  options: BuiltinOptions = {},
  lang: Lang = currentLang(),
): Promise<ProviderUsage> {
  const secrets: string[] = [];
  try {
    return await FETCHERS[id](options, lang, secrets);
  } catch (error) {
    return providerError(id, error, lang, secrets);
  }
}

export async function loadAll(
  options: BuiltinOptions = {},
  relays: RelayConfig[] = [],
  relayTokens: Record<string, string> = {},
  lang: Lang = currentLang(),
  builtins: BuiltinProviderId[] = BUILTIN_IDS,
): Promise<ProviderUsage[]> {
  return Promise.all([
    ...builtins.map((id) => loadProvider(id, options, lang)),
    ...relays.map((relay) => loadRelay(relay, relayTokens[relay.id] ?? "", lang)),
  ]);
}
