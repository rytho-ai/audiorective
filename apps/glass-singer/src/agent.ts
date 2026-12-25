/** What an agent can do here: hand the two singers a piece of its own, in notes and sounds. */
import type { McpTool } from "@audiorective/mcp/page";
import { fail, ok, readNotes, sounding } from "../../glass-kit/src/agent";
import type { Audio } from "./audio";
import { RANGE } from "./input";
import type { Song, Sung } from "./songs";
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
const part = {
  type: "array",
  description: "One singer's notes in order. midi 0 is a rest: leave one of at least 0.3 beats before each new breath.",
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

export function agentTools(page: Page): McpTool[] {
  function read(body: Body, value: unknown): { part: Sung[]; mistakes: string[] } {
    if (value === undefined) return { part: [], mistakes: [] };
    const { notes, mistakes } = readNotes<AgentNote>(value, { midi: [0, RANGE[body][1]], beats: [0.05, 32] });
    const add = (i: number, text: string) => mistakes.push(`Note ${i + 1}: ${text}`);
    if (!mistakes.length)
      notes.forEach((n, i) => {
        if (n.midi && n.midi < RANGE[body][0]) add(i, `midi ${n.midi} is below this singer; ${RANGE[body].join(" to ")}, or 0 to rest.`);
        if (n.midi && !n.nucleus && !(i && notes[i - 1]!.midi)) add(i, "the first note of a breath needs a nucleus.");
        if (n.nucleus && !isVowel(n.nucleus)) add(i, `${n.nucleus} is not a vowel this voice knows.`);
        for (const c of [...(n.onset ?? []), ...(n.coda ?? [])])
          if (!Object.hasOwn(CONSONANTS, c)) add(i, `${c} is not a consonant this voice knows.`);
      });
    return {
      mistakes: mistakes.map((m) => `${body}: ${m}`),
      part: mistakes.length
        ? []
        : notes.map((n) =>
            n.midi && n.nucleus
              ? [n.midi, n.beats, n.text ?? "", `${(n.onset ?? []).join(" ")}|${n.nucleus}|${(n.coda ?? []).join(" ")}`]
              : [n.midi, n.beats],
          ),
    };
  }
  return [
    {
      name: "singers",
      description: "Who is on stage: their ranges, the sounds they know, and what is being sung now. Read this before `sing`.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      call: async () =>
        ok({ ranges: RANGE, consonants: Object.keys(CONSONANTS), vowels: "i ɪ e ɛ æ a ɑ ɔ o ʊ u ʌ ə ɝ and aɪ aʊ ɔɪ eɪ oʊ", now: page.current() }),
    },
    sounding(page.audio.context, {
      name: "sing",
      description:
        "Gives the man, the woman or both a piece to sing and starts it. Each syllable is a note with IPA sounds: onset consonants, one nucleus vowel, coda consonants, for example saints = onset [s], nucleus eɪ, coda [n, ts]. The vowel lands on the beat. A note without a nucleus carries the vowel before on to a new pitch. Everything is checked first; nothing sounds until all of it can be sung. The answer comes when they have learned it and begin.",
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
        const a = (args ?? {}) as Record<string, unknown>, bpm = Number(a.bpm), man = read("man", a.man), woman = read("woman", a.woman), mistakes = [...man.mistakes, ...woman.mistakes]; // prettier-ignore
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
