import {
  USAGE_URLS,
  type BuiltinProviderId,
  type ExtraMetric,
  type ProviderUsage,
  type RelayType,
  type Window,
} from "./api.ts";
import {
  normalizeRelayPath,
  normalizeRelayUrl,
  OPENROUTER_DEFAULT_BASE_URL,
  RELAY_META,
  RELAY_TYPES,
} from "./relay.ts";
import { brandSvg, type BrandId } from "./shared/brands.ts";
import {
  actionButton,
  clock,
  divider,
  formatDateTime,
  freshness,
  h,
  Icon,
  iconButton,
  iconSvg,
  panel,
  prefersDark,
  segments,
  t,
  T,
  toneToken,
  topbar,
  usageBar,
  when,
  zonedParts,
  type IconName,
  type Lang,
  type Status,
  type Tone,
  type VNode,
} from "./shared/kit.ts";
import { errorLabel } from "./shared/lang.ts";
import { REFRESH_MS } from "./shared/manifest.ts";
import {
  wIcon,
  wColor,
  wHeader,
  wNote,
  wText,
  widgets,
  type Family,
  type WidgetColor,
} from "./shared/widget.ts";
import {
  activeNotchActivity,
  canAddRelays,
  canClipboard,
  canSubmenu,
  canTrayContent,
  canTrayContentIcon,
  closeDetail,
  closeRelayForm,
  currentItems,
  deleteRelay,
  displayMode,
  forecastWindow,
  formDraft,
  formError,
  formPhase,
  isTrendable,
  builtinOptions,
  items,
  loading,
  openAddRelay,
  openDetail,
  openEditRelay,
  page,
  refresh,
  refreshRelay,
  relayRefreshing,
  selectedWindows,
  selectProviderWindow,
  setRelayDraftType,
  sortByUrgency,
  submitRelayForm,
  toggleDisplayMode,
  setDisplayMode,
  trayStyle,
  updatedAt,
  updateRelayDraft,
  windowKey,
  windowTrend,
  type WindowPair,
} from "./state.ts";
import { DAY } from "./types.ts";

const BUILTIN_BRANDS: Record<BuiltinProviderId, BrandId> = {
  claude: "anthropic",
  codex: "openai",
  gemini: "gemini",
  grok: "x",
};

const RELAY_ICONS: Record<RelayType, IconName> = {
  sub2api: "links",
  newapi: "server",
  openrouter: "route",
  generic: "globe",
};

const PANEL_WIDTH = 380;
const SUBMENU_WIDTH = 356;
const LOOK = { light: "white", dark: "vantablack" };
const MARK = iconSvg("speed");
const RELAY_MARK = iconSvg("relay");

function isDarwin(): boolean {
  return !$metrix.platform || $metrix.platform === "darwin";
}

function isWindows(): boolean {
  return $metrix.platform === "windows";
}

function shortcutHint(key: string): string {
  return isDarwin() ? `⌘${key}` : `Ctrl+${key}`;
}

function hint(id: BuiltinProviderId, lang: Lang): string {
  if (id === "claude" && builtinOptions.claudeStatusLine) {
    return t(lang, "请检查 Claude Code 状态栏用量文件", "Check the Claude Code status line file");
  }
  switch (id) {
    case "claude":
      if (isDarwin()) {
        return t(
          lang,
          "运行 claude 登录（钥匙串）或在设置配置",
          "Run claude (reads Keychain) or set in settings",
        );
      }
      if (isWindows()) {
        return t(
          lang,
          "运行 claude 登录（.claude\\.credentials.json）",
          "Run claude (.claude\\.credentials.json)",
        );
      }
      return t(
        lang,
        "运行 claude 登录（~/.claude/.credentials.json）",
        "Run claude (~/.claude/.credentials.json)",
      );
    case "codex":
      return isWindows()
        ? t(
            lang,
            "运行 codex login（.codex\\auth.json）后刷新",
            "Run codex login (.codex\\auth.json)",
          )
        : t(lang, "运行 codex login 后刷新", "Run codex login, then refresh");
    case "gemini":
      return t(lang, "运行 gemini 并登录后刷新", "Sign in with gemini, then refresh");
    case "grok":
      return t(lang, "运行 grok 并登录后刷新", "Sign in with grok, then refresh");
  }
}

function hintTooltip(id: BuiltinProviderId, lang: Lang): string {
  if (id === "claude" && builtinOptions.claudeStatusLine)
    return "~/.cache/claude-code/rate-limits.json";
  if (isWindows()) {
    if (id === "claude") {
      return t(
        lang,
        "运行 claude 登录，或在设置中选择 %USERPROFILE%\\.claude\\.credentials.json",
        "Sign in with claude or select %USERPROFILE%\\.claude\\.credentials.json in settings",
      );
    }
    if (id === "codex") {
      return t(
        lang,
        "运行 codex login 生成 %USERPROFILE%\\.codex\\auth.json 后刷新",
        "Run codex login to create %USERPROFILE%\\.codex\\auth.json, then refresh",
      );
    }
  }
  return hint(id, lang);
}

function relayHint(type: RelayType, lang: Lang): string {
  switch (type) {
    case "sub2api":
      return t(
        lang,
        "GET /v1/usage · 支持订阅、配额、速率限制与钱包余额",
        "GET /v1/usage · subscriptions, quotas & balance",
      );
    case "newapi":
      return t(
        lang,
        "自动兼容系统令牌（填用户 ID）与订阅套餐令牌",
        "Supports system tokens (User ID) & API keys",
      );
    case "openrouter":
      return t(
        lang,
        "默认 https://openrouter.ai/api/v1/key · 自动解析额度与积分",
        "Reads OpenRouter key limits and credits",
      );
    case "generic":
      return t(
        lang,
        "GET /v1/usage · 解析 remaining / quota / balance 字段",
        "GET /v1/usage · parses remaining / quota / balance fields",
      );
  }
}

function providerColor(item: ProviderUsage): string {
  if (item.id === "claude") return prefersDark() ? "#e79573" : "#c15f3c";
  if (item.id === "gemini") return prefersDark() ? "#8ab4f8" : "#3574d4";
  return prefersDark() ? "#ededed" : "#171717";
}

function providerIcon(item: ProviderUsage, size: number, muted = false): VNode {
  if (item.kind === "builtin") {
    const brand = BUILTIN_BRANDS[item.id as BuiltinProviderId];
    return h("Icon", {
      svg: brandSvg(brand, "currentColor"),
      width: size,
      height: size,
      textColor: muted ? "textMuted" : providerColor(item),
    });
  }
  const icon = RELAY_ICONS[item.relayType ?? "generic"];
  return Icon(icon, size, muted ? "textMuted" : undefined);
}

function spanLabel(span: number, lang: Lang): string {
  const hours = Math.round(span / 3_600_000);
  if (hours < 24) return t(lang, `${hours} 小时`, hours === 1 ? "1 hour" : `${hours} hours`);
  const days = Math.round(hours / 24);
  return t(lang, `${days} 天`, days === 1 ? "1 day" : `${days} days`);
}

function shortSpanLabel(span: number, lang: Lang): string {
  const hours = Math.round(span / 3_600_000);
  if (hours < 24) return t(lang, `${hours}小时`, `${hours}h`);
  const days = Math.round(hours / 24);
  return t(lang, `${days}天`, `${days}d`);
}

function localizedWindowName(name: string, lang: Lang): string {
  switch (name) {
    case "Code review":
      return t(lang, "代码审查", "Code review");
    case "OAuth apps":
      return t(lang, "OAuth 应用", "OAuth apps");
    case "Quota":
      return t(lang, "配额", "Quota");
    case "Subscription":
      return t(lang, "订阅", "Subscription");
    case "Credits":
      return t(lang, "积分", "Credits");
    case "Limit":
      return t(lang, "限额", "Limit");
    case "Token":
      return t(lang, "令牌", "Token");
    default:
      return name;
  }
}

export function windowLabel(window: Window, lang: Lang): string {
  const parts = [
    window.span ? spanLabel(window.span, lang) : "",
    window.name ? localizedWindowName(window.name, lang) : "",
  ].filter(Boolean);
  return parts.join(" · ") || t(lang, "本期", "Period");
}

function shortWindowLabel(window: Window, lang: Lang): string {
  if (window.name) return localizedWindowName(window.name, lang);
  if (window.span) return shortSpanLabel(window.span, lang);
  return t(lang, "本期", "Period");
}

