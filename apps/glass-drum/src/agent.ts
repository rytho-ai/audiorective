/** What an agent can do here: hand the drummer a part of its own. */
import type { McpTool } from "@audiorective/mcp/page";
import { fail, ok, readNotes, sounding } from "../../glass-kit/src/agent";
import { GM, type PieceName } from "./pieces";
import { twoHands, type Note, type Song } from "./songs";

interface Page {
  context: AudioContext;
  play(song: Song): Promise<void>;
  stop(): void;
  current(): Record<string, unknown>;
}
const PIECES = Object.keys(GM) as PieceName[];

export function agentTools(page: Page): McpTool[] {
  return [
    {
      name: "drum_kit",
      description: "The pieces of the kit and what is being played now. Read this before `play_drums`.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      call: async () => ok({ pieces: PIECES, now: page.current() }),
    },
    sounding(page.context, {
      name: "play_drums",
      description:
        "Gives the drummer a part and starts it. `beat` counts quarter notes from 0, `velocity` is 0 to 1, `spot` is where on the skin the stick lands, 0 centre to 1 rim. One person plays it: two hands, a right foot for the kick, a left foot for the pedal. A time-keeping stroke that would need a third hand is left out, and the answer says how many. Everything is checked first; nothing sounds until all of it is right.",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string" },
          bpm: { type: "number", minimum: 50, maximum: 180 },
          notes: {
            type: "array",
            items: {
              type: "object",
              properties: { beat: { type: "number" }, piece: { enum: PIECES }, velocity: { type: "number" }, spot: { type: "number" } },
              required: ["beat", "piece", "velocity"],
            },
          },
        },
        required: ["bpm", "notes"],
      },
      call: async (args) => {
        const a = (args ?? {}) as Record<string, unknown>, bpm = Number(a.bpm); // prettier-ignore
        const { notes, mistakes } = readNotes<Note>(a.notes, { beat: [0, 512], velocity: [0.02, 1], piece: PIECES, spot: [0, 1] }, ["spot"]);
        if (!(bpm >= 50 && bpm <= 180)) mistakes.unshift("bpm must be 50 to 180.");
        if (mistakes.length) return fail(mistakes);
        const played = twoHands(notes.map((n) => ({ ...n })), bpm); // prettier-ignore
        const song: Song = { id: "agent", name: typeof a.title === "string" ? a.title.slice(0, 60) : "A new part", bpm, beats: Math.max(...played.map((n) => n.beat)) + 4, notes: played }; // prettier-ignore
        await page.play(song);
        return ok({ playing: song.name, notes: played.length, leftOut: notes.length - played.length });
      },
    }),
    { name: "stop", description: "Stops the drummer.", inputSchema: { type: "object", properties: {}, additionalProperties: false }, call: async () => (page.stop(), ok({ stopped: true })) }, // prettier-ignore
  ];
}
