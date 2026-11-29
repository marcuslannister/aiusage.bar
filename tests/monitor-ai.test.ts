import assert from "node:assert/strict";
import { test, vi } from "vite-plus/test";
import { capture, click, find, host, nodes, text } from "./helpers.ts";
import type { ProviderUsage } from "../src/types.ts";

host();
let incoming: ProviderUsage[] = [];
vi.mock("../src/api.ts", () => ({
  BUILTIN_IDS: ["claude", "codex", "gemini", "grok"],
  NAMES: { claude: "Claude", codex: "Codex", gemini: "Gemini", grok: "Grok" },
  USAGE_URLS: {
    claude: "https://claude.ai/settings/usage",
    codex: "https://chatgpt.com/settings/usage?tab=overview",
    gemini: "https://gemini.google.com",
    grok: "https://grok.com",
  },
  loadAll: async () => incoming,
}));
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
  const body = text(renderPanel("en"));
  for (const name of ["Claude", "Codex", "Gemini", "Grok"]) assert.ok(body.includes(name));
  assert.match(text(widgetView("en").small), /Reading usage/);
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
  assert.match(text(panel).split("\n")[1]!, /Codex 5 小时 已用 5%/);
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
  assert.match(text(view.small), /用得快于时间进度/);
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

test("renders balance-only relay across panel, tray, notch, and widgets", async () => {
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
  assert.equal(trayView("zh").title, "$18.40");
  assert.match(text(renderPanel("zh")), /My Relay/);
  assert.match(text(renderPanel("zh")), /\$18\.40/);
  assert.match(text(widgetView("en").small), /\$18\.40/);
  assert.match(text(notchView("en").compact.trailing), /\$18\.40/);

  // Clicking the add button opens the relay form view.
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
});
