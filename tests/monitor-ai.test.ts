import assert from "node:assert/strict";
import { afterEach, test, vi } from "vite-plus/test";
import type { ProviderUsage } from "../src/types.ts";
import { capture, click, find, host, nodes, text } from "./helpers.ts";

host();
let incoming: ProviderUsage[] = [];
// The cache tests run the real provider layer; all other tests return `incoming`.
let live = false;
// `restoreMocks` in vite.config.ts restores the spies.
afterEach(() => {
  live = false;
  vi.unstubAllGlobals();
});
vi.mock("../src/api.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/api.ts")>();
  return {
    ...real,
    loadAll: async (...args: Parameters<typeof real.loadAll>) =>
      live ? real.loadAll(...args) : incoming,
  };
});
const state = await import("../src/state.ts");
const { notchView, renderPanel, trayView, widgetView } = await import("../src/views.ts");

const HOUR = 3_600_000;
const missing = (ids: ("claude" | "codex" | "gemini" | "grok")[]): ProviderUsage[] =>
  ids.map((id) => ({
    id,
    kind: "builtin",
    name: id === "codex" ? "Codex" : id[0]!.toUpperCase() + id.slice(1),
    status: "missing",
    windows: [],
  }));

test("shows all four built-in providers while loading", () => {
  const appearance = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => appearance);
  const tree = renderPanel("en");
  vi.unstubAllGlobals();
  assert.equal(nodes(tree).find((n) => n.type === "Themed")?.props?.theme, "white");
  appearance.matches = true;
  appearance.dispatchEvent(new Event("change"));
  const dark = renderPanel("en");
  assert.equal(nodes(dark).find((n) => n.type === "Themed")?.props?.theme, "vantablack");
  const body = text(tree);
  for (const name of ["Claude", "Codex", "Gemini", "Grok"]) assert.ok(body.includes(name));
  assert.match(text(widgetView("en").small), /Reading usage/);
  const refreshBtn = nodes(tree).find(
    (n) => n.type === "ButtonBase" && n.props?.key === "refresh-all",
  );
  assert.ok(refreshBtn);
  assert.equal(refreshBtn.props?.disabled, false);
  const refreshTw = typeof refreshBtn.props?.tw === "string" ? refreshBtn.props.tw : "";
  assert.ok(!refreshTw.includes("opacity-40"));
  const refreshIcon = nodes(refreshBtn).find((n) => n.type === "Icon");
  assert.ok(typeof refreshIcon?.props?.svg === "string" && refreshIcon.props.svg.includes("<svg"));
});

test("keeps stale usage and its error while refreshing other accounts", async () => {
  incoming = [
    {
      id: "claude",
      kind: "builtin",
      name: "Claude",
      status: "ok",
      windows: [{ span: 5 * HOUR, used: 82 }],
    },
    ...missing(["codex", "gemini", "grok"]),
  ];
  await state.refresh();
  await capture("aiusage", renderPanel("zh"));
  incoming = incoming.map((item) =>
    item.id === "claude" ? { ...item, status: "error", error: "登录已过期", windows: [] } : item,
  );
  await state.refresh();
  const body = text(renderPanel("zh"));
  assert.match(body, /82%/);
  assert.match(body, /未更新 · 登录已过期/);
  assert.ok(trayView("zh").error);
  assert.equal(state.items[0]?.windows[0]?.used, 82);
});

test("summarizes fresh samples while preserving stale usage for its provider", async () => {
  let now = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => now);
  incoming = [
    {
      id: "claude",
      kind: "builtin",
      name: "Claude",
      status: "ok",
      windows: [{ span: 5 * HOUR, used: 99 }],
    },
    {
      id: "codex",
      kind: "builtin",
      name: "Codex",
      status: "ok",
      windows: [{ span: 5 * HOUR, used: 5 }],
    },
  ];
  await state.refresh();
  now += 15 * 60_000;
  incoming[0] = {
    id: "claude",
    kind: "builtin",
    name: "Claude",
    status: "error",
    error: "读取失败",
    windows: [],
  };
  await state.refresh();
  const panel = renderPanel("zh");
  const summary = nodes(panel).find((node) => node.props?.key === "quota-summary");
  assert.match(text(summary), /Codex\s+5%\s+已用\s+5 小时/);
  assert.doesNotMatch(text(summary), /Claude|99%/);
  assert.match(text(widgetView("zh").small), /Codex/);
  assert.equal(trayView("zh").title, "5%");
  assert.match(text(panel), /99%/);
});

test("sorts usage windows, summarizes overflow, and flags usage ahead of pace", async () => {
  incoming = [
    {
      id: "gemini",
      kind: "builtin",
      name: "Gemini",
      status: "ok",
      windows: Array.from({ length: 5 }, (_, i) => ({ name: `model-${i}`, used: 10 + i * 8 })),
    },
    {
      id: "codex",
      kind: "builtin",
      name: "Codex",
      status: "ok",
      // One hour into a five-hour window with 60% used.
      windows: [{ span: 5 * HOUR, used: 60, resetsAt: Date.now() + 4 * HOUR }],
    },
  ];
  await state.refresh();
  const body = text(renderPanel("zh"));
  assert.ok(body.indexOf("model-4") < body.indexOf("model-2"));
  assert.ok(!body.includes("model-1"));
  assert.match(body, /另 2 项 ≤ 18%/);
  assert.match(body, /偏快/);
  assert.match(text(renderPanel("en")), /5 hours/);
});

test("shows the tightest quota in the small widget, renders notch, and keeps widgets passive", async () => {
  Object.assign($metrix, { outputs: () => ({ notch: "expanded" }) });
  const view = widgetView("zh");
  assert.match(text(view.small), /60%/);
  assert.match(text(view.small), /预计 .* 用完/);
  assert.match(text(view.large), /model-4/);
  for (const family of ["small", "medium", "large"] as const)
    assert.ok(!nodes(view[family]).some((node) => node.props?.onClick));

  const notch = notchView("zh");
  assert.match(text(notch.compact.trailing), /60%/);
  assert.match(text(notch.expanded), /Codex · 5 小时/);

  incoming = missing(["claude", "codex", "gemini", "grok"]);
  await state.refresh();
  assert.match(text(widgetView("zh").medium), /尚未连接任何服务/);
});

