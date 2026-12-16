import { ago, clock, formatDateTime } from "./format.ts";
import { ICON_NAMES, SVG_BODIES, type IconName } from "./icons.ts";
import { t, type Lang } from "./lang.ts";

export type { IconName };
export type { Lang, Env } from "./lang.ts";
export { currentLang, langOf, setInputLanguage, t } from "./lang.ts";
export {
  ago,
  clock,
  formatDate,
  formatDateTime,
  num,
  percent,
  when,
  zonedParts,
} from "./format.ts";
export { abortInflightRequests, fetchWithTimeout, sanitizeErrorText } from "./http.ts";
export { readJSON, writeJSON } from "./storage.ts";

export type Tone = "success" | "warning" | "danger" | "accent" | "muted";

export type Child = VNode | string | number | boolean | null | undefined;

export interface VNode {
  type: string;
  props?: Record<string, unknown>;
  key?: string;
  children?: Child[];
}

export function h(
  type: string,
  props?: Record<string, unknown> | null,
  ...children: (Child | Child[])[]
): VNode {
  return {
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child): child is Child => child !== null && child !== undefined && child !== false),
  };
}

export function T(text: string, props: Record<string, unknown> = {}): VNode {
  return h("Text", { text, ...props });
}

const SVG_OPEN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">';

export function iconSvg(name: keyof typeof SVG_BODIES): string {
  return SVG_OPEN + SVG_BODIES[name] + "</svg>";
}

export function Icon(name: IconName, size = 14, color?: string): VNode {
  const inline = (SVG_BODIES as Partial<Record<IconName, string>>)[name];
  return h("Icon", {
    ...(inline ? { svg: SVG_OPEN + inline + "</svg>" } : { name: ICON_NAMES[name] }),
    width: size,
    height: size,
    ...(color ? { textColor: color } : {}),
  });
}

const TONE_HEX: Record<Tone, string> = {
  success: "#22c55e",
  warning: "#f59e0b",
  danger: "#ef4444",
  accent: "#737373",
  muted: "#9ca3af",
};

const TONE_TEXT: Record<Tone, string> = {
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
  accent: "text-text",
  muted: "text-textMuted",
};

const TONE_TOKEN: Record<Tone, string> = {
  success: "success",
  warning: "warning",
  danger: "danger",
  accent: "text",
  muted: "textMuted",
};

// Theme token for panel drawing, so each dashboard's theme supplies the hue.
// Tray icons and widget icons still need hex.
export function toneToken(tone: Tone): string {
  return TONE_TOKEN[tone];
}

export function toneHex(tone: Tone): string {
  return TONE_HEX[tone];
}

export function toneText(tone: Tone): string {
  return TONE_TEXT[tone];
}

// Quiet by default: secondary actions such as refresh stay out of the way until
// hovered. `strong` keeps a filled target for primary controls.
export function iconButton(
  name: IconName,
  onClick: () => void,
  options: {
    key?: string;
    label?: string;
    tooltip?: string;
    disabled?: boolean;
    size?: number;
    strong?: boolean;
    spin?: boolean;
    color?: string;
  } = {},
): VNode {
  const size = Math.max(28, options.size ?? 28);
  const iconSize = options.strong ? Math.min(18, Math.round(size * 0.54)) : 15;
  const inline = (SVG_BODIES as Partial<Record<IconName, string>>)[name];
  const busy = Boolean(options.spin);
  const disabled = Boolean(options.disabled || busy);
  const animateSpin = busy && !prefersReducedMotion();
  const iconNode = animateSpin
    ? h("Icon", {
        ...(inline ? { svg: SVG_OPEN + inline + "</svg>" } : { name: ICON_NAMES[name] }),
        width: iconSize,
        height: iconSize,
        textColor: options.color ?? "textMuted",
        keyframes: {
          duration: 900,
          repeat: -1,
          ease: "linear",
          frames: [
            { at: 0, rotate: 0 },
            { at: 1, rotate: 360 },
          ],
        },
      })
    : Icon(name, iconSize, options.color ?? (options.strong ? undefined : "textMuted"));

  return h(
    "ButtonBase",
    {
      ...(options.key ? { key: options.key } : {}),
      width: size,
      height: size,
      center: true,
      label: options.label ?? options.tooltip ?? name,
      disabled,
      dimDisabled: !animateSpin,
      focusRingColor: "text",
      tooltip: options.tooltip,
      tw: `${options.strong ? "rounded-xl bg-surface" : "rounded-lg"} shrink-0 ${
        disabled
          ? "cursor-default"
          : "cursor-pointer hover:bg-surfaceHover active:bg-surfacePressed focus-visible:bg-surfacePressed"
      }`,
      ...(disabled ? {} : { onClick }),
    },
    iconNode,
  );
}

