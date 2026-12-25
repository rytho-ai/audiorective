// features/mcp/mix-tools.ts: the tools for a mix that is planned first and performed on time. An agent is too slow to press buttons on
// the beat, so it reads the bar lines (`beat_times`), matches the tempo (`match_tempo`) and hands over every move with its moment
// (`schedule_mix`). The booth performs it (state/mix.ts); `cancel_mix` stops it.
import { audioBlockedResult, type McpTool, type McpToolResult } from "@audiorective/mcp/page";
import type { App } from "../../core/app";
import type { DeckCtl } from "../../state/deckctl";
import { gridBpm, timeOfBeat } from "../../engine/grid";
import { FIGURE_NAMES, findSounds } from "../../engine/scratch";
import { checkPlan, MIX_ACTS, MIX_CONTROLS, SCRATCH_STEPS, type DeckView, type MixMove } from "../../state/mix-plan";

type Json = Record<string, unknown>;
const r3 = (v: number) => +v.toFixed(3);
const DECK = { type: "string", enum: ["A", "B"] };

/** where the plan stands, for `describe_booth` */
export function mixState(app: App) {
  const { mix } = app;
  const next = mix.next();
  return {
    running: mix.running.value,
    movesMade: mix.made.length,
    movesLeft: mix.left,
    next: next && {
      do: next.move.do,
      deck: next.move.deck ?? null,
      at: next.move.at,
      inSeconds: next.inSeconds === null ? null : r3(next.inSeconds),
    },
    lastEnded: mix.ended.value,
  };
}