function isRemainingMode(): boolean {
  return displayMode === "remaining";
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function remainingPct(used: number): number {
  return clampPct(100 - used);
}

function shownPct(used: number): number {
  return isRemainingMode() ? remainingPct(used) : clampPct(used);
}

function modeWord(lang: Lang): string {
  return isRemainingMode() ? t(lang, "剩余", "left") : t(lang, "已用", "used");
}

function windowDetail(window: Window): string | undefined {
  return isRemainingMode() ? (window.remainingDetail ?? window.detail) : window.detail;
}

// Urgency colors always follow how close the quota is to exhaustion.
function level(used: number): Tone {
  return used >= 90 ? "danger" : used >= 75 ? "warning" : "accent";
}

function pctTextClass(tone: Tone): string {
  if (tone === "danger") return "text-danger";
  if (tone === "warning") return "text-warning";
  if (tone === "muted") return "text-textMuted";
  return "text-text";
}

function pctTextToken(tone: Tone): string {
  if (tone === "danger") return "danger";
  if (tone === "warning") return "warning";
  if (tone === "muted") return "textMuted";
  return "text";
}

const pct = (value: number) => `${Math.round(clampPct(value))}%`;

function hhmm(ts: number): string {
  const p = zonedParts(ts);
  return `${p.hour}:${p.minute}`;
}

function shortDate(ts: number): string {
  const p = zonedParts(ts);
  return `${p.month}/${p.day}`;
}

function compactTime(ts: number): string {
  const p = zonedParts(ts);
  const now = zonedParts(Date.now());
  const hm = `${p.hour}:${p.minute}`;
  if (p.year === now.year && p.month === now.month && p.day === now.day) return hm;
  return `${p.month}/${p.day} ${hm}`;
}

// Percent of the window already elapsed, or null when its length is unknown.
function elapsed(window: Window): number | null {
  if (!window.span || !window.resetsAt) return null;
  return clampPct(100 - ((window.resetsAt - Date.now()) / window.span) * 100);
}

function paceTick(window: Window): number | null {
  const passed = elapsed(window);
  if (passed === null) return null;
  return isRemainingMode() ? clampPct(100 - passed) : passed;
}

// Only flag "ahead of pace" when usage is meaningfully above time progress
// and has consumed enough of the budget to matter (avoids noisy early-cycle alerts).
function ahead(window: Window): boolean {
  const passed = elapsed(window);
  return passed !== null && window.used >= 50 && window.used > passed + 15;
}

function isUrgentPace(item: ProviderUsage, window: Window): boolean {
  const fc = forecastWindow(item.id, window);
  if (fc?.full) return true;
  if (fc?.runsOutAt && window.resetsAt && window.span) {
    const earlyMargin = window.resetsAt - fc.runsOutAt;
    if (window.used >= 75 || (window.used >= 50 && earlyMargin >= window.span * 0.12)) {
      return true;
    }
  }
  return ahead(window);
}

function resetText(window: Window, lang: Lang): string {
  return window.resetsAt
    ? t(lang, `${when(window.resetsAt, lang)} 重置`, `Resets ${when(window.resetsAt, lang)}`)
    : "";
}

function byUse(windows: Window[]): Window[] {
  return windows.toSorted((a, b) => b.used - a.used);
}

// Keep primary quota windows in fixed span-ascending order (e.g. 5h then 7d) so
// refreshes never swap row or donut positions under the user's eyes. Scoped/model
// windows follow in urgency order so the tightest models stay visible.
function orderedWindows(windows: Window[]): Window[] {
  return windows.toSorted((a, b) => {
    const aScoped = a.name ? 1 : 0;
    const bScoped = b.name ? 1 : 0;
    if (aScoped !== bScoped) return aScoped - bScoped;
    if (!aScoped) return (a.span ?? Number.MAX_SAFE_INTEGER) - (b.span ?? Number.MAX_SAFE_INTEGER);
    return b.used - a.used;
  });
}

function peakOf(item: ProviderUsage): number {
  return Math.max(0, ...item.windows.map((window) => window.used));
}

function hasMetrics(item: ProviderUsage): boolean {
  return item.windows.length > 0 || Boolean(item.extras?.length);
}

function summaryExtra(item: ProviderUsage): ExtraMetric | undefined {
  const extras = item.extras;
  if (!extras?.length) return undefined;
  if (!isRemainingMode()) {
    const usedExtra = extras.find((extra) => extra.id === "used");
    if (usedExtra && !item.windows.length) return usedExtra;
  }
  return extras.find((extra) => extra.summary) ?? extras[0];
}

// Keep a stable provider order in the main panel (built-in order, then relay
// insertion order) so background refreshes never reshuffle rows under the cursor.
function connected(): ProviderUsage[] {
  return items.filter((item) => item.kind === "relay" || hasMetrics(item));
}

function stale(item: ProviderUsage): boolean {
  return item.status !== "ok" || freshness(item.updatedAt ?? 0, REFRESH_MS, "en").stale;
}

function urlOf(item: ProviderUsage): string | undefined {
  if (item.url) return item.url;
  if (item.kind === "builtin") return USAGE_URLS[item.id as BuiltinProviderId];
  return undefined;
}

function extraLabel(extra: ExtraMetric, lang: Lang): string {
  if (isRemainingMode()) {
    const alt = lang === "zh" ? extra.remainingLabelZh : extra.remainingLabelEn;
    if (alt) return alt;
  }
  return lang === "zh" ? extra.labelZh : extra.labelEn;
}

function extraValue(extra: ExtraMetric): string {
  return isRemainingMode() ? (extra.remainingValue ?? extra.value) : extra.value;
}

function subLabelOf(item: ProviderUsage, lang: Lang): string | undefined {
  if (item.reportedAt) return when(item.reportedAt, lang);
  const typeTag =
    item.kind === "relay" && item.relayType ? RELAY_META[item.relayType].label : undefined;
  return (
    item.plan ??
    (typeTag && typeTag.toLowerCase() !== item.name.toLowerCase() ? typeTag : undefined)
  );
}

function urgentPairs(source: ProviderUsage[]): WindowPair[] {
  return sortByUrgency(source.flatMap((item) => item.windows.map((window) => ({ item, window }))));
}

function formatProviderSummary(item: ProviderUsage, lang: Lang): string {
  const header = item.plan ? `${item.name} (${item.plan})` : item.name;
  const parts: string[] = [];
  for (const w of byUse(item.windows)) {
    parts.push(`${windowLabel(w, lang)} ${modeWord(lang)} ${pct(shownPct(w.used))}`);
  }
  for (const extra of item.extras ?? []) {
    parts.push(`${extraLabel(extra, lang)} ${extraValue(extra)}`);
  }
  return parts.length ? `${header}: ${parts.join(" · ")}` : `${header}: —`;
}

function copyProviderSummary(item: ProviderUsage, lang: Lang): void {
  const summary = formatProviderSummary(item, lang);
  const clip = navigator?.clipboard;
  if (typeof clip?.writeText !== "function") return;
  void clip.writeText(summary).then(
    () => {
      if (typeof $metrix.toast === "function") {
        $metrix.toast(t(lang, `已复制 ${item.name} 用量摘要`, `Copied ${item.name} summary`));
      }
    },
    () => {
      // Ignore clipboard write denial.
    },
  );
}

function forecastSummary(item: ProviderUsage, window: Window, lang: Lang): Status {
  const fc = forecastWindow(item.id, window);
  if (!fc) {
    if (window.resetsAt) return { text: resetText(window, lang), tone: "muted" };
    return {
      text: isRemainingMode()
        ? t(
            lang,
            `剩余 ${pct(remainingPct(window.used))}`,
            `${pct(remainingPct(window.used))} left`,
          )
        : t(lang, `已用 ${pct(window.used)}`, `${pct(window.used)} used`),
      tone: level(window.used) === "accent" ? "muted" : level(window.used),
    };
  }
  if (fc.full) {
    return {
      text: window.resetsAt
        ? t(
            lang,
            `已满 · ${compactTime(window.resetsAt)} 重置`,
            `Full · resets ${compactTime(window.resetsAt)}`,
          )
        : t(lang, "已满", "Limit reached"),
      tone: "danger",
    };
  }
  if (fc.runsOutAt) {
    return {
      text: t(
        lang,
        `预计 ${compactTime(fc.runsOutAt)} 用完`,
        `Out at ${compactTime(fc.runsOutAt)}`,
      ),
      tone: window.used >= 90 ? "danger" : "warning",
    };
  }
  if (fc.rate > 0) {
    return {
      text: isRemainingMode()
        ? t(
            lang,
            `预计重置剩 ${pct(remainingPct(fc.atReset))}`,
            `~${pct(remainingPct(fc.atReset))} left at reset`,
          )
        : t(lang, `预计重置用 ${pct(fc.atReset)}`, `~${pct(fc.atReset)} used at reset`),
      tone: "success",
    };
  }
  return {
    text: window.resetsAt
      ? t(lang, `${compactTime(window.resetsAt)} 重置`, `Resets ${compactTime(window.resetsAt)}`)
      : t(lang, "采样中", "Sampling"),
    tone: "muted",
  };
}

function quotaSummary(lang: Lang, initialLoading: boolean): VNode {
  const fresh = currentItems();
  const pair = urgentPairs(fresh)[0];
  const item = pair?.item ?? fresh.find((entry) => summaryExtra(entry));
  const window = pair?.window;
  const extra = item && !window ? summaryExtra(item) : undefined;
  const fc = pair ? forecastWindow(pair.item.id, pair.window) : null;
  const full = window && window.used >= 100;
  const urgent = pair && isUrgentPace(pair.item, pair.window);
  const label = window
    ? full
      ? t(lang, "已达到上限", "Limit reached")
      : fc?.runsOutAt
        ? t(lang, "最早可能用尽", "First projected to run out")
        : isRemainingMode()
          ? t(lang, "剩余额度最低", "Least quota left")
          : t(lang, "用量最高", "Highest usage")
    : extra
      ? extraLabel(extra, lang)
      : t(lang, "用量概览", "Usage overview");
  const value = window ? pct(shownPct(window.used)) : extra ? extraValue(extra) : "";
  const detail = window
    ? [
        windowLabel(window, lang),
        urgent && !full ? t(lang, "用量偏快", "Ahead of pace") : "",
        fc?.runsOutAt
          ? t(lang, `预计 ${compactTime(fc.runsOutAt)} 用完`, `Out at ${compactTime(fc.runsOutAt)}`)
          : window.resetsAt
            ? t(
                lang,
                `${compactTime(window.resetsAt)} 重置`,
                `Resets ${compactTime(window.resetsAt)}`,
              )
            : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : item && subLabelOf(item, lang);
  const tone =
    full || (window && window.used >= 90)
      ? "danger"
      : urgent || (window && window.used >= 75)
        ? "warning"
        : "muted";
  return h(
    "Row",
    { key: "quota-summary", tw: "items-center px-4 gap-3 h-[106px] shrink-0 min-w-0" },
    h(
      "Column",
      { tw: "flex-1 min-w-0 gap-1" },
      T(label, { tw: "text-[11px] font-medium text-textMuted truncate" }),
      item
        ? h(
            "Row",
            { tw: "items-center gap-2 min-w-0" },
            T(item.name, { tw: "text-[24px] font-semibold truncate min-w-0" }),
            T(value, {
              tw: `font-mono font-semibold shrink-0 max-w-[170px] truncate ${value.length > 7 ? "text-[17px]" : "text-[24px]"}`,
            }),
            window ? T(modeWord(lang), { tw: "shrink-0 text-[11px] text-textMuted" }) : null,
          )
        : T(
            initialLoading
              ? t(lang, "正在读取用量…", "Reading usage…")
              : t(lang, "用量未更新", "Usage not updated"),
            { tw: "text-[18px] font-semibold truncate" },
          ),
      detail
        ? h(
            "Row",
            { tw: "items-center gap-1.5 min-w-0" },
            h("Box", {
              width: 6,
              height: 6,
              radius: 3,
              background: toneToken(tone),
              tw: "shrink-0",
            }),
            T(detail, {
              tw: "text-[11px] text-textMuted truncate flex-1 min-w-0 tabular-nums",
            }),
          )
        : null,
    ),
    item ? providerIcon(item, 36) : null,
  );
}

function windowTooltip(item: ProviderUsage, window: Window, lang: Lang): string | undefined {
  const parts: string[] = [];
  const detail = windowDetail(window);
  if (detail) parts.push(detail);
  parts.push(
    t(
      lang,
      `已用 ${pct(window.used)} · 剩余 ${pct(remainingPct(window.used))}`,
      `${pct(window.used)} used · ${pct(remainingPct(window.used))} left`,
    ),
  );
  const fc = forecastWindow(item.id, window);
  if (fc?.runsOutAt) {
    parts.push(
      t(
        lang,
        `按当前速度预计 ${when(fc.runsOutAt, lang)} 用完`,
        `At current pace, runs out ${when(fc.runsOutAt, lang)}`,
      ),
    );
  } else if (fc && fc.rate > 0) {
    parts.push(
      isRemainingMode()
        ? t(
            lang,
            `重置时预计剩 ${pct(remainingPct(fc.atReset))}`,
            `Projected ${pct(remainingPct(fc.atReset))} left at reset`,
          )
        : t(
            lang,
            `重置时预计用至 ${pct(fc.atReset)}`,
            `Projected ${pct(fc.atReset)} used at reset`,
          ),
    );
  }
  if (window.resetsAt) {
    parts.push(
      t(
        lang,
        `重置时间：${formatDateTime(window.resetsAt, lang)}`,
        `Resets: ${formatDateTime(window.resetsAt, lang)}`,
      ),
    );
  }
  return parts.length ? parts.join(" · ") : undefined;
}

function quotaRow(item: ProviderUsage, window: Window, lang: Lang): VNode {
  const tone = stale(item)
    ? "muted"
    : isUrgentPace(item, window) && window.used < 90
      ? "warning"
      : level(window.used);
  const value = shownPct(window.used);
  const time = window.resetsAt ? compactTime(window.resetsAt) : "—";
  const label = window.name ? shortWindowLabel(window, lang) : windowLabel(window, lang);
  return h(
    "Row",
    {
      tw: "h-[26px] items-center gap-2 px-4 min-w-0",
      tooltip: [windowLabel(window, lang), windowTooltip(item, window, lang)]
        .filter(Boolean)
        .join(" · "),
    },
    T(label, { tw: "w-[62px] shrink-0 text-[11px] truncate" }),
    h("Column", { tw: "flex-1 min-w-0" }, usageBar(value, tone, paceTick(window))),
    T(pct(value), {
      tw: `w-[36px] font-mono text-right text-[12px] font-medium shrink-0 ${pctTextClass(tone)}`,
    }),
    T(time, { tw: "w-[74px] font-mono text-right text-[10.5px] text-textMuted shrink-0 truncate" }),
  );
}

function windowRow(item: ProviderUsage, window: Window, lang: Lang): VNode {
  const isStale = stale(item);
  const tone = isStale ? "muted" : level(window.used);
  const tip = windowTooltip(item, window, lang);
  const fc = forecastWindow(item.id, window);
  const isAhead = !isStale && isUrgentPace(item, window);
  const detail = windowDetail(window);
  const barVal = shownPct(window.used);

  return h(
    "Column",
    {
      tw: "px-4 py-1.5 gap-1",
      ...(tip ? { tooltip: tip } : {}),
    },
    h(
      "Row",
      { tw: "items-center gap-2 min-w-0" },
      h(
        "Row",
        { tw: "flex-1 min-w-0 items-center gap-1.5" },
        T(windowLabel(window, lang), { tw: "text-[12px] truncate min-w-0" }),
        detail
          ? T(detail, { tw: "text-[11px] text-textMuted tabular-nums truncate shrink-0" })
          : null,
      ),
      isAhead
        ? T(fc?.full ? t(lang, "已满", "Full") : t(lang, "偏快", "Ahead"), {
            tw: `text-[11px] font-medium shrink-0 ${fc?.full ? "text-danger" : "text-warning"}`,
            tooltip: fc?.runsOutAt
              ? t(
                  lang,
                  `按当前速度预计 ${when(fc.runsOutAt, lang)} 用完`,
                  `Projected to run out ${when(fc.runsOutAt, lang)}`,
                )
              : t(lang, "用量快于时间进度", "Using faster than time passes"),
          })
        : null,
      window.resetsAt
        ? h(
            "Row",
            { tw: "items-center gap-1 shrink-0", tooltip: resetText(window, lang) },
            Icon("clock", 11, "textMuted"),
            T(compactTime(window.resetsAt), {
              tw: "text-[11px] text-textMuted tabular-nums",
            }),
          )
        : null,
      T(pct(barVal), {
        tw: `w-[46px] text-right text-[14px] font-semibold tabular-nums shrink-0 ${pctTextClass(tone)}`,
      }),
    ),
    usageBar(barVal, tone, paceTick(window)),
  );
}

function extraRow(item: ProviderUsage, extra: ExtraMetric, lang: Lang): VNode {
  if (extra.used !== undefined) {
    const tone = stale(item) ? "muted" : level(extra.used);
    return h(
      "Column",
      { key: `${item.id}:${extra.id}`, tw: "px-4 py-1.5 gap-1.5" },
      h(
        "Row",
        { tw: "items-center gap-2 min-w-0" },
        T(extraLabel(extra, lang), { tw: "flex-1 min-w-0 text-[12px] truncate" }),
        T(extraValue(extra), {
          tw: `text-right text-[12px] font-semibold tabular-nums shrink-0 max-w-[160px] truncate ${pctTextClass(tone)}`,
        }),
      ),
      usageBar(shownPct(extra.used), tone, null),
    );
  }
  return h(
    "Row",
    { key: `${item.id}:${extra.id}`, tw: "items-center gap-2 px-4 py-1.5 min-w-0" },
    T(extraLabel(extra, lang), { tw: "flex-1 min-w-0 text-[11px] text-textMuted truncate" }),
    T(extraValue(extra), {
      tw: `text-right text-[12px] tabular-nums shrink-0 max-w-[160px] truncate ${extra.tone === "muted" ? "text-textMuted" : "font-semibold"}`,
    }),
  );
}

// ---------------------------------------------------------------------------
// Secondary Detail Content (0.4.1 Cascading Submenu & 0.4.0 Inline Fallback)
// ---------------------------------------------------------------------------

function detailRing(
  item: ProviderUsage,
  window: Window,
  lang: Lang,
  options: { size?: number; expand?: boolean; showFooter?: boolean } = {},
): VNode {
  const size = options.size ?? 88;
  const expand = options.expand ?? false;
  const showFooter = options.showFooter ?? true;
  const used = clampPct(window.used);
  const shown = shownPct(used);
  const tone = stale(item) ? "muted" : level(used);
  const ringColor = toneToken(tone);
  const containerProps: Record<string, unknown> = {
    tooltip: t(
      lang,
      `${windowLabel(window, lang)} · 已用 ${pct(used)} · 剩余 ${pct(remainingPct(used))}`,
      `${windowLabel(window, lang)} · ${pct(used)} used · ${pct(remainingPct(used))} left`,
    ),
    ...(expand
      ? { tw: "flex-1 min-w-0 items-center gap-1.5" }
      : { width: size, shrink: 0, alignItems: "center", gap: 6 }),
  };

  return h(
    "Column",
    containerProps,
    h(
      "Box",
      { width: size, height: size, shrink: 0 },
      h("Chart", {
        type: "pie",
        width: size,
        height: size,
        innerRadius: 0.78,
        padAngle: 0,
        hover: false,
        legend: false,
        appear: false,
        label: `${windowLabel(window, lang)} ${modeWord(lang)} ${pct(shown)}`,
        data: [
          { value: Math.max(shown, 0.001), color: ringColor },
          { value: Math.max(100 - shown, 0.001), color: "#8080802e" },
        ],
      }),
      h(
        "Column",
        { absolute: true, top: 0, left: 0, width: size, height: size, center: true, gap: 0 },
        T(pct(shown), {
          fontSize: Math.round(shown) >= 100 ? 18 : 20,
          fontWeight: 650,
          fontFeatures: "tnum",
          letterSpacing: -0.4,
          textColor: pctTextToken(tone),
        }),
        T(shortWindowLabel(window, lang), {
          fontSize: 10.5,
          textColor: "textMuted",
          singleLine: true,
        }),
      ),
    ),
    showFooter
      ? window.resetsAt
        ? h(
            "Row",
            { tw: "items-center gap-1", tooltip: resetText(window, lang) },
            Icon("clock", 11, "textMuted"),
            T(compactTime(window.resetsAt), {
              tw: "text-[11px] text-textMuted tabular-nums",
            }),
          )
        : windowDetail(window)
          ? T(windowDetail(window)!, { tw: "text-[11px] text-textMuted tabular-nums truncate" })
          : null
      : null,
  );
}

function detailSummaryOverview(
  item: ProviderUsage,
  lang: Lang,
): {
  node: VNode | null;
  ringWindows: Window[];
} {
  const ordered = orderedWindows(item.windows);
  if (ordered.length >= 2) {
    const pair = [ordered[0]!, ordered[1]!];
    return {
      ringWindows: pair,
      node: h(
        "Row",
        { tw: "items-start gap-3 px-4 py-3" },
        detailRing(item, pair[0]!, lang, { size: 88, expand: true, showFooter: true }),
        detailRing(item, pair[1]!, lang, { size: 88, expand: true, showFooter: true }),
      ),
    };
  }
  if (ordered.length === 1) {
    const w = ordered[0]!;
    const summary = forecastSummary(item, w, lang);
    const detail = windowDetail(w);
    return {
      ringWindows: [w],
      node: h(
        "Row",
        { tw: "items-center gap-4 px-4 py-3" },
        detailRing(item, w, lang, { size: 80, expand: false, showFooter: false }),
        h(
          "Column",
          { tw: "flex-1 min-w-0 gap-1" },
          T(windowLabel(w, lang), { tw: "text-[13px] font-semibold truncate" }),
          detail ? T(detail, { tw: "text-[12px] text-textMuted tabular-nums truncate" }) : null,
          T(summary.text, {
            tw: `text-[12px] font-medium leading-snug ${summary.tone === "danger" ? "text-danger" : summary.tone === "warning" ? "text-warning" : summary.tone === "success" ? "text-success" : "text-textMuted"}`,
            wrap: true,
          }),
          w.resetsAt && !summary.text.includes(compactTime(w.resetsAt))
            ? h(
                "Row",
                { tw: "items-center gap-1 pt-0.5" },
                Icon("clock", 11, "textMuted"),
                T(resetText(w, lang), {
                  tw: "text-[11px] text-textMuted tabular-nums truncate",
                }),
              )
            : null,
        ),
      ),
    };
  }
  const extras = item.extras ?? [];
  if (!extras.length) return { ringWindows: [], node: null };
  return {
    ringWindows: [],
    node: h(
      "Grid",
      { columns: Math.min(2, extras.length), gap: 8, padding: [12, 16, 12, 16], fillWidth: true },
      ...extras.slice(0, 4).map((extra) =>
        h(
          "Column",
          {
            key: `kpi-${extra.id}`,
            tw: "bg-surface rounded-xl px-3.5 py-2.5 gap-0.5 min-w-0",
          },
          T(extraLabel(extra, lang), { tw: "text-[11px] text-textMuted truncate" }),
          T(extraValue(extra), {
            tw: `text-[18px] font-semibold tabular-nums truncate ${extra.tone === "muted" ? "text-textMuted" : "text-text"}`,
          }),
        ),
      ),
    ),
  };
}

// Remaining quota falls from 100% at cycle start toward 0%. The dashed even-pace
// reference line reaches 0% right at reset; the dashed forecast carries the current pace forward.
function cycleTrendChart(
  item: ProviderUsage,
  window: Window,
  lang: Lang,
  height: number,
  legend: boolean,
): VNode {
  const now = Date.now();
  const resetsAt = window.resetsAt!;
  const start = resetsAt - window.span!;
  const fc = forecastWindow(item.id, window, now);
  const tr = windowTrend(item.id, window);
  const point = (ts: number, used: number) => {
    const left = remainingPct(used);
    return { x: ts, y: left, valueLabel: pct(left) };
  };
  const storedSamples = (tr?.samples ?? []).filter((s) => s.ts > start && s.ts < now);
  const leftPoints = [
    point(start, 0),
    ...storedSamples.map((s) => point(s.ts, s.used)),
    point(now, window.used),
  ];

  const series: Record<string, unknown>[] = [
    {
      name: t(lang, "剩余", "Left"),
      color: stale(item) ? "textMuted" : toneToken(level(window.used)),
      fill: { from: 0.22, to: 0 },
      points: leftPoints,
    },
    {
      name: t(lang, "均匀节奏", "Even pace"),
      color: "textMuted",
      dashed: true,
      points: [point(start, 0), point(resetsAt, 100)],
    },
  ];
  if (fc && !fc.full && fc.rate > 0) {
    series.push({
      name: t(lang, "速度预测", "Forecast"),
      color: fc.runsOutAt ? "warning" : "success",
      dashed: true,
      points: [
        point(now, window.used),
        point(fc.runsOutAt ?? resetsAt, fc.runsOutAt ? 100 : fc.atReset),
      ],
    });
  }

  return h("Chart", {
    type: "line",
    height,
    fillWidth: true,
    xKind: "time",
    xDomain: [start, resetsAt],
    yDomain: [0, 100],
    xTicks: 4,
    yTicks: 3,
    curve: "linear",
    legend,
    hover: true,
    appear: false,
    strokeWidth: 1.75,
    label: `${item.name} ${windowLabel(window, lang)}`,
    series,
  });
}

function pastPeriodsChart(item: ProviderUsage, window: Window, lang: Lang): VNode | null {
  const past = windowTrend(item.id, window)?.past ?? [];
  if (!past.length) return null;
  const isDaily = (window.span ?? 0) >= DAY;
  const title = isRemainingMode()
    ? t(lang, "往期剩余", "Past cycles left")
    : t(lang, "往期峰值", "Past periods");
  const seriesName = isRemainingMode()
    ? t(lang, "结束剩余", "Left at end")
    : t(lang, "峰值已用", "Peak used");
  return h(
    "Column",
    { tw: "gap-1.5 min-w-0" },
    h(
      "Row",
      { tw: "items-center justify-between gap-2" },
      T(title, { tw: "text-[11px] font-medium text-textMuted" }),
      T(t(lang, `近 ${past.length} 期`, `Last ${past.length}`), {
        tw: "text-[11px] text-textMuted tabular-nums",
      }),
    ),
    h("Chart", {
      type: "bar",
      height: 66,
      fillWidth: true,
      xKind: "category",
      labels: past.map((p) => (isDaily ? shortDate(p.cycle) : hhmm(p.cycle))),
      yDomain: [0, 100],
      yTicks: 2,
      appear: false,
      hover: true,
      label: title,
      series: [
        {
          name: seriesName,
          color: providerColor(item),
          points: past.map((p, idx) => {
            const val = shownPct(p.used);
            return { x: idx, y: val, valueLabel: pct(val) };
          }),
        },
      ],
    }),
  );
}

function detailTrendSection(item: ProviderUsage, selectedKey: string, lang: Lang): VNode | null {
  const trendable = item.windows.filter((w) => isTrendable(w));
  if (!trendable.length) return null;
  const fallback = sortByUrgency(trendable.map((window) => ({ item, window })))[0]!.window;
  const active = trendable.find((w) => windowKey(item.id, w) === selectedKey) ?? fallback;
  const activeKey = windowKey(item.id, active);
  const summary = forecastSummary(item, active, lang);
  const passed = elapsed(active);
  const ordered = orderedWindows(trendable);
  const switchable = ordered.slice(0, 3);
  if (!switchable.includes(active)) switchable[switchable.length - 1] = active;
  const multiWindow = item.windows.length > 1;

  // In "used" mode, surface the complementary remaining % right above the 100%->0% curve
  // so donut (used) and trend curve (remaining) align with zero mental arithmetic.
  const trendMetaParts: string[] = [];
  if (!isRemainingMode()) {
    trendMetaParts.push(
      t(lang, `剩 ${pct(remainingPct(active.used))}`, `${pct(remainingPct(active.used))} left`),
    );
  }
  if (passed !== null) {
    trendMetaParts.push(t(lang, `已过 ${Math.round(passed)}%`, `${Math.round(passed)}% elapsed`));
  }

  return h(
    "Column",
    { tw: "px-4 py-3 gap-2 min-w-0" },
    h(
      "Row",
      { tw: "items-center gap-2 min-w-0" },
      T(t(lang, "剩余趋势", "Remaining trend"), {
        tw: "text-[12px] font-semibold flex-1 min-w-0 truncate",
      }),
      switchable.length > 1
        ? h(
            "Themed",
            { theme: prefersDark() ? "vantablack" : "white" },
            segments({
              key: `detail-win:${item.id}`,
              label: t(lang, "额度周期", "Quota window"),
              width: 62,
              items: switchable.map((w) => ({
                label: shortWindowLabel(w, lang),
                value: windowKey(item.id, w),
              })),
              value: activeKey,
              onChange: (value: string) => selectProviderWindow(item.id, value),
            }),
          )
        : trendMetaParts.length
          ? T(trendMetaParts.join(" · "), {
              tw: "text-[11px] text-textMuted tabular-nums shrink-0",
            })
          : null,
    ),
    // Single-window overview already shows the forecast next to the donut; only
    // render the compact pace row when multiple windows are present.
    multiWindow
      ? h(
          "Row",
          { tw: "items-center gap-2 min-w-0", height: 16 },
          T(summary.text, {
            tw: `flex-1 min-w-0 text-[11px] font-medium truncate ${
              summary.tone === "danger"
                ? "text-danger"
                : summary.tone === "warning"
                  ? "text-warning"
                  : summary.tone === "success"
                    ? "text-success"
                    : "text-textMuted"
            }`,
          }),
          trendMetaParts.length
            ? T(trendMetaParts.join(" · "), {
                tw: "text-[11px] text-textMuted tabular-nums shrink-0",
              })
            : null,
        )
      : null,
    cycleTrendChart(item, active, lang, 122, true),
    pastPeriodsChart(item, active, lang),
  );
}

function detailHeader(item: ProviderUsage, lang: Lang, showBack: boolean): VNode {
  const url = urlOf(item);
  const subLabel = subLabelOf(item, lang);
  // Keep the secondary header clean on healthy states; only surface a subtitle
  // when there is an error so forecast text isn't repeated verbatim.
  const headerStatus: Status | null =
    item.status === "error"
      ? {
          text: item.updatedAt
            ? t(
                lang,
                `刷新失败 · ${when(item.updatedAt, lang)}`,
                `Refresh failed · ${when(item.updatedAt, lang)}`,
              )
            : (errorLabel(item.error, lang) ?? t(lang, "获取失败", "Fetch failed")),
          tone: "warning",
        }
      : null;

  const actions: (VNode | null)[] = [
    item.kind === "relay" && item.relayId
      ? iconButton("edit", () => openEditRelay(item.relayId!), {
          key: `detail-edit:${item.id}`,
          tooltip: t(lang, `编辑 ${item.name}`, `Edit ${item.name}`),
        })
      : null,
    url
      ? iconButton("external", () => $metrix.openURL(url), {
          key: `detail-open-url:${item.id}`,
          tooltip:
            item.kind === "relay"
              ? t(lang, `打开 ${url}`, `Open ${url}`)
              : t(lang, "打开配额页", "Open usage page"),
        })
      : null,
    iconButton(
      "refresh",
      () => {
        if (item.kind === "relay" && item.relayId) void refreshRelay(item.relayId);
        else void refresh();
      },
      {
        key: `detail-refresh:${item.id}`,
        tooltip: t(lang, "刷新", "Refresh"),
        spin: loading || Boolean(item.relayId && relayRefreshing(item.relayId)),
      },
    ),
  ];

  const badge = subLabel
    ? T(subLabel, {
        tw: "text-[11px] font-medium text-textMuted bg-surface rounded px-1.5 py-0.5 shrink-0 max-w-[96px] truncate",
      })
    : null;

  return topbar(
    item.name,
    headerStatus,
    actions,
    showBack
      ? [
          iconButton("back", closeDetail, {
            key: "detail-back",
            tooltip: t(lang, "返回", "Back"),
          }),
        ]
      : [],
    badge,
    providerIcon(item, 16),
  );
}

function detailBody(item: ProviderUsage, selectedKey: string, lang: Lang): VNode {
  const trendableCount = item.windows.filter((w) => isTrendable(w)).length;
  const overview = detailSummaryOverview(item, lang);
  const ringSet = new Set(overview.ringWindows);
  // Deduplicate windows already showcased in the top donut gauges so hidden limits
  // (e.g. Opus, Code review) and extras stay immediately visible without scrolling.
  const remainingWindows = orderedWindows(item.windows).filter((w) => !ringSet.has(w));
  const extras = item.windows.length > 0 ? (item.extras ?? []) : (item.extras ?? []).slice(4);
  const hasOverview = Boolean(overview.node);
  const hasBreakdown = remainingWindows.length > 0 || extras.length > 0;

  return h(
    "Column",
    { tw: "pb-2 min-w-0" },
    item.status === "error"
      ? h(
          "Row",
          { tw: "items-center gap-2 mx-4 mt-2 px-3 py-2 rounded-lg bg-surface min-w-0" },
          Icon("alert", 14, "warning"),
          T(errorLabel(item.error, lang) ?? t(lang, "获取失败", "Fetch failed"), {
            tw: "flex-1 min-w-0 text-[11px] text-warning leading-snug",
            wrap: true,
          }),
        )
      : null,
    overview.node,
    hasOverview && trendableCount > 0 ? divider() : null,
    detailTrendSection(item, selectedKey, lang),
    hasBreakdown && (hasOverview || trendableCount > 0) ? divider() : null,
    hasBreakdown
      ? h(
          "Column",
          { tw: "pt-3 pb-1 min-w-0" },
          T(
            remainingWindows.length
              ? t(lang, "其余限额与明细", "Other limits & breakdown")
              : t(lang, "账户明细", "Account breakdown"),
            { tw: "px-4 pb-1 text-[11px] font-medium text-textMuted" },
          ),
          ...remainingWindows.map((window) => windowRow(item, window, lang)),
          ...extras.map((extra) => extraRow(item, extra, lang)),
        )
      : null,
  );
}

export function detailSubmenu(item: ProviderUsage, lang: Lang): VNode {
  const selectedKey = selectedWindows[item.id] ?? "";
  return h(
    "Themed",
    {
      theme: prefersDark() ? LOOK.dark : LOOK.light,
      tw: "size-full min-w-0 min-h-0 bg-background text-text",
    },
    h(
      "Column",
      { fillWidth: true, minWidth: 0, minHeight: 0, textColor: "text" },
      detailHeader(item, lang, false),
      h("Scroll", { grow: 1, minHeight: 0, fillWidth: true }, detailBody(item, selectedKey, lang)),
    ),
  );
}

function renderDetailFallback(item: ProviderUsage, selectedKey: string, lang: Lang): VNode {
  return panel(
    PANEL_WIDTH,
    null,
    LOOK,
    [
      detailHeader(item, lang, true),
      h("Scroll", { tw: "grow min-h-0 w-full" }, detailBody(item, selectedKey, lang)),
    ],
    {
      shortcuts: {
        Escape: closeDetail,
        "CmdOrCtrl+R": () => {
          if (item.kind === "relay" && item.relayId) void refreshRelay(item.relayId);
          else void refresh();
        },
      },
    },
  );
}

// ---------------------------------------------------------------------------
// Provider Blocks (Main Panel)
// ---------------------------------------------------------------------------

function providerContextMenu(
  item: ProviderUsage,
  lang: Lang,
): Record<string, unknown>[] | undefined {
  const url = urlOf(item);
  const menu: Record<string, unknown>[] = [];
  if (url) {
    menu.push({
      label:
        item.kind === "relay"
          ? t(lang, "打开站点", "Open site")
          : t(lang, "打开配额页", "Open usage page"),
      onClick: () => $metrix.openURL(url),
    });
  }
  if (canClipboard) {
    menu.push({
      label: t(lang, "复制摘要", "Copy summary"),
      onClick: () => copyProviderSummary(item, lang),
    });
  }
  if (item.kind === "relay" && item.relayId) {
    const relayId = item.relayId;
    if (menu.length) menu.push({ separator: true });
    menu.push({
      label: t(lang, "编辑中转站", "Edit relay"),
      onClick: () => openEditRelay(relayId),
    });
  }
  return menu.length ? menu : undefined;
}

function providerHeaderContent(item: ProviderUsage, lang: Lang): VNode {
  const subLabel = subLabelOf(item, lang);
  const trailing =
    item.status === "error"
      ? T(
          hasMetrics(item)
            ? `${t(lang, "未更新", "Not updated")} · ${errorLabel(item.error, lang) ?? ""}`
            : (errorLabel(item.error, lang) ?? t(lang, "获取失败", "Fetch failed")),
          {
            tw: "min-w-0 max-w-[148px] text-right text-[11px] text-warning truncate",
            tooltip: item.updatedAt
              ? t(
                  lang,
                  `显示 ${when(item.updatedAt, lang)} 的数据`,
                  `Showing data from ${when(item.updatedAt, lang)}`,
                )
              : errorLabel(item.error, lang),
          },
        )
      : item.status === "loading" && !hasMetrics(item)
        ? T(t(lang, "读取中…", "Reading…"), {
            tw: "shrink-0 text-right text-[11px] text-textMuted",
          })
        : null;

  return h(
    "Row",
    { tw: "items-center gap-2 min-w-0", fillWidth: true },
    providerIcon(item, 16),
    h(
      "Row",
      { tw: "flex-1 min-w-0 items-center gap-2" },
      T(item.name, { tw: "text-[13px] font-semibold truncate min-w-0" }),
      subLabel
        ? T(subLabel, { tw: "text-[11px] text-textMuted truncate shrink-0 max-w-[92px]" })
        : null,
    ),
    trailing,
  );
}

function detailTrigger(
  item: ProviderUsage,
  lang: Lang,
  key: string,
  label: string,
  content: VNode,
  tooltip?: string,
  withContextMenu = false,
) {
  const contextMenu = withContextMenu ? providerContextMenu(item, lang) : undefined;
  const row = h(
    "Row",
    { tw: "w-full items-center gap-2 min-w-0" },
    h("Box", { tw: "flex-1 min-w-0" }, content),
    Icon("chevronRight", 13, "textMuted"),
  );
  const props = {
    key,
    label,
    focusRingColor: "text",
    focusRingOffset: -2,
    ...(tooltip && !canSubmenu ? { tooltip } : {}),
    ...(contextMenu ? { contextMenu } : {}),
    tw: "w-full px-2 py-1.5 rounded-md cursor-pointer hover:bg-text/5 active:bg-text/15 focus-visible:bg-text/10",
  };
  return canSubmenu
    ? h(
        "MenuItem",
        {
          ...props,
          trigger: "hover",
          placement: "auto",
          submenuWidth: SUBMENU_WIDTH,
          showChevron: false,
          submenu: detailSubmenu(item, lang),
        },
        row,
      )
    : h("ButtonBase", { ...props, onClick: () => openDetail(item.id) }, row);
}

function providerHeader(item: ProviderUsage, lang: Lang): VNode {
  const tip = canSubmenu
    ? undefined
    : t(lang, "查看历史趋势与详情", "View history trends & details");
  return h(
    "Box",
    { key: item.id, tw: "px-2 min-w-0", fillWidth: true },
    detailTrigger(
      item,
      lang,
      `open-detail:${item.id}`,
      item.name,
      providerHeaderContent(item, lang),
      tip,
      true,
    ),
  );
}

function providerBlock(item: ProviderUsage, lang: Lang): VNode {
  const windows = orderedWindows(item.windows);
  const limit = windows.every((window) => window.name) ? 3 : 2;
  const hidden = byUse(windows.slice(limit));
  const extras = item.extras ?? [];

  const overflowLabel = hidden.length
    ? isRemainingMode()
      ? t(
          lang,
          `另 ${hidden.length} 项 ≥ ${pct(remainingPct(hidden[0]!.used))} · 查看全部与趋势`,
          `${hidden.length} more ≥ ${pct(remainingPct(hidden[0]!.used))} · view all & trends`,
        )
      : t(
          lang,
          `另 ${hidden.length} 项 ≤ ${pct(hidden[0]!.used)} · 查看全部与趋势`,
          `${hidden.length} more ≤ ${pct(hidden[0]!.used)} · view all & trends`,
        )
    : "";

  const overflowNode = hidden.length
    ? h(
        "Box",
        { tw: "px-2 min-w-0", fillWidth: true },
        detailTrigger(
          item,
          lang,
          `more:${item.id}`,
          t(lang, `另 ${hidden.length} 项`, `${hidden.length} more`),
          T(overflowLabel, { tw: "text-[11px] text-textMuted truncate min-w-0" }),
        ),
      )
    : null;

  return h(
    "Column",
    {
      key: `provider-block:${item.id}`,
      tw: "pt-1.5 pb-2 min-w-0",
    },
    providerHeader(item, lang),
    ...windows.slice(0, limit).map((window) => quotaRow(item, window, lang)),
    overflowNode,
    ...extras.map((extra) => extraRow(item, extra, lang)),
  );
}

function connectGuideRow(item: ProviderUsage, lang: Lang): VNode {
  const builtinId = item.id as BuiltinProviderId;
  const message =
    item.status === "loading"
      ? t(lang, "读取中…", "Reading…")
      : item.status === "error"
        ? (errorLabel(item.error, lang) ?? t(lang, "获取失败", "Fetch failed"))
        : hint(builtinId, lang);
  return h(
    "Row",
    {
      key: item.id,
      tw: "items-center gap-3 px-4 py-1.5 min-w-0",
      tooltip: hintTooltip(builtinId, lang),
    },
    providerIcon(item, 14, true),
    T(item.name, { tw: "text-[12px] text-textMuted w-[64px] shrink-0" }),
    T(message, {
      tw: `flex-1 min-w-0 text-[11px] truncate ${item.status === "error" ? "text-warning" : "text-textMuted"}`,
    }),
  );
}

function skeletonBlock(): VNode {
  const bone = (width: number | "full") =>
    h("Box", {
      ...(width === "full" ? { tw: "flex-1" } : { width }),
      height: 5,
      background: "surfaceHover",
    });
  return h(
    "Column",
    { tw: "min-w-0" },
    ...items.flatMap((item) => [
      divider(0),
      h(
        "Column",
        { key: item.id, tw: "px-4 pt-1.5 pb-2 min-w-0" },
        h(
          "Row",
          { tw: "items-center h-[30px] gap-2" },
          providerIcon(item, 16),
          T(item.name, { tw: "text-[13px] font-semibold" }),
        ),
        ...[0, 1].map((row) =>
          h(
            "Row",
            { key: String(row), tw: "h-[26px] items-center gap-2" },
            bone(62),
            bone("full"),
            bone(36),
            bone(74),
          ),
        ),
      ),
    ]),
  );
}

// ---------------------------------------------------------------------------
// Custom Relay Form
// ---------------------------------------------------------------------------

function renderRelayForm(lang: Lang): VNode {
  const draft = formDraft!;
  const busy = formPhase === "submitting";
  const isEditing = Boolean(draft.editingId);
  const isNewApi = draft.type === "newapi";
  const isOpenRouter = draft.type === "openrouter";

  const previewBase =
    normalizeRelayUrl(draft.baseUrl, draft.type)?.baseUrl ??
    (isOpenRouter ? OPENROUTER_DEFAULT_BASE_URL : "{baseUrl}");
  const previewPath = normalizeRelayPath(draft.path, draft.type);
  const submit = () => {
    void submitRelayForm(lang);
  };

  const tokenLabel = isNewApi ? t(lang, "访问令牌 / API Key", "Access token / API key") : "API Key";
  const tokenPlaceholder = draft.hasSavedToken
    ? t(lang, "留空保持已保存的密钥", "Leave blank to keep saved key")
    : isNewApi
      ? t(lang, "系统令牌或 sk-...", "System token or sk-...")
      : isOpenRouter
        ? "sk-or-v1-..."
        : "sk-...";

  const field = (
    fieldName: "baseUrl" | "token" | "userId" | "name" | "path",
    key: string,
    label: string,
    placeholder: string,
  ) =>
    h(
      "Column",
      { key: `field-${key}`, tw: "gap-1 min-w-0" },
      T(label, { tw: "text-[11px] font-medium text-textMuted" }),
      h("TextInputBase", {
        key,
        label,
        value: draft[fieldName],
        placeholder,
        placeholderColor: "textMuted",
        password: fieldName === "token",
        disabled: busy,
        autoFocus: !isEditing && fieldName === (isOpenRouter ? "token" : "baseUrl"),
        focusRingColor: "text",
        tw: `w-full h-[30px] px-2.5 text-[12px] text-text rounded-md border border-border bg-background ${busy ? "" : "hover:border-textMuted focus:border-text"}`,
        onChange: (value: string) => updateRelayDraft({ [fieldName]: value }),
        onSubmit: submit,
      }),
    );

  const typeLabel = t(lang, "类型", "Type");
  return panel(
    PANEL_WIDTH,
    isNewApi ? 530 : 470,
    LOOK,
    [
      topbar(
        isEditing ? t(lang, "编辑中转站", "Edit relay") : t(lang, "添加中转站", "Add relay"),
        { text: relayHint(draft.type, lang) },
        [],
        [
          iconButton("back", closeRelayForm, {
            key: "relay-back",
            tooltip: t(lang, "返回", "Back"),
            disabled: busy,
          }),
        ],
      ),
      divider(0),
      h(
        "Scroll",
        { tw: "grow min-h-0 w-full" },
        h(
          "Column",
          { tw: "px-4 py-2.5 gap-2.5 min-w-0" },
          h(
            "Column",
            { tw: "gap-1 min-w-0" },
            T(typeLabel, { tw: "text-[11px] font-medium text-textMuted" }),
            segments({
              key: "relay-type",
              label: typeLabel,
              width: 84,
              items: RELAY_TYPES.map((type) => ({
                label:
                  lang === "zh" && type === "generic"
                    ? RELAY_META[type].zhLabel
                    : RELAY_META[type].label,
                value: type,
              })),
              value: draft.type,
              disabled: busy,
              onChange: setRelayDraftType,
            }),
          ),
          field(
            "baseUrl",
            "relay-base-url",
            t(lang, "中转站地址", "Base URL"),
            isOpenRouter ? OPENROUTER_DEFAULT_BASE_URL : "https://api.example.com",
          ),
          field("token", "relay-token", tokenLabel, tokenPlaceholder),
          isNewApi
            ? field(
                "userId",
                "relay-user-id",
                t(lang, "用户 ID（选填）", "User ID (optional)"),
                t(lang, "系统令牌填写 New-Api-User ID", "New-Api-User ID for system tokens"),
              )
            : null,
          field(
            "name",
            "relay-name",
            t(lang, "名称（选填）", "Name (optional)"),
            t(lang, "留空自动识别站点名或域名", "Leave blank to auto-detect"),
          ),
          field(
            "path",
            "relay-path",
            t(lang, "查询路径", "Endpoint path"),
            RELAY_META[draft.type].defaultPath,
          ),
          T(`GET ${previewBase}${previewPath}`, {
            tw: "text-[11px] font-mono text-textMuted truncate",
          }),
        ),
      ),
      formError
        ? h(
            "Row",
            { tw: "shrink-0 items-center gap-2 px-4 pb-2" },
            Icon("alert", 14, "danger"),
            T(formError, { tw: "flex-1 min-w-0 text-[12px] text-danger leading-snug", wrap: true }),
          )
        : null,
      divider(0),
      h(
        "Row",
        { tw: "items-center gap-2 px-4 py-3 shrink-0" },
        draft.editingId
          ? draft.confirmDelete
            ? actionButton(
                "relay-confirm-delete",
                t(lang, "确认删除", "Confirm delete"),
                () => void deleteRelay(draft.editingId!),
                busy,
                "danger",
              )
            : iconButton("trash", () => updateRelayDraft({ confirmDelete: true }), {
                key: "relay-delete",
                tooltip: t(lang, "删除", "Delete"),
                disabled: busy,
                size: 30,
              })
          : null,
        h("Spacer"),
        actionButton("relay-cancel", t(lang, "取消", "Cancel"), closeRelayForm, busy, "secondary"),
        actionButton(
          "relay-save",
          busy ? t(lang, "保存中…", "Saving…") : t(lang, "保存", "Save"),
          submit,
          busy,
        ),
      ),
    ],
    { shortcuts: { Escape: closeRelayForm } },
  );
}

// ---------------------------------------------------------------------------
// Main Panel View
// ---------------------------------------------------------------------------

function quotaHeader(lang: Lang): VNode {
  return h(
    "Row",
    { tw: "px-4 h-[44px] items-center gap-2 shrink-0 border-t border-border" },
    T(t(lang, "服务额度", "Service quotas"), { tw: "flex-1 text-[13px] font-semibold" }),
    segments({
      key: "toggle-display-mode",
      label: t(lang, "额度显示方式", "Quota display"),
      width: 50,
      value: displayMode,
      items: [
        { label: t(lang, "已用", "Used"), value: "used" },
        { label: t(lang, "剩余", "Left"), value: "remaining" },
      ],
      onChange: setDisplayMode,
    }),
  );
}

export function renderPanel(lang: Lang): VNode {
  const currentPage = page;
  if ((currentPage.kind === "relayForm" || formPhase !== "closed") && formDraft) {
    return renderRelayForm(lang);
  }
  if (!canSubmenu && currentPage.kind === "detail") {
    const target = items.find((item) => item.id === currentPage.providerId);
    if (target) {
      return renderDetailFallback(
        target,
        selectedWindows[target.id] ?? currentPage.windowKey,
        lang,
      );
    }
  }

  const shown = connected();
  const unconnectedBuiltins = items.filter((item) => item.kind === "builtin" && !hasMetrics(item));
  const initialLoading =
    !shown.length && items.length > 0 && items.every((item) => item.status === "loading");

  const blocks = shown.flatMap((item) => [divider(0), providerBlock(item, lang)]);
  const hasTicks = shown.some((item) => item.windows.some((window) => paceTick(window) !== null));

  // Omit explicit preferredHeight so Metrix.Bar's native FitContent sizes the
  // flyout precisely across macOS, Windows, and Linux fonts (scrolling past 640 DIP).
  return panel(
    PANEL_WIDTH,
    null,
    LOOK,
    [
      topbar(
        t(lang, "AI 用量", "AI Usage"),
        null,
        [
          canAddRelays
            ? iconButton("plus", openAddRelay, {
                key: "add-relay",
                label: t(lang, "添加中转站", "Add relay"),
                tooltip: t(
                  lang,
                  `添加中转站 (${shortcutHint("N")})`,
                  `Add relay (${shortcutHint("N")})`,
                ),
              })
            : null,
          iconButton("refresh", () => void refresh(), {
            key: "refresh-all",
            label: t(lang, "刷新", "Refresh"),
            tooltip: updatedAt
              ? t(
                  lang,
                  `刷新 (${shortcutHint("R")}) · 上次 ${when(updatedAt, lang)}`,
                  `Refresh (${shortcutHint("R")}) · last ${when(updatedAt, lang)}`,
                )
              : t(lang, `刷新 (${shortcutHint("R")})`, `Refresh (${shortcutHint("R")})`),
            spin: loading,
          }),
        ],
        [],
        null,
        Icon("speed", 16, "text"),
      ),
      divider(0),
      initialLoading || shown.length ? quotaSummary(lang, initialLoading) : null,
      initialLoading || shown.length ? quotaHeader(lang) : null,
      h(
        "Scroll",
        { tw: "grow min-h-0 w-full" },
        initialLoading
          ? skeletonBlock()
          : shown.length
            ? h(
                "Column",
                { tw: "min-w-0" },
                ...blocks,
                hasTicks
                  ? h(
                      "Column",
                      { tw: "border-t border-border px-4 py-2" },
                      T(
                        isRemainingMode()
                          ? t(
                              lang,
                              "竖线表示本周期剩余时间比例",
                              "Ticks show the share of time left in each cycle.",
                            )
                          : t(
                              lang,
                              "竖线表示本周期已过去的时间比例",
                              "Ticks show the share of time elapsed in each cycle.",
                            ),
                        { tw: "text-[11px] text-textMuted" },
                      ),
                    )
                  : null,
              )
            : h(
                "Column",
                { tw: "pt-1 pb-2 min-w-0" },
                T(t(lang, "连接方法", "How to connect"), {
                  tw: "px-4 pt-1 pb-1.5 text-[11px] font-medium text-textMuted",
                }),
                ...unconnectedBuiltins.map((item) => connectGuideRow(item, lang)),
                canAddRelays
                  ? h(
                      "Column",
                      { tw: "pt-2.5 min-w-0" },
                      divider(),
                      h(
                        "Box",
                        { tw: "px-2 pt-2.5 min-w-0", fillWidth: true },
                        h(
                          "ButtonBase",
                          {
                            key: "empty-add-relay",
                            focusRingColor: "text",
                            focusRingOffset: -2,
                            label: t(lang, "添加自定义中转站", "Add custom relay"),
                            fontWeight: 400,
                            fillWidth: true,
                            tw: "flex-row items-center gap-2.5 px-2 py-2 rounded-md cursor-pointer hover:bg-surfaceHover active:bg-surfacePressed focus-visible:bg-surfacePressed",
                            onClick: openAddRelay,
                          },
                          Icon("plus", 14, "text"),
                          T(t(lang, "添加自定义中转站", "Add custom relay"), {
                            tw: "text-[12px] font-medium text-text",
                          }),
                          T("sub2api · New API · OpenRouter", {
                            tw: "flex-1 min-w-0 text-right text-[11px] text-textMuted truncate",
                          }),
                          Icon("chevronRight", 13, "textMuted"),
                        ),
                      ),
                    )
                  : null,
              ),
      ),
    ],
    {
      shortcuts: {
        "CmdOrCtrl+R": () => void refresh(),
        ...(canAddRelays ? { "CmdOrCtrl+N": openAddRelay } : {}),
      },
    },
  );
}

// ---------------------------------------------------------------------------
// Tray View & Rich macOS Menu Bar Item (tray.content)
// ---------------------------------------------------------------------------

// Surface fetch errors in tray/widget for relays, previously connected
// providers, or when nothing at all is connected. Unconnected built-in CLIs
// stay quiet.
function isActionableError(item: ProviderUsage, anyConnected: boolean): boolean {
  if (item.status !== "error") return false;
  if (item.kind === "relay" || hasMetrics(item)) return true;
  return !anyConnected;
}

function charUnits(ch: string): number {
  const code = ch.charCodeAt(0);
  if (code > 0x7f) return 1.05;
  if (ch === " " || ch === "." || ch === ":" || ch === "," || ch === "·") return 0.36;
  if (ch >= "0" && ch <= "9") return 0.64;
  if (ch >= "A" && ch <= "Z") return 0.68;
  return 0.56;
}

function truncateUnits(raw: string, maxUnits: number): string {
  let units = 0;
  let out = "";
  for (const ch of raw.trim()) {
    const w = charUnits(ch);
    if (units + w > maxUnits) return `${out.trimEnd()}…`;
    units += w;
    out += ch;
  }
  return out;
}

function measureTrayText(text: string, fontSize: number): number {
  let units = 0;
  for (const ch of text) units += charUnits(ch);
  return Math.ceil(units * fontSize) + 4;
}

function trayShortName(name: string): string {
  return truncateUnits(name, 5.2);
}

function trayProviderSvg(item: ProviderUsage): string {
  if (item.kind === "builtin") {
    const brand = BUILTIN_BRANDS[item.id as BuiltinProviderId];
    if (brand) return brandSvg(brand, "currentColor");
  }
  return RELAY_MARK;
}

// Pick up to two windows for a provider's tray cell: primary quota windows
// sorted by span ascending (e.g. 5h on top, 7d on bottom), falling back to
// urgency order for model-scoped providers like Gemini.
function trayWindowsOf(item: ProviderUsage): [Window, Window?] | null {
  if (!item.windows.length) return null;
  const primaries = item.windows
    .filter((w) => !w.name && w.span)
    .toSorted((a, b) => (a.span ?? 0) - (b.span ?? 0));
  if (primaries.length >= 2) return [primaries[0]!, primaries[1]!];
  if (primaries.length === 1) {
    const rest = byUse(item.windows.filter((w) => w !== primaries[0]));
    return rest.length ? [primaries[0]!, rest[0]!] : [primaries[0]!];
  }
  const ranked = byUse(item.windows);
  return ranked.length >= 2 ? [ranked[0]!, ranked[1]!] : [ranked[0]!];
}

function compactTrayBalance(raw: string): string {
  const m = raw.trim().match(/^([^0-9-]*)(-?\d+(?:,\d+)*(?:\.\d+)?)$/);
  if (!m) return truncateUnits(raw, 5);
  const prefix = m[1] ?? "";
  const val = Number(m[2]!.replaceAll(",", ""));
  if (!Number.isFinite(val)) return truncateUnits(raw, 5);
  const abs = Math.abs(val);
  if (abs >= 1_000_000) return `${prefix}${(val / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (abs >= 1_000)
    return `${prefix}${(val / 1_000).toFixed(abs >= 10_000 ? 0 : 1).replace(/\.0$/, "")}k`;
  if (abs >= 100) return `${prefix}${Math.round(val)}`;
  return `${prefix}${val.toFixed(1).replace(/\.0$/, "")}`;
}

function buildTrayContent(shown: ProviderUsage[], plainTitle: string): VNode {
  const padX = 2;

  const packSingle = (svg: string, label: string): VNode => {
    const icon = canTrayContentIcon
      ? h("Icon", { svg, width: 14, height: 14, fontSize: 14 })
      : null;
    const textW = measureTrayText(label, 12);
    const width = Math.max(16, Math.min(240, Math.round(padX * 2 + (icon ? 14 + 3 : 0) + textW)));
    return h(
      "Row",
      { width, height: 22, gap: 3, paddingX: padX, alignItems: "center" },
      icon,
      h("Text", { text: label, fontSize: 12, fontWeight: 600 }),
    );
  };

  // Compact mode or empty / loading state: single gauge icon + main number.
  const activeProviders = shown.filter((item) => hasMetrics(item) && !stale(item));
  const trayItems = activeProviders.length ? activeProviders : shown.filter(hasMetrics);
  if (trayStyle === "compact" || !trayItems.length) {
    return packSingle(MARK, truncateUnits(plainTitle, 8));
  }

  // Rich mode: each connected provider is rendered left-to-right as
  // [brand icon] + stacked 5h (top) / 7d (bottom) numbers (or centered single value).
  const itemGap = 9;
  const innerGap = 2;
  const iconSize = 14;
  const maxWidth = 240;
  const maxBytes = 3800;

  const cells: VNode[] = [];
  let totalW = padX * 2;
  let usedBytes = 0;

  for (const item of trayItems) {
    const wins = trayWindowsOf(item);
    const extra = !wins ? summaryExtra(item) : undefined;
    if (!wins && !extra) continue;

    const svg = canTrayContentIcon ? trayProviderSvg(item) : "";
    let reading: VNode;
    let readingW: number;
    let readingBytes: number;

    if (wins) {
      const topStr = pct(shownPct(wins[0].used));
      if (wins[1]) {
        const botStr = pct(shownPct(wins[1].used));
        const prefix = canTrayContentIcon ? "" : `${truncateUnits(item.name, 2.4)} `;
        const line1 = `${prefix}${topStr}`;
        const line2 = `${prefix}${botStr}`;
        // Lock percentage column width to fit 0%..100% with right-aligned %
        // signs so menu bar width never jitters across refreshes or mode flips.
        readingW = canTrayContentIcon
          ? 25
          : Math.max(measureTrayText(line1, 9.5), measureTrayText(line2, 9.5)) - 2;
        readingBytes = line1.length + line2.length;
        reading = h(
          "Column",
          {
            width: readingW,
            height: 22,
            justify: "space-between",
            alignItems: canTrayContentIcon ? "end" : "start",
            paddingY: 1,
          },
          h("Text", { text: line1, fontSize: 9.5, fontWeight: 600 }),
          h("Text", { text: line2, fontSize: 9.5, fontWeight: 500 }),
        );
      } else {
        const label = canTrayContentIcon ? topStr : `${truncateUnits(item.name, 3)} ${topStr}`;
        readingW = canTrayContentIcon ? 30 : measureTrayText(label, 11.5) - 2;
        readingBytes = label.length;
        reading = h(
          "Row",
          { width: readingW, height: 22, alignItems: "center", justify: "start" },
          h("Text", { text: label, fontSize: 11.5, fontWeight: 600 }),
        );
      }
    } else {
      const rawVal = compactTrayBalance(extraValue(extra!));
      const label = canTrayContentIcon ? rawVal : `${truncateUnits(item.name, 3)} ${rawVal}`;
      readingW = measureTrayText(label, 11) - 2;
      readingBytes = label.length;
      reading = h("Text", { text: label, fontSize: 11, fontWeight: 600 });
    }

    const cellW = (canTrayContentIcon ? iconSize + innerGap : 0) + readingW;
    const cellBytes = svg.length + readingBytes;
    const addedW = (cells.length ? itemGap : 0) + cellW;
    if (cells.length > 0 && (totalW + addedW > maxWidth || usedBytes + cellBytes > maxBytes)) {
      break;
    }

    const cell = h(
      "Row",
      { width: cellW, height: 22, gap: innerGap, alignItems: "center" },
      canTrayContentIcon
        ? h("Icon", { svg, width: iconSize, height: iconSize, fontSize: iconSize })
        : null,
      reading,
    );
    cells.push(cell);
    totalW += addedW;
    usedBytes += cellBytes;
  }

  if (!cells.length) {
    return packSingle(MARK, truncateUnits(plainTitle, 8));
  }

  return h(
    "Row",
    {
      width: Math.max(16, Math.min(maxWidth, Math.round(totalW))),
      height: 22,
      gap: itemGap,
      paddingX: padX,
      alignItems: "center",
    },
    ...cells,
  );
}

export function trayView(lang: Lang) {
  const fresh = currentItems();
  const shown = connected();
  const anyConnected = shown.some(hasMetrics);
  const pairs = urgentPairs(fresh);
  const top = pairs[0];
  const balanceItem = fresh.find((item) => Boolean(summaryExtra(item)));
  const balanceFallback =
    balanceItem && summaryExtra(balanceItem)
      ? { item: balanceItem, extra: summaryExtra(balanceItem)! }
      : undefined;
  const failed = items.filter(
    (item) =>
      isActionableError(item, anyConnected) ||
      (hasMetrics(item) && freshness(item.updatedAt ?? 0, REFRESH_MS, lang).stale),
  );

  const distinctProviders = new Set(fresh.filter(hasMetrics).map((i) => i.id)).size;
  const plainTitle =
    loading && !updatedAt
      ? "…"
      : top
        ? trayStyle === "rich" && distinctProviders > 1
          ? `${trayShortName(top.item.name)} ${pct(shownPct(top.window.used))}`
          : pct(shownPct(top.window.used))
        : balanceFallback
          ? extraValue(balanceFallback.extra)
          : "—";

  const tooltipSource = shown.length ? shown : items;

  return {
    title: plainTitle,
    ...(canTrayContent ? { content: buildTrayContent(shown, plainTitle) } : {}),
    error: failed.length
      ? t(lang, `${failed.length} 家配额未更新`, `${failed.length} providers could not update`)
      : "",
    tooltip: tooltipSource
      .map((item) => {
        const extra = summaryExtra(item);
        const summary = item.windows.length
          ? `${pct(shownPct(peakOf(item)))} ${modeWord(lang)}`
          : extra
            ? `${extraLabel(extra, lang)} ${extraValue(extra)}`
            : "—";
        const suffix = item.status === "error" ? t(lang, "（获取失败）", " (fetch failed)") : "";
        return `${item.name}: ${summary}${suffix}`;
      })
      .join("\n"),
    menu: [
      ...(canAddRelays
        ? [{ label: t(lang, "添加中转站", "Add relay"), onClick: openAddRelay }]
        : []),
      {
        label: t(lang, "显示余额（剩余）", "Show remaining balance"),
        checked: isRemainingMode(),
        onClick: toggleDisplayMode,
      },
      ...(shown.some((item) => Boolean(urlOf(item)))
        ? [
            { separator: true },
            ...shown
              .filter((item) => Boolean(urlOf(item)))
              .map((item) => ({
                label: item.name,
                onClick: () => $metrix.openURL(urlOf(item)!),
              })),
          ]
        : []),
    ],
  };
}

// ---------------------------------------------------------------------------
// Notch View
// ---------------------------------------------------------------------------

export function notchView(lang: Lang) {
  const fresh = currentItems();
  const pairs = urgentPairs(fresh);
  const first = pairs[0];
  const balanceItem = !first ? fresh.find((item) => summaryExtra(item)) : undefined;
  const tone: Tone = first ? level(first.window.used) : "accent";
  const textTone = tone === "accent" ? "text" : toneToken(tone);

  let expanded: VNode | undefined;
  const notchDemand = $metrix.outputs?.()?.notch;
  if (notchDemand === "expanded" || notchDemand === undefined) {
    const shownPairs = pairs.slice(0, first && isTrendable(first.window) ? 3 : 4);
    const balanceItems = fresh
      .filter((item) => !item.windows.length && summaryExtra(item))
      .slice(0, Math.max(0, 3 - shownPairs.length));

    if (!shownPairs.length && !balanceItems.length) {
      const anyError = items.find((item) => item.status === "error");
      expanded = h(
        "Column",
        { padding: [14, 12], fillWidth: true, center: true },
        T(
          loading
            ? t(lang, "正在读取用量…", "Reading usage…")
            : anyError
              ? (errorLabel(anyError.error, lang) ?? t(lang, "配额未更新", "Usage not updated"))
              : t(lang, "尚未连接任何服务", "No services connected"),
          {
            fontSize: 12,
            textColor: anyError ? "warning" : "textMuted",
            textAlign: "center",
          },
        ),
      );
    } else {
      expanded = h(
        "Column",
        { gap: 10, padding: [10, 12], fillWidth: true },
        ...shownPairs.map(({ item, window }) => {
          const fc = forecastWindow(item.id, window);
          const urgent = isUrgentPace(item, window);
          const meta = fc?.full
            ? t(lang, "已满", "Full")
            : fc?.runsOutAt && urgent
              ? t(
                  lang,
                  `预计 ${compactTime(fc.runsOutAt)} 用完`,
                  `Out ${compactTime(fc.runsOutAt)}`,
                )
              : window.resetsAt
                ? compactTime(window.resetsAt)
                : "";
          const wTone = level(window.used);
          const barVal = shownPct(window.used);
          return h(
            "Column",
            { gap: 4, fillWidth: true },
            h(
              "Row",
              { gap: 6, alignItems: "center", fillWidth: true },
              T(`${item.name} · ${windowLabel(window, lang)}`, {
                fontSize: 12,
                fontWeight: 500,
                singleLine: true,
                grow: 1,
                minWidth: 0,
              }),
              meta
                ? T(meta, {
                    fontSize: 11,
                    fontFeatures: "tnum",
                    textColor: fc?.full
                      ? "danger"
                      : fc?.runsOutAt && urgent
                        ? "warning"
                        : "textMuted",
                    shrink: 0,
                  })
                : null,
              T(pct(barVal), {
                width: 38,
                fontSize: 12,
                fontWeight: 650,
                fontFeatures: "tnum",
                textAlign: "end",
                textColor: wTone === "accent" ? "text" : toneToken(wTone),
                shrink: 0,
              }),
            ),
            usageBar(barVal, wTone, paceTick(window)),
          );
        }),
        ...balanceItems.map((item) => {
          const extra = summaryExtra(item)!;
          return h(
            "Row",
            { gap: 6, alignItems: "center", fillWidth: true },
            T(item.name, { fontSize: 12, fontWeight: 500, grow: 1, minWidth: 0, singleLine: true }),
            T(`${extraLabel(extra, lang)} ${extraValue(extra)}`, {
              fontSize: 12,
              fontWeight: 600,
              fontFeatures: "tnum",
              shrink: 0,
            }),
          );
        }),
        first && isTrendable(first.window)
          ? cycleTrendChart(first.item, first.window, lang, 78, false)
          : null,
      );
    }
  }

  const trailingText = first
    ? pct(shownPct(first.window.used))
    : balanceItem
      ? compactTrayBalance(extraValue(summaryExtra(balanceItem)!))
      : null;

  return {
    compact: {
      leading: h("Icon", { svg: iconSvg("speed"), width: 15, height: 15, textColor: textTone }),
      trailing: trailingText
        ? T(trailingText, {
            fontSize: 12,
            fontWeight: 650,
            fontFeatures: "tnum",
            textColor: textTone,
          })
        : null,
    },
    minimal: h("Icon", { svg: iconSvg("speed"), width: 14, height: 14, textColor: textTone }),
    expanded,
    activity: activeNotchActivity(),
  };
}

// ---------------------------------------------------------------------------
// Widget View (macOS WidgetKit, Windows Adaptive Cards, Linux KDE Plasma 6)
// ---------------------------------------------------------------------------

function widgetColor(item: ProviderUsage, used: number): WidgetColor {
  return stale(item) ? "secondary" : wColor(level(used));
}

function widgetForecastLine({ item, window }: WindowPair, lang: Lang): VNode | null {
  if (stale(item)) {
    return wText(
      item.updatedAt
        ? t(lang, `未更新 · ${clock(item.updatedAt)}`, `Not updated · ${clock(item.updatedAt)}`)
        : t(lang, "未更新", "Not updated"),
      { fontSize: 11, color: "warning" },
    );
  }
  const fc = forecastWindow(item.id, window);
  if (window.used >= 100) {
    return wText(
      window.resetsAt
        ? t(
            lang,
            `已满 · ${compactTime(window.resetsAt)} 重置`,
            `Full · ${compactTime(window.resetsAt)}`,
          )
        : t(lang, "已达本周期上限", "Limit reached"),
      { fontSize: 11, fontWeight: 500, color: "error" },
    );
  }
  if (fc?.runsOutAt && isUrgentPace(item, window)) {
    return wText(
      t(lang, `预计 ${when(fc.runsOutAt, lang)} 用完`, `Runs out ${when(fc.runsOutAt, lang)}`),
      { fontSize: 11, fontWeight: 500, color: "warning" },
    );
  }
  if (window.resetsAt) {
    return wText(resetText(window, lang), { fontSize: 11, color: "secondary" });
  }
  if (ahead(window)) {
    return wText(t(lang, "用得快于时间进度", "Ahead of pace"), {
      fontSize: 11,
      fontWeight: 500,
      color: "warning",
    });
  }
  return null;
}

// Widget charts space points evenly and ignore x, so we sample the whole cycle
// onto a shared 33-point grid falling from 100% to 0%: even pace across the
// cycle, remaining quota up to now, and projected remaining onward.
function widgetTrend({ item, window }: WindowPair, lang: Lang, height?: number): VNode | null {
  if (!isTrendable(window)) return null;
  const now = Date.now();
  const resetsAt = window.resetsAt!;
  const span = window.span!;
  const start = resetsAt - span;
  const fc = forecastWindow(item.id, window, now);
  const steps = 33;
  const tr = windowTrend(item.id, window);
  const known = [
    { ts: start, used: 0 },
    ...(tr?.samples ?? []).filter((s) => s.ts > start && s.ts < now),
    { ts: now, used: window.used },
  ];
  const at = (ts: number): number => {
    const idx = known.findIndex((s) => s.ts >= ts);
    if (idx <= 0) return known[Math.max(0, idx)]!.used;
    const a = known[idx - 1]!;
    const b = known[idx]!;
    return a.used + ((b.used - a.used) * (ts - a.ts)) / (b.ts - a.ts || 1);
  };
  const times = Array.from({ length: steps }, (_, i) => start + (span * i) / (steps - 1));
  const elapsedIdx = Math.max(
    1,
    Math.min(steps - 1, Math.round(((now - start) / span) * (steps - 1))),
  );
  const leftLine = times
    .slice(0, elapsedIdx + 1)
    .map((ts, i) => remainingPct(i === elapsedIdx ? window.used : at(ts)));

  const series: { name: string; color: WidgetColor; points: number[] }[] = [
    {
      name: t(lang, "均匀节奏", "Even pace"),
      color: "secondary",
      points: times.map((ts) => remainingPct(((ts - start) / span) * 100)),
    },
  ];
  if (fc && !fc.full && fc.rate > 0) {
    const projected: number[] = [];
    for (const ts of times.slice(elapsedIdx + 1)) {
      const next = Math.max(0, remainingPct(window.used) - fc.rate * (ts - now));
      projected.push(next);
      if (next <= 0) break;
    }
    series.push({
      name: t(lang, "速度预测", "Forecast"),
      color: fc.runsOutAt ? "warning" : "success",
      points: [...leftLine, ...projected],
    });
  }
  series.push({
    name: t(lang, "剩余", "Left"),
    color: widgetColor(item, window.used),
    points: leftLine,
  });

  return h("Chart", {
    type: "line",
    ...(height ? { height } : {}),
    yDomain: [0, 100],
    strokeWidth: 1.5,
    series: series.map((s) => ({
      name: s.name,
      color: s.color,
      points: s.points.map((y, x) => ({ x, y })),
    })),
  });
}

function widgetProvider(item: ProviderUsage, limit = 14): VNode {
  return h(
    "Row",
    { gap: 4, alignItems: "center" },
    wIcon(trayProviderSvg(item), 13, providerColor(item)),
    wText(truncateUnits(item.name, limit), { fontSize: 12, fontWeight: 600 }),
  );
}

function widgetQuota({ item, window }: WindowPair, lang: Lang, large = false): VNode {
  const value = shownPct(window.used);
  const color = widgetColor(item, window.used);
  return h(
    "Column",
    { gap: 4 },
    h(
      "Row",
      { gap: 4, alignItems: "center" },
      widgetProvider(item, 6),
      h("Spacer"),
      wText(truncateUnits(shortWindowLabel(window, lang), 5), { fontSize: 10, color: "secondary" }),
    ),
    h(
      "Row",
      { alignItems: "center", gap: 4 },
      wText(pct(value), { fontSize: large ? 24 : 16, fontWeight: 650, color }),
      isWindows() ? wText(modeWord(lang), { fontSize: 10, color: "secondary" }) : null,
      h("Spacer"),
      window.resetsAt && !large
        ? wText(compactTime(window.resetsAt).split(" ")[0]!, { fontSize: 10, color: "secondary" })
        : null,
    ),
    h("Progress", { value: value / 100, color }),
  );
}

function widgetServiceRow(item: ProviderUsage, lang: Lang): VNode {
  const windows = trayWindowsOf(item)!;
  return h(
    "Row",
    { gap: 6, alignItems: "center" },
    widgetProvider(item, 7),
    h("Spacer"),
    ...windows.map((window) =>
      window
        ? h(
            "Column",
            { gap: 3, width: 86 },
            h(
              "Row",
              { gap: 3, alignItems: "center" },
              wText(truncateUnits(shortWindowLabel(window, lang), 6), {
                fontSize: 10,
                color: "secondary",
              }),
              h("Spacer"),
              wText(pct(shownPct(window.used)), {
                fontSize: 12,
                fontWeight: 600,
                color: widgetColor(item, window.used),
              }),
            ),
            h("Progress", {
              value: shownPct(window.used) / 100,
              color: widgetColor(item, window.used),
            }),
          )
        : null,
    ),
  );
}

function widgetBalanceCell(item: ProviderUsage, lang: Lang): VNode {
  const extra = summaryExtra(item)!;
  return h(
    "Column",
    { gap: 2 },
    widgetProvider(item),
    wText(extraValue(extra), {
      fontSize: 20,
      fontWeight: 700,
      color: stale(item) ? "secondary" : "primary",
    }),
    wText(extraLabel(extra, lang), { fontSize: 10, color: "secondary" }),
  );
}

function widget(lang: Lang, family: Family): VNode {
  const win = isWindows();
  if (win && family !== "large") family = family === "small" ? "medium" : "small";
  const shownWithWindows = connected().filter((item) => item.windows.length > 0);
  const shownBalances = connected().filter(
    (item) => item.windows.length === 0 && Boolean(summaryExtra(item)),
  );
  const anyConnected = shownWithWindows.length > 0 || shownBalances.length > 0;
  const failed = items.some(
    (item) => isActionableError(item, anyConnected) || (hasMetrics(item) && stale(item)),
  );

  // Windows Adaptive Cards reserve 32 DIP on the top-right for the host "..."
  // menu and expect a >=24 DIP header row with no trailing content.
  // On macOS/Linux, all three families share one consistent mode label on the right.
  const headerTrailing = win
    ? null
    : failed && family !== "small"
      ? wText(t(lang, "部分未更新", "Some not updated"), { fontSize: 11, color: "warning" })
      : anyConnected
        ? wText(modeWord(lang), { fontSize: 10, color: "secondary" })
        : null;

  const windowsStaleNote =
    win && failed && family !== "small"
      ? wText(t(lang, "部分未更新", "Some not updated"), { fontSize: 10, color: "warning" })
      : null;

  const header = wHeader(
    MARK,
    t(lang, "AI 用量", "AI Usage"),
    headerTrailing,
    "#808080",
    win ? 24 : undefined,
  );

  if (!shownWithWindows.length && !shownBalances.length) {
    return items.some((item) => item.status === "loading")
      ? wNote(header, t(lang, "正在读取用量…", "Reading usage…"))
      : wNote(
          header,
          t(lang, "尚未连接任何服务", "No services connected"),
          t(lang, "打开看板查看连接方法", "Open the dashboard to connect"),
        );
  }

  // Balance-only fallback (e.g. user only configured wallet-balance relays)
  if (!shownWithWindows.length) {
    if (family === "small") {
      const primary = shownBalances[0]!;
      const primaryExtra = summaryExtra(primary)!;
      const secondaryRelay = shownBalances[1];
      const secondaryExtra = secondaryRelay
        ? summaryExtra(secondaryRelay)
        : primary.extras?.find((extra) => extra.id !== primaryExtra.id);
      const secondaryRow =
        secondaryRelay && secondaryExtra
          ? h(
              "Row",
              { gap: 6, alignItems: "center" },
              wText(secondaryRelay.name, { fontSize: 11, color: "secondary" }),
              h("Spacer"),
              wText(extraValue(secondaryExtra), { fontSize: 12, fontWeight: 600 }),
            )
          : secondaryExtra
            ? h(
                "Row",
                { gap: 6, alignItems: "center" },
                wText(extraLabel(secondaryExtra, lang), { fontSize: 11, color: "secondary" }),
                h("Spacer"),
                wText(extraValue(secondaryExtra), { fontSize: 12, fontWeight: 600 }),
              )
            : null;

      return h(
        "Column",
        { gap: win ? 6 : 0 },
        header,
        win ? null : h("Spacer"),
        h(
          "Column",
          { gap: 2 },
          widgetProvider(primary),
          wText(extraValue(primaryExtra), {
            fontSize: win ? 22 : 26,
            fontWeight: 700,
            color: stale(primary) ? "secondary" : "primary",
          }),
          wText(extraLabel(primaryExtra, lang), { fontSize: 11, color: "secondary" }),
        ),
        win ? null : h("Spacer"),
        secondaryRow && !win ? h("Column", { gap: 6 }, h("Divider"), secondaryRow) : null,
      );
    }
    const maxItems = family === "medium" ? 3 : 6;
    const cols = Math.min(family === "medium" ? 3 : 2, shownBalances.length);
    return h(
      "Column",
      { gap: 10 },
      header,
      windowsStaleNote,
      h("Spacer"),
      h(
        "Grid",
        { columns: Math.max(1, cols), gap: 12, alignItems: "start" },
        ...shownBalances.slice(0, maxItems).map((item) => widgetBalanceCell(item, lang)),
      ),
      h("Spacer"),
    );
  }

  const pairs = [
    ...urgentPairs(shownWithWindows.filter((item) => !stale(item))),
    ...urgentPairs(shownWithWindows.filter(stale)),
  ];
  const first = pairs[0]!;
  const forecast = widgetForecastLine(first, lang);
  const trend = (height: number) => (stale(first.item) ? null : widgetTrend(first, lang, height));
  if (family === "small") {
    const second = pairs[1];
    const balance = shownBalances[0];
    const footer =
      second || balance
        ? h(
            "Row",
            { gap: 4, alignItems: "center" },
            wText(
              second
                ? `${second.item.id === first.item.id ? "" : second.item.name + " · "}${shortWindowLabel(second.window, lang)}`
                : balance!.name,
              { fontSize: 11, color: "secondary" },
            ),
            h("Spacer"),
            wText(
              second ? pct(shownPct(second.window.used)) : extraValue(summaryExtra(balance!)!),
              {
                fontSize: 12,
                fontWeight: 600,
                color: second ? widgetColor(second.item, second.window.used) : "primary",
              },
            ),
          )
        : trend(24);
    return h(
      "Column",
      { gap: 4 },
      header,
      h("Divider"),
      h("Spacer"),
      widgetQuota(first, lang, true),
      forecast,
      h("Spacer"),
      footer,
    );
  }
  if (family === "medium") {
    const top = pairs.slice(0, win ? 2 : 4);
    return h(
      "Column",
      { gap: 5 },
      header,
      windowsStaleNote,
      h("Divider"),
      h(
        "Grid",
        { columns: Math.min(top.length, 2), gap: 8, alignItems: "start" },
        ...top.map((pair) => widgetQuota(pair, lang)),
      ),
      top.length <= 2 ? (win ? forecast : (trend(32) ?? forecast)) : null,
      h("Spacer"),
    );
  }

  const providers = [
    first.item,
    ...shownWithWindows.filter((item) => item.id !== first.item.id),
  ].slice(0, 4);
  const balances = shownBalances.slice(0, 4 - providers.length);
  return h(
    "Column",
    { gap: 7 },
    header,
    windowsStaleNote,
    h("Divider"),
    h(
      "Row",
      { gap: 6, alignItems: "center" },
      widgetProvider(first.item, 9),
      wText(truncateUnits(shortWindowLabel(first.window, lang), 8), {
        fontSize: 11,
        color: "secondary",
      }),
      h("Spacer"),
      wText(
        win || failed
          ? `${pct(shownPct(first.window.used))} ${modeWord(lang)}`
          : pct(shownPct(first.window.used)),
        {
          fontSize: 18,
          fontWeight: 650,
          color: widgetColor(first.item, first.window.used),
        },
      ),
    ),
    forecast,
    trend(win ? 44 : 52),
    ...providers.flatMap((item) => [h("Divider"), widgetServiceRow(item, lang)]),
    ...balances.flatMap((item) => {
      const extra = summaryExtra(item)!;
      return [
        h("Divider"),
        h(
          "Row",
          { gap: 6, alignItems: "center" },
          widgetProvider(item),
          wText(extraLabel(extra, lang), { fontSize: 10, color: "secondary" }),
          h("Spacer"),
          wText(extraValue(extra), { fontSize: 12, fontWeight: 600 }),
        ),
      ];
    }),
    h("Spacer"),
  );
}

export function widgetView(lang: Lang): Record<Family, VNode> {
  return widgets((family) => widget(lang, family));
}
