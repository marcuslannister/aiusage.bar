import { brandSvg, type BrandId } from "./shared/brands.ts";
import {
  divider,
  freshness,
  h,
  Icon,
  iconButton,
  iconSvg,
  panel,
  section,
  t,
  T,
  toneToken,
  topbar,
  usageBar,
  when,
  type IconName,
  type Lang,
  type Look,
  type Status,
  type Tone,
  type VNode,
} from "./shared/kit.ts";
import {
  wBar,
  wColor,
  wHeader,
  wNote,
  wRing,
  wText,
  widgets,
  type Family,
} from "./shared/widget.ts";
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
import {
  activeNotchActivity,
  closeRelayForm,
  currentItems,
  deleteRelay,
  forecastWindow,
  formDraft,
  formError,
  formPhase,
  history,
  items,
  loading,
  maxUsed,
  openAddRelay,
  openEditRelay,
  refresh,
  setRelayDraftType,
  submitRelayForm,
  updatedAt,
  updateRelayDraft,
  windowKey,
} from "./state.ts";

const LOOK: Look = { dark: "ethereal", light: "catppuccin-latte" };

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

const VISIBLE_WINDOWS = 3;
const MARK = iconSvg("speed");
const BRAND = "#8b5cf6";

function hint(id: BuiltinProviderId, lang: Lang): string {
  switch (id) {
    case "claude":
      return t(
        lang,
        "运行 claude 登录，或在设置中配置凭据",
        "Sign in with claude or configure credentials in settings",
      );
    case "codex":
      return t(lang, "运行 codex login 后刷新", "Run codex login, then refresh");
    case "gemini":
      return t(lang, "运行 gemini 并登录后刷新", "Sign in with gemini, then refresh");
    case "grok":
      return t(lang, "运行 grok 并登录后刷新", "Sign in with grok, then refresh");
  }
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

function providerIcon(item: ProviderUsage, size: number, muted = false): VNode {
  if (item.kind === "builtin") {
    const brand = BUILTIN_BRANDS[item.id as BuiltinProviderId];
    return h("Icon", {
      svg: brandSvg(brand, "currentColor"),
      width: size,
      height: size,
      ...(muted ? { textColor: "textMuted" } : {}),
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

function level(used: number): Tone {
  return used >= 90 ? "danger" : used >= 75 ? "warning" : "accent";
}

const pct = (used: number) => `${Math.round(used)}%`;

// Percent of the window already elapsed, or null when its length is unknown.
function elapsed(window: Window): number | null {
  if (!window.span || !window.resetsAt) return null;
  return Math.max(0, Math.min(100, 100 - ((window.resetsAt - Date.now()) / window.span) * 100));
}

function ahead(window: Window): boolean {
  const passed = elapsed(window);
  return passed !== null && window.used > passed + 5;
}

function resetText(window: Window, lang: Lang): string {
  return window.resetsAt
    ? t(lang, `${when(window.resetsAt, lang)} 重置`, `Resets ${when(window.resetsAt, lang)}`)
    : "";
}

function byUse(windows: Window[]): Window[] {
  return windows.toSorted((a, b) => b.used - a.used);
}

function peakOf(item: ProviderUsage): number {
  return Math.max(0, ...item.windows.map((window) => window.used));
}

function hasMetrics(item: ProviderUsage): boolean {
  return item.windows.length > 0 || Boolean(item.extras?.length);
}

function summaryExtra(item: ProviderUsage): ExtraMetric | undefined {
  return item.extras?.find((extra) => extra.summary) ?? item.extras?.[0];
}

function connected(): ProviderUsage[] {
  const active = items.filter((item) => item.kind === "relay" || hasMetrics(item));
  const withWindows = active
    .filter((item) => item.windows.length > 0)
    .toSorted((a, b) => peakOf(b) - peakOf(a));
  const withoutWindows = active.filter((item) => item.windows.length === 0);
  return [...withWindows, ...withoutWindows];
}

function stale(item: ProviderUsage): boolean {
  return item.status !== "ok" || freshness(item.updatedAt ?? 0, 300_000, "en").stale;
}

function urlOf(item: ProviderUsage): string | undefined {
  if (item.url) return item.url;
  if (item.kind === "builtin") return USAGE_URLS[item.id as BuiltinProviderId];
  return undefined;
}

function extraLabel(extra: ExtraMetric, lang: Lang): string {
  return lang === "zh" ? extra.labelZh : extra.labelEn;
}

function verdict(lang: Lang): Status {
  const fresh = currentItems();
  const peak = fresh
    .flatMap((item) => item.windows.map((window) => ({ item, window })))
    .sort((a, b) => b.window.used - a.window.used)[0];
  if (peak) {
    const { item, window } = peak;
    const tone = level(window.used);
    const pace = ahead(window) ? t(lang, " · 用得偏快", " · ahead of pace") : "";
    return {
      text: `${item.name} ${windowLabel(window, lang)} ${t(lang, "已用", "at")} ${pct(window.used)}${pace}`,
      tone: tone === "accent" ? (pace ? "warning" : "muted") : tone,
    };
  }

  const balanceItem = fresh.find((item) => summaryExtra(item));
  if (balanceItem) {
    const extra = summaryExtra(balanceItem)!;
    return {
      text: `${balanceItem.name} ${extraLabel(extra, lang)} ${extra.value}`,
      tone: "muted",
    };
  }

  if (loading || items.some((item) => item.status === "loading")) {
    return { text: t(lang, "正在读取用量…", "Reading usage…") };
  }
  return connected().some(hasMetrics)
    ? { text: t(lang, "用量未更新", "Usage not updated"), tone: "warning" }
    : { text: t(lang, "尚未连接任何服务", "No services connected") };
}

function trend(item: ProviderUsage, window: Window): VNode | null {
  const samples = history[windowKey(item.id, window)] ?? [];
  if (samples.length < 2) return null;
  return h("Chart", {
    type: "line",
    xKind: "time",
    width: 56,
    height: 14,
    axes: false,
    grid: false,
    hover: false,
    appear: false,
    strokeWidth: 1.25,
    yDomain: [0, 100],
    series: [
      { name: "7d", color: "textMuted", points: samples.map((s) => ({ x: s.t, y: s.used })) },
    ],
    tooltip: "7 days",
  });
}

function windowTooltip(item: ProviderUsage, window: Window, lang: Lang): string | undefined {
  const parts: string[] = [];
  if (window.detail) parts.push(window.detail);
  const fc = forecastWindow(item.id, window);
  if (fc?.runsOutAt) {
    parts.push(
      t(
        lang,
        `按当前速度预计 ${when(fc.runsOutAt, lang)} 用完`,
        `At current pace, runs out ${when(fc.runsOutAt, lang)}`,
      ),
    );
  }
  if (window.resetsAt) {
    parts.push(
      t(
        lang,
        `重置时间：${new Date(window.resetsAt).toLocaleString()}`,
        `Resets: ${new Date(window.resetsAt).toLocaleString()}`,
      ),
    );
  }
  return parts.length ? parts.join(" · ") : undefined;
}

function windowRow(item: ProviderUsage, window: Window, lang: Lang): VNode {
  const tone = stale(item) ? "muted" : level(window.used);
  const tip = windowTooltip(item, window, lang);
  const fc = forecastWindow(item.id, window);
  const isAhead = ahead(window) || Boolean(fc?.runsOutAt);
  return h(
    "Column",
    {
      tw: "px-4 py-1.5 gap-1.5",
      ...(tip ? { tooltip: tip } : {}),
    },
    h(
      "Row",
      { tw: "items-center gap-2 min-w-0" },
      T(windowLabel(window, lang), { tw: "flex-1 min-w-0 text-[12px] truncate" }),
      window.detail
        ? T(window.detail, { tw: "text-[11px] text-textMuted tabular-nums shrink-0" })
        : null,
      isAhead
        ? T(t(lang, "偏快", "Ahead"), {
            tw: "text-[11px] font-medium text-warning shrink-0",
            tooltip: fc?.runsOutAt
              ? t(
                  lang,
                  `按当前速度预计 ${when(fc.runsOutAt, lang)} 用完`,
                  `Projected to run out ${when(fc.runsOutAt, lang)}`,
                )
              : t(lang, "用量快于时间进度", "Using faster than time passes"),
          })
        : null,
      trend(item, window),
      window.resetsAt
        ? h(
            "Row",
            { tw: "items-center gap-1 shrink-0", tooltip: resetText(window, lang) },
            Icon("timer", 11, "textMuted"),
            T(when(window.resetsAt, lang), { tw: "text-[11px] text-textMuted tabular-nums" }),
          )
        : null,
      T(pct(window.used), {
        tw: "w-[40px] text-right text-[12px] font-semibold tabular-nums shrink-0",
      }),
    ),
    usageBar(window.used, tone, elapsed(window)),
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
        T(extra.value, { tw: "text-[11px] font-semibold tabular-nums shrink-0" }),
      ),
      usageBar(extra.used, tone, null),
    );
  }
  return h(
    "Row",
    { key: `${item.id}:${extra.id}`, tw: "items-center gap-2 px-4 py-1 min-w-0" },
    T(extraLabel(extra, lang), { tw: "flex-1 min-w-0 text-[11px] text-textMuted truncate" }),
    T(extra.value, {
      tw: `text-[12px] tabular-nums shrink-0 ${extra.tone === "muted" ? "text-textMuted" : "font-semibold"}`,
    }),
  );
}

function providerHeader(item: ProviderUsage, lang: Lang): VNode {
  const url = urlOf(item);
  const typeTag =
    item.kind === "relay" && item.relayType ? RELAY_META[item.relayType].label : undefined;
  const subLabel =
    item.plan ??
    (typeTag && typeTag.toLowerCase() !== item.name.toLowerCase() ? typeTag : undefined);

  const errorBadge =
    item.status === "error"
      ? T(
          hasMetrics(item)
            ? `${t(lang, "未更新", "Not updated")} · ${item.error ?? ""}`
            : (item.error ?? t(lang, "获取失败", "Fetch failed")),
          {
            tw: "flex-1 min-w-0 text-right text-[11px] text-warning truncate",
            tooltip: item.updatedAt
              ? t(
                  lang,
                  `显示 ${when(item.updatedAt, lang)} 的数据`,
                  `Showing data from ${when(item.updatedAt, lang)}`,
                )
              : item.error,
          },
        )
      : item.status === "loading" && !hasMetrics(item)
        ? T(t(lang, "读取中…", "Reading…"), {
            tw: "flex-1 min-w-0 text-right text-[11px] text-textMuted",
          })
        : h("Spacer");

  const lead = h(
    url ? "ButtonBase" : "Row",
    {
      key: `${item.id}:head`,
      label: item.name,
      fontWeight: 400,
      tw: `flex-row flex-1 min-w-0 items-center gap-2.5 px-4 py-2 ${url ? "cursor-pointer hover:bg-surfaceHover active:bg-surfacePressed focus-visible:bg-surfacePressed" : ""}`,
      ...(url
        ? {
            tooltip:
              item.kind === "relay"
                ? t(lang, `打开 ${item.url}`, `Open ${item.url}`)
                : t(lang, "打开配额页", "Open usage page"),
            onClick: () => $metrix.openURL(url),
          }
        : {}),
    },
    providerIcon(item, 16),
    T(item.name, { tw: "text-[13px] font-semibold shrink-0" }),
    subLabel ? T(subLabel, { tw: "text-[11px] text-textMuted truncate shrink-0" }) : null,
    errorBadge,
  );

  if (item.kind !== "relay" || !item.relayId) return lead;
  const relayId = item.relayId;
  return h(
    "Row",
    { key: item.id, tw: "items-center pr-2 min-w-0" },
    lead,
    iconButton("edit", () => openEditRelay(relayId), {
      tooltip: t(lang, `编辑 ${item.name}`, `Edit ${item.name}`),
    }),
  );
}

function providerBlock(item: ProviderUsage, lang: Lang): VNode[] {
  const windows = byUse(item.windows);
  const hidden = windows.slice(VISIBLE_WINDOWS);
  const extras = item.extras ?? [];
  return [
    providerHeader(item, lang),
    ...windows.slice(0, VISIBLE_WINDOWS).map((window) => windowRow(item, window, lang)),
    hidden.length
      ? T(
          t(
            lang,
            `另 ${hidden.length} 项 ≤ ${pct(hidden[0].used)}`,
            `${hidden.length} more ≤ ${pct(hidden[0].used)}`,
          ),
          { tw: "px-4 pt-0.5 text-[11px] text-textMuted" },
        )
      : null,
    ...extras.map((extra) => extraRow(item, extra, lang)),
  ].filter((node): node is VNode => node !== null);
}

function unconnectedRow(item: ProviderUsage, lang: Lang): VNode {
  const builtinId = item.id as BuiltinProviderId;
  const message =
    item.status === "loading"
      ? t(lang, "读取中…", "Reading…")
      : item.status === "error"
        ? (item.error ?? t(lang, "获取失败", "Fetch failed"))
        : hint(builtinId, lang);
  return h(
    "Row",
    {
      key: item.id,
      tw: "items-center gap-3 px-4 py-1.5 min-w-0",
      tooltip: hint(builtinId, lang),
    },
    providerIcon(item, 14, true),
    T(item.name, { tw: "text-[12px] text-textMuted w-[64px] shrink-0" }),
    T(message, {
      tw: `flex-1 min-w-0 text-[11px] truncate ${item.status === "error" ? "text-warning" : "text-textMuted"}`,
    }),
  );
}

function fieldBlock(label: string, control: VNode, helper?: string): VNode {
  return h(
    "Column",
    { tw: "gap-1 min-w-0" },
    T(label, { tw: "text-[11px] font-medium text-textMuted" }),
    control,
    helper ? T(helper, { tw: "text-[11px] text-textMuted leading-snug", wrap: true }) : null,
  );
}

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

  return panel(
    380,
    (isNewApi ? 475 : 425) + (formError ? 32 : 0),
    LOOK,
    [
      topbar(
        isEditing ? t(lang, "编辑中转站", "Edit relay") : t(lang, "添加中转站", "Add relay"),
        { text: relayHint(draft.type, lang) },
        [],
        [
          iconButton("back", closeRelayForm, {
            tooltip: t(lang, "返回", "Back"),
            disabled: busy,
          }),
        ],
      ),
      h(
        "Scroll",
        { tw: "flex-1 min-h-0" },
        h(
          "Column",
          { tw: "px-4 pb-3 gap-3 min-w-0" },
          fieldBlock(
            t(lang, "类型", "Type"),
            h("Segmented", {
              key: "relay-type",
              items: RELAY_TYPES.map((type) => ({
                label:
                  lang === "zh" && type === "generic"
                    ? RELAY_META[type].zhLabel
                    : RELAY_META[type].label,
                value: type,
              })),
              value: draft.type,
              disabled: busy,
              onChange: (value: string) => {
                if (
                  value === "sub2api" ||
                  value === "newapi" ||
                  value === "openrouter" ||
                  value === "generic"
                ) {
                  setRelayDraftType(value);
                }
              },
            }),
          ),
          fieldBlock(
            t(lang, "中转站地址", "Base URL"),
            h("TextInput", {
              key: "relay-base-url",
              value: draft.baseUrl,
              placeholder: isOpenRouter ? OPENROUTER_DEFAULT_BASE_URL : "https://api.example.com",
              disabled: busy,
              focus: !isEditing && !isOpenRouter,
              onChange: (value: string) => updateRelayDraft({ baseUrl: value }),
              onSubmit: submit,
            }),
          ),
          fieldBlock(
            tokenLabel,
            h("TextInput", {
              key: "relay-token",
              value: draft.token,
              placeholder: tokenPlaceholder,
              password: true,
              disabled: busy,
              focus: !isEditing && isOpenRouter,
              onChange: (value: string) => updateRelayDraft({ token: value }),
              onSubmit: submit,
            }),
          ),
          isNewApi
            ? fieldBlock(
                t(lang, "用户 ID（选填）", "User ID (optional)"),
                h("TextInput", {
                  key: "relay-user-id",
                  value: draft.userId,
                  placeholder: t(
                    lang,
                    "系统令牌填写 New-Api-User ID",
                    "New-Api-User ID for system tokens",
                  ),
                  disabled: busy,
                  onChange: (value: string) => updateRelayDraft({ userId: value }),
                  onSubmit: submit,
                }),
              )
            : null,
          fieldBlock(
            t(lang, "名称（选填）", "Name (optional)"),
            h("TextInput", {
              key: "relay-name",
              value: draft.name,
              placeholder: t(lang, "留空自动识别站点名或域名", "Leave blank to auto-detect"),
              disabled: busy,
              onChange: (value: string) => updateRelayDraft({ name: value }),
              onSubmit: submit,
            }),
          ),
          fieldBlock(
            t(lang, "查询路径", "Endpoint path"),
            h("TextInput", {
              key: "relay-path",
              value: draft.path,
              placeholder: RELAY_META[draft.type].defaultPath,
              disabled: busy,
              onChange: (value: string) => updateRelayDraft({ path: value }),
              onSubmit: submit,
            }),
            `GET ${previewBase}${previewPath}`,
          ),
          formError
            ? T(formError, { tw: "text-[11px] text-danger leading-snug", wrap: true })
            : null,
        ),
      ),
      divider(),
      h(
        "Row",
        { tw: "items-center gap-2 px-4 py-2.5 shrink-0" },
        isEditing && draft.editingId
          ? draft.confirmDelete
            ? h(
                "Button",
                {
                  key: "relay-confirm-delete",
                  textColor: "danger",
                  disabled: busy,
                  onClick: () => void deleteRelay(draft.editingId!),
                },
                t(lang, "确认删除", "Confirm delete"),
              )
            : h(
                "Button",
                {
                  key: "relay-delete",
                  disabled: busy,
                  onClick: () => updateRelayDraft({ confirmDelete: true }),
                },
                t(lang, "删除", "Delete"),
              )
          : null,
        h("Spacer"),
        h(
          "Button",
          { key: "relay-cancel", disabled: busy, onClick: closeRelayForm },
          t(lang, "取消", "Cancel"),
        ),
        h(
          "PrimaryButton",
          { key: "relay-save", disabled: busy, onClick: submit },
          busy ? t(lang, "保存中…", "Saving…") : t(lang, "保存", "Save"),
        ),
      ),
    ],
    { shortcuts: { Escape: closeRelayForm } },
  );
}

export function renderPanel(lang: Lang): VNode {
  if (formPhase !== "closed" && formDraft) {
    return renderRelayForm(lang);
  }
  const shown = connected();
  const rest = items.filter((item) => item.kind === "builtin" && !hasMetrics(item));
  const windowRows = shown.reduce(
    (sum, item) =>
      sum +
      Math.min(VISIBLE_WINDOWS, item.windows.length) +
      (item.windows.length > VISIBLE_WINDOWS ? 0.5 : 0) +
      (item.extras?.reduce((acc, extra) => acc + (extra.used !== undefined ? 1 : 0.55), 0) ?? 0),
    0,
  );
  const height =
    68 + shown.length * 46 + windowRows * 42 + (rest.length ? 32 + rest.length * 30 : 0);
  const blocks = shown.flatMap((item, index) => [
    index ? divider() : null,
    ...providerBlock(item, lang),
  ]);
  return panel(
    380,
    Math.min(560, Math.max(220, Math.round(height))),
    LOOK,
    [
      topbar(t(lang, "AI 用量", "AI usage"), verdict(lang), [
        iconButton("plus", openAddRelay, {
          key: "add-relay",
          tooltip: t(lang, "添加中转站", "Add relay"),
        }),
        iconButton("refresh", () => void refresh(), {
          key: "refresh-all",
          tooltip: updatedAt
            ? t(
                lang,
                `刷新 · 上次 ${when(updatedAt, lang)}`,
                `Refresh · last ${when(updatedAt, lang)}`,
              )
            : t(lang, "刷新", "Refresh"),
          disabled: loading,
        }),
      ]),
      h(
        "Scroll",
        { tw: "flex-1 min-h-0" },
        h(
          "Column",
          { tw: "pb-3 gap-1" },
          ...blocks,
          rest.length
            ? section(
                shown.length
                  ? t(lang, "未连接", "Not connected")
                  : t(lang, "连接方法", "How to connect"),
              )
            : null,
          ...rest.map((item) => unconnectedRow(item, lang)),
        ),
      ),
    ],
    {
      shortcuts: {
        "CmdOrCtrl+R": () => void refresh(),
        "CmdOrCtrl+N": openAddRelay,
      },
    },
  );
}

export function trayView(lang: Lang) {
  const fresh = currentItems();
  const hasWindowData = fresh.some((item) => item.windows.length > 0);
  const balanceFallback = fresh
    .map((item) => summaryExtra(item))
    .find((extra) => Boolean(extra?.value));
  const failed = items.filter(
    (item) =>
      item.status === "error" ||
      (hasMetrics(item) && freshness(item.updatedAt ?? 0, 300_000, lang).stale),
  );
  const title =
    loading && !updatedAt
      ? "…"
      : hasWindowData
        ? pct(maxUsed())
        : balanceFallback
          ? balanceFallback.value
          : "—";

  return {
    title,
    error: failed.length
      ? t(lang, `${failed.length} 家配额未更新`, `${failed.length} providers could not update`)
      : "",
    tooltip: items
      .map((item) => {
        const extra = summaryExtra(item);
        const summary = item.windows.length
          ? `${pct(peakOf(item))} ${t(lang, "已用", "used")}`
          : extra
            ? `${extraLabel(extra, lang)} ${extra.value}`
            : "—";
        const suffix = item.status === "error" ? t(lang, "（获取失败）", " (fetch failed)") : "";
        return `${item.name}: ${summary}${suffix}`;
      })
      .join("\n"),
    menu: [
      { label: t(lang, "刷新", "Refresh"), onClick: () => void refresh(), disabled: loading },
      { label: t(lang, "添加中转站", "Add relay"), onClick: openAddRelay },
      { separator: true },
      ...connected()
        .filter((item) => Boolean(urlOf(item)))
        .map((item) => ({
          label: item.name,
          onClick: () => $metrix.openURL(urlOf(item)!),
        })),
    ],
  };
}

export function notchView(lang: Lang) {
  const fresh = currentItems();
  const pairs = fresh
    .flatMap((item) => item.windows.map((window) => ({ item, window })))
    .sort((a, b) => b.window.used - a.window.used);
  const peak = pairs[0];
  const balanceItem = !peak ? fresh.find((item) => summaryExtra(item)) : undefined;
  const tone: Tone = peak ? level(peak.window.used) : "accent";
  const textTone = tone === "accent" ? "text" : toneToken(tone);

  let expanded: VNode | undefined;
  if ($metrix.outputs?.().notch === "expanded") {
    const shownPairs = pairs.slice(0, 4);
    const balanceItems = fresh
      .filter((item) => !item.windows.length && summaryExtra(item))
      .slice(0, Math.max(0, 4 - shownPairs.length));

    if (!shownPairs.length && !balanceItems.length) {
      expanded = h(
        "Column",
        { padding: [14, 12], fillWidth: true, center: true },
        T(
          loading
            ? t(lang, "正在读取用量…", "Reading usage…")
            : t(lang, "尚未连接任何服务", "No services connected"),
          { fontSize: 12, textColor: "textMuted", textAlign: "center" },
        ),
      );
    } else {
      expanded = h(
        "Column",
        { gap: 10, padding: [10, 12], fillWidth: true },
        ...shownPairs.map(({ item, window }) =>
          h(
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
              T(pct(window.used), {
                fontSize: 12,
                fontWeight: 650,
                fontFeatures: "tnum",
                textColor: level(window.used) === "accent" ? "text" : toneToken(level(window.used)),
                shrink: 0,
              }),
            ),
            usageBar(window.used, level(window.used), elapsed(window)),
          ),
        ),
        ...balanceItems.map((item) => {
          const extra = summaryExtra(item)!;
          return h(
            "Row",
            { gap: 6, alignItems: "center", fillWidth: true },
            T(item.name, { fontSize: 12, fontWeight: 500, grow: 1, minWidth: 0, singleLine: true }),
            T(`${extraLabel(extra, lang)} ${extra.value}`, {
              fontSize: 12,
              fontWeight: 600,
              fontFeatures: "tnum",
              shrink: 0,
            }),
          );
        }),
      );
    }
  }

  const trailingText = peak
    ? pct(peak.window.used)
    : balanceItem
      ? summaryExtra(balanceItem)!.value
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

type Pair = { item: ProviderUsage; window: Window };

function widgetColor(item: ProviderUsage, used: number) {
  return stale(item) ? "secondary" : wColor(level(used));
}

function valueColor(item: ProviderUsage, used: number) {
  const color = widgetColor(item, used);
  return color === "accent" ? "primary" : color;
}

function widgetPeak({ item, window }: Pair, lang: Lang): VNode {
  return h(
    "Column",
    { gap: 6 },
    h(
      "Row",
      { gap: 10, alignItems: "center" },
      wRing(window.used, widgetColor(item, window.used), 52),
      h(
        "Column",
        { gap: 1 },
        wText(pct(window.used), {
          fontSize: 22,
          fontWeight: 700,
          color: valueColor(item, window.used),
        }),
        wText(item.name, { fontSize: 11, fontWeight: 500 }),
        wText(windowLabel(window, lang), { fontSize: 11, color: "secondary" }),
      ),
    ),
    window.resetsAt ? wText(resetText(window, lang), { fontSize: 11, color: "secondary" }) : null,
    ahead(window)
      ? wText(t(lang, "用得快于时间进度", "Ahead of pace"), {
          fontSize: 11,
          fontWeight: 500,
          color: "warning",
        })
      : null,
  );
}

// Compact cell for three or four windows side by side.
function widgetCell({ item, window }: Pair, lang: Lang, ring: number): VNode {
  return h(
    "Column",
    { gap: 3, alignItems: "center" },
    wRing(window.used, widgetColor(item, window.used), ring),
    h("Column", { height: 2 }),
    wText(pct(window.used), {
      fontSize: 16,
      fontWeight: 700,
      color: valueColor(item, window.used),
    }),
    wText(item.name, { fontSize: 11, fontWeight: 500 }),
    wText(windowLabel(window, lang), {
      fontSize: 10,
      color: ahead(window) ? "warning" : "secondary",
    }),
  );
}

function widgetBalanceCell(item: ProviderUsage, lang: Lang): VNode {
  const extra = summaryExtra(item)!;
  return h(
    "Column",
    { gap: 2 },
    wText(item.name, { fontSize: 11, fontWeight: 500 }),
    wText(extra.value, {
      fontSize: 18,
      fontWeight: 700,
      color: stale(item) ? "secondary" : "primary",
    }),
    wText(extraLabel(extra, lang), { fontSize: 10, color: "secondary" }),
  );
}

function widget(lang: Lang, family: Family): VNode {
  const shownWithWindows = connected().filter((item) => item.windows.length > 0);
  const shownBalances = connected().filter(
    (item) => item.windows.length === 0 && Boolean(summaryExtra(item)),
  );
  const failed = items.some((item) => item.status === "error");
  const header = wHeader(
    MARK,
    t(lang, "AI 用量", "AI Usage"),
    failed && family !== "small"
      ? wText(t(lang, "部分未更新", "Some not updated"), { fontSize: 11, color: "warning" })
      : null,
    BRAND,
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
      return h(
        "Column",
        { gap: 0 },
        header,
        h("Spacer"),
        widgetBalanceCell(shownBalances[0]!, lang),
      );
    }
    const maxItems = family === "medium" ? 3 : 6;
    const cols = Math.min(family === "medium" ? 3 : 2, shownBalances.length);
    return h(
      "Column",
      { gap: 10 },
      header,
      h("Spacer"),
      h(
        "Grid",
        { columns: Math.max(1, cols), gap: 12, alignItems: "start" },
        ...shownBalances.slice(0, maxItems).map((item) => widgetBalanceCell(item, lang)),
      ),
      h("Spacer"),
    );
  }

  // The fullest window is the one that blocks you first.
  const pairs = shownWithWindows
    .flatMap((item) => item.windows.map((window) => ({ item, window })))
    .sort((a, b) => b.window.used - a.window.used);
  if (family === "small") {
    return h("Column", { gap: 0 }, header, h("Spacer"), widgetPeak(pairs[0]!, lang));
  }

  if (family === "medium") {
    const top = pairs.slice(0, 4);
    return h(
      "Column",
      { gap: 0 },
      header,
      h("Spacer"),
      h(
        "Grid",
        { columns: top.length, gap: 12, alignItems: "start" },
        ...top.map((pair) =>
          top.length > 2 ? widgetCell(pair, lang, 44) : widgetPeak(pair, lang),
        ),
      ),
      h("Spacer"),
    );
  }

  // Large: each service's fullest window as a ring, the rest as bars.
  const peaks = shownWithWindows
    .slice(0, 4)
    .map((item) => ({ item, window: byUse(item.windows)[0]! }));
  const rest = pairs
    .filter((pair) => !peaks.some((peak) => peak.window === pair.window))
    .slice(0, 4);
  const balanceRows = shownBalances.slice(0, Math.max(0, 4 - rest.length));
  return h(
    "Column",
    { gap: 12 },
    header,
    h(
      "Grid",
      { columns: peaks.length, gap: 12, alignItems: "start" },
      ...peaks.map((pair) => widgetCell(pair, lang, peaks.length > 3 ? 52 : 64)),
    ),
    rest.length || balanceRows.length ? h("Divider") : null,
    ...rest.map(({ item, window }) =>
      wBar(
        `${item.name} ${windowLabel(window, lang)}${window.resetsAt ? ` · ${resetText(window, lang)}` : ""}`,
        pct(window.used),
        window.used / 100,
        widgetColor(item, window.used),
      ),
    ),
    ...balanceRows.map((item) => {
      const extra = summaryExtra(item)!;
      return h(
        "Row",
        { gap: 6 },
        wText(`${item.name} · ${extraLabel(extra, lang)}`, { fontSize: 12 }),
        h("Spacer"),
        wText(extra.value, { fontSize: 12, fontWeight: 600 }),
      );
    }),
    h("Spacer"),
  );
}

export function widgetView(lang: Lang): Record<Family, VNode> {
  return widgets((family) => widget(lang, family));
}