test("renders balance-only relay across panel, tray, notch, and widgets in used and remaining modes", async () => {
  const relay = {
    id: "r1",
    type: "newapi" as const,
    name: "My Relay",
    baseUrl: "https://relay.example.com",
    path: "/api/user/self",
    userId: "42",
  };
  state.resetRelayStateForTest([relay]);
  incoming = [
    ...missing(["claude", "codex", "gemini", "grok"]),
    {
      id: "relay:r1",
      kind: "relay",
      relayId: "r1",
      relayType: "newapi",
      name: "My Relay",
      url: "https://relay.example.com",
      status: "ok",
      windows: [],
      extras: [
        { id: "balance", labelZh: "余额", labelEn: "Balance", value: "$18.40", summary: true },
        { id: "used", labelZh: "已用", labelEn: "Used", value: "$4.20", tone: "muted" },
      ],
    },
  ];
  await state.refresh();
  // Default "used" mode surfaces spent amount while keeping balance visible in panel.
  assert.equal(trayView("zh").title, "$4.20");
  assert.match(text(renderPanel("zh")), /My Relay/);
  assert.match(text(renderPanel("zh")), /\$18\.40/);
  assert.match(text(renderPanel("zh")), /\$4\.20/);
  // Unconnected built-in providers stay hidden when any provider is connected.
  assert.ok(!text(renderPanel("zh")).includes("Claude"));
  assert.ok(!text(renderPanel("zh")).includes("Gemini"));
  assert.ok(!trayView("zh").tooltip.includes("Gemini"));

  // Switching to "remaining" mode surfaces remaining balance across all surfaces.
  state.setDisplayMode("remaining");
  assert.equal(trayView("zh").title, "$18.40");
  assert.match(text(widgetView("en").small), /\$18\.40/);
  assert.match(text(notchView("en").compact.trailing), /\$18\.4/);

  // Clicking the add button opens the relay form view when capability is available.
  await state.probeCapabilities();
  click(find(renderPanel("zh"), "添加中转站"));
  assert.match(text(renderPanel("zh")), /添加中转站/);
  state.closeRelayForm();
  state.resetRelayStateForTest([]);
});

test("samples usage hourly, alerts once per reset period, and handles notification click", async () => {
  let now = Date.UTC(2026, 10, 10, 8);
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const sent: Array<{ title: string; tag?: string }> = [];
  const opened: string[] = [];
  Object.assign($metrix, { openURL: (url: string) => opened.push(url) });
  Object.assign(globalThis, {
    Notification: class {
      onclick: (() => void) | null = null;
      constructor(title: string, options?: { tag?: string }) {
        sent.push({ title, tag: options?.tag });
      }
    },
  });
  state.setThreshold(90);
  const resetsAt = now + 3 * HOUR;
  const use = (used: number): ProviderUsage[] => [
    {
      id: "claude",
      kind: "builtin",
      name: "Claude",
      url: "https://claude.ai/settings/usage",
      status: "ok",
      windows: [{ span: 5 * HOUR, used, resetsAt }],
    },
  ];
  incoming = use(40);
  await state.refresh();
  now += 10 * 60_000;
  incoming = use(92);
  await state.refresh();
  now += HOUR;
  incoming = use(95);
  await state.refresh();
  const key = state.windowKey("claude", { span: 5 * HOUR, used: 0 });
  assert.deepEqual(
    state.history[key]!.slice(-2).map((s) => s.used),
    [92, 95],
  );
  assert.deepEqual(
    sent.map((n) => n.title),
    ["Claude 92%"],
  );
  state.handleNotificationClick(sent[0]?.tag);
  assert.deepEqual(opened, ["https://claude.ai/settings/usage"]);
  vi.restoreAllMocks();
});

