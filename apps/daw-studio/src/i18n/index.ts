/**
 * Messages for the two UI languages. Every user-visible string is a stable id in apps/i18n/daw-studio (zh/<area>.ts is the
 * source of truth, en/<area>.ts must cover the same ids); the code never compares or keys on the text itself.
 *
 *   t("transport.play")                    -> "播放" / "Play"
 *   t("transport.status", { tracks: 3 })   -> "3 軌" / "3 tracks"   (placeholders are {name}; English may give {one, other} chosen by `n`)
 *
 * `t` reads the language cell, so inside an effect it re-runs when the language changes. Code that builds its DOM once
 * is rebuilt by the shell (see mountShell): it remounts transport, view, dock and side panel on a language change and
 * then calls the `onLanguageApplied` hooks for the parts that live outside it (file menu, start screen).
 * A missing English message falls back to zh and warns once in the console (dev only).
 */
import { settings, type Language } from "../settings";
import { zh } from "@audiorective/i18n/daw-studio/zh";
import { en } from "@audiorective/i18n/daw-studio/en";
import type { Message, Params } from "@audiorective/i18n/daw-studio/types";

export type MsgId = keyof typeof zh;
export type { Params };

const DICTS: Record<Language, Partial<Record<MsgId, Message>>> = { "zh-Hant": zh, en };
const warned = new Set<string>();

function fill(text: string, params?: Params): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
}

/** Resolve `id` in an explicit language (tests, formatting outside a view). */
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

/** The text for `id` in the current language. Tracked: reading it inside an effect subscribes to the language. */
export const t = (id: MsgId, params?: Params): string => translate(settings.language.value, id, params);

/** Whether the catalogue has a message for `id` (an id built from data, such as a module type, may have none). */
export const hasMessage = (id: string): boolean => id in zh;

export const language = (): Language => settings.language.value;

/** The BCP-47 locale for Intl / toLocale*String in the current language. */
export const locale = (): string => (settings.language.value === "en" ? "en-US" : "zh-TW");

const hooks = new Set<() => void>();
/** Run `fn` after the shell has been rebuilt for a new language (for UI that lives outside the shell). Returns an unsubscribe. */
export function onLanguageApplied(fn: () => void): () => void {
  hooks.add(fn);
  return () => void hooks.delete(fn);
}
export function languageApplied(): void {
  for (const fn of [...hooks]) fn();
}

export { en, zh };
