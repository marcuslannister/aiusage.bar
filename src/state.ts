import {
  BUILTIN_IDS,
  clearBuiltinCaches,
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
  forecastWindow,
  history,
  isTrendable,
  recordHistory,
  resetHistoryForTest,
  sameCycle,
  sortByUrgency,
  trends,
  windowKey,
  windowTrend,
  type Sample,
  type WindowPair,
} from "./history.ts";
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
import {
  abortInflightRequests,
  currentLang,
  errorText,
  formatDateTime,
  freshness,
  readJSON,
  setInputLanguage,
  t,
  writeJSON,
  type Lang,
} from "./shared/kit.ts";
import { REFRESH_MS } from "./shared/manifest.ts";
import {
  type DisplayMode,
  type Forecast,
  type RelayConfig,
  type RelayType,
  type TrayStyle,
} from "./types.ts";

export {
  forecastWindow,
  history,
  isTrendable,
  sortByUrgency,
  trends,
  windowKey,
  windowTrend,
  type DisplayMode,
  type Forecast,
  type Sample,
  type TrayStyle,
  type WindowPair,
};

const ALERTED_KEY = "aiusage:alerted:v1";
const DISPLAY_MODE_KEY = "aiusage:display-mode:v1";

interface StoredDisplayMode {
  mode: DisplayMode;
  fromInput?: DisplayMode;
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

export type PanelPage =
  | { kind: "home" }
  | { kind: "detail"; providerId: ProviderId; windowKey: string }
  | { kind: "relayForm"; returnTo?: ProviderId };

let alerted: Record<string, number> = readJSON(ALERTED_KEY, {});
let storedDisplayMode: StoredDisplayMode | null = readJSON<StoredDisplayMode | null>(
  DISPLAY_MODE_KEY,
  null,
);
let notchAlerted: Record<string, number> = {};
const notificationUrls = new Map<string, string>();

export let displayMode: DisplayMode =
  storedDisplayMode?.mode === "remaining" ? "remaining" : "used";
export let trayStyle: TrayStyle = "rich";
export let threshold = 90;
export let notchActivityEnabled = true;
export let builtinOptions: BuiltinOptions = {};
export let canAddRelays = false;
export let canSubmenu = false;
export let canTrayContent = false;
export let canTrayContentIcon = false;
export let canClipboard = false;
export let relays: RelayConfig[] = loadRelayConfigs();
export let items: ProviderUsage[] = initialItems();
export let updatedAt = 0;
export let loading = false;
export let notchActivity: NotchActivity | undefined;

export let page: PanelPage = { kind: "home" };
export let selectedWindows: Record<string, string> = {};
export let formPhase: FormPhase = "closed";
export let formDraft: RelayFormDraft | null = null;
export let formError = "";

let refreshVersion = 0;
let resetVersion = 0;
// The `manual` argument of the queued refresh; undefined when none is queued.
let refreshQueued: boolean | undefined;
let runningManual = false;
// When the fetch of the last successful Claude result began. The end of the fetch is too late:
// the next timer tick would find the result still fresh.
let claudeCachedAt = 0;
// Delays differ between ticks by some milliseconds, so reuse stops a little before the interval.
const CLAUDE_REUSE_MS = REFRESH_MS - 500;
let lastClaudeKey: string | null = null;
let lastCodexAuth: string | null = null;
const itemVersions = new Map<ProviderId, number>();

function readClaudeSecret(): string {
  try {
    return $metrix.secret("claude")?.trim() ?? "";
  } catch {
    return "";
  }
}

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

export function setDisplayMode(mode: DisplayMode): void {
  if (displayMode === mode) return;
  displayMode = mode;
  storedDisplayMode = { mode, fromInput: storedDisplayMode?.fromInput };
  writeJSON(DISPLAY_MODE_KEY, storedDisplayMode);
  $metrix.invalidate();
}

export function toggleDisplayMode(): void {
  setDisplayMode(displayMode === "remaining" ? "used" : "remaining");
}

export function setTrayStyle(style: TrayStyle): void {
  if (trayStyle === style) return;
  trayStyle = style;
  $metrix.invalidate();
}

export function syncInputs(inputs: Record<string, unknown>): void {
  setInputLanguage(inputs.lang);
  if (inputs.displayMode === "used" || inputs.displayMode === "remaining") {
    const inputMode = inputs.displayMode;
    if (!storedDisplayMode || storedDisplayMode.fromInput !== inputMode) {
      displayMode = inputMode;
      storedDisplayMode = { mode: inputMode, fromInput: inputMode };
      writeJSON(DISPLAY_MODE_KEY, storedDisplayMode);
    }
  }
  if (inputs.trayStyle === "rich" || inputs.trayStyle === "compact") {
    trayStyle = inputs.trayStyle;
  }
  setThreshold(Number(inputs.threshold ?? 90));
  notchActivityEnabled = inputs.notchActivity !== false;
  const claudeCredentials =
    typeof inputs.claudeCredentials === "string" ? inputs.claudeCredentials.trim() : "";
  const codexAuth = typeof inputs.codexAuth === "string" ? inputs.codexAuth.trim() : "";
  builtinOptions = {
    claudeCredentials: claudeCredentials || undefined,
    claudeStatusLine: inputs.claudeStatusLine === true,
    codexAuth: codexAuth || undefined,
  };
  // Status line mode reads no Claude credential, so the key must not read the secret either.
  const claudeKey = builtinOptions.claudeStatusLine
    ? "status-line|"
    : `${claudeCredentials}|${readClaudeSecret()}`;
  const claudeChanged = lastClaudeKey !== null && lastClaudeKey !== claudeKey;
  const codexChanged = lastCodexAuth !== null && lastCodexAuth !== codexAuth;
  lastClaudeKey = claudeKey;
  lastCodexAuth = codexAuth;
  if (claudeChanged || codexChanged) resetBuiltinsForCredentialChange(claudeChanged);
}

function resetBuiltinsForCredentialChange(claudeChanged: boolean): void {
  resetVersion++;
  refreshVersion++;
  // A manual run that this change cancels must still happen.
  if (loading) refreshQueued ||= runningManual;
  if (claudeChanged) claudeCachedAt = 0;
  loading = false;
  refreshingRelays.clear();
  abortInflightRequests();
  clearBuiltinCaches();
  for (const id of BUILTIN_IDS) itemVersions.delete(id);
  const relayItems = items.filter((item) => item.kind === "relay");
  // The Claude item is also the usage cache, so only a Claude change drops it.
  const claude = claudeChanged ? undefined : items.find((item) => item.id === "claude");
  items = [
    ...BUILTIN_IDS.map((id) => (id === "claude" && claude) || pendingBuiltin(id)),
    ...relayItems,
  ];
  if (!items.some((item) => item.status === "ok")) updatedAt = 0;
  notchActivity = undefined;
  notchAlerted = {};
}

export function cancelInflight(): void {
  resetVersion++;
  refreshVersion++;
  refreshQueued = undefined;
  claudeCachedAt = 0;
  loading = false;
  refreshingRelays.clear();
  abortInflightRequests();
}

export async function probeCapabilities(): Promise<void> {
  if (typeof $metrix.caniuse === "function") {
    try {
      const [canPerm, canSecret, canMenu, canTrayRich, canTrayIcon, canClip] = await Promise.all([
        $metrix.caniuse("permissions.request"),
        $metrix.caniuse("setSecret"),
        $metrix.caniuse("render.panel.MenuItem"),
        $metrix.caniuse("render.tray.content"),
        $metrix.caniuse("render.tray.content.icon"),
        $metrix.caniuse("navigator.clipboard.writeText"),
      ]);
      canAddRelays = Boolean(canPerm && canSecret);
      canSubmenu = Boolean(canMenu);
      canTrayContent = Boolean(canTrayRich);
      canTrayContentIcon = Boolean(canTrayIcon);
      canClipboard = Boolean(canClip);
      return;
    } catch {
      // Fall back to runtime object checks below.
    }
  }
  canAddRelays =
    typeof $metrix.permissions?.request === "function" && typeof $metrix.setSecret === "function";
  canSubmenu = false;
  canTrayContent = false;
  canTrayContentIcon = false;
  canClipboard = typeof navigator?.clipboard?.writeText === "function";
}

function alertWindows(next: ProviderUsage[]): void {
  for (const item of next) {
    if (item.status !== "ok") continue;
    for (const window of item.windows) {
      // A reused result can hold a window that has reset since its fetch.
      if (window.resetsAt && window.resetsAt <= Date.now()) continue;
      const key = windowKey(item.id, window);
      remind(item, window, key);
      maybeActivateNotch(item, window, key);
    }
  }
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
      body: window.resetsAt
        ? formatDateTime(window.resetsAt, currentLang())
        : (window.detail ?? ""),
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
  if ($metrix.platform === "linux") return;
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
  if ($metrix.platform === "linux") return undefined;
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
      !freshness(item.updatedAt!, REFRESH_MS, "en").stale,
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
      reportedAt: previous.reportedAt,
    };
  }
  return next;
}