test("renders 0.4.1 MenuItem cascading submenu, 100%->0% trends, display mode switch, and 0.4.0 fallback", async () => {
  state.resetRelayStateForTest([]);
  let now = Date.UTC(2026, 10, 12, 10);
  vi.spyOn(Date, "now").mockImplementation(() => now);

  // Simulate an earlier completed cycle first so past-period bars are recorded.
  const firstReset = now + 2 * HOUR;
  incoming = [
    {
      id: "claude",
      kind: "builtin",
      name: "Claude",
      plan: "Max",
      url: "https://claude.ai/settings/usage",
      status: "ok",
      windows: [
        { span: 5 * HOUR, used: 72, resetsAt: firstReset },
        { span: 7 * 24 * HOUR, used: 45, resetsAt: now + 4 * 24 * HOUR },
        { span: 7 * 24 * HOUR, name: "Sonnet", used: 18, resetsAt: now + 4 * 24 * HOUR },
        { span: 7 * 24 * HOUR, name: "Opus", used: 12, resetsAt: now + 4 * 24 * HOUR },
      ],
      extras: [
        {
          id: "extra",
          labelZh: "额外用量",
          labelEn: "Extra usage",
          remainingLabelZh: "额外余额",
          remainingLabelEn: "Extra left",
          value: "$12 / $50",
          remainingValue: "$38 / $50",
          used: 24,
        },
      ],
    },
    ...missing(["codex", "gemini", "grok"]),
  ];
  await state.refresh();

  // Advance into the next 5-hour cycle and sample twice so forecast calculates pace.
  now += 4 * HOUR;
  const secondReset = now + 3 * HOUR;
  incoming = [
    {
      ...incoming[0]!,
      windows: [
        { span: 5 * HOUR, used: 40, resetsAt: secondReset },
        { span: 7 * 24 * HOUR, used: 48, resetsAt: now + 4 * 24 * HOUR },
        { span: 7 * 24 * HOUR, name: "Sonnet", used: 18, resetsAt: now + 4 * 24 * HOUR },
        { span: 7 * 24 * HOUR, name: "Opus", used: 12, resetsAt: now + 4 * 24 * HOUR },
      ],
    },
    ...missing(["codex", "gemini", "grok"]),
  ];
  await state.refresh();

  now += 45 * 60_000;
  incoming = [
    {
      ...incoming[0]!,
      windows: [
        { span: 5 * HOUR, used: 80, resetsAt: secondReset },
        { span: 7 * 24 * HOUR, used: 50, resetsAt: now + 4 * 24 * HOUR },
        { span: 7 * 24 * HOUR, name: "Sonnet", used: 18, resetsAt: now + 4 * 24 * HOUR },
        { span: 7 * 24 * HOUR, name: "Opus", used: 12, resetsAt: now + 4 * 24 * HOUR },
      ],
    },
    ...missing(["codex", "gemini", "grok"]),
  ];
  await state.refresh();

  // 1. Metrix.Bar 0.4.1+ path: MenuItem with cascading submenu & hidden unconnected services.
  state.setCanSubmenuForTest(true);
  const home = renderPanel("en");
  const homeText = text(home);
  assert.match(homeText, /2 more/);
  assert.match(homeText, /First projected to run out/);
  assert.match(homeText, /5 hours[\s\S]+7 days/);
  assert.doesNotMatch(homeText, /Sonnet|Opus/);
  assert.ok(!homeText.includes("Codex"));
  assert.ok(!homeText.includes("Gemini"));

  const menuItem = nodes(home).find(
    (n) => n.type === "MenuItem" && n.props?.key === "open-detail:claude",
  );
  assert.ok(menuItem, "expected MenuItem for Claude");
  const { Icon } = await import("../src/shared/kit.ts");
  const arrow = Icon("chevronRight").props;
  const more = nodes(home).find((n) => n.props?.key === "more:claude");
  assert.ok(more);
  for (const trigger of [menuItem, more]) {
    assert.equal(trigger.props?.showChevron, false);
    assert.equal(
      nodes(trigger).filter(
        (node) =>
          node.type === "Icon" &&
          (node.props?.svg ?? node.props?.name) === (arrow?.svg ?? arrow?.name),
      ).length,
      1,
    );
  }
  const submenu = menuItem.props?.submenu as import("../src/shared/kit.ts").VNode;
  assert.ok(submenu, "expected cascading submenu VNode");
  const subText = text(submenu);
  assert.match(subText, /Remaining trend/);
  assert.match(subText, /Past periods/);
  assert.match(subText, /Opus/);

  const detailCharts = nodes(submenu).filter((n) => n.type === "Chart");
  assert.ok(detailCharts.some((c) => c.props?.type === "pie"));
  assert.ok(detailCharts.some((c) => c.props?.type === "bar"));
  const lineChart = detailCharts.find((c) => c.props?.type === "line");
  assert.ok(lineChart);
  const series = lineChart.props?.series as Array<{
    name: string;
    dashed?: boolean;
    points: Array<{ x: number; y: number }>;
  }>;
  // Remaining trend starts at 100% and falls toward 0%; even pace reference line is dashed 100 -> 0.
  assert.equal(series[0]?.points[0]?.y, 100);
  assert.equal(series[0]?.points.at(-1)?.y, 20);
  assert.equal(series[1]?.dashed, true);
  assert.equal(series[1]?.points[0]?.y, 100);
  assert.equal(series[1]?.points.at(-1)?.y, 0);

  const windowPicker = nodes(submenu).find((node) => node.props?.key === "detail-win:claude")!;
  (windowPicker.props!.onChange as (index: number) => void)(1);
  assert.equal(state.selectedWindows.claude, state.windowKey("claude", incoming[0]!.windows[1]!));
  (windowPicker.props!.onChange as (index: number) => void)(0);

  // 2. Display mode switch: "remaining" reflects 20% left across panel, tray, notch, widgets.
  const mode = nodes(home).find((node) => node.props?.key === "toggle-display-mode")!;
  const ticks = (tree: typeof home) =>
    nodes(tree).flatMap((n) =>
      typeof n.props?.leftPercent === "number" ? [n.props.leftPercent] : [],
    );
  assert.match(homeText, /time elapsed/);
  assert.equal(ticks(home)[0], 55);
  (mode.props!.onChange as (index: number) => void)(1);
  const remaining = renderPanel("en");
  assert.match(text(remaining), /time left/);
  assert.equal(ticks(remaining)[0], 45);
  assert.equal(state.displayMode, "remaining");
  assert.equal(trayView("en").title, "20%");
  assert.ok(trayView("en").menu.some((m) => "checked" in m && m.checked === true));
  const remHomeText = text(renderPanel("en"));
  assert.match(remHomeText, /20%/);
  assert.match(remHomeText, /\$38 \/ \$50/);
  assert.match(text(widgetView("en").small), /20%/);

  // 3. Notch expanded and large widget both include 100%->0% trend charts.
  Object.assign($metrix, { outputs: () => ({ notch: "expanded" }) });
  const notch = notchView("en");
  assert.match(text(notch.compact.trailing), /20%/);
  const notchLine = nodes(notch.expanded).find(
    (n) => n.type === "Chart" && n.props?.type === "line",
  );
  assert.ok(notchLine);
  const largeWidget = widgetView("en").large;
  const widgetLine = nodes(largeWidget).find((n) => n.type === "Chart" && n.props?.type === "line");
  assert.ok(widgetLine);
  const widgetSeries = widgetLine.props?.series as Array<{
    points: Array<{ x: number; y: number }>;
  }>;
  assert.equal(widgetSeries[0]?.points[0]?.y, 100);
  assert.equal(widgetSeries[0]?.points.at(-1)?.y, 0);

  // 4. Metrix.Bar 0.4.0 fallback path: inline detail page still works when MenuItem is absent.
  state.setCanSubmenuForTest(false);
  click(nodes(renderPanel("en")).find((n) => n.props?.key === "open-detail:claude")!);
  const fallbackDetail = renderPanel("en");
  assert.match(text(fallbackDetail), /Past cycles left/);
  click(find(fallbackDetail, "Back"));
  assert.equal(state.page.kind, "home");

  vi.restoreAllMocks();
});

