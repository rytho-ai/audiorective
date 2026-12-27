/** What an agent can do here: hand the bassist a line of its own. */
import type { McpTool } from "@audiorective/mcp/page";
import { fail, ok, readNotes, sounding } from "../../glass-kit/src/agent";
import type { Note } from "./fingering";
import { plan, type Piece } from "./score";

interface Page {
  context: AudioContext;
  play(piece: Piece): Promise<void>;
  stop(): void;
  current(): Record<string, unknown>;
}

export function agentTools(page: Page): McpTool[] {
  return [
    {
      name: "bass",
      description: "The range of the bass and what is being played now. Read this before `play_bass`.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      call: async () => ok({ strings: { E: 28, A: 33, D: 38, G: 43 }, frets: 20, range: [28, 63], now: page.current() }),
    },
    sounding(page.context, {
      name: "play_bass",
      description:
        "Gives the bassist a line and starts it: one note at a time, `beat` and `length` in quarter notes from 0, `midi` 28 to 63, `velocity` 0 to 1 (below 0.2 is a muted ghost note). `slide` glides into the note from the one before, `hammer` sounds it without a new pluck. The bassist chooses strings, frets and fingers. Everything is checked first; nothing sounds until all of it is right.",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string" },
          bpm: { type: "number", minimum: 45, maximum: 160 },
          notes: {
            type: "array",
            items: {
              type: "object",
              properties: {
                beat: { type: "number" },
                midi: { type: "integer" },
                length: { type: "number" },
                velocity: { type: "number" },
                slide: { type: "boolean" },
                hammer: { type: "boolean" },
              },
              required: ["beat", "midi", "length", "velocity"],
            },
          },
        },
        required: ["bpm", "notes"],
      },
      call: async (args) => {
        const a = (args ?? {}) as Record<string, unknown>, bpm = Number(a.bpm); // prettier-ignore
        const { notes, mistakes } = readNotes<Note & { beat: number }>(a.notes, {
          beat: [0, 512],
          midi: [28, 63],
          length: [0.05, 16],
          velocity: [0.05, 1],
        });
        if (!(bpm >= 45 && bpm <= 160)) mistakes.unshift("bpm must be 45 to 160.");
        const line = mistakes.length ? [] : [...notes].sort((x, y) => x.beat - y.beat);
        line.forEach((n, i) => {
          const before = line[i - 1];
          if (before && n.beat - before.beat < 0.05) mistakes.push(`Beat ${n.beat}: two notes at once; this bass plays one line.`);
          if ((n.slide || n.hammer) && (!before || before.beat + before.length < n.beat - 0.5))
            mistakes.push(`Beat ${n.beat}: a slide or hammer-on needs a note just before it.`);
        });
        if (mistakes.length) return fail(mistakes);
        // a beat of air at the start, so that the hand is there before the first note
        const piece: Piece = { id: "agent", title: typeof a.title === "string" ? a.title.slice(0, 60) : "A new line", bpm, beats: Math.max(...line.map((n) => n.beat + n.length)) + 3, notes: line.map(({ beat, ...n }) => ({ ...n, at: beat + 1 })) }; // prettier-ignore
        try {
          plan(piece);
        } catch (error) {
          return fail([`${(error as Error).message} A slide or hammer-on stays on one string, starts from a fretted note and changes the pitch.`]);
        }
        await page.play(piece);
        return ok({ playing: piece.title, notes: line.length });
      },
    }),
    { name: "stop", description: "Stops the bassist.", inputSchema: { type: "object", properties: {}, additionalProperties: false }, call: async () => (page.stop(), ok({ stopped: true })) }, // prettier-ignore
  ];
}