export function segments<Value extends string>(options: {
  key: string;
  label: string;
  value: Value;
  items: { value: Value; label: string }[];
  width: number;
  disabled?: boolean;
  onChange: (value: Value) => void;
}): VNode {
  const { key, label, items, width, disabled = false } = options;
  const selected = items.findIndex((item) => item.value === options.value);
  return h(
    "SegmentedBase",
    {
      key,
      label,
      value: selected,
      disabled,
      onChange: (index: number) => {
        const item = items[index];
        if (item && !disabled) options.onChange(item.value);
      },
    },
    h(
      "Part",
      { name: "track", tw: "p-0.5 rounded-md border border-border bg-surface" },
      ...items.map((item, index) => {
        const active = index === selected;
        return h(
          "Part",
          {
            name: "segment",
            index,
            label: item.label,
            width,
            height: 24,
            focusRingColor: "text",
            focusRingOffset: 0,
            tw: `rounded px-1 ${active ? "bg-text" : ""} ${disabled ? "" : active ? "cursor-pointer hover:opacity-90 active:opacity-80" : "cursor-pointer hover:bg-surfaceHover active:bg-surfacePressed"}`,
          },
          T(item.label, {
            tw: "text-[11px] font-medium truncate",
            textColor: active ? "background" : "text",
          }),
        );
      }),
    ),
  );
}

export function actionButton(
  key: string,
  label: string,
  onClick: () => void,
  disabled = false,
  kind: "primary" | "secondary" | "danger" = "primary",
): VNode {
  const primary = kind === "primary";
  const ink = primary ? "background" : kind === "danger" ? "danger" : "text";
  return h(
    "ButtonBase",
    {
      key,
      label,
      disabled,
      height: 30,
      focusRingColor: "text",
      tw: `px-3 rounded-md border gap-1.5 ${primary ? "bg-text border-text min-w-[82px]" : "border-border"} ${disabled ? "" : primary ? "cursor-pointer hover:opacity-90 active:opacity-80" : "cursor-pointer hover:bg-surfaceHover active:bg-surfacePressed"}`,
      ...(disabled ? {} : { onClick }),
    },
    kind === "danger" ? Icon("trash", 13, ink) : null,
    T(label, { tw: "text-[12px] font-medium", textColor: ink }),
  );
}

// Each dashboard has its own look: a dark and a light built-in theme that follow
// the system appearance.
export interface Look {
  dark: string;
  light: string;
}

interface MediaQuery {
  matches: boolean;
  addEventListener?: (type: "change", listener: () => void) => void;
  removeEventListener?: (type: "change", listener: () => void) => void;
}

let darkQuery: MediaQuery | null | undefined;
let motionQuery: MediaQuery | null | undefined;
const onMediaChange = () => $metrix.invalidate();

export function bindMediaListeners(): void {
  const media = (globalThis as { matchMedia?: (query: string) => MediaQuery }).matchMedia;
  if (darkQuery === undefined) {
    darkQuery = media ? media("(prefers-color-scheme: dark)") : null;
    darkQuery?.addEventListener?.("change", onMediaChange);
  }
  if (motionQuery === undefined) {
    const rawMotion = media ? media("(prefers-reduced-motion: reduce)") : null;
    // Ignore shared mock objects returned for all matchMedia queries in tests.
    motionQuery = rawMotion && rawMotion !== darkQuery ? rawMotion : null;
    motionQuery?.addEventListener?.("change", onMediaChange);
  }
}

export function unbindMediaListeners(): void {
  darkQuery?.removeEventListener?.("change", onMediaChange);
  motionQuery?.removeEventListener?.("change", onMediaChange);
  darkQuery = undefined;
  motionQuery = undefined;
}

export function prefersDark(): boolean {
  bindMediaListeners();
  return darkQuery?.matches ?? true;
}

export function prefersReducedMotion(): boolean {
  bindMediaListeners();
  return motionQuery?.matches ?? false;
}

export function panel(
  width: number,
  height: number | null,
  look: Look | null,
  children: Child[],
  extraProps: Record<string, unknown> = {},
): VNode {
  const shell = {
    preferredWidth: width,
    ...(height !== null ? { preferredHeight: height } : {}),
    tw: "size-full min-w-0 min-h-0 bg-background text-text",
    ...extraProps,
  };
  const body = h("Column", { safeArea: true, tw: "size-full min-w-0 min-h-0" }, ...children);
  if (!look) return h("Column", shell, body);
  return h("Themed", { theme: prefersDark() ? look.dark : look.light, ...shell }, body);
}

export interface Status {
  text: string;
  tone?: Tone;
  tooltip?: string;
}

