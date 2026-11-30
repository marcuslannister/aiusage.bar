English | [简体中文](README.zh-CN.md)

# AI Usage

Monitor subscription quotas for **Claude Code, Codex, Gemini, and Grok** together with your own **AI relay endpoints (sub2api, new-api / one-api, OpenRouter, and generic)** in one compact panel, menu bar item, screen notch, and desktop widget. Credentials stay on your device.

|                                                                                                                      Panel                                                                                                                       |                       Notch                        |                                                                                                                      Widget (Large)                                                                                                                       |                                                                                                                   Menu Bar                                                                                                                   |
| :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | :------------------------------------------------: | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/overview-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/overview-light.webp" /><img alt="AI Usage panel" src="docs/overview-light.webp" /></picture> | <img alt="AI Usage notch" src="docs/notch.webp" /> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/widget-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/widget-light.webp" /><img alt="AI Usage large desktop widget" src="docs/widget-light.webp" /></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/tray-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/tray-light.webp" /><img alt="AI Usage rich menu bar" src="docs/tray-light.webp" /></picture> |

## What it shows

- **Claude Code** — 5-hour and weekly limits, model-scoped windows (`Opus`, `Sonnet`, `OAuth apps`), plan tier, and extra usage spend (`$used / $limit`).
- **Codex** — 5-hour and weekly limits, code review limits, additional rate limits, plan tier, and credit balance.
- **Gemini** — Code Assist quota buckets computed as `1 - remainingFraction`.
- **Grok** — credit usage from `grok`'s billing endpoint.
- **Custom relays** — add, edit, and remove your own relays directly in the panel:
  - **sub2api** (`GET /v1/usage`) — subscription windows (daily / weekly / monthly), API key quota, rate-limit windows with reset times, and wallet balance.
  - **new-api / one-api** (`GET /api/user/self` with automatic fallback to `/dashboard/billing/subscription` + `/dashboard/billing/usage`, plus `/api/usage/token`) — supports both system tokens (with optional `New-Api-User` ID) and subscription/API keys.
  - **OpenRouter** (`GET /api/v1/key`, with optional `/api/v1/credits` enrichment) — works out of the box with `https://openrouter.ai` or a custom proxy URL.
  - **Generic** (`GET /v1/usage`) — parses `remaining`, `quota`, and `balance` fields with customizable endpoint path.
- **Trends, notch & reminders** — each window keeps an hourly 7-day local history with an inline sparkline, an elapsed-time marker with “Ahead” pace warning, projected run-out tooltip, optional notch alerts (Metrix.Bar Plus), and a per-cycle threshold reminder (default 90%, 0 turns it off).

Connected providers with percentage windows are sorted by highest usage; balance-only relays appear right below. Clicking a provider opens its usage page or relay site; clicking a notification jumps straight to that service.

## Setup

1. **Claude Code** — works automatically on macOS via Claude Code's Keychain item (`Claude Code-credentials`) or reads `~/.claude/.credentials.json` (configurable in settings). You can also paste an access token or credentials JSON into the optional manual override; tokens with a refresh token renew automatically.
2. **Codex** — run `codex login`. Reads `~/.codex/auth.json` (configurable) and refreshes expired access tokens on demand.
3. **Gemini** — run `gemini` once and finish Google sign-in; reads `~/.gemini/oauth_creds.json`.
4. **Grok** — run `grok` once; reads `~/.grok/auth.json`.
5. **Custom relays** — click **+** in the panel top bar (`Cmd/Ctrl+N`), choose a relay type, enter the base URL and API key, and approve the per-origin network permission prompt. Removing a relay revokes its unused runtime origin permission automatically.

Refresh interval: 5 minutes. Expanding the panel after 5 minutes triggers a refresh.

## Permissions & privacy

| Resource                                                                                               | Why                                        |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `api.anthropic.com`, `platform.claude.com`                                                             | Claude Code usage and token refresh        |
| `chatgpt.com`, `auth.openai.com`                                                                       | Codex usage and token refresh              |
| `cloudcode-pa.googleapis.com`                                                                          | Gemini Code Assist quota                   |
| `cli-chat-proxy.grok.com`                                                                              | Grok credits                               |
| `openrouter.ai`                                                                                        | Default OpenRouter key & credits endpoint  |
| Custom relay origins                                                                                   | Requested per origin via Metrix.Bar 0.4.0+ |
| `Claude Code-credentials` (macOS Keychain)                                                             | Automatic read of Claude Code CLI login    |
| `~/.claude/.credentials.json`, `~/.codex/auth.json`, `~/.gemini/oauth_creds.json`, `~/.grok/auth.json` | Local CLI credentials                      |

Manual Claude overrides and custom relay API keys are stored in the system credential store via Metrix.Bar secrets, never in plain `localStorage`.

## Install

Requires **Metrix.Bar 0.4.0+**. Download [aiusage.bar](dist/aiusage.bar?raw=1) and import it into [Metrix.Bar](https://metrix.bar/).

## Development

Run these commands from this directory:

```sh
pnpm install
pnpm check
pnpm test
pnpm build
```

The build writes `dist/aiusage.bar`.

## License

[Apache-2.0](LICENSE).
