export type BuiltinProviderId = "claude" | "codex" | "gemini" | "grok";
export type RelayType = "sub2api" | "newapi" | "openrouter" | "generic";
export type ProviderId = BuiltinProviderId | `relay:${string}`;
export type Status = "ok" | "error" | "missing" | "loading";
export type DisplayMode = "used" | "remaining";
export type TrayStyle = "rich" | "compact";

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

// A quota window: `span` is its length in ms when known, `name` scopes it to a
// model or feature, and `detail`/`remainingDetail` hold optional amount breakdowns.
export interface Window {
  key?: string;
  span?: number;
  name?: string;
  used: number;
  resetsAt?: number;
  detail?: string;
  remainingDetail?: string;
}

export interface ExtraMetric {
  id: string;
  labelZh: string;
  labelEn: string;
  value: string;
  /** Optional alternate label/value when displayMode is "remaining". */
  remainingLabelZh?: string;
  remainingLabelEn?: string;
  remainingValue?: string;
  /** Present when this metric has a cap and should render as a usage bar. */
  used?: number;
  tone?: "accent" | "warning" | "danger" | "muted";
  /** Structured balance for tray/widget fallback when a relay has no percent windows. */
  summary?: boolean;
}

export interface ProviderUsage {
  id: ProviderId;
  kind: "builtin" | "relay";
  name: string;
  status: Status;
  plan?: string;
  url?: string;
  relayId?: string;
  relayType?: RelayType;
  windows: Window[];
  extras?: ExtraMetric[];
  error?: string;
  hint?: string;
  updatedAt?: number;
  reportedAt?: number; // When the source reported usage, not when the dashboard read it.
}

export interface RelayConfig {
  id: string;
  type: RelayType;
  name: string;
  baseUrl: string;
  path: string;
  userId: string;
}

export interface CycleSample {
  ts: number;
  used: number;
}

export interface PastPeriod {
  cycle: number;
  used: number;
}

export interface WindowTrend {
  cycle: number;
  samples: CycleSample[];
  past: PastPeriod[];
}

export interface Forecast {
  full: boolean;
  rate: number;
  runsOutAt?: number;
  atReset: number;
}