test("adapts UI for Linux (hides notch) and Windows (compact widget header and paths)", async () => {
  const { render } = await import("../src/index.ts");
  state.resetRelayStateForTest([]);
  const prevPlatform = $metrix.platform;
  try {
    // Linux: notch is omitted from render output.
    Object.assign($metrix, { platform: "linux" });
    incoming = [
      {
        id: "codex",
        kind: "builtin",
        name: "Codex",
        status: "ok",
        windows: [{ span: 5 * HOUR, used: 95, resetsAt: Date.now() + 2 * HOUR }],
      },
      ...missing(["claude", "gemini", "grok"]),
    ];
    await state.refresh();
    const linuxOut = render({ inputs: { lang: "en" } });
    assert.equal("notch" in linuxOut, false);
    assert.equal(state.activeNotchActivity(), undefined);

    // Windows: widget header enforces height >= 24 with no trailing element, and empty guide shows %USERPROFILE%.
    Object.assign($metrix, { platform: "windows" });
    const winSmall = widgetView("en").small;
    const headerRow = winSmall.children?.[0] as import("../src/shared/kit.ts").VNode;
    assert.equal(headerRow.props?.height, 24);
    assert.equal(headerRow.children?.length, 3); // icon, title, spacer (no trailing)

    incoming = missing(["claude", "codex", "gemini", "grok"]);
    await state.refresh();
    const winPanel = renderPanel("en");
    assert.match(text(winPanel), /\.claude\\\.credentials\.json/);
    assert.ok(
      nodes(winPanel).some(
        (n) => typeof n.props?.tooltip === "string" && n.props.tooltip.includes("%USERPROFILE%"),
      ),
    );
  } finally {
    Object.assign($metrix, { platform: prevPlatform });
  }
});

test("renders rich tray.content, respects forecast confidence threshold, keeps stable panel order, and attaches context menus", async () => {
  state.resetRelayStateForTest([]);
  state.setCanSubmenuForTest(true);
  state.setTrayCapabilitiesForTest(true, true);

  const now = Date.UTC(2026, 10, 15, 10);
  vi.spyOn(Date, "now").mockImplementation(() => now);

  // Early-cycle low usage (10m into 5h window, 4% used) must not trigger false exhaustion forecast.
  incoming = [
    {
      id: "claude",
      kind: "builtin",
      name: "Claude",
      plan: "Max",
      url: "https://claude.ai/settings/usage",
      status: "ok",
      windows: [{ span: 5 * HOUR, used: 4, resetsAt: now + 5 * HOUR - 10 * 60_000 }],
    },
    {
      id: "codex",
      kind: "builtin",
      name: "Codex",
      plan: "Plus",
      url: "https://chatgpt.com/settings/usage",
      status: "ok",
      windows: [
        { span: 5 * HOUR, used: 92, resetsAt: now + 2 * HOUR },
        { span: 7 * 24 * HOUR, used: 35, resetsAt: now + 5 * 24 * HOUR },
      ],
    },
    ...missing(["gemini", "grok"]),
  ];
  await state.refresh();

  // 1. Confidence threshold suppresses early-cycle runsOutAt false alarm.
  const claudeFc = state.forecastWindow("claude", incoming[0]!.windows[0]!, now);
  assert.equal(claudeFc?.runsOutAt, undefined);

  // 2. Main panel keeps stable provider block order (Claude before Codex despite
  //    Codex being 92% in topbar verdict), omits preferredHeight (FitContent),
  //    and attaches contextMenu to provider rows.
  const home = renderPanel("en");
  assert.equal(home.props?.preferredHeight, undefined);
  const homeScroll = nodes(home).find((n) => n.type === "Scroll");
  assert.ok(homeScroll);
  const scrollTw = typeof homeScroll.props?.tw === "string" ? homeScroll.props.tw : "";
  assert.match(scrollTw, /\bgrow\b/);
  assert.ok(!scrollTw.includes("flex-1"));
  const blockKeys = nodes(home)
    .map((n) => (typeof n.props?.key === "string" ? n.props.key : ""))
    .filter((k) => k.startsWith("provider-block:"));
  assert.deepEqual(blockKeys, ["provider-block:claude", "provider-block:codex"]);
  const claudeRow = nodes(home).find(
    (n) => n.type === "MenuItem" && n.props?.key === "open-detail:claude",
  );
  const ctxMenu = claudeRow?.props?.contextMenu as Array<{ label?: string }> | undefined;
  assert.ok(Array.isArray(ctxMenu) && ctxMenu.length >= 1);
  assert.ok(!ctxMenu.some((m) => m.label === "Refresh"));

  // Single-window submenu keeps the donut fixed-width (no vertical flex-1 collapse).
  const claudeSubmenu = claudeRow?.props?.submenu as import("../src/shared/kit.ts").VNode;
  assert.ok(claudeSubmenu);
  const pieParent = nodes(claudeSubmenu).find((n) =>
    n.children?.some(
      (ch) =>
        typeof ch === "object" &&
        ch !== null &&
        "children" in ch &&
        ch.children?.some(
          (g) =>
            typeof g === "object" &&
            g !== null &&
            "type" in g &&
            g.type === "Chart" &&
            g.props?.type === "pie",
        ),
    ),
  );
  assert.ok(pieParent);
  assert.equal(pieParent.props?.width, 80);
  assert.ok(!(typeof pieParent.props?.tw === "string" && pieParent.props.tw.includes("flex-1")));

  // 3. Rich tray.content packs connected providers horizontally: [brand icon] + stacked 5h/7d numbers.
  const richTray = trayView("en");
  assert.match(richTray.title, /Codex 92%/);
  assert.ok(!richTray.menu.some((m) => "label" in m && m.label === "Refresh"));
  assert.ok(richTray.content);
  assert.equal(richTray.content.props?.height, 22);
  assert.ok(
    Number(richTray.content.props?.width) >= 16 && Number(richTray.content.props?.width) <= 240,
  );
  const trayNodes = nodes(richTray.content);
  const trayIcons = trayNodes.filter((n) => n.type === "Icon");
  assert.equal(trayIcons.length, 2); // Claude + Codex brand icons side by side
  assert.ok(!trayNodes.some((n) => n.type === "Chart"));
  const trayText = text(richTray.content);
  assert.match(trayText, /4%/); // Claude single window
  assert.match(trayText, /92%/); // Codex 5h top
  assert.match(trayText, /35%/); // Codex 7d bottom
  assert.ok(trayText.indexOf("92%") < trayText.indexOf("35%"));

  // Flipping used <-> remaining (4%/92%/35% -> 96%/8%/65%) keeps tray.content width identical (zero jitter).
  const usedTrayWidth = richTray.content.props?.width;
  state.toggleDisplayMode();
  const remTray = trayView("en");
  assert.equal(remTray.content?.props?.width, usedTrayWidth);
  state.toggleDisplayMode();

  const modeBtn = nodes(home).find((n) => n.props?.key === "toggle-display-mode");
  assert.equal(modeBtn?.props?.value, 0);
  assert.equal(text(modeBtn), "Used\nLeft");

  // 4. Compact trayStyle collapses tray.content to gauge icon + single reading and plain title to 92%.
  state.setTrayStyle("compact");
  const compactTray = trayView("en");
  assert.equal(compactTray.title, "92%");
  assert.ok(compactTray.content);
  assert.equal(nodes(compactTray.content).filter((n) => n.type === "Icon").length, 1);

  // 5. Extreme values: 0%, 100%, and ultra-long relay name stay within tray width bounds.
  state.setTrayStyle("rich");
  state.resetRelayStateForTest([
    {
      id: "long",
      type: "newapi",
      name: "Enterprise Multi-Region OpenAI Compatible Super Long Gateway Name",
      baseUrl: "https://relay.example.com",
      path: "/api/user/self",
      userId: "1",
    },
  ]);
  incoming = [
    ...missing(["claude", "codex", "gemini", "grok"]),
    {
      id: "relay:long",
      kind: "relay",
      relayId: "long",
      relayType: "newapi",
      name: "Enterprise Multi-Region OpenAI Compatible Super Long Gateway Name",
      url: "https://relay.example.com",
      status: "ok",
      windows: [],
      extras: [
        { id: "balance", labelZh: "余额", labelEn: "Balance", value: "$99,999.99", summary: true },
      ],
    },
  ];
  await state.refresh();
  const extremeTray = trayView("en");
  assert.ok(extremeTray.content);
  assert.ok(Number(extremeTray.content.props?.width) <= 240);

  state.setTrayCapabilitiesForTest(false, false);
  state.resetRelayStateForTest([]);
  vi.restoreAllMocks();
});

