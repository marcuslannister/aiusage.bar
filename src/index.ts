import { initLanguage } from "./shared/lang.ts";
import { langOf, type Env } from "./shared/kit.ts";
import { handleNotificationClick, probeCapabilities, refresh, syncInputs } from "./state.ts";
import { notchView, renderPanel, trayView, widgetView } from "./views.ts";

const STALE_MS = 5 * 60_000;
let lastEnv: Env | undefined;
let lastFetch = 0;

export async function scheduled(env: Env): Promise<void> {
  lastEnv = env;
  syncInputs(env.inputs);
  await probeCapabilities();
  await refresh();
  lastFetch = Date.now();
}

export function render(env: Env) {
  syncInputs(env.inputs);
  const lang = langOf(env);
  return {
    tray: {
      ...trayView(lang),
      icon: "ri:speed-up-line",
    },
    panel: renderPanel(lang),
    widget: widgetView(lang),
    ...($metrix.platform === "linux" ? {} : { notch: notchView(lang) }),
  };
}

export async function event(
  name: string,
  payload?: { type?: string; tag?: string },
): Promise<void> {
  if (name === "lifecycle" && payload?.type === "start") {
    await initLanguage();
    await probeCapabilities();
  }
  if (name === "system" && payload?.type === "notification.click") {
    handleNotificationClick(payload.tag);
  }
  if (
    name === "lifecycle" &&
    payload?.type === "expand" &&
    lastEnv &&
    Date.now() - lastFetch > STALE_MS
  ) {
    void refresh();
  }
}

export default { scheduled, render, event };