// A manual refresh is a request from the user; an automatic one can reuse a Claude result.
export async function refresh(manual = true): Promise<void> {
  if (loading) {
    refreshQueued ||= manual;
    return;
  }
  // A settings change can cancel a run and leave a manual request behind.
  manual ||= refreshQueued === true;
  refreshQueued = undefined;
  runningManual = manual;
  loading = true;
  const version = ++refreshVersion;
  const reset = resetVersion;
  const lang = currentLang();
  $metrix.invalidate();
  try {
    const relaySnapshot = [...relays];
    const tokens = readRelayTokens();
    // The Claude item is the cache. A failed one keeps its data, but the next refresh retries.
    const started = Date.now();
    const claude = items.find((item) => item.id === "claude");
    const reuseClaude =
      !manual &&
      !builtinOptions.claudeStatusLine &&
      claude?.status === "ok" &&
      started - claudeCachedAt < CLAUDE_REUSE_MS;
    const builtins = reuseClaude ? BUILTIN_IDS.filter((id) => id !== "claude") : BUILTIN_IDS;
    const next = await loadAll(builtinOptions, relaySnapshot, tokens, lang, builtins);
    if (reset !== resetVersion) return;
    const activeIds = new Set<ProviderId>([
      ...BUILTIN_IDS,
      ...relays.map((r) => relayProviderId(r.id)),
    ]);
    // Only commit providers that were not superseded by a newer refreshRelay() call.
    const freshNext = next.filter(
      (item) => activeIds.has(item.id) && version >= (itemVersions.get(item.id) ?? 0),
    );
    // Reading an unchanged status line file is not a new usage sample.
    await recordHistory(
      freshNext.filter(
        (item) =>
          !item.reportedAt ||
          item.reportedAt !== items.find((prev) => prev.id === item.id)?.reportedAt,
      ),
    );
    if (reset !== resetVersion) return;
    const freshById = new Map(freshNext.map((item) => [item.id, item]));
    const nextItems: ProviderUsage[] = [];
    for (const id of activeIds) {
      const incomingItem = freshById.get(id);
      const existing = items.find((before) => before.id === id);
      if (incomingItem && version >= (itemVersions.get(id) ?? 0)) {
        itemVersions.set(id, version);
        nextItems.push(mergeUsage(incomingItem, existing));
      } else if (existing) {
        nextItems.push(existing);
      } else {
        const relay = relays.find((r) => relayProviderId(r.id) === id);
        if (relay) nextItems.push(pendingRelay(relay));
      }
    }
    items = nextItems;
    if (freshById.get("claude")?.status === "ok") claudeCachedAt = started;
    // A reused result counts too, so that a new reminder level applies at once.
    alertWindows(items);
    // A reused result must not move the time of the last refresh.
    if (freshNext.some((item) => item.status === "ok")) updatedAt = Date.now();
  } finally {
    if (reset === resetVersion) {
      loading = false;
      if (refreshQueued !== undefined) {
        void refresh(refreshQueued);
      } else {
        $metrix.invalidate();
      }
    }
  }
}