export function mixTools(
  app: App,
  say: { ok(data: unknown, text?: string): McpToolResult; fail(text: string): McpToolResult; deckOf(v: unknown): DeckCtl | string },
  stopBlend: () => void,
): McpTool[] {
  const { ok, fail, deckOf } = say;
  const view = (c: DeckCtl): DeckView => ({
    id: c.id,
    playing: c.deck.cells.playing.value,
    position: c.deck.positionAt(),
    duration: c.track.value ? c.deck.duration : 0,
    rate: c.deck.effectiveRate,
    grid: c.grid,
    loop: c.deck.cells.loop.value,
  });

  const move: Json = {
    type: "object",
    additionalProperties: false,
    required: ["at", "do", "why"],
    properties: {
      at: { type: "number", description: "when: seconds in the clock deck's own track. It may lie past the end of that track; time simply runs on." },
      do: {
        type: "string",
        enum: [...MIX_ACTS],
        description:
          "play and pause a deck; jump to a place (leaves a loop); loop / loop_off (shorter and shorter loops make a roll); set a control; echo / echo_off (rings out by itself); scratch, backspin and brake put a hand on the record: after a scratch a playing deck is where it would have been without it, after a backspin or a brake the deck stands still",
      },
      why: {
        type: "string",
        description:
          "your thought behind this move in your own words, about 8 words at most. The person reads it on screen just before the move; of moves made together only the first one's is shown.",
      },
      deck: { ...DECK, description: "the deck the move is for (not needed for the crossfader)" },
      from: {
        type: "number",
        description:
          "play: start here, in seconds of that deck's track; loop: loop start; scratch: where the sound begins (find_sounds has exact times), left out on a playing deck = whatever plays then",
      },
      end: { type: "number", description: "loop: loop end, in seconds of that deck's track" },
      control: {
        type: "string",
        enum: Object.keys(MIX_CONTROLS),
        description: "set: low, mid, high in dB (-26 is a kill, 0 flat, +6), filter -1..1 (0 off), trim in dB, crossfader 0 = all A, 1 = all B",
      },
      to: { type: "number", description: "set: the value to reach; jump: seconds in that deck's track" },
      over: { type: "number", description: "set: how many beats the change takes (0 or left out = at once)" },
      beats: {
        type: "number",
        description: "echo: its time, one of 0.25, 0.5, 1, 2, 4 beats; backspin, brake: beats until the record stands still, 0.5..8 (2)",
      },
      phrase: {
        type: "array",
        minItems: 1,
        maxItems: 32,
        items: { type: "string", enum: FIGURE_NAMES },
        description:
          "scratch: one figure per step, played one after the other on the same sound. drop: the sound as recorded, then pulled back unheard. baby: forward and back in eighths. stab: only the forward strokes. chirp: forward and back with the turn cut out. tear: three sounds, forward and back in two. flare: long strokes, each cut in two. crab: four fast taps, then silence. transform: long strokes chopped into six. scribble: a fast tremble. rest: silence. Phrase it like a rapper: say the sound first (drop), leave rests, repeat an idea and answer it, save the busy ones for the end.",
      },
      step: { type: "number", enum: [...SCRATCH_STEPS], description: "scratch: beats per figure (1); 0.5 is twice as fast" },
      reach: {
        type: "number",
        description: "scratch: seconds of sound one stroke covers, 0.05..0.6 (0.19, what a DJ's hand does); shorter for a drum, longer for a word",
      },
      wet: { type: "number", minimum: 0, maximum: 1, description: "echo: amount" },
    },
  };

  return [
    {
      name: "match_tempo",
      description:
        "Set a stopped deck to the tempo of the other deck, with key lock on so its pitch stays. Refuses when the change is larger than the tempo range. Do this before schedule_mix so that beats line up.",
      inputSchema: { type: "object", additionalProperties: false, required: ["deck"], properties: { deck: DECK } },
      call: async (args) => {
        const c = deckOf((args as Json).deck);
        if (typeof c === "string") return fail(c);
        const o = app.other(c);
        if (c.deck.cells.playing.value) return fail(`Deck ${c.id} is playing, and a tempo jump would be heard. Match it while it is stopped.`);
        const ratio = app.syncRatio(c, o);
        if (ratio === null) return fail("Both decks need a track with a beat grid; load_track waits for it.");
        const percent = (ratio - 1) * 100;
        const range = app.settings.tempoRange.value;
        if (Math.abs(ratio - 1) > range)
          return fail(
            `Deck ${c.id} would need ${percent.toFixed(1)} % and the tempo range is ±${r3(range * 100)} %. Pick a track with a closer tempo${range < 0.16 ? `, or press deck.${c.id}.tempo.range for ±16 %` : ""}.`,
          );
        c.sync.value = false; // SYNC would keep moving the deck by itself
        c.keylock.value = true;
        c.setTempoRatio(ratio);
        return ok({ deck: c.id, percent: r3(percent), bpm: r3(c.effectiveBpm!), otherBpm: r3(o.effectiveBpm!) });
      },
    },
    {
      name: "beat_times",
      description: "The bar lines (downbeats) of a loaded deck between two moments, as exact seconds in its track. Plan moves on them.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["deck", "from", "to"],
        properties: { deck: DECK, from: { type: "number", minimum: 0 }, to: { type: "number", minimum: 0 } },
      },
      call: async (args) => {
        const q = args as Json;
        const c = deckOf(q.deck);
        if (typeof c === "string") return fail(c);
        if (typeof q.from !== "number" || typeof q.to !== "number" || !(q.to > q.from))
          return fail('"from" and "to" must be seconds, "to" after "from".');
        const g = c.grid;
        if (!g) return fail(`Deck ${c.id} has no beat grid yet; load_track waits for it.`);
        const bars: number[] = [];
        const barLine = (n: number) => timeOfBeat(g, g.barOffset + n * g.beatsPerBar);
        const first = Math.ceil((q.from - barLine(0)) / (g.period * g.beatsPerBar) - 1e-6);
        for (let n = first; barLine(n) <= Math.min(q.to, c.deck.duration) && bars.length < 200; n++) if (barLine(n) >= 0) bars.push(r3(barLine(n)));
        const all = bars.length < 200;
        return ok({
          deck: c.id,
          bpm: r3(gridBpm(g)),
          beatSeconds: +g.period.toFixed(4),
          beatsPerBar: g.beatsPerBar,
          confidence: c.confidence,
          bars,
          ...(all ? {} : { note: "Only the first 200 bars; ask again from the last one." }),
        });
      },
    },
    {
      name: "find_sounds",
      description:
        "The sounds with a clear start in a loaded deck's track between two moments: exactly where each begins, how long it lasts, how loud it is (dB below the loudest listed) and where it lies (a kick is low, a voice or a snare mid, a hat high). A scratch wants a short, loud one with a sharp start and a character of its own: a word, a snare, a horn stab. You know from listening what is there; this gives its exact place.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["deck", "from", "to"],
        properties: { deck: DECK, from: { type: "number", minimum: 0 }, to: { type: "number", minimum: 0, description: "at most 30 s after from" } },
      },
      call: async (args) => {
        const q = args as Json;
        const c = deckOf(q.deck);
        if (typeof c === "string") return fail(c);
        if (typeof q.from !== "number" || typeof q.to !== "number" || !(q.to > q.from) || q.to - q.from > 30)
          return fail('"from" and "to" must be seconds, "to" after "from" and at most 30 s later.');
        const track = c.deck.buffer;
        if (!track || !c.track.value) return fail(`Deck ${c.id} has no track loaded. Use load_track first.`);
        const channels = Array.from({ length: track.numberOfChannels }, (_, i) => track.getChannelData(i));
        const sounds = findSounds(channels, track.sampleRate, q.from, q.to).map((s) => ({
          at: r3(s.at),
          seconds: +s.seconds.toFixed(2),
          db: +s.db.toFixed(1),
          range: s.range,
        }));
        return ok({ deck: c.id, sounds });
      },
    },
    {
      name: "schedule_mix",
      description:
        "Hand the booth a complete mix to perform on time. You are too slow to press buttons on the beat, so give every move its moment and the booth makes it exactly then. Times are seconds in the clock deck's own track: until your first move on a deck the plan follows that record, so it waits when the person pauses it. A new plan replaces the one before. The answer says how each play and jump falls on the bars (offByBeats 0 = lined up), when each hand lets go of its record (`until`: the moment to `play` that deck after a scratch), and warns about anything that would sound wrong; correct the plan and send it again while there is time. When a deck stops, the EQ, filter and trim you moved on it go back by themselves. A person who takes a control or a deck keeps it.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["clock", "moves"],
        properties: {
          clock: { ...DECK, description: "the deck that is playing now" },
          moves: { type: "array", minItems: 1, maxItems: 60, items: move },
        },
      },
      call: async (args) => {
        const q = args as Json;
        const clock = deckOf(q.clock);
        if (typeof clock === "string") return fail(clock.replace("deck", "clock"));
        const moves = q.moves as MixMove[];
        if (!Array.isArray(moves) || !moves.length || moves.length > 60 || moves.some((m) => typeof m !== "object" || m === null))
          return fail('"moves" must be a list of 1 to 60 moves.');
        const blocked = await audioBlockedResult(app.ctx);
        if (blocked) return blocked;
        if (!clock.deck.cells.playing.value) return fail(`Deck ${clock.id} is not playing, so its time stands still. Nothing was scheduled.`);
        const plan = checkPlan({ A: view(app.A), B: view(app.B), crossfader: app.engine.xf.pos, curve: app.engine.xf.curve }, clock.id, moves);
        if (plan.problem !== null) return fail(`${plan.problem} Nothing was scheduled.`);
        stopBlend();
        app.mix.start(clock, moves);
        const position = clock.deck.positionAt();
        return ok({
          scheduled: moves.length,
          clockPosition: r3(position),
          clockSecondsLeft: r3((clock.deck.duration - position) / clock.deck.effectiveRate),
          firstMoveInSeconds: r3(app.mix.next()?.inSeconds ?? 0),
          lands: plan.lands,
          hands: plan.hands,
          warnings: plan.warnings,
        });
      },
    },
    {
      name: "cancel_mix",
      description: "Stop performing the scheduled mix. Decks keep playing and controls stay where they are.",
      inputSchema: { type: "object", additionalProperties: false, properties: {} },
      call: async () => {
        const left = app.mix.left;
        const was = app.mix.running.value;
        app.mix.cancel();
        return ok({ cancelled: was, movesDropped: was ? left : 0 }, was ? `Cancelled. Moves not made: ${left}.` : "No mix was scheduled.");
      },
    },
  ];
}
