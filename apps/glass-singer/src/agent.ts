/** What an agent can do here: hand the two singers a piece of its own, as lyrics on notes or as notes and sounds. */
import type { McpTool } from "@audiorective/mcp/page";
import { fail, ok, readNotes, sounding } from "../../glass-kit/src/agent";
import type { Audio } from "./audio";
import { RANGE } from "./input";
import type { Song, Sung } from "./songs";
import type { LyricSyllable } from "./voice/lyrics/index.js";
import { CONSONANTS, isVowel } from "./voice/plan.js";
import type { Body } from "./voice/singer.js";

interface Page {
  audio: Audio;
  sing(song: Song): Promise<boolean>;
  stop(): void;
  current(): Record<string, unknown>;
}
interface AgentNote {
  midi: number;
  beats: number;
  text?: string;
  onset?: string[];
  nucleus?: string;
  coda?: string[];
}
const words = { type: "array", items: { type: "string" } };
const sounds = {
  type: "array",
  description: "One singer's notes in order, with IPA sounds. midi 0 is a rest: leave one of at least 0.3 beats before each new breath.",
  items: {
    type: "object",
    properties: {
      midi: { type: "number" },
      beats: { type: "number" },
      text: { type: "string" },
      onset: words,
      nucleus: { type: "string" },
      coda: words,
    },
    required: ["midi", "beats"],
  },
};
const lyrics = {
  type: "object",
  description:
    "One singer's words and melody: the singers read the words themselves. One syllable is one sounding note (a Chinese character, a kana, an English syllable).",
  properties: {
    lyrics: { type: "string" },
    notes: {
      type: "array",
      description: "[midi, beats] in order; midi 0 is a rest of at least 0.3 beats, which takes no syllable.",
      items: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
    },
  },
  required: ["lyrics", "notes"],
};
const part = { anyOf: [lyrics, sounds] };

/** What to do about notes this singer cannot reach. `notes`: [midi, what is sung on it]. */
function outOfRange(body: Body, notes: readonly (readonly [number, string])[]): string[] {
  const [low, high] = RANGE[body];
  const wrong = notes.flatMap(([midi, word], i) =>
    midi && (midi < low || midi > high)
      ? [`Note ${i + 1}${word ? ` (“${word}”)` : ""}: midi ${midi} is ${midi < low ? "below" : "above"} this singer (${low} to ${high}).`]
      : [],
  );
  if (!wrong.length) return [];
  const sung = notes.map(([midi]) => midi).filter(Boolean);
  const bottom = Math.min(...sung),
    top = Math.max(...sung);
  const fits = Array.from({ length: Math.max(0, high - top - (low - bottom) + 1) }, (_, i) => low - bottom + i);
  // whole octaves keep the key
  const best = [...fits].sort((a, b) => Number(a % 12 !== 0) - Number(b % 12 !== 0) || Math.abs(a) - Math.abs(b))[0];
  const advice =
    best === undefined
      ? `No transposition fits: the part spans ${bottom} to ${top}, wider than ${low} to ${high}. Move those notes by an octave.`
      : `Transposing every note of this part by ${best > 0 ? "+" : ""}${best} semitones fits.`;
  return [...wrong.slice(0, 8), ...(wrong.length > 8 ? [`… and ${wrong.length - 8} more notes.`] : []), advice];
}

/** Which word or note does not match, when the lyrics have another number of syllables than the notes. */
function mismatch(syllables: readonly LyricSyllable[], notes: readonly (readonly [number, number])[]): string[] {
  const sounding = notes.flatMap(([midi], i) => (midi ? [i + 1] : []));
  if (syllables.length === sounding.length) return [];
  if (!syllables.length) return ["There are no words to sing in these lyrics."];
  const said = (list: readonly LyricSyllable[]) => list.map((s) => s.text).join(" ");
  const out = [`The lyrics read as ${syllables.length} syllables, one per note, but there are ${sounding.length} sounding notes.`];
  // where phrases (punctuation) and breaths (rests) line up, name the phrase that is off
  const phrases = syllables.reduce<LyricSyllable[][]>(
    (all, s) => {
      all.at(-1)!.push(s);
      if (s.phraseEnd) all.push([]);
      return all;
    },
    [[]],
  );
  const breaths = notes.reduce<number[][]>(
    (all, [midi], i) => {
      if (midi) all.at(-1)!.push(i + 1);
      else if (all.at(-1)!.length) all.push([]);
      return all;
    },
    [[]],
  );
  const [a, b] = [phrases.filter((p) => p.length), breaths.filter((p) => p.length)];
  const off = a.length === b.length && a.length > 1 ? a.findIndex((p, i) => p.length !== b[i]!.length) : -1;
  if (off >= 0)
    out.push(
      `Phrase ${off + 1} “${said(a[off]!)}” has ${a[off]!.length} syllables; its notes are ${b[off]![0]} to ${b[off]!.at(-1)} (${b[off]!.length}).`,
    );
  if (syllables.length > sounding.length) out.push(`No note is left for “${said(syllables.slice(sounding.length))}”: add notes, or take out words.`);
  else
    out.push(
      `${sounding.length - syllables.length > 1 ? "Notes" : "Note"} ${sounding.slice(syllables.length).join(", ")} ${sounding.length - syllables.length > 1 ? "have" : "has"} no syllable: add words, or “~” on its own after a word to hold its vowel on one more note.`,
    );
  const pairs = syllables.slice(0, sounding.length).map((s, i) => `${sounding[i]} ${s.text}`);
  out.push(`As read, note by syllable: ${pairs.slice(0, 120).join(", ")}${pairs.length > 120 ? ", …" : ""}.`);
  return out;
}