const refreshingRelays = new Set<RelayConfig>();

export function relayRefreshing(relayId: string): boolean {
  return relays.some((relay) => relay.id === relayId && refreshingRelays.has(relay));
}

export async function refreshRelay(relayId: string): Promise<void> {
  const relay = relays.find((r) => r.id === relayId);
  if (!relay || refreshingRelays.has(relay)) return;
  refreshingRelays.add(relay);
  const version = ++refreshVersion;
  const reset = resetVersion;
  const lang = currentLang();
  $metrix.invalidate();
  try {
    const pid = relayProviderId(relayId);
    const tokens = readRelayTokens();
    const result = await loadRelay(relay, tokens[relay.id] ?? "", lang);
    if (reset !== resetVersion || !relays.includes(relay)) return;
    if (version < (itemVersions.get(pid) ?? 0)) return;
    await recordHistory([result]);
    if (reset !== resetVersion || !relays.includes(relay)) return;
    if (version < (itemVersions.get(pid) ?? 0)) return;
    alertWindows([result]);
    itemVersions.set(pid, version);
    const existing = items.find((item) => item.id === pid);
    const merged = mergeUsage(result, existing);
    items = existing ? items.map((item) => (item.id === pid ? merged : item)) : [...items, merged];
    if (merged.status === "ok") updatedAt = Date.now();
  } finally {
    refreshingRelays.delete(relay);
    $metrix.invalidate();
  }
}

