import {
  BUILTIN_IDS,
  loadAll,
  NAMES,
  USAGE_URLS,
  type BuiltinOptions,
  type BuiltinProviderId,
  type ProviderId,
  type ProviderUsage,
  type Window,
} from "./api.ts";
import {
  detectRelaySiteName,
  isStaticRelayOrigin,
  loadRelay,
  loadRelayConfigs,
  newRelayId,
  normalizeRelayPath,
  normalizeRelayUrl,
  permissionSpecForRelay,
  readRelayTokens,
  RELAY_META,
  relayDisplayName,
  relayProviderId,
  saveRelayConfigs,
  writeRelayTokens,
} from "./relay.ts";
import { errorText, freshness, readJSON, t, writeJSON, type Lang } from "./shared/kit.ts";
import { DAY, HOUR, type RelayConfig, type RelayType } from "./types.ts";

const WEEK = 7 * DAY;
const CYCLE_SLACK = 15 * 60_000;
const HISTORY_KEY = "aiusage:history:v1";
const ALERTED_KEY = "aiusage:alerted:v1";

export interface Sample {
  t: number;
  used: number;
}

export interface Forecast {
  full: boolean;
  rate: number;
  runsOutAt?: number;
}

export interface NotchActivity {
  id: string;
  expiresAt: number;
}

export interface RelayFormDraft {
  editingId: string | null;
  type: RelayType;
  name: string;
  baseUrl: string;
  path: string;
  token: string;
  userId: string;
  hasSavedToken: boolean;
  confirmDelete: boolean;
}

export type FormPhase = "closed" | "editing" | "submitting";

// One sample per window per hour, kept for a week, so trends survive restarts.
export let history: Record<string, Sample[]> = readJSON(HISTORY_KEY, {});
let alerted: Record<string, number> = readJSON(ALERTED_KEY, {});
let notchAlerted: Record<string, number> = {};
const notificationUrls = new Map<string, string>();

export let threshold = 90;
export let notchActivityEnabled = true;
export let builtinOptions: BuiltinOptions = {};
export let canAddRelays = false;
export let relays: RelayConfig[] = loadRelayConfigs();
export let items: ProviderUsage[] = initialItems();
export let updatedAt = 0;
export let loading = false;
export let notchActivity: NotchActivity | undefined;

export let formPhase: FormPhase = "closed";
export let formDraft: RelayFormDraft | null = null;
export let formError = "";

let refreshGen = 0;

function pendingBuiltin(id: BuiltinProviderId): ProviderUsage {
  return {
    id,
    kind: "builtin",
    name: NAMES[id],
    url: USAGE_URLS[id],
    status: "loading",
    windows: [],
  };
}

function pendingRelay(relay: RelayConfig): ProviderUsage {
  return {
    id: relayProviderId(relay.id),
    kind: "relay",
    name: relayDisplayName(relay),
    url: relay.baseUrl,
    relayId: relay.id,
    relayType: relay.type,
    status: "loading",
    windows: [],
  };
}

function initialItems(): ProviderUsage[] {
  return [...BUILTIN_IDS.map(pendingBuiltin), ...relays.map(pendingRelay)];
}

export function setThreshold(value: number): void {
  threshold = Number.isFinite(value) && value > 0 ? Math.min(100, value) : 0;
}

export function syncInputs(inputs: Record<string, unknown>): void {
  setThreshold(Number(inputs.threshold ?? 90));
  notchActivityEnabled = inputs.notchActivity !== false;
  const claudeCredentials =
    typeof inputs.claudeCredentials === "string" ? inputs.claudeCredentials.trim() : "";
  const codexAuth = typeof inputs.codexAuth === "string" ? inputs.codexAuth.trim() : "";
  builtinOptions = {
    claudeCredentials: claudeCredentials || undefined,
    codexAuth: codexAuth || undefined,
  };
}