const UNREAD =
  "Write numbers and signs as words, English without accents, Japanese in kana, and a Chinese character they do not know as its toned pinyin. These singers read English, Chinese characters, toned pinyin and kana, and nothing else.";

/** The characters nothing sang, as the words or signs they stand in. */
function unreadable(text: string, unread: readonly { index: number }[]): string[] {
  const chars = [...text],
    runs: [from: number, to: number][] = [];
  for (const { index } of unread) {
    const last = runs.at(-1);
    if (last && chars.slice(last[1], index).every((c) => /\p{M}/u.test(c))) last[1] = index + 1;
    else runs.push([index, index + 1]);
  }
  const out = runs.slice(0, 8).map(([from, to]) => {
    const run = chars.slice(from, Math.min(to, from + 24)).join(""),
      around = chars.slice(Math.max(0, from - 6), Math.min(to, from + 24) + 6).join("");
    const vowelless = /^[a-z']+$/i.test(run) && !/\p{Script=Latin}/u.test(chars[to] ?? "");
    return vowelless
      ? `“${run}” (character ${from + 1} of the lyrics) has no vowel for a note to hold: leave it out or spell it with one.`
      : `“${run}” (character ${from + 1} of the lyrics, in “${around}”) cannot be sung.`;
  });
  return out.some((m) => m.endsWith("cannot be sung.")) ? [...out, UNREAD] : out;
}

interface Read {
  part: Sung[];
  mistakes: string[];
}

/** A part given as lyrics on notes. The front ends and their dictionaries are loaded when first asked for. */
async function readSong(body: Body, value: { lyrics?: unknown; notes?: unknown }): Promise<Read> {
  const bad = (...mistakes: string[]) => ({ part: [], mistakes });
  const { notes } = value;
  if (typeof value.lyrics !== "string" || !value.lyrics.trim()) return bad("`lyrics` must be the words, as text.");
  // a letter and its tone mark may come as two characters; the front ends know them as one
  const text = value.lyrics.normalize("NFC");
  if (text.length > 4000) return bad(`${text.length} characters of lyrics; at most 4000.`);
  if (!Array.isArray(notes) || !notes.length || notes.length > 2000) return bad("`notes` must be 1 to 2000 pairs [midi, beats].");
  const wrong = notes.flatMap((n: unknown, i) =>
    Array.isArray(n) && n.length === 2 && n.every((x) => typeof x === "number") && n[0] >= 0 && n[0] <= 127 && n[1] >= 0.05 && n[1] <= 32
      ? []
      : [`Note ${i + 1} is ${JSON.stringify(n)}; it must be [midi 0 to 127, beats 0.05 to 32].`],
  );
  if (wrong.length) return bad(...wrong.slice(0, 8));
  const melody = notes as [number, number][];
  const { loadData, readLyrics } = await import("./voice/lyrics/index.js");
  let data;
  try {
    data = await loadData(text);
  } catch (error) {
    return bad(error instanceof Error ? error.message : String(error));
  }
  const report: { unread?: { index: number; char: string }[] } = {};
  const syllables = readLyrics(text, data, report);
  if (report.unread?.length) return bad(...unreadable(text, report.unread));
  const count = mismatch(syllables, melody);
  if (count.length) return bad(...count);
  const shown: string[] = [];
  for (const s of syllables) {
    // a hold shows nothing; a word's last syllable may be one, and then the word ends before it
    if (s.text === "~") {
      const last = shown.findLastIndex(Boolean);
      if (s.wordEnd && last >= 0) shown[last] = shown[last]!.replace(/-$/, "");
      shown.push("");
    } else shown.push(s.wordEnd ? s.text : `${s.text}-`);
  }
  let k = 0;
  const sung = melody.map(([midi, beats]): Sung => (midi ? [midi, beats, shown[k], syllables[k++]] : [0, beats]));
  const reach = outOfRange(
    body,
    sung.map((n) => [n[0], (n[2] ?? "").replace(/-$/, "")]),
  );
  return { part: reach.length ? [] : sung, mistakes: reach };
}

/** A part given as notes with their sounds. */
function readSounds(body: Body, value: unknown): Read {
  const { notes, mistakes } = readNotes<AgentNote>(value, { midi: [0, 127], beats: [0.05, 32] });
  const add = (i: number, text: string) => mistakes.push(`Note ${i + 1}: ${text}`);
  if (!mistakes.length) {
    notes.forEach((n, i) => {
      if (n.midi && !n.nucleus && !(i && notes[i - 1]!.midi)) add(i, "the first note of a breath needs a nucleus.");
      if (n.nucleus && !isVowel(n.nucleus)) add(i, `${n.nucleus} is not a vowel this voice knows.`);
      for (const c of [...(n.onset ?? []), ...(n.coda ?? [])]) if (!Object.hasOwn(CONSONANTS, c)) add(i, `${c} is not a consonant this voice knows.`);
    });
    mistakes.push(
      ...outOfRange(
        body,
        notes.map((n) => [n.midi, n.text ?? ""]),
      ),
    );
  }
  return {
    mistakes,
    part: mistakes.length
      ? []
      : notes.map((n) =>
          n.midi && n.nucleus
            ? [n.midi, n.beats, n.text ?? "", `${(n.onset ?? []).join(" ")}|${n.nucleus}|${(n.coda ?? []).join(" ")}`]
            : [n.midi, n.beats],
        ),
  };
}

async function read(body: Body, value: unknown): Promise<Read> {
  if (value === undefined) return { part: [], mistakes: [] };
  const read = value && typeof value === "object" && !Array.isArray(value) ? await readSong(body, value) : readSounds(body, value);
  return { part: read.part, mistakes: read.mistakes.map((m) => `${body}: ${m}`) };
}

export function agentTools(page: Page): McpTool[] {
  return [
    {
      name: "singers",
      description: "Who is on stage: their ranges, the languages and sounds they know, and what is being sung now. Read this before `sing`.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      call: async () =>
        ok({
          ranges: RANGE,
          lyrics: "English, Mandarin (Han characters or toned pinyin) and Japanese kana, mixed as you like",
          consonants: Object.keys(CONSONANTS),
          vowels: "i ɪ e ɛ æ a ɑ ɔ o ʊ u ʌ ə ɝ y ɯ ɤ and aɪ aʊ ɔɪ eɪ oʊ",
          now: page.current(),
        }),
    },
    sounding(page.audio.context, {
      name: "sing",
      description: [
        "Gives the man, the woman or both a piece to sing and starts it. Give each singer either {lyrics, notes: [[midi, beats], ...]} or a list of notes with IPA sounds.",
        "Lyrics: ordinary words in English, Chinese (simplified, traditional, or pinyin with tones) or Japanese kana, mixed in one line if you like. One syllable per sounding note: a Chinese character, a kana (ん, っ and ー take notes of their own), an English syllable.",
        "A ~ or - standing alone after a word holds its vowel on one more note; punctuation ends a phrase with a breath; midi 0 rests. Put a rest between phrases of a long piece: the singers learn all stretches between rests at once, and one long stretch slowly.",
        "To choose a reading, write it: in place of a Chinese character its toned pinyin (háng or hang2), a Japanese particle as said (は as わ), an English word as it sounds (read, past, as red). Japanese kanji are read as Chinese, so write kana. Write numbers as words.",
        "IPA form: onset consonants, one nucleus vowel, coda consonants, for example saints = onset [s], nucleus eɪ, coda [n, ts]; a note without a nucleus carries the vowel before on.",
        "The vowel lands on the beat. Everything is checked first; nothing sounds until all of it can be sung. The answer comes when they have learned it and begin.",
      ].join(" "),
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string" },
          bpm: { type: "number", minimum: 50, maximum: 160 },
          beatsPerBar: { type: "number" },
          lively: { type: "number", minimum: 0, maximum: 1 },
          man: part,
          woman: part,
        },
        required: ["bpm"],
      },
      call: async (args) => {
        const a = (args ?? {}) as Record<string, unknown>,
          bpm = Number(a.bpm);
        const [man, woman] = await Promise.all([read("man", a.man), read("woman", a.woman)]);
        const mistakes = [...man.mistakes, ...woman.mistakes];
        if (!(bpm >= 50 && bpm <= 160)) mistakes.unshift("bpm must be 50 to 160.");
        if (a.man === undefined && a.woman === undefined) mistakes.unshift("Give `man`, `woman` or both.");
        const beats = Math.max(...[man, woman].map((p) => p.part.reduce((sum, n) => sum + n[1], 0)));
        if (!mistakes.length && ![...man.part, ...woman.part].some((n) => n[0])) mistakes.push("There are only rests.");
        if ((beats * 60) / bpm > 300) mistakes.push(`${Math.round((beats * 60) / bpm)} seconds; at most 300.`);
        if (mistakes.length) return fail(mistakes);
        const rest: Sung[] = [[0, 4]];
        const song: Song = { id: "agent " + JSON.stringify([a.man, a.woman]).length + Date.now(), title: typeof a.title === "string" ? a.title.slice(0, 60) : "A new song", bpm, beatsPerBar: Number(a.beatsPerBar) || 4, spirit: typeof a.lively === "number" ? a.lively : 0.6, parts: { man: man.part.length ? man.part : rest, woman: woman.part.length ? woman.part : rest } }; // prettier-ignore
        return (await page.sing(song)) ? ok({ singing: song.title, bpm }) : fail(["It was stopped or replaced before it began."]);
      },
    }),
    {
      name: "stop",
      description: "Stops the song.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      call: async () => (page.stop(), ok({ stopped: true })),
    },
  ];
}