export function openDetail(providerId: ProviderId): void {
  if (formPhase === "submitting") return;
  if (!items.some((item) => item.id === providerId)) return;
  formPhase = "closed";
  formDraft = null;
  formError = "";
  page = { kind: "detail", providerId, windowKey: "" };
  $metrix.invalidate();
}

export function closeDetail(): void {
  if (page.kind !== "detail") return;
  page = { kind: "home" };
  $metrix.invalidate();
}

export function selectProviderWindow(providerId: ProviderId, key: string): void {
  if (selectedWindows[providerId] === key) return;
  selectedWindows = { ...selectedWindows, [providerId]: key };
  if (page.kind === "detail" && page.providerId === providerId) {
    page = { ...page, windowKey: key };
  }
  $metrix.invalidate();
}

export function selectDetailWindow(key: string): void {
  if (page.kind !== "detail") return;
  selectProviderWindow(page.providerId, key);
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
  page = { kind: "relayForm" };
  $metrix.invalidate();
}

export function openEditRelay(relayId: string): void {
  if (formPhase === "submitting") return;
  const relay = relays.find((r) => r.id === relayId);
  if (!relay) return;
  const tokens = readRelayTokens();
  const returnTo = page.kind === "detail" ? page.providerId : undefined;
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
  page = { kind: "relayForm", returnTo };
  $metrix.invalidate();
}

export function closeRelayForm(): void {
  if (formPhase === "submitting") return;
  const returnTo = page.kind === "relayForm" ? page.returnTo : undefined;
  formPhase = "closed";
  formDraft = null;
  formError = "";
  page =
    returnTo && items.some((item) => item.id === returnTo)
      ? { kind: "detail", providerId: returnTo, windowKey: "" }
      : { kind: "home" };
  $metrix.invalidate();
}

export function updateRelayDraft(patch: Partial<RelayFormDraft>): void {
  if (!formDraft || formPhase !== "editing") return;
  formDraft = { ...formDraft, confirmDelete: false, ...patch };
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
    await writeRelayTokens(nextTokens, lang);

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

    const returnTo = page.kind === "relayForm" ? page.returnTo : undefined;
    formPhase = "closed";
    formDraft = null;
    formError = "";
    page =
      returnTo && items.some((item) => item.id === returnTo)
        ? { kind: "detail", providerId: returnTo, windowKey: "" }
        : { kind: "home" };
    $metrix.invalidate();
    void refreshRelay(saved.id);
    return true;
  } catch (error) {
    formError =
      error instanceof RangeError
        ? t(lang, "中转站密钥总大小超过 2560 字节", "Relay keys exceed the 2560-byte limit")
        : t(
            lang,
            "保存失败，请检查权限后重试",
            "Could not save the relay. Check permissions and retry.",
          );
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
    } catch {
      $metrix.log("aiusage delete relay token failed");
    }
  }

  if (formDraft?.editingId === relayId) {
    formPhase = "closed";
    formDraft = null;
    formError = "";
    page = { kind: "home" };
  } else if (page.kind === "detail" && page.providerId === pid) {
    page = { kind: "home" };
  }
  $metrix.invalidate();
  await revokeUnusedOrigin(existing.baseUrl);
}

/** Test-only helper to toggle submenu capability in unit specs. */
export function setCanSubmenuForTest(value: boolean): void {
  canSubmenu = value;
}

/** Test-only helper to toggle rich tray.content capabilities in unit specs. */
export function setTrayCapabilitiesForTest(content: boolean, icon = content): void {
  canTrayContent = content;
  canTrayContentIcon = icon;
}

/** Test-only helper to reset relay list, page, history, and form state cleanly between specs. */
export function resetRelayStateForTest(nextRelays: RelayConfig[] = []): void {
  relays = [...nextRelays];
  items = initialItems();
  updatedAt = 0;
  loading = false;
  refreshVersion = 0;
  resetVersion = 0;
  refreshQueued = undefined;
  claudeCachedAt = 0;
  lastClaudeKey = null;
  lastCodexAuth = null;
  itemVersions.clear();
  refreshingRelays.clear();
  page = { kind: "home" };
  selectedWindows = {};
  displayMode = "used";
  trayStyle = "rich";
  storedDisplayMode = null;
  formPhase = "closed";
  formDraft = null;
  formError = "";
  notchActivity = undefined;
  notchAlerted = {};
  resetHistoryForTest();
}