export async function probeCapabilities(): Promise<void> {
  if (typeof $metrix.caniuse === "function") {
    try {
      const [canPerm, canSecret] = await Promise.all([
        $metrix.caniuse("permissions.request"),
        $metrix.caniuse("setSecret"),
      ]);
      canAddRelays = Boolean(canPerm && canSecret);
      return;
    } catch {
      // Fall back to runtime object checks below.
    }
  }
  canAddRelays =
    typeof $metrix.permissions?.request === "function" && typeof $metrix.setSecret === "function";
}

export function windowKey(id: ProviderId, window: Window): string {
  if (window.span !== undefined || window.name !== undefined) {
    return `${id}:${window.span ?? ""}:${window.name ?? ""}`;
  }
  return `${id}::${window.key ?? ""}`;
}

export function forecastWindow(id: ProviderId, window: Window): Forecast | null {
  if (!window.span || !window.resetsAt || window.resetsAt <= Date.now()) return null;
  const now = Date.now();
  if (window.used >= 100) return { full: true, rate: 0 };
  const start = window.resetsAt - window.span;
  const key = windowKey(id, window);
  const since = now - Math.max(HOUR, window.span / 7);
  const samples = history[key] ?? [];
  const base = samples.find((s) => s.t >= Math.max(start, since) && s.t <= now - 30 * 60_000);
  const from = base ?? { t: start, used: 0 };
  const rate = now > from.t ? Math.max(0, (window.used - from.used) / (now - from.t)) : 0;
  const out = rate > 0 ? now + (100 - window.used) / rate : Number.POSITIVE_INFINITY;
  return {
    full: false,
    rate,
    runsOutAt: out < window.resetsAt ? out : undefined,
  };
}

function sameCycle(a: number | undefined, b: number): boolean {
  if (a === undefined) return false;
  if (a === 0 && b === 0) return true;
  return Math.abs(a - b) <= CYCLE_SLACK;
}

function record(next: ProviderUsage[]): void {
  const now = Date.now();
  for (const item of next) {
    if (item.status !== "ok") continue;
    for (const window of item.windows) {
      const key = windowKey(item.id, window);
      const list = (history[key] ?? []).filter((sample) => now - sample.t < WEEK);
      const last = list.at(-1);
      if (last && Math.floor(last.t / HOUR) === Math.floor(now / HOUR)) last.used = window.used;
      else list.push({ t: now, used: window.used });
      history[key] = list;
      remind(item, window, key);
      maybeActivateNotch(item, window, key);
    }
  }
  writeJSON(HISTORY_KEY, history);
}

// At most one reminder per window per reset cycle.
function remind(item: ProviderUsage, window: Window, key: string): void {
  const cycle = window.resetsAt ?? 0;
  if (!threshold || window.used < threshold || sameCycle(alerted[key], cycle)) return;
  alerted = { ...alerted, [key]: cycle };
  writeJSON(ALERTED_KEY, alerted);
  if (typeof Notification === "undefined") return;
  const tag = `aiusage-${key}`;
  if (item.url) notificationUrls.set(tag, item.url);
  try {
    const notice = new Notification(`${item.name} ${Math.round(window.used)}%`, {
      body: window.resetsAt ? new Date(window.resetsAt).toLocaleString() : (window.detail ?? ""),
      tag,
    });
    if (item.url) {
      const targetUrl = item.url;
      notice.onclick = () => $metrix.openURL(targetUrl);
    }
  } catch {
    // Denied notifications must not break refresh.
  }
}

function maybeActivateNotch(item: ProviderUsage, window: Window, key: string): void {
  const now = Date.now();
  if (notchActivity && notchActivity.expiresAt <= now) notchActivity = undefined;
  if (!notchActivityEnabled) return;
  const cycle = window.resetsAt ?? 0;
  if (sameCycle(notchAlerted[key], cycle)) return;
  const fc = forecastWindow(item.id, window);
  const urgent = Boolean(fc?.runsOutAt) || (threshold > 0 && window.used >= threshold);
  if (!urgent) return;
  notchAlerted = { ...notchAlerted, [key]: cycle };
  notchActivity = {
    id: `${key}:${Math.round(cycle / 60_000)}`,
    expiresAt: now + 8_000,
  };
}

