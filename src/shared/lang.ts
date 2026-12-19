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

export async function initLanguage(): Promise<void> {
  if (await $metrix.caniuse?.("app.locale")) {
    const locale = await $metrix.system("app.locale");
    appLanguage = /^zh(?:$|-(?:hans|cn|sg)(?:-|$))/i.test(locale) ? "zh" : "en";
  }
}

export function langOf(env: Env): Lang {
  const language = env.inputs.lang;
  return language === "zh" || language === "en" ? language : appLanguage;
}

export function t(lang: Lang, zh: string, en: string): string {
  return lang === "zh" ? zh : en;
}

export const SIGN_IN_AGAIN = "登录已过期，请运行 claude 重新登录";
export const TOKEN_EXPIRED = "令牌已过期，使用一次 Claude Code 即可续期";

// Errors are thrown without a language, so those that ask for an action are translated on display.
export function errorLabel(error: string | undefined, lang: Lang): string | undefined {
  if (error === SIGN_IN_AGAIN) return t(lang, error, "Sign-in expired. Run claude, then /login.");
  if (error === TOKEN_EXPIRED) return t(lang, error, "Token expired. Use Claude Code to renew it.");
  return error;
}
