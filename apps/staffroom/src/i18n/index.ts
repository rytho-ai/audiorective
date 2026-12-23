/**
 * Messages for the two UI languages, in the shape daw-studio uses (apps/i18n/daw-studio): every user-visible string is a stable id,
 * zh/<area>.ts is the source of truth for the ids and en/<area>.ts must cover exactly the same ones (a type error otherwise, and
 * tests/i18n.test.ts). The code never compares or keys on the text itself.
 *
 *   t("top.new")                       -> "新樂譜" / "New score"
 *   t("status.measure", { n: 3 })      -> placeholders are {name}; English may give { one, other } chosen by `n`
 *
 * Staffroom draws its DOM imperatively, so it does not use daw-studio's reactive remount. Instead the language is one module value and a
 * switch calls the `onLanguageChange` hooks, which redraw: ui/language.ts re-applies the `data-i18n*` text of index.html, and main.ts
 * redraws the menus, panels, history and the score. The piece being edited is untouched by a switch.
 *
 * Choice: the saved one, else the browser language (zh-* is Traditional Chinese, anything else English). Edit labels that go into the
 * Project's undo history are stored as text in the language they were made in (so a saved project loads whatever its labels are); the
 * history list shows them in the current language by reading each back to its message (`historyLabel`, i18n/labels.ts). An agent's own
 * label is shown as it was written.
 */
import { languageNames } from "@audiorective/i18n/languages";
import { zh } from "@audiorective/i18n/staffroom/zh";
import { en } from "@audiorective/i18n/staffroom/en";
import { labelIn } from "./labels";
import type { Message, Params } from "@audiorective/i18n/staffroom/types";

export type Language = "zh-Hant" | "en";
export type MsgId = keyof typeof zh;
export type { Params };

/** The languages and how each names itself (always in its own words, so a person can find theirs). */
export const LANGUAGES: readonly { id: Language; name: string }[] = [
  { id: "en", name: languageNames.en },
  { id: "zh-Hant", name: languageNames["zh-Hant"] },
];
export const STORAGE_KEY = "staffroom.language";

const DICTS: Record<Language, Partial<Record<MsgId, Message>>> = { "zh-Hant": zh, en };
const warned = new Set<string>();

const isLanguage = (v: unknown): v is Language => v === "en" || v === "zh-Hant";

/** The language to start in: the saved choice, else the browser's (any zh-* is Traditional Chinese), else English. */
export function detectLanguage(
  storage: Pick<Storage, "getItem"> | undefined = browserStorage(),
  browser: readonly string[] = typeof navigator === "undefined" ? [] : [...(navigator.languages ?? []), navigator.language ?? ""],
): Language {
  try {
    const saved = storage?.getItem(STORAGE_KEY);
    if (isLanguage(saved)) return saved;
  } catch {
    /* blocked storage: fall through to the browser language */
  }
  const first = browser.find(Boolean);
  return first && /^zh\b/i.test(first) ? "zh-Hant" : "en";
}

function browserStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

let current: Language = detectLanguage();
if (typeof document !== "undefined") document.documentElement.lang = current;

const hooks = new Set<() => void>();

/** The language in use. */
export const language = (): Language => current;
/** The BCP-47 locale for Intl and toLocale*String in the current language. */
export const locale = (): string => (current === "en" ? "en-US" : "zh-TW");

/** Switch the language: save the choice, then run the hooks (they redraw). Does nothing when it is already the language. */
export function setLanguage(next: Language, storage: Pick<Storage, "setItem"> | undefined = browserStorage()): void {
  if (next === current) return;
  current = next;
  try {
    storage?.setItem(STORAGE_KEY, next);
  } catch {
    /* the choice lasts for this visit only */
  }
  if (typeof document !== "undefined") document.documentElement.lang = next;
  for (const fn of [...hooks]) fn();
}

/** Run `fn` after the language changed. Returns an unsubscribe. */
export function onLanguageChange(fn: () => void): () => void {
  hooks.add(fn);
  return () => void hooks.delete(fn);
}

function fill(text: string, params?: Params): string {
  return params ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m)) : text;
}

/** Resolve `id` in an explicit language (tests, and text that must not follow the switch). */
export function translate(lang: Language, id: MsgId, params?: Params): string {
  let msg = DICTS[lang][id];
  if (msg === undefined) {
    msg = zh[id] as Message | undefined;
    if ((import.meta as { env?: { DEV?: boolean } }).env?.DEV && !warned.has(`${lang}:${id}`)) {
      warned.add(`${lang}:${id}`);
      console.warn(`[i18n] missing ${lang} message "${id}"`);
    }
    if (msg === undefined) return String(id);
  }
  if (typeof msg !== "string") msg = params?.n === 1 ? msg.one : msg.other;
  return fill(msg, params);
}

/** The text for `id` in the current language. */
export const t = (id: MsgId, params?: Params): string => translate(current, id, params);

/** Whether the catalogue has a message for `id` (an id built from data may have none). */
export const hasMessage = (id: string): boolean => id in zh;

/** An edit label of the history (made by the app, in any language) in the current language; a label the app did not make is returned as it is. */
export function historyLabel(label: string): string {
  return labelIn(current, label);
}

export { en, zh };
