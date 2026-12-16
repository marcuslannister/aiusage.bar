export type Lang = "zh" | "en";

export interface Env {
  inputs: Record<string, unknown>;
  reason?: string;
  viewport?: {
    width: number;
    height: number;
    titleBar: { height: number; left: number; right: number };
  };
}

let appLanguage: Lang = "en";
let inputLanguage: Lang | null = null;

export async function initLanguage(): Promise<void> {
  try {
    if (await $metrix.caniuse?.("app.locale")) {
      const locale = await $metrix.system("app.locale");
      if (typeof locale === "string" && locale) {
        appLanguage = /^zh(?:$|[-_](?:hans|cn|sg)(?:[-_]|$))/i.test(locale) ? "zh" : "en";
      }
    }
  } catch {
    // Keep existing language when host locale lookup is unavailable or fails.
  }
}

export function setInputLanguage(value: unknown): void {
  inputLanguage = value === "zh" || value === "en" ? value : null;
}

export function currentLang(): Lang {
  return inputLanguage ?? appLanguage;
}

export function langOf(env: Env): Lang {
  const language = env.inputs.lang;
  return language === "zh" || language === "en" ? language : appLanguage;
}

export function t(lang: Lang, zh: string, en: string): string {
  return lang === "zh" ? zh : en;
}
