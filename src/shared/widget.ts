import { h, type Tone, type VNode } from "./kit.ts";

// System widgets accept only a display subset of the panel components and are
// never redrawn as time passes: times are absolute, nothing is interactive.

export type Family = "small" | "medium" | "large";
export type WidgetColor = "primary" | "secondary" | "accent" | "success" | "warning" | "error";

const TONE_COLOR: Record<Tone, WidgetColor> = {
  success: "success",
  warning: "warning",
  danger: "error",
  accent: "accent",
  muted: "secondary",
};

export function wColor(tone: Tone): WidgetColor {
  return TONE_COLOR[tone];
}

export function widgets(build: (family: Family) => VNode): Record<Family, VNode> {
  return { small: build("small"), medium: build("medium"), large: build("large") };
}

export function wText(text: string, props: Record<string, unknown> = {}): VNode {
  return h("Text", { text, maxLines: 1, ...props });
}

// Semantic colors rasterize gray in widget icons, so tinted icons need hex.
export function wIcon(svg: string, size = 14, color?: string): VNode {
  return h("Icon", { svg, size, ...(color ? { color } : {}) });
}

// `color` is the dashboard's brand hex, matching its app icon.
export function wHeader(
  svg: string,
  title: string,
  trailing?: VNode | null,
  color?: string,
  minHeight?: number,
): VNode {
  return h(
    "Row",
    { gap: 6, alignItems: "center", ...(minHeight ? { height: minHeight } : {}) },
    wIcon(svg, 14, color),
    wText(title, { fontSize: 13, fontWeight: 600 }),
    h("Spacer"),
    trailing ?? null,
  );
}

// Loading, failure and setup share one quiet layout under the header.
export function wNote(header: VNode, message: string, detail?: string): VNode {
  return h(
    "Column",
    { gap: 6 },
    header,
    h("Spacer"),
    wText(message, { fontSize: 13, fontWeight: 600, maxLines: 2 }),
    detail ? wText(detail, { fontSize: 11, color: "secondary", maxLines: 3 }) : null,
    h("Spacer"),
  );
}

export function wRing(used: number, color: WidgetColor, size: number): VNode {
  const value = Math.max(0, Math.min(100, used));
  return h("Chart", {
    type: "pie",
    width: size,
    height: size,
    innerRadius: 0.72,
    data: [
      { value: Math.max(value, 0.001), color },
      { value: Math.max(100 - value, 0.001), color: "#8080803d" },
    ],
  });
}

export function wBar(label: string, value: string, fraction: number, color: WidgetColor): VNode {
  return h(
    "Column",
    { gap: 4 },
    h(
      "Row",
      { gap: 6 },
      wText(label, { fontSize: 12 }),
      h("Spacer"),
      wText(value, { fontSize: 12, fontWeight: 600 }),
    ),
    h("Progress", { value: Math.max(0, Math.min(1, fraction)), color }),
  );
}
