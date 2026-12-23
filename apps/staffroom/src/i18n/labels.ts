/**
 * Edit labels in the language of the moment. A label goes into the Project's undo history as plain text, in the language it was made in
 * (so a saved project keeps loading, whatever its labels). To show one in the current language after a switch, the text is read back
 * to the message it came from: every message of both languages is a candidate, a `{placeholder}` matches any text and its value is put
 * back into the current language's message. A text that is no message of the app (a label an agent wrote) is returned as it is.
 */
import { en } from "@audiorective/i18n/staffroom/en";
import { zh } from "@audiorective/i18n/staffroom/zh";
import type { Message, Params } from "@audiorective/i18n/staffroom/types";
import { translate, type Language, type MsgId } from "./index";

type Entry = { id: MsgId; names: string[]; re: RegExp };

const LANGS: readonly [Language, Record<string, Message>][] = [
  ["zh-Hant", zh as Record<string, Message>],
  ["en", en as Record<string, Message>],
];
/** Message ids whose text is made for the history first: they win when two messages read the same. */
const LABEL_AREAS = ["cmd.", "op.", "palette.", "marks.", "parts.", "key.", "meter.", "tempo.", "lyrics.", "analysis.", "proposal.", "menu."];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const forms = (m: Message): string[] => (typeof m === "string" ? [m] : [m.one, m.other]);

let exact: Map<string, MsgId[]> | undefined;
let patterns: Entry[] | undefined;

function build() {
  exact = new Map();
  patterns = [];
  for (const [, dict] of LANGS)
    for (const [id, message] of Object.entries(dict))
      for (const text of forms(message)) {
        const names: string[] = [];
        if (!/\{\w+\}/.test(text)) {
          const list = exact.get(text) ?? [];
          if (!list.includes(id as MsgId)) exact.set(text, [...list, id as MsgId]);
          continue;
        }
        const source = text
          .split(/(\{\w+\})/)
          .map((part) => {
            const m = /^\{(\w+)\}$/.exec(part);
            if (!m) return escape(part);
            names.push(m[1]!);
            return "(.+?)";
          })
          .join("");
        patterns.push({ id: id as MsgId, names, re: new RegExp(`^${source}$`) });
      }
}

const rank = (id: string) => {
  const at = LABEL_AREAS.findIndex((p) => id.startsWith(p));
  return at < 0 ? LABEL_AREAS.length : at;
};
const pick = (ids: readonly MsgId[]) => [...ids].sort((a, b) => rank(a) - rank(b))[0]!;

/** The message (and its filled-in values) that `label` is the text of, in either language; undefined when it is no message. */
export function messageOfLabel(label: string): { id: MsgId; params?: Params } | undefined {
  if (!exact || !patterns) build();
  const whole = exact!.get(label);
  if (whole) return { id: pick(whole) };
  const found: { id: MsgId; params: Params }[] = [];
  for (const { id, names, re } of patterns!) {
    const m = re.exec(label);
    if (!m) continue;
    const params: Params = {};
    names.forEach((name, i) => {
      const raw = m[i + 1]!;
      params[name] = /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
    });
    found.push({ id, params });
  }
  if (!found.length) return undefined;
  // The message that left the least to its placeholders is the one that was filled in (a template with a space before its value wins
  // over one without, for a text that has the space). Messages that read the same in the language of the label stay a tie: the first wins.
  const taken = (f: { params: Params }) => Object.values(f.params).reduce<number>((n, v) => n + String(v).length, 0);
  const least = Math.min(...found.map(taken));
  const close = found.filter((f) => taken(f) === least);
  const id = pick(close.map((f) => f.id));
  return close.find((f) => f.id === id);
}

/** The history label `label` as it reads in `lang`: read back to its message, with the values it was made with, in that language. */
export function labelIn(lang: Language, label: string): string {
  const found = messageOfLabel(label);
  if (!found) return label;
  const params = found.params && Object.fromEntries(Object.entries(found.params).map(([k, v]) => [k, typeof v === "string" ? valueIn(lang, v) : v]));
  return translate(lang, found.id, params);
}

/** A value inside a label may itself be a name from the catalogue (a drum piece, an instrument): read it back the same way. */
function valueIn(lang: Language, value: string): string {
  const whole = exact!.get(value);
  return whole ? translate(lang, pick(whole)) : value;
}
