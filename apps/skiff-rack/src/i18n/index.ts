// One string table per language (en.ts, zh-hant.ts). `t("bar.undo")` looks the key up in the active language, falls back to English, then to the key
// itself (and warns once, so a missing key shows in the console). Keys are typed from the English table, so a typo is a compile error, and the
// zh-Hant table must have exactly the same keys (a type error here, and tests/i18n.test.ts). Hardware silkscreen on the module panels (CLOCK, VCO,
// FREQUENCY, V/OCT, IN, OUT ...) is not in the tables: like the printing on a real panel it reads the same in every language.
// The language is chosen once per page load: switching it saves the choice and reloads (the patch is autosaved first, see ui/settings.ts).
import { en } from "./en";
import { zhHant } from "./zh-hant";

export type Lang = "en" | "zh-Hant";
export type StringKey = keyof typeof en;
export type Params = Record<string, string | number>;

export const LANGS: readonly Lang[] = ["en", "zh-Hant"];
export const languageNames: Record<Lang, string> = { en: "English", "zh-Hant": "繁體中文" };
const KEY = "rack:lang";
const tables: Record<Lang, Record<string, string>> = { en, "zh-Hant": zhHant };

/** the browser's own language when nothing is saved: any Chinese is Traditional Chinese here, everything else English */
export function detectLang(languages: readonly string[] | undefined = typeof navigator === "undefined" ? undefined : navigator.languages): Lang {
  const first = languages?.[0] ?? "en";
  return /^zh/i.test(first) ? "zh-Hant" : "en";
}

function load(): Lang {
  try {
    const s = localStorage.getItem(KEY);
    if (s === "en" || s === "zh-Hant") return s;
  } catch {
    /* storage can be blocked (or absent, in a test): the browser's language decides */
  }
  return detectLang();
}

let current: Lang = load();
if (typeof document !== "undefined") document.documentElement.lang = current;

export const lang = (): Lang => current;
/** save the choice; the page reloads to apply it (the caller does that), so nothing here repaints */
export function saveLang(next: Lang) {
  current = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* the choice lasts for this page load only */
  }
}

const warned = new Set<string>();
const fill = (s: string, params?: Params) => (params ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m)) : s);

/** The text of a key in the active language; `{name}` placeholders are filled from `params`. */
export function t(key: StringKey, params?: Params): string {
  const s = tables[current][key] ?? tables.en[key];
  if (s === undefined) {
    if (!warned.has(key)) {
      warned.add(key);
      console.warn(`[i18n] missing key: ${key}`);
    }
    return key;
  }
  return fill(s, params);
}

/** English text of a key whatever the language: for what agents read (MCP) and for checks that must not move with a language switch */
export const tEn = (key: StringKey, params?: Params): string => fill(en[key], params);

/** A key with a count: `key.one` for 1, `key.other` otherwise; `{n}` is filled in. */
export function tn(base: string, n: number, params?: Params): string {
  return t(`${base}.${n === 1 ? "one" : "other"}` as StringKey, { n, ...params });
}

/** For a dynamic key (`skin.${id}`) */
export const tk = (key: string, params?: Params): string => t(key as StringKey, params);

/** Keys the English table has and Traditional Chinese lacks, and the reverse (tests/i18n.test.ts, and a quick look in the console). */
export function missingKeys() {
  const e = Object.keys(en),
    z = Object.keys(zhHant);
  return { missingZh: e.filter((k) => !(k in zhHant)), missingEn: z.filter((k) => !(k in en)) };
}

/** "12 s ago", "3 min ago" ... for a time in epoch ms */
export function ago(at: number): string {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return s < 60
    ? t("time.s", { n: s })
    : s < 3600
      ? t("time.min", { n: Math.round(s / 60) })
      : s < 86400
        ? t("time.h", { n: Math.round(s / 3600) })
        : t("time.d", { n: Math.round(s / 86400) });
}