export function activeNotchActivity(): NotchActivity | undefined {
  if (notchActivity && notchActivity.expiresAt <= Date.now()) {
    notchActivity = undefined;
  }
  return notchActivity;
}

export function handleNotificationClick(tag: string | undefined): void {
  if (!tag) return;
  const mapped = notificationUrls.get(tag);
  if (mapped) {
    $metrix.openURL(mapped);
    return;
  }
  if (!tag.startsWith("aiusage-")) return;
  const rest = tag.slice("aiusage-".length);
  const match = items.find((item) => rest.startsWith(`${item.id}:`));
  if (match?.url) $metrix.openURL(match.url);
}

export function currentItems(): ProviderUsage[] {
  return items.filter(
    (item) =>
      item.status === "ok" &&
      Boolean(item.updatedAt) &&
      !freshness(item.updatedAt!, 300_000, "en").stale,
  );
}

export function maxUsed(): number {
  return currentItems().reduce(
    (max, item) => Math.max(max, ...item.windows.map((window) => window.used), 0),
    0,
  );
}

function mergeUsage(next: ProviderUsage, previous: ProviderUsage | undefined): ProviderUsage {
  if (next.status === "ok") return { ...next, updatedAt: Date.now() };
  const hadData = Boolean(previous?.windows.length || previous?.extras?.length);
  if (next.status === "error" && previous && hadData) {
    return {
      ...next,
      windows: previous.windows,
      extras: previous.extras,
      plan: previous.plan,
      updatedAt: previous.updatedAt,
    };
  }
  return next;
}

export async function refresh(): Promise<void> {
  if (loading) return;
  loading = true;
  const gen = ++refreshGen;
  $metrix.invalidate();
  try {
    const relaySnapshot = [...relays];
    const tokens = readRelayTokens();
    const next = await loadAll(builtinOptions, relaySnapshot, tokens);
    if (gen !== refreshGen) return;
    record(next);
    const activeIds = new Set<ProviderId>([
      ...BUILTIN_IDS,
      ...relays.map((r) => relayProviderId(r.id)),
    ]);
    items = next
      .filter((item) => activeIds.has(item.id))
      .map((item) =>
        mergeUsage(
          item,
          items.find((before) => before.id === item.id),
        ),
      );
    // Preserve relays added while this refresh was in flight.
    for (const relay of relays) {
      const pid = relayProviderId(relay.id);
      if (!items.some((item) => item.id === pid)) {
        items.push(pendingRelay(relay));
      }
    }
    if (items.some((item) => item.status === "ok")) updatedAt = Date.now();
  } finally {
    loading = false;
    $metrix.invalidate();
  }
}

export async function refreshRelay(relayId: string): Promise<void> {
  const relay = relays.find((r) => r.id === relayId);
  if (!relay) return;
  const pid = relayProviderId(relay.id);
  const tokens = readRelayTokens();
  const result = await loadRelay(relay, tokens[relay.id] ?? "");
  if (!relays.some((r) => r.id === relayId)) return;
  record([result]);
  const existing = items.find((item) => item.id === pid);
  const merged = mergeUsage(result, existing);
  items = existing ? items.map((item) => (item.id === pid ? merged : item)) : [...items, merged];
  if (merged.status === "ok") updatedAt = Date.now();
  $metrix.invalidate();
}

export function openAddRelay(): void {
  if (formPhase === "submitting") return;
  formPhase = "editing";
  formError = "";
  formDraft = {
    editingId: null,
    type: "sub2api",
    name: "",
    baseUrl: "",
    path: RELAY_META.sub2api.defaultPath,
    token: "",
    userId: "",
    hasSavedToken: false,
    confirmDelete: false,
  };
  $metrix.invalidate();
}