test("keeps the Claude status line timestamp across refreshes", async () => {
  const updatedAt = Date.now() - HOUR;
  state.syncInputs({ claudeStatusLine: true });
  try {
    assert.equal(state.builtinOptions.claudeStatusLine, true);
    incoming = [
      {
        id: "claude",
        kind: "builtin",
        name: "Claude",
        status: "ok",
        reportedAt: updatedAt,
        windows: [{ span: 5 * HOUR, used: 20 }],
      },
      ...missing(["codex", "gemini", "grok"]),
    ];
    await state.refresh();
    await state.refresh(false);
    assert.equal(trayView("en").error, "");
    assert.equal(trayView("en").title, "20%");
    assert.equal(state.items[0]?.reportedAt, updatedAt);
    incoming = [
      {
        id: "claude",
        kind: "builtin",
        name: "Claude",
        status: "ok",
        reportedAt: updatedAt + 60_000,
        windows: [{ span: 5 * HOUR, used: 35 }],
      },
      ...missing(["codex", "gemini", "grok"]),
    ];
    await state.refresh(false);
    assert.equal(trayView("en").title, "35%");
    assert.equal(state.items[0]?.reportedAt, updatedAt + 60_000);
    incoming = missing(["claude", "codex", "gemini", "grok"]);
    await state.refresh();
    assert.match(text(renderPanel("en")), /Check the Claude Code status line file/);
    assert.match(text(renderPanel("zh")), /请检查 Claude Code 状态栏用量文件/);
  } finally {
    state.syncInputs({});
  }
});

test("shows the Claude sign-in messages in the panel language", async () => {
  incoming = [
    {
      id: "claude",
      kind: "builtin",
      name: "Claude",
      status: "error",
      error: "令牌已过期，使用一次 Claude Code 即可续期",
      windows: [],
    },
    ...missing(["codex", "gemini", "grok"]),
  ];
  await state.refresh();
  assert.match(text(renderPanel("en")), /Token expired\. Use Claude Code to renew it\./);
  assert.match(text(renderPanel("zh")), /使用一次 Claude Code/);
});

test("handling inputs in Claude status line mode never reads the Claude secret", () => {
  const secret = vi.spyOn($metrix, "secret").mockReturnValue("");
  try {
    state.syncInputs({ claudeStatusLine: true });
    state.syncInputs({ claudeStatusLine: true });
    assert.deepEqual(secret.mock.calls, []);
    // Leaving the mode drops results of the old source, and the secret is read again.
    state.syncInputs({});
    assert.equal(state.items.find((item) => item.id === "claude")?.status, "loading");
    assert.deepEqual(secret.mock.calls, [["claude"]]);
  } finally {
    secret.mockRestore();
    state.syncInputs({});
  }
});

