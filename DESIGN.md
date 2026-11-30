# AI Usage Design

The panel inherits Metrix.Bar's native light and dark appearance with the host's glass material so the main overview, provider detail views, custom relay forms, screen notch, and desktop widgets share one consistent semantic palette (`accent`, `warning`, `danger`, `success`, `textMuted`).

The overview keeps built-in providers and custom relays in one compact list ordered by peak usage, comparing each quota with elapsed time in its reset window. Clicking any provider opens a secondary detail view featuring donut gauges, projected run-out or end-of-cycle estimates, a full-cycle trend chart (used vs. even pace vs. dashed forecast), 35-day SQLite past-period peak bars (with `localStorage` fallback), and every model or extra metric.

The tray shows the highest percentage from current quota samples, falling back to a configured relay balance when no percentage windows are active. The notch prioritizes the earliest-blocking window, adds an inline cycle trend chart in its expanded view, and briefly highlights projected run-outs. Widgets prioritize the earliest-blocking window across small, medium, and large layouts, embedding the blocking window's cycle trend chart on medium (1–2 windows) and large cards and falling back to relay balances when only wallet relays are configured.