export function openEditRelay(relayId: string): void {
  if (formPhase === "submitting") return;
  const relay = relays.find((r) => r.id === relayId);
  if (!relay) return;
  const tokens = readRelayTokens();
  formPhase = "editing";
  formError = "";
  formDraft = {
    editingId: relay.id,
    type: relay.type,
    name: relay.name,
    baseUrl: relay.baseUrl,
    path: relay.path,
    token: "",
    userId: relay.userId,
    hasSavedToken: Boolean(tokens[relay.id]),
    confirmDelete: false,
  };
  $metrix.invalidate();
}

export function closeRelayForm(): void {
  if (formPhase === "submitting") return;
  formPhase = "closed";
  formDraft = null;
  formError = "";
  $metrix.invalidate();
}

export function updateRelayDraft(patch: Partial<RelayFormDraft>): void {
  if (!formDraft || formPhase !== "editing") return;
  formDraft = { ...formDraft, ...patch };
  formError = "";
  $metrix.invalidate();
}

export function setRelayDraftType(nextType: RelayType): void {
  if (!formDraft || formPhase !== "editing") return;
  const prevDefault = RELAY_META[formDraft.type].defaultPath;
  const curPath = formDraft.path.trim();
  const nextPath =
    !curPath || curPath === prevDefault ? RELAY_META[nextType].defaultPath : formDraft.path;
  let nextBase = formDraft.baseUrl;
  if (nextType === "openrouter" && !nextBase.trim()) {
    nextBase = RELAY_META.openrouter.defaultBaseUrl ?? "";
  } else if (
    formDraft.type === "openrouter" &&
    nextType !== "openrouter" &&
    nextBase.trim() === RELAY_META.openrouter.defaultBaseUrl
  ) {
    nextBase = "";
  }
  formDraft = {
    ...formDraft,
    type: nextType,
    path: nextPath,
    baseUrl: nextBase,
    confirmDelete: false,
  };
  formError = "";
  $metrix.invalidate();
}

async function revokeUnusedOrigin(oldBaseUrl: string): Promise<void> {
  if (isStaticRelayOrigin(oldBaseUrl)) return;
  let oldOrigin: string;
  let isHttp: boolean;
  try {
    const u = new URL(oldBaseUrl);
    oldOrigin = u.origin;
    isHttp = u.protocol === "http:";
  } catch {
    return;
  }
  const stillUsed = relays.some((r) => {
    try {
      return new URL(r.baseUrl).origin === oldOrigin;
    } catch {
      return false;
    }
  });
  if (stillUsed) return;
  if (typeof $metrix.permissions?.revoke !== "function") return;
  if (typeof $metrix.caniuse === "function") {
    try {
      if (!(await $metrix.caniuse("permissions.revoke"))) return;
    } catch {
      return;
    }
  }
  await $metrix.permissions
    .revoke({
      network: [{ origin: oldOrigin, fromURL: true, ...(isHttp ? { allowHTTP: true } : {}) }],
    })
    .catch((err) => {
      $metrix.log("aiusage permission revoke failed", errorText(err));
    });
}