test("shows the weekly window of each service in the large widget", async () => {
  incoming = [
    {
      id: "claude",
      kind: "builtin",
      name: "Claude",
      status: "ok",
      windows: [
        { span: 5 * HOUR, used: 65 },
        { span: 7 * 24 * HOUR, used: 42 },
      ],
    },
    ...missing(["codex", "gemini", "grok"]),
  ];
  await state.refresh();
  assert.match(text(widgetView("en").large), /7d\n42%/);
});
test("keeps a non-resetting full quota ahead of forecasts and bounds all widget meters", async () => {
  state.resetRelayStateForTest([
    {
      id: "full",
      userId: "",
      name: "Relay",
      type: "generic",
      baseUrl: "https://relay.example.com",
      path: "/v1/usage",
    },
  ]);
  incoming = [
    {
      id: "claude",
      name: "Claude",
      kind: "builtin",
      status: "ok",
      windows: [{ used: 82, span: 5 * HOUR, resetsAt: Date.now() + 4 * HOUR }],
    },
    {
      id: "relay:full",
      name: "Relay / AP Southeast ".repeat(8),
      kind: "relay",
      status: "ok",
      windows: [
        { used: 102, name: "Quota" },
        { used: 0, name: "Credits" },
      ],
    },
  ];
  await state.refresh();
  const panel = renderPanel("en");
  const summary = nodes(panel).find((node) => node.props?.key === "quota-summary");
  assert.match(text(summary), /Limit reached[\s\S]+Relay[\s\S]+100%/);
  assert.equal(nodes(panel).filter((n) => n.props?.leftPercent !== undefined).length, 1);
  const widgets = widgetView("en");
  for (const tree of Object.values(widgets)) {
    const meters = nodes(tree).filter((n) => n.type === "Progress");
    assert.ok(meters.length > 0);
    assert.ok(
      meters.every((node) => Number(node.props?.value) >= 0 && Number(node.props?.value) <= 1),
    );
    assert.match(text(tree), /100%/);
  }
});

test("places safeArea inside Themed, gates relay controls, compacts balance notch wing, enforces tooltip hygiene, clears state on credential change, and cleans up on stop", async () => {
  const { event } = await import("../src/index.ts");
  state.resetRelayStateForTest([
    {
      id: "bal",
      type: "sub2api",
      name: "Big Wallet",
      baseUrl: "https://wallet.example.com",
      path: "/v1/usage",
      userId: "",
    },
  ]);

  // 1. safeArea is on the inner Column beneath outer Themed with bg-background.
  const root = renderPanel("en");
  assert.equal(root.type, "Themed");
  assert.equal(root.props?.safeArea, undefined);
  assert.match(String(root.props?.tw), /\bbg-background\b/);
  const inner = root.children?.[0] as import("../src/shared/kit.ts").VNode;
  assert.equal(inner.type, "Column");
  assert.equal(inner.props?.safeArea, true);

  // 2. canAddRelays gates header +, CmdOrCtrl+N shortcut, and tray menu item uniformly.
  Object.assign($metrix, { caniuse: async () => false, permissions: undefined });
  await state.probeCapabilities();
  const gatedPanel = renderPanel("en");
  assert.equal(
    nodes(gatedPanel).find((n) => n.props?.key === "add-relay"),
    undefined,
  );
  assert.equal(
    "CmdOrCtrl+N" in ((gatedPanel.props?.shortcuts as Record<string, unknown>) ?? {}),
    false,
  );
  assert.equal(
    trayView("en").menu.some((m) => "label" in m && m.label === "Add relay"),
    false,
  );
  Object.assign($metrix, { caniuse: async () => true });
  await state.probeCapabilities();

  // 3. Balance-only relay compacts large amounts for the 36 DIP notch wing, and notch expanded renders when outputs().notch is absent.
  Object.assign($metrix, { outputs: undefined, platform: "darwin" });
  incoming = [
    ...missing(["claude", "codex", "gemini", "grok"]),
    {
      id: "relay:bal",
      kind: "relay",
      relayId: "bal",
      relayType: "sub2api",
      name: "Big Wallet",
      url: "https://wallet.example.com",
      status: "ok",
      windows: [],
      extras: [
        { id: "balance", labelZh: "余额", labelEn: "Balance", value: "$12,345.67", summary: true },
      ],
    },
  ];
  await state.refresh();
  const balNotch = notchView("en");
  assert.equal(text(balNotch.compact.trailing), "$12k");
  assert.ok(balNotch.expanded);

  // 4. Tooltip hygiene + detailSubmenu Themed root + Windows wide small widget preserves "Some not updated".
  incoming = [
    {
      id: "claude",
      kind: "builtin",
      name: "Claude",
      status: "ok",
      windows: [{ span: 5 * HOUR, used: 72, resetsAt: Date.now() + 2 * HOUR }],
    },
    {
      id: "codex",
      kind: "builtin",
      name: "Codex",
      status: "error",
      error: "HTTP 503",
      windows: [{ span: 5 * HOUR, used: 30 }],
      updatedAt: Date.now() - 20 * 60_000,
    },
    ...missing(["gemini", "grok"]),
  ];
  await state.refresh();
  state.setCanSubmenuForTest(true);
  const home = renderPanel("en");
  const claudeMenu = nodes(home).find(
    (n) => n.type === "MenuItem" && n.props?.key === "open-detail:claude",
  )!;
  assert.equal(claudeMenu.props?.tooltip, undefined);
  assert.ok(Array.isArray(claudeMenu.props?.contextMenu));
  const submenu = claudeMenu.props?.submenu as import("../src/shared/kit.ts").VNode;
  assert.equal(submenu.type, "Themed");

  const modeSegs = nodes(home).filter((n) => n.props?.name === "segment");
  assert.ok(modeSegs.length > 0);
  assert.ok(modeSegs.every((seg) => seg.props?.tooltip === undefined));

  const summaryNode = nodes(home).find((n) => n.props?.key === "quota-summary")!;
  assert.ok(nodes(summaryNode).every((n) => n.props?.tooltip === undefined));

  Object.assign($metrix, { platform: "windows" });
  assert.match(text(widgetView("en").small), /Some not updated/);
  Object.assign($metrix, { platform: "darwin" });

  // 5. Changing credentials clears built-in usage immediately and invalidates stale state.
  state.syncInputs({ claudeCredentials: "~/.claude/first.json" });
  assert.equal(state.items.find((i) => i.id === "claude")?.status, "ok");
  state.syncInputs({ claudeCredentials: "~/.claude/second.json" });
  const clearedClaude = state.items.find((i) => i.id === "claude");
  assert.equal(clearedClaude?.status, "loading");
  assert.equal(clearedClaude?.windows.length, 0);

  // 6. lifecycle stop unbinds matchMedia listeners, reduced-motion suppresses spin keyframes, and expand syncs underscore locale safely.
  const removed: string[] = [];
  const darkMedia = Object.assign(new EventTarget(), { matches: false });
  const motionMedia = Object.assign(new EventTarget(), { matches: true });
  vi.spyOn(darkMedia, "removeEventListener").mockImplementation((type) => {
    removed.push(type);
  });
  vi.stubGlobal("matchMedia", (q: string) =>
    q.includes("prefers-reduced-motion") ? motionMedia : darkMedia,
  );
  await event("lifecycle", { type: "stop" });
  await event("lifecycle", { type: "start" });
  const { iconButton } = await import("../src/shared/kit.ts");
  const reducedSpin = iconButton("refresh", () => {}, { spin: true, tooltip: "Refresh" });
  assert.equal(reducedSpin.props?.disabled, true);
  assert.equal(nodes(reducedSpin).find((n) => n.type === "Icon")?.props?.keyframes, undefined);
  await event("lifecycle", { type: "stop" });
  assert.ok(removed.includes("change"));
  Object.assign($metrix, { system: async () => "zh_CN" });
  await event("lifecycle", { type: "expand" });
  vi.unstubAllGlobals();
  state.resetRelayStateForTest([]);
});