// The status line under the title is the dashboard's answer, not metadata.
export function topbar(
  title: string,
  status: Status | null,
  actions: Child[] = [],
  leading: Child[] = [],
  badge?: Child,
  titleLeading?: Child,
): VNode {
  const hasLeading = leading.some((item) => Boolean(item));
  const hasActions = actions.some((item) => Boolean(item));
  return h(
    "Row",
    {
      tw: `items-center gap-2 pt-3 pb-2 shrink-0 ${hasLeading ? "pl-2.5" : "pl-4"} ${hasActions ? "pr-2.5" : "pr-4"}`,
    },
    ...leading,
    h(
      "Column",
      { tw: "flex-1 min-w-0 gap-0.5" },
      h(
        "Row",
        { tw: "items-center gap-1.5 min-w-0" },
        titleLeading ?? null,
        T(title, { tw: "text-[15px] font-semibold leading-tight truncate" }),
        badge ?? null,
      ),
      status?.text
        ? T(status.text, {
            tw: `text-[12px] truncate ${toneText(status.tone ?? "muted")}`,
            ...(status.tooltip ? { tooltip: status.tooltip } : {}),
          })
        : null,
    ),
    ...actions,
  );
}

export function divider(inset = 16): VNode {
  return h("Column", { tw: "h-px bg-border shrink-0", margin: [0, inset] });
}

export function section(title: string, trailing?: Child): VNode {
  return h(
    "Row",
    { tw: "items-center px-4 pt-3 pb-1 shrink-0" },
    T(title, { tw: "flex-1 text-[11px] font-medium text-textMuted" }),
    trailing ?? null,
  );
}

export function row(
  options: { key: string; label: string; tooltip?: string; onClick?: () => void },
  ...children: Child[]
): VNode {
  return h(
    options.onClick ? "ButtonBase" : "Row",
    {
      key: options.key,
      label: options.label,
      fontWeight: 400,
      tw: `flex-row items-center gap-3 px-4 py-2 min-w-0 ${options.onClick ? "cursor-pointer hover:bg-surfaceHover active:bg-surfacePressed focus-visible:bg-surfacePressed" : ""}`,
      ...(options.tooltip ? { tooltip: options.tooltip } : {}),
      ...(options.onClick ? { onClick: options.onClick } : {}),
    },
    ...children,
  );
}

export function dot(tone: Tone, size = 8): VNode {
  return h("Box", {
    width: size,
    height: size,
    radius: size / 2,
    background: toneToken(tone),
    tw: "shrink-0",
  });
}

// `elapsed` marks how much of the window has passed: a fill beyond the tick
// is being used faster than it refills.
export function usageBar(used: number, tone: Tone, elapsed: number | null = null): VNode {
  return h(
    "Box",
    { height: 5, fillWidth: true },
    h("Box", {
      absolute: true,
      top: 0,
      left: 0,
      height: 5,
      widthPercent: 100,
      background: "text",
      opacity: 0.14,
    }),
    used > 0
      ? h("Box", {
          absolute: true,
          top: 0,
          left: 0,
          height: 5,
          widthPercent: Math.max(1, Math.min(100, used)),
          background: toneToken(tone),
        })
      : null,
    elapsed === null
      ? null
      : h(
          "Box",
          {
            absolute: true,
            top: -3,
            height: 11,
            width: 3,
            leftPercent: Math.max(0, Math.min(97, elapsed)),
            background: "background",
          },
          h("Box", {
            absolute: true,
            top: 0,
            left: 1,
            width: 1,
            height: 11,
            background: "textMuted",
          }),
        ),
  );
}

// One shape for every "connect first" state: what it does, one way forward.
export function setup(options: {
  icon: IconName;
  title: string;
  body: string;
  action?: { label: string; onClick: () => void };
}): VNode {
  return h(
    "Column",
    { tw: "grow min-h-0 items-center justify-center gap-2 px-8 py-6" },
    Icon(options.icon, 24, "textMuted"),
    T(options.title, { tw: "text-[14px] font-semibold text-center" }),
    T(options.body, { tw: "text-[12px] text-textMuted text-center leading-snug" }),
    options.action ? actionButton("setup", options.action.label, options.action.onClick) : null,
  );
}

export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function freshness(updatedAt: number, interval: number, lang: Lang) {
  const stale = updatedAt > 0 && Date.now() - updatedAt > interval * 2;
  return {
    stale,
    text: updatedAt
      ? `${stale ? t(lang, "数据已过期 · ", "Stale · ") : ""}${ago(updatedAt, lang)}`
      : t(lang, "尚未更新", "Not updated yet"),
    tooltip: updatedAt ? formatDateTime(updatedAt, lang) : "",
    time: updatedAt ? clock(updatedAt) : "—",
  };
}

export function splitSeries(
  points: { x: number; y: number | null }[],
): { x: number; y: number }[][] {
  const runs: { x: number; y: number }[][] = [];
  let current: { x: number; y: number }[] = [];
  for (const point of points) {
    if (point.y !== null && Number.isFinite(point.y)) current.push({ x: point.x, y: point.y });
    else if (current.length) {
      runs.push(current);
      current = [];
    }
  }
  if (current.length) runs.push(current);
  return runs;
}