export async function submitRelayForm(lang: Lang = "en"): Promise<boolean> {
  if (formPhase !== "editing" || !formDraft) return false;
  const draft = formDraft;
  const parsed = normalizeRelayUrl(draft.baseUrl, draft.type);
  if (!parsed) {
    formError = t(lang, "请输入有效的 http(s):// 中转站地址", "Enter a valid http(s):// base URL");
    $metrix.invalidate();
    return false;
  }

  const tokens = readRelayTokens();
  const effectiveToken =
    draft.token.trim() || (draft.editingId ? (tokens[draft.editingId] ?? "") : "");
  if (!effectiveToken) {
    formError = t(lang, "请填写 API Key / 访问令牌", "Enter an API key or access token");
    $metrix.invalidate();
    return false;
  }

  // Request runtime permission synchronously before any await so userActivation stays valid.
  let permPromise: Promise<{ granted: boolean }> | null = null;
  if (!isStaticRelayOrigin(parsed.baseUrl)) {
    if (typeof $metrix.permissions?.request !== "function") {
      formError = t(
        lang,
        "当前 Metrix.Bar 版本不支持动态网络授权（需 0.4.0+）",
        "Dynamic network permissions require Metrix.Bar 0.4.0+",
      );
      $metrix.invalidate();
      return false;
    }
    permPromise = $metrix.permissions.request(permissionSpecForRelay(parsed));
  }

  formPhase = "submitting";
  formError = "";
  $metrix.invalidate();

  try {
    if (permPromise) {
      const res = await permPromise;
      if (!res?.granted) {
        formError = t(lang, "未授予网络访问权限", "Network permission was not granted");
        return false;
      }
    }

    const id = draft.editingId ?? newRelayId();
    const existing = draft.editingId ? relays.find((r) => r.id === draft.editingId) : undefined;
    const nextTokens = { ...tokens, [id]: effectiveToken };
    await writeRelayTokens(nextTokens);

    let name = draft.name.trim();
    if (!name && !existing?.name) {
      name = (await detectRelaySiteName(parsed.baseUrl, draft.type)) ?? "";
    }

    const saved: RelayConfig = {
      id,
      type: draft.type,
      name,
      baseUrl: parsed.baseUrl,
      path: normalizeRelayPath(draft.path, draft.type),
      userId: draft.type === "newapi" ? draft.userId.trim() : "",
    };

    if (existing) {
      relays = relays.map((r) => (r.id === id ? saved : r));
    } else {
      relays = [...relays, saved];
    }
    saveRelayConfigs(relays);

    const pid = relayProviderId(id);
    if (!items.some((item) => item.id === pid)) {
      items = [...items, pendingRelay(saved)];
    } else {
      items = items.map((item) =>
        item.id === pid
          ? { ...item, name: relayDisplayName(saved), url: saved.baseUrl, relayType: saved.type }
          : item,
      );
    }

    if (existing && existing.baseUrl !== saved.baseUrl) {
      void revokeUnusedOrigin(existing.baseUrl);
    }

    formPhase = "closed";
    formDraft = null;
    formError = "";
    $metrix.invalidate();
    void refreshRelay(saved.id);
    return true;
  } catch (error) {
    formError = errorText(error);
    return false;
  } finally {
    if (formPhase === "submitting") formPhase = "editing";
    $metrix.invalidate();
  }
}

export async function deleteRelay(relayId: string): Promise<void> {
  const existing = relays.find((r) => r.id === relayId);
  if (!existing) return;
  relays = relays.filter((r) => r.id !== relayId);
  saveRelayConfigs(relays);

  const pid = relayProviderId(relayId);
  items = items.filter((item) => item.id !== pid);

  const tokens = readRelayTokens();
  if (relayId in tokens) {
    delete tokens[relayId];
    try {
      await writeRelayTokens(tokens);
    } catch (error) {
      $metrix.log("aiusage delete relay token failed", errorText(error));
    }
  }

  if (formDraft?.editingId === relayId) {
    formPhase = "closed";
    formDraft = null;
    formError = "";
  }
  $metrix.invalidate();
  await revokeUnusedOrigin(existing.baseUrl);
}

/** Test-only helper to reset relay list and form state cleanly between specs. */
export function resetRelayStateForTest(nextRelays: RelayConfig[] = []): void {
  relays = [...nextRelays];
  items = initialItems();
  formPhase = "closed";
  formDraft = null;
  formError = "";
  notchActivity = undefined;
  notchAlerted = {};
}