// A Claude login with an old default file and a live Keychain token, so that one fetch reads
// both. `log` records each Claude credential read and API call.
function claudeCacheHost() {
  const host = {
    log: [] as string[],
    sent: [] as string[],
    used: 10,
    resetsAt: undefined as number | undefined,
    status: 200,
    secret: "",
    now: Date.UTC(2026, 11, 1, 8),
    // How long an API call takes.
    latency: 0,
    // Holds the Codex read, so that a refresh stays in flight until the returned call.
    gate: Promise.resolve(),
    hold() {
      let release = () => {};
      host.gate = new Promise<void>((resolve) => (release = resolve));
      return release;
    },
  };
  const cred = (accessToken: string, expiresAt: number) =>
    JSON.stringify({ claudeAiOauth: { accessToken, expiresAt } });
  vi.spyOn(Date, "now").mockImplementation(() => host.now);
  vi.stubGlobal("$metrix", {
    ...$metrix,
    platform: "darwin",
    secret: (name: string) => (name === "claude" ? host.secret : ""),
    readFile: async (path: string) => {
      if (path.includes("codex")) await host.gate;
      if (!path.includes("claude")) throw new Error("ENOENT");
      host.log.push("file");
      return cred("file", 1);
    },
    readCredential: async () => {
      host.log.push("keychain");
      return cred("keychain", host.now + 3_600_000);
    },
  });
  vi.stubGlobal("fetch", async () => {
    host.log.push("api");
    host.now += host.latency;
    return host.status === 200
      ? Response.json({ five_hour: { utilization: host.used, resets_at: host.resetsAt } })
      : new Response("", { status: host.status });
  });
  vi.stubGlobal(
    "Notification",
    class {
      constructor(title: string) {
        host.sent.push(title);
      }
    },
  );
  state.resetRelayStateForTest([]);
  state.syncInputs({});
  live = true;
  return host;
}

const MINUTE = 60_000;
const FETCH = ["file", "keychain", "api"];
const claudeItem = () => state.items.find((item) => item.id === "claude")!;
const idle = () => vi.waitFor(() => assert.equal(state.loading, false));

test("reuses a fresh Claude result and fetches again one interval after the fetch began", async () => {
  const { event, scheduled } = await import("../src/index.ts");
  const host = claudeCacheHost();
  host.latency = 500;
  let began = host.now;
  await scheduled({ inputs: {}, reason: "initial" });
  assert.deepEqual(host.log.splice(0), FETCH);

  host.now = began + 5 * MINUTE - 1000;
  host.used = 20;
  await scheduled({ inputs: {}, reason: "interval" });
  assert.deepEqual(host.log, []);
  assert.equal(claudeItem().status, "ok");
  assert.equal(claudeItem().windows[0]?.used, 10);
  assert.equal(claudeItem().updatedAt, began + 500);
  assert.equal(state.updatedAt, began + 500);

  // The result arrived 500 ms after the fetch began, but the next tick must not wait for that.
  began += 5 * MINUTE;
  host.now = began;
  await scheduled({ inputs: {}, reason: "interval" });
  assert.deepEqual(host.log.splice(0), FETCH);
  assert.equal(claudeItem().windows[0]?.used, 20);
  assert.equal(claudeItem().updatedAt, began + 500);

  // Delays differ between ticks, so one can measure a little less than an interval.
  host.now = began + 5 * MINUTE - 20;
  await scheduled({ inputs: {}, reason: "interval" });
  assert.deepEqual(host.log.splice(0), FETCH);

  // Expanding the panel is automatic too: a recent panel refresh still counts.
  host.now += 4 * MINUTE;
  await state.refresh();
  host.log.length = 0;
  host.now += 2 * MINUTE;
  await event("lifecycle", { type: "expand" });
  await idle();
  assert.deepEqual(host.log, []);
});

