import { iconDataUri, languageInput, REFRESH_MS, type BarManifest } from "./src/shared/manifest.ts";

const mark = iconDataUri(
  `<path d="M4.2 15a8 8 0 1 1 15.6 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
   <path d="M12 12l3.6-2.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
   <circle cx="12" cy="12" r="1.4" fill="currentColor"/>`,
  "currentColor",
);

const manifest: BarManifest = {
  id: "aiusage",
  title: "AI Usage",
  version: "0.4.2",
  minAppVersion: "0.6.0",
  description:
    "Track Claude, Codex, Gemini, Grok, and custom AI relays (sub2api, new-api/one-api, OpenRouter) in one view.",
  locales: {
    "zh-Hans": {
      title: "AI 用量",
      description:
        "一屏查看 Claude、Codex、Gemini、Grok 及自定义 AI 中转站（sub2api、new-api/one-api、OpenRouter）的额度与余额。",
    },
  },
  icon: mark,
  category: "ai",
  refresh: `${REFRESH_MS / 60_000}m`,
  material: "solid",
  openMode: "flyout",
  windowStyle: "standard",
  widget: true,
  notch: true,
  pauseOnBattery: true,
  homepage: "https://github.com/miantiao-me/aiusage.bar",
  license: "Apache-2.0",
  permissions: {
    network: [
      "https://api.anthropic.com",
      "https://platform.claude.com",
      "https://chatgpt.com",
      "https://auth.openai.com",
      "https://cloudcode-pa.googleapis.com",
      "https://cli-chat-proxy.grok.com",
      "https://openrouter.ai",
    ],
    file: [
      "{{ inputs.claudeCredentials }}",
      "~/.cache/claude-code/rate-limits.json",
      "{{ inputs.codexAuth }}",
      "~/.gemini/oauth_creds.json",
      "~/.grok/auth.json",
    ],
    credential: [
      { service: "Claude Code-credentials", account: "{{ user.name }}" },
      { service: "Claude Code-credentials", account: "claude-code-user" },
    ],
  },
  inputs: [
    languageInput,
    {
      name: "claudeStatusLine",
      type: "bool",
      label: "Use only Claude Code status line data",
      default: false,
      help: "Read ~/.cache/claude-code/rate-limits.json instead of Claude credentials. Requires a status line script that writes this file.",
      zh: {
        label: "仅读取 Claude Code 状态栏用量",
        help: "读取 ~/.cache/claude-code/rate-limits.json，不读取 Claude 凭据。需要先配置状态栏脚本来写入此文件。",
      },
    },
    {
      name: "claudeCredentials",
      type: "file",
      label: "Claude Credentials File",
      default: "~/.claude/.credentials.json",
      help: "OAuth credentials from Claude Code. On macOS, Metrix.Bar can also read Claude Code's Keychain item automatically.",
      zh: {
        label: "Claude 凭据文件",
        help: "Claude Code 的 OAuth 凭据文件。在 macOS 上，Metrix.Bar 也会自动读取 Claude Code 的钥匙串项目。",
      },
    },
    {
      name: "claude",
      type: "secret",
      label: "Claude Credentials Override",
      placeholder: "access token or credentials JSON",
      help: "Optional manual override stored in the system credential store. Takes priority over the file and Keychain.",
      zh: {
        label: "Claude 凭据（手动覆盖）",
        placeholder: "access token 或 credentials JSON",
        help: "可选，粘贴 Claude access token 或 credentials JSON；仅保存在系统钥匙串，优先于文件和钥匙串自动读取。",
      },
    },
    {
      name: "codexAuth",
      type: "file",
      label: "Codex Auth File",
      default: "~/.codex/auth.json",
      help: "Login state from the Codex CLI (~/.codex/auth.json). Run codex login first.",
      zh: {
        label: "Codex 认证文件",
        help: "Codex CLI 的登录状态（~/.codex/auth.json），先运行 codex login 登录。",
      },
    },
    {
      name: "relayTokens",
      type: "secret",
      label: "Relay API Keys (managed)",
      help: "Managed automatically when adding or editing custom relay providers in the panel.",
      zh: {
        label: "中转站密钥（自动管理）",
        help: "在面板中添加或编辑自定义中转站时自动保存在系统钥匙串中，无需手动填写。",
      },
    },
    {
      name: "displayMode",
      type: "select",
      label: "Display metric",
      default: "used",
      help: "Show used quota or remaining balance/quota across the panel, menu bar, notch, and widgets.",
      zh: {
        label: "显示方式",
        help: "在面板、菜单栏、刘海屏和小组件中优先显示已用用量或剩余余额。",
      },
      options: [
        { value: "used", label: "Usage (used)", zh: "用量（已用）" },
        { value: "remaining", label: "Balance (remaining)", zh: "余额（剩余）" },
      ],
    },
    {
      name: "trayStyle",
      type: "select",
      label: "Menu bar style",
      default: "rich",
      help: "Rich shows each connected provider side by side with its icon and stacked 5h/7d values in the macOS menu bar (and provider name on Windows/Linux); Compact shows only the tightest value.",
      zh: {
        label: "菜单栏样式",
        help: "富信息在 macOS 菜单栏按服务依次横排图标与双周期（如 5h/7d）数值（Windows/Linux 附带服务简称）；极简仅显示最紧迫数值。",
      },
      options: [
        {
          value: "rich",
          label: "Rich (per-provider icons & values)",
          zh: "富信息（图标与双周期数值）",
        },
        { value: "compact", label: "Compact (value only)", zh: "极简（仅数值）" },
      ],
    },
    {
      name: "threshold",
      type: "integer",
      label: "Reminder at %",
      default: 90,
      help: "Notify once per reset cycle when a window reaches this percentage; 0 turns it off.",
      zh: {
        label: "提醒阈值 %",
        help: "任一窗口用量达到该百分比时提醒，每个重置周期一次，0 为关闭。",
      },
    },
    {
      name: "notchActivity",
      type: "bool",
      label: "Warn in the notch before a limit runs out",
      default: true,
      help: "Briefly bring AI Usage forward in the notch when current pace would exhaust a limit before reset or reach the reminder threshold.",
      zh: {
        label: "额度紧张时在刘海中短暂提醒",
        help: "按当前速度会在重置前用完额度或达到提醒阈值时，在刘海中短暂优先显示 AI 用量。",
      },
    },
  ],
  apis: [
    "app",
    "clipboard",
    "intl",
    "shell",
    "localStorage",
    "notification",
    "match-media",
    "sqlite",
  ],
  docs: `AI Usage

Monitor subscription quotas for Claude Code, Codex, Gemini, and Grok alongside custom AI relay balances and quotas in one compact panel, menu bar item, screen notch, and desktop widget.

Built-in providers:
- Claude: optionally reads only local status line usage. Otherwise, it reads Claude Code's macOS Keychain item or ~/.claude/.credentials.json automatically; optional manual token/JSON override is supported with automatic token refresh.
- Codex: reads ~/.codex/auth.json (configurable); refreshes expired tokens automatically and tracks primary, weekly, code review, additional limits, and credits.
- Gemini: reads ~/.gemini/oauth_creds.json after signing in with gemini.
- Grok: reads ~/.grok/auth.json after signing in with grok.

Details, trends & custom relays:
- Hover or click any provider to open its cascading detail popup (on Metrix.Bar 0.4.1+, or inline detail view on 0.4.0) with donut gauges, pace forecast, 100%→0% remaining trend vs. even pace, 35-day SQLite past periods, and every quota/extra metric.
- Switch between Usage (used) and Balance (remaining) in settings, the panel header, or the tray menu.
- Click + in the panel to add your own sub2api, new-api / one-api, OpenRouter, or generic relay endpoints.
- Network permissions are requested per origin on demand and revoked automatically when a relay is removed.
- Relay API keys are saved in the system credential store, never in plain localStorage.`,
  docsLocales: {
    "zh-Hans": `AI 用量 · 订阅配额与中转站余额

在一个紧凑的面板、菜单栏、刘海屏与桌面小组件中统一查看 Claude Code、Codex、Gemini、Grok 的订阅配额，以及自定义 AI 中转站的额度与余额。

内置服务：
- Claude：可选择仅读取本地状态栏用量。默认在 macOS 上自动读取 Claude Code 钥匙串或 ~/.claude/.credentials.json，在 Windows / Linux 上读取本地凭据文件；支持在设置中手动粘贴 token / credentials JSON 并自动刷新。
- Codex：读取 ~/.codex/auth.json（可自定义路径），过期自动刷新，支持主限额、周限额、代码审查、附加限额与积分余额。
- Gemini：读取 ~/.gemini/oauth_creds.json，需先运行 gemini 登录。
- Grok：读取 ~/.grok/auth.json，需先运行 grok 登录。

详情趋势与自定义中转站：
- 悬停或点击任意服务即可在旁弹出级联详情层（Metrix.Bar 0.4.1+，旧版自动回退页内详情），查看双圆环概览、耗尽预测、100%→0% 剩余趋势与均匀节奏对比图、本地 SQLite 35 天往期记录及全部限额明细。
- 可在设置、面板顶栏或托盘菜单中自由切换显示「用量（已用）」或「余额（剩余）」。
- 点击面板右上角「＋」即可添加自己的 sub2api、new-api / one-api、OpenRouter 或通用中转站。
- 新增站点时按需弹窗申请对应域名的网络权限，删除站点时自动回收不再使用的域名权限。
- 中转站 API Key 自动保存在系统钥匙串中，不以明文存入本地存储。`,
  },
};

export default manifest;
