# AI Usage

## Development

```sh
pnpm install
pnpm verify # runs pnpm check, pnpm test, and pnpm build
pnpm check
pnpm test
pnpm build
```

- Use the Node.js and pnpm versions declared in `package.json`. The build writes the importable bundle to `dist/aiusage.bar`.
- Run the output in Metrix.Bar. Validate `dist/aiusage.bar` with the host before publishing. Track the rebuilt `.bar` in this project's Git repository with its source.
- When verifying `dist/aiusage.bar` in Metrix.Bar on macOS or checking host runtime behavior (logs, quit/relaunch, `update-in-place.sh`, `env.reason`), read [docs/metrix-host.md](docs/metrix-host.md).
- To update an installed copy, quit Metrix.Bar and run `scripts/update-in-place.sh` (macOS, needs `jq`). It keeps the instance ID, settings, and widgets, and backs up the Metrix.Bar folder first. Importing the `.bar` in the app adds a second instance.
- Keep development tooling local to this project; the Worker has no external npm runtime dependencies. Keep credentials and development output out of Git.

## Conventions

- Use English for default documentation and UI text. Keep `README.zh-CN.md` and Simplified Chinese UI text current.
- Keep `README.md` and `README.zh-CN.md` focused on end users (what the dashboard can do, previews, installation and setup, permissions and privacy, and license). Keep development commands, API endpoint details, and internal implementation notes in `AGENTS.md` and [DESIGN.md](DESIGN.md).
- Set `homepage` in both `manifest.ts` (rendered into `dist/aiusage.bar`) and `package.json` to `https://github.com/miantiao-me/aiusage.bar`, and keep the GitHub repository Website URL set to `https://metrix.bar`.
- For README preview screenshots in `docs/`, prioritize supported visible UI surfaces (panel, notch, large widget, and other visible UI such as `tray.content`), ordered by rendered area (`width × height`) descending. Render 2x lossless WebP images from isolated mock fixtures in both English and Simplified Chinese, using `<picture>` light/dark sources for theme-aware surfaces and a single dark image for `notch`.
- Keep the dashboard ID, settings keys, and stored data compatible with existing installs. See [DESIGN.md](DESIGN.md) for expected behavior.
- License project code under Apache-2.0.

## Provider & Relay Endpoints

- **Gemini**: Code Assist quota buckets computed as `1 - remainingFraction`.
- **sub2api**: `GET /v1/usage` (subscription daily/weekly/monthly windows, API key quota, rate-limit windows, wallet balance).
- **new-api / one-api**: `GET /api/user/self` (with optional `New-Api-User` header), falling back to `/dashboard/billing/subscription` + `/dashboard/billing/usage` and `/api/usage/token`.
- **OpenRouter**: `GET /api/v1/key`, enriched with `GET /api/v1/credits` when available.
- **Generic relay**: `GET /v1/usage` (customizable endpoint path), parsing `remaining`, `quota`, and `balance` fields.