test("keeps the last Claude result on a failed refresh and retries on the next automatic one", async () => {
  const { scheduled } = await import("../src/index.ts");
  const host = claudeCacheHost();
  await scheduled({ inputs: {}, reason: "initial" });
  host.log.length = 0;

  // The panel buttons and the host's Refresh menu item both skip the cache.
  host.now += MINUTE;
  await state.refresh();
  assert.deepEqual(host.log.splice(0), FETCH);
  host.now += MINUTE;
  host.used = 30;
  await scheduled({ inputs: {}, reason: "manual" });
  assert.deepEqual(host.log.splice(0), FETCH);
  const success = host.now;

  const failed = () => {
    assert.equal(claudeItem().status, "error");
    assert.equal(claudeItem().windows[0]?.used, 30);
    assert.equal(claudeItem().updatedAt, success);
    assert.equal(state.updatedAt, success);
  };
  host.status = 500;
  host.now += MINUTE;
  await state.refresh();
  assert.deepEqual(host.log.splice(0), FETCH);
  failed();

  // A failure is not cached, although the last success is recent.
  host.now += MINUTE;
  await scheduled({ inputs: {}, reason: "interval" });
  assert.deepEqual(host.log.splice(0), FETCH);
  failed();

  host.status = 200;
  host.used = 40;
  host.now += MINUTE;
  await scheduled({ inputs: {}, reason: "interval" });
  assert.deepEqual(host.log.splice(0), FETCH);
  assert.equal(claudeItem().status, "ok");
  assert.equal(claudeItem().windows[0]?.used, 40);
  assert.equal(claudeItem().updatedAt, host.now);
});

test("drops the Claude result only on a Claude settings change or a stop", async () => {
  const { event, scheduled } = await import("../src/index.ts");
  const host = claudeCacheHost();
  const sync = (inputs: Record<string, unknown>) => scheduled({ inputs, reason: "inputs-changed" });
  const start = host.now;
  await sync({});
  host.log.length = 0;

  host.now += MINUTE;
  await sync({ codexAuth: "~/other/auth.json", displayMode: "remaining", trayStyle: "compact" });
  assert.deepEqual(host.log, []);
  assert.equal(claudeItem().status, "ok");
  assert.equal(claudeItem().updatedAt, start);
  assert.equal(state.updatedAt, start);
  // A lower reminder level applies to the cached result at once.
  assert.deepEqual(host.sent, []);
  await sync({ codexAuth: "~/other/auth.json", threshold: 5 });
  assert.deepEqual(host.log, []);
  assert.deepEqual(host.sent, ["Claude 10%"]);

  await event("lifecycle", { type: "stop" });
  await sync({ codexAuth: "~/other/auth.json" });
  assert.deepEqual(host.log.splice(0), FETCH);

  await sync({ claudeCredentials: "~/work/claude.json" });
  // A file that the user selected wins over the Keychain.
  assert.deepEqual(host.log.splice(0), ["file", "api"]);

  host.secret = "manual-token";
  await sync({ claudeCredentials: "~/work/claude.json" });
  assert.deepEqual(host.log.splice(0), ["api"]);
});

test("keeps the manual intent of a refresh queued behind another one", async () => {
  const host = claudeCacheHost();
  await state.refresh();
  host.log.length = 0;
  for (const [queued, expected] of [
    [[false], []],
    [[false, true, false], FETCH],
  ] as const) {
    const release = host.hold();
    const first = state.refresh(false);
    for (const manual of queued) void state.refresh(manual);
    release();
    await first;
    await idle();
    assert.deepEqual(host.log.splice(0), expected);
  }
});

test("keeps a manual request when a Codex settings change cancels its run", async () => {
  const { scheduled } = await import("../src/index.ts");
  const host = claudeCacheHost();
  await state.refresh();
  host.log.length = 0;
  const apiCalls = () => host.log.splice(0).filter((entry) => entry === "api").length;

  // A manual refresh waits behind an automatic run, or the cancelled run itself is manual.
  for (const queued of [true, false]) {
    host.now += MINUTE;
    const release = host.hold();
    const cancelled = state.refresh(!queued);
    if (queued) void state.refresh();
    const replacement = scheduled({
      inputs: { codexAuth: `~/codex-${queued}.json` },
      reason: "inputs-changed",
    });
    release();
    await Promise.all([cancelled, replacement]);
    await idle();
    // A cancelled manual run has made its own call before the replacement.
    assert.equal(apiCalls(), queued ? 1 : 2);
    assert.equal(claudeItem().updatedAt, host.now);

    // The request is used once.
    await state.refresh(false);
    assert.equal(apiCalls(), 0);
  }
});

test("sends no reminder from a reused result after its window has reset", async () => {
  const { scheduled } = await import("../src/index.ts");
  const host = claudeCacheHost();
  host.used = 80;
  // The window resets two minutes after the fetch.
  for (const [elapsed, sent] of [
    [MINUTE, ["Claude 80%"]],
    [2 * MINUTE, []],
    [3 * MINUTE, []],
  ] as const) {
    host.now += 60 * MINUTE; // A new quota cycle.
    host.resetsAt = host.now + 2 * MINUTE;
    await scheduled({ inputs: { threshold: 90 }, reason: "manual" });
    host.log.length = 0;

    host.now += elapsed;
    await scheduled({ inputs: { threshold: 75 }, reason: "inputs-changed" });
    assert.deepEqual(host.log, []);
    assert.deepEqual(host.sent.splice(0), sent);
    assert.equal(Boolean(state.activeNotchActivity()), sent.length > 0);
  }
});
