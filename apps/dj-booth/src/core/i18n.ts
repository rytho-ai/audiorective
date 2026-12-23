// One string table, two languages. `t("deck.sync")` looks the key up in the active language, falls back to English, then to the key
// itself (and warns once, so a missing key shows in the console). DJ terms (CUE, SYNC, MASTER, FX ...) are written the same in both
// tables. Features add keys with `registerStrings`, normally by exporting `strings` from their index.ts (see core/features.ts), so a
// new key belongs in that feature’s table in apps/i18n/dj-booth. Keys are namespaced by the feature that owns them: "console.*", "settings.appearance.*" ...
import { settings, type Lang } from "./settings";

import type { Strings, StringTable } from "@audiorective/i18n/dj-booth/types";
export type { Strings, StringTable } from "@audiorective/i18n/dj-booth/types";

const tables: Record<Lang, Strings> = { en: {}, "zh-Hant": {} };
const warned = new Set<string>();

export function registerStrings(table: Partial<StringTable>) {
  Object.assign(tables.en, table.en);
  Object.assign(tables["zh-Hant"], table["zh-Hant"]);
}

/** Interpolates `{name}` placeholders. */
export function t(key: string, params?: Record<string, string | number>): string {
  const lang = settings.lang.value;
  let s = tables[lang][key] ?? tables.en[key];
  if (s === undefined) {
    if (!warned.has(key)) {
      warned.add(key);
      console.warn(`[i18n] missing key: ${key}`);
    }
    return key;
  }
  if (params) s = s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
  return s;
}

/** Keys in English that have no Traditional Chinese entry, and the reverse: a check for the smoke run and the README. */
export function missingKeys() {
  const en = Object.keys(tables.en);
  const zh = Object.keys(tables["zh-Hant"]);
  return { missingZh: en.filter((k) => !(k in tables["zh-Hant"])), missingEn: zh.filter((k) => !(k in tables.en)) };
}
export const languageNames: Record<Lang, string> = { en: "English", "zh-Hant": "Traditional Chinese" };

/** English text of a key, whatever the active language: tool names and descriptions stay stable across a language switch. */
export function tEn(key: string, params?: Record<string, string | number>): string {
  let s = tables.en[key] ?? key;
  if (params) s = s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
  return s;
}
