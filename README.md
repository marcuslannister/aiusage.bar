English | [简体中文](README.zh-CN.md)

# AI Usage for Metrix.Bar

Keep track of subscription quotas for **Claude Code, Codex, Gemini, and Grok** alongside your custom **AI relays (sub2api, new-api / one-api, OpenRouter, and generic)** from the menu bar, panel, screen notch, and desktop widgets in [Metrix.Bar](https://metrix.bar/). All credentials stay on your device.

|                                                                                                                      Panel                                                                                                                       |                       Notch                        |                                                                                                                      Widget (Large)                                                                                                                       |                                                                                                                   Menu Bar                                                                                                                   |
| :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | :------------------------------------------------: | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/overview-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/overview-light.webp" /><img alt="AI Usage panel" src="docs/overview-light.webp" /></picture> | <img alt="AI Usage notch" src="docs/notch.webp" /> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/widget-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/widget-light.webp" /><img alt="AI Usage large desktop widget" src="docs/widget-light.webp" /></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/tray-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/tray-light.webp" /><img alt="AI Usage rich menu bar" src="docs/tray-light.webp" /></picture> |

## What You Can Do

- **Watch AI subscriptions in one place**: See 5-hour and weekly limits, model-specific windows, plan tiers, extra usage spend, and credit balances across **Claude Code**, **Codex**, **Gemini**, and **Grok** — sorted automatically by highest usage so bottlenecks stay at the top.
- **Add your own AI relays**: Manage **sub2api**, **new-api / one-api**, **OpenRouter**, and custom usage endpoints right inside the panel (`Cmd/Ctrl+N`) to monitor daily/weekly/monthly quotas, rate limits, reset times, and wallet balances.
- **Spot burn-rate spikes early**: Every quota window displays a 7-day sparkline, an elapsed-time marker with an “Ahead” pace warning, and projected run-out times on hover.
- **Stay informed anywhere on your screen**: Glance at top usage in the menu bar, expand the screen notch (Metrix.Bar Plus), pin desktop widgets, and get a quiet reminder once per cycle when usage crosses your threshold (default 90%). Clicking a service or notification jumps straight to its usage page.

## Install & Setup

1. Requires **Metrix.Bar 0.4.0+**. Download [aiusage.bar](dist/aiusage.bar?raw=1) and import it into [Metrix.Bar](https://metrix.bar/).
2. Sign in with the AI tools you already use — connected accounts are detected automatically:
   - **Claude Code**: Automatically reads your existing Claude Code login (macOS Keychain or `~/.claude/.credentials.json`). You can also paste an access token or credentials JSON in dashboard settings; tokens with a refresh token renew automatically. The dashboard never renews Claude Code's own Keychain token; use Claude Code once to renew it.
     - To avoid Claude Keychain prompts, turn on **Use only Claude Code status line data**. This requires a status line script that saves `rate_limits.five_hour` and `rate_limits.seven_day` as top-level `five_hour` and `seven_day` fields in `~/.cache/claude-code/rate-limits.json`, with `updated_at` in Unix seconds. The panel shows the file’s update time. Usage changes only when the script writes new figures. Expired windows disappear. AI Usage never falls back to Claude credentials or the Claude API in this mode.
   - **Codex**: Run `codex login` once; reads `~/.codex/auth.json` and refreshes expired tokens automatically.
   - **Gemini**: Run `gemini` once and finish Google sign-in; reads `~/.gemini/oauth_creds.json`.
   - **Grok**: Run `grok` once; reads `~/.grok/auth.json`.
3. **Custom relays**: Click **+** in the panel top bar (`Cmd/Ctrl+N`), choose a relay type, enter the base URL and API key, and approve the per-site network prompt. Removing a relay automatically revokes its unused network permission.

Data refreshes every 5 minutes, and expanding the panel after 5 minutes triggers a fresh check.

## Privacy & Permissions

- **Credentials stay local**: Manual tokens and custom relay API keys are stored in your OS Keychain via Metrix.Bar secrets. Local CLI login files (`~/.claude/.credentials.json`, `~/.codex/auth.json`, `~/.gemini/oauth_creds.json`, `~/.grok/auth.json`) and Claude Code's macOS Keychain item are read locally only to query their official usage endpoints.
- **Scoped network access**: Connects only to official usage endpoints for Claude Code, Codex, Gemini, Grok, OpenRouter, and the custom relay domains you explicitly add and approve.
- **Notifications & links**: Sends optional threshold reminders (set threshold to `0` to disable) and opens the provider's usage page in your browser when clicked.

## License

[Apache-2.0](LICENSE).
