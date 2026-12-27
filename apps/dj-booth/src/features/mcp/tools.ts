// features/mcp/tools.ts: the tool list an agent gets, built from the app. Three kinds:
//   1. commands: one typed tool per command that takes arguments (generated from `commands.describe()`), `press` for the plain
//      buttons (an enum of their ids) and `list_commands`; every command is reachable, none is hand-listed here
//   2. read state: `describe_booth`, `get_levels`, `search_library`
//   3. things a button press cannot express: `load_track` (waits for the grid), `set_playing`, `set_sync`, `blend` (a timed crossfade)
//      and a whole mix planned in advance (`match_tempo`, `beat_times`, `schedule_mix`, `cancel_mix`: mix-tools.ts)
// plus `describe_params` / `set_params` for the mixer params (`paramTools`). No tool rejects: a bad call is an `isError` result whose
// text says what is wrong and what is allowed.
import { audioBlockedResult, paramTools, type McpTool, type McpToolResult, type ParamLikeRegistry } from "@audiorective/mcp/page";
import type { App } from "../../core/app";
import type { ArgSpec, CommandDef } from "../../core/commands";
import { keyState } from "../../engine/key";
import type { DeckCtl } from "../../state/deckctl";
import type { TrackEntry } from "../../state/tracks";
import { trackInfo } from "../library/api";
import { levelSettled } from "../settings-pages/autogain";
import { mixState, mixTools } from "./mix-tools";

type Json = Record<string, unknown>;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const isRecord = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const db = (g: number) => (g > 1e-6 ? +(20 * Math.log10(g)).toFixed(1) : -120);
const level = (v: number) => (Number.isFinite(v) ? +v.toFixed(1) : -120);
const r3 = (v: number) => +v.toFixed(3);

const ok = (data: unknown, text?: string): McpToolResult => ({ content: text ?? JSON.stringify(data), data });
const fail = (text: string): McpToolResult => ({ content: text, isError: true });

/** one ArgSpec as a JSON-schema property */
function schemaOf(spec: ArgSpec): Json {
  const p: Json = { type: spec.type };
  if (spec.description) p.description = spec.description;
  if (spec.min !== undefined) p.minimum = spec.min;
  if (spec.max !== undefined) p.maximum = spec.max;
  if (spec.enum) p.enum = [...spec.enum];
  return p;
}
const objectSchema = (props: Record<string, Json>, required: string[] = []): Json => ({
  type: "object",
  properties: props,
  required,
  additionalProperties: false,
});
const specText = (def: CommandDef) =>
  Object.entries(def.args ?? {})
    .map(
      ([k, s]) =>
        `${k}: ${s.type}${s.min !== undefined || s.max !== undefined ? ` ${s.min ?? ""}..${s.max ?? ""}` : ""}${s.enum ? ` one of ${s.enum.join("|")}` : ""}`,
    )
    .join("; ");

export interface BoothTools {
  tools: McpTool[];
  /** stops a running blend (called when the page goes away) */
  dispose(): void;
}

export function buildTools(app: App, onCall: (tool: string) => void): BoothTools {
  const deckOf = (v: unknown): DeckCtl | string => (v === "A" ? app.A : v === "B" ? app.B : `"deck" must be "A" or "B" (got ${JSON.stringify(v)}).`);
  const heard = (ctl: DeckCtl) => {
    const gain = ctl === app.A ? app.engine.nodes.xfA.gain.value : app.engine.nodes.xfB.gain.value;
    const lvl = ctl.strip.channel.cells.level.value;
    return { channelDb: level(lvl), crossfaderDb: db(gain), heardDb: lvl === -Infinity || gain < 1e-6 ? -120 : level(lvl + 20 * Math.log10(gain)) };
  };

  // ---------- blend: a timed crossfader move, the one thing a single command cannot do
  let blend: { to: "A" | "B"; bars: number; seconds: number; startedAt: number; timer: number } | null = null;
  const stopBlend = () => {
    if (blend) window.clearInterval(blend.timer);
    blend = null;
  };
  const blendInfo = () =>
    blend && {
      to: blend.to,
      bars: blend.bars,
      seconds: r3(blend.seconds),
      progress: r3(Math.min(1, (performance.now() - blend.startedAt) / 1000 / blend.seconds)),
    };

  // ---------- running a command with the refusals an on-screen user would see as a notice
  async function runCommand(id: string, args: Json | undefined, holdMs?: number): Promise<McpToolResult> {
    const def = app.commands.get(id);
    if (!def) {
      const near = app.commands
        .list()
        .filter((c) => c.id.includes(id) || id.includes(c.id.split(".").slice(-1)[0]!))
        .slice(0, 8);
      return fail(`No command "${id}". ${near.length ? `Did you mean: ${near.map((c) => c.id).join(", ")}? ` : ""}Call list_commands for all ids.`);
    }
    const problem = app.commands.validate(id, args ?? {});
    if (problem) return fail(`Cannot run ${id}: ${problem}.${def.args ? ` Arguments: ${specText(def)}.` : " This command takes no arguments."}`);
    if (id.startsWith("xfader.")) stopBlend();
    const before = app.notice.value;
    app.commands.run(id, "down", args);
    if (def.release) {
      await wait(Math.min(5000, Math.max(0, holdMs ?? 250)));
      app.commands.run(id, "up");
    } else await wait(40);
    const n = app.notice.value;
    if (n && n !== before && n.kind === "warn") return fail(`${id} did not do what was asked: ${n.text}`);
    const state = def.state?.();
    return ok({ id, ok: true, state }, `${id} done${state === undefined ? "" : `. State: ${JSON.stringify(state)}`}`);
  }

  // ---------- 1. commands
  const described = app.commands.describe();
  const withArgs = described.filter((d) => Object.keys(d.args).length > 0 && d.id !== "library.load");
  const plain = described.filter((d) => Object.keys(d.args).length === 0);
  const toolName = (id: string) => id.replace(/\./g, "_");

  const generated: McpTool[] = withArgs.map((d) => ({
    name: toolName(d.id),
    description: `${d.labelEn} (command ${d.id}, group ${d.group}).${d.hold ? " Hold-type: pass holdMs to say how long it is held." : ""}`,
    inputSchema: objectSchema(
      {
        ...Object.fromEntries(Object.entries(d.args).map(([k, s]) => [k, schemaOf(s)])),
        ...(d.hold ? { holdMs: { type: "integer", minimum: 0, maximum: 5000 } } : {}),
      },
      Object.keys(d.args),
    ),
    call: async (a) => (isRecord(a) ? runCommand(d.id, a) : fail("Arguments must be an object.")),
  }));

  const press: McpTool = {
    name: "press",
    description:
      "Press one of the booth's plain buttons by command id (cue, loop sizes, hot cue slots, nudges, tempo steps, FX on/off, ...). Toggles toggle: check state with describe_booth first. Commands that need arguments have their own typed tools; list_commands shows everything.",
    inputSchema: objectSchema(
      {
        command: { type: "string", enum: plain.map((d) => d.id), description: "command id, such as deck.A.cue or deck.B.loop.8" },
        holdMs: { type: "integer", minimum: 0, maximum: 5000, description: "for hold-type commands (cue, nudge): how long to hold, default 250" },
      },
      ["command"],
    ),
    call: async (a) => {
      if (!isRecord(a) || typeof a.command !== "string") return fail('Pass { "command": "<id>" }; list_commands shows the ids.');
      const def = app.commands.get(a.command);
      if (def?.args && Object.keys(def.args).length)
        return fail(`${a.command} needs arguments (${specText(def)}); call the tool ${toolName(a.command)} instead.`);
      return runCommand(a.command, undefined, typeof a.holdMs === "number" ? a.holdMs : undefined);
    },
  };

  const listCommands: McpTool = {
    name: "list_commands",
    description:
      "Every booth command with its id, group, English label, arguments and whether it is hold-type. Optionally filter by group (A, B, mixer, browser, ui) or text.",
    inputSchema: objectSchema({ group: { type: "string" }, text: { type: "string", description: "substring of the id or label" } }),
    call: async (a) => {
      const q = isRecord(a) ? a : {};
      const text = typeof q.text === "string" ? q.text.toLowerCase() : "";
      const rows = app.commands
        .describe()
        .filter(
          (d) =>
            (typeof q.group !== "string" || d.group === q.group) &&
            (!text || d.id.toLowerCase().includes(text) || d.labelEn.toLowerCase().includes(text)),
        )
        .map((d) => ({
          id: d.id,
          label: d.labelEn,
          group: d.group,
          hold: d.hold,
          args: Object.keys(d.args).length ? d.args : undefined,
          tool: Object.keys(d.args).length ? toolName(d.id) : "press",
        }));
      return ok(rows);
    },
  };

  // ---------- 2. read state
  const deckState = (ctl: DeckCtl) => {
    const t = ctl.track.value;
    const a = ctl.analysis.value;
    return {
      deck: ctl.id,
      track: t ? { id: t.id, title: t.title, artist: t.artist, duration: t.duration ?? null } : null,
      playing: ctl.deck.cells.playing.value,
      position: r3(ctl.deck.positionAt()),
      secondsLeft: t ? r3(Math.max(0, ctl.deck.duration - ctl.deck.positionAt()) / ctl.deck.effectiveRate) : null,
      bpm: ctl.bpm === null ? null : r3(ctl.bpm),
      effectiveBpm: ctl.effectiveBpm === null ? null : r3(ctl.effectiveBpm),
      key: keyState(ctl.key.value),
      keyShift: ctl.keyShift.value,
      effectiveKey: keyState(ctl.effectiveKey.value),
      tempoPercent: r3((ctl.tempo - 1) * 100),
      keylock: ctl.keylock.value,
      quantize: ctl.quantize.value,
      sync: ctl.sync.value,
      master: app.master.value === ctl.id,
      loopBeats: ctl.loopBeats.value,
      hotcues: ctl.hotcues.value,
      analysis:
        a.kind === "running"
          ? { kind: a.kind, fraction: r3(a.fraction), stage: a.stage }
          : a.kind === "failed"
            ? { kind: a.kind, message: a.message }
            : { kind: a.kind },
      error: ctl.error.value,
      ...heard(ctl),
      fader: r3(ctl.strip.channel.params.gain.value),
      trimDb: r3(ctl.strip.params.trimDb.value),
      eqDb: { low: r3(ctl.strip.params.low.value), mid: r3(ctl.strip.params.mid.value), high: r3(ctl.strip.params.high.value) },
      filter: r3(ctl.strip.params.color.value),
    };
  };

  const describeBooth: McpTool = {
    name: "describe_booth",
    description:
      "The whole booth now: both decks (track, play state, BPM, musical key, tempo, sync, loop, cues, analysis, levels, TRIM, EQ and filter), crossfader and curve, FX, master level, the running blend, the scheduled mix, the last notice. Read this before acting.",
    inputSchema: objectSchema({}),
    call: async () =>
      ok({
        decks: { A: deckState(app.A), B: deckState(app.B) },
        master: app.master.value,
        masterBpm: r3(app.masterBpm()),
        crossfader: { position: app.engine.xf.pos, curve: app.engine.xf.curve },
        fx: { ...app.engine.fx.state, target: [...app.engine.fx.state.target] },
        masterLevelDb: level(app.engine.master.cells.level.value),
        blend: blendInfo(),
        mix: mixState(app),
        notice: app.notice.value ? { text: app.notice.value.text, kind: app.notice.value.kind } : null,
        libraryTracks: app.library.value.length,
      }),
  };

  const getLevels: McpTool = {
    name: "get_levels",
    description:
      "Meter readings in dB (-120 is silence): per deck the channel level (after its fader), the crossfader gain on that channel and what that adds up to (heardDb), plus the master level. Pass samples > 1 to get a time series (to watch a blend).",
    inputSchema: objectSchema({
      samples: { type: "integer", minimum: 1, maximum: 20, description: "number of readings, default 1" },
      intervalMs: { type: "integer", minimum: 50, maximum: 2000, description: "gap between readings, default 250" },
    }),
    call: async (a) => {
      const q = isRecord(a) ? a : {};
      const n = Math.min(20, Math.max(1, Math.round(typeof q.samples === "number" ? q.samples : 1)));
      const gap = Math.min(2000, Math.max(50, typeof q.intervalMs === "number" ? q.intervalMs : 250));
      const rows: Json[] = [];
      for (let i = 0; i < n; i++) {
        if (i) await wait(gap);
        rows.push({
          A: heard(app.A),
          B: heard(app.B),
          masterDb: level(app.engine.master.cells.level.value),
          crossfader: r3(app.engine.xf.pos),
          blend: blendInfo()?.progress ?? null,
        });
      }
      return ok(n === 1 ? rows[0] : rows);
    },
  };

  const rowOf = (e: TrackEntry) => {
    const { bpm, key } = trackInfo(app, e);
    return {
      id: e.id,
      title: e.title,
      artist: e.artist,
      bpm: bpm === null ? null : r3(bpm),
      key: keyState(key),
      duration: e.duration ?? null,
      crates: e.crates,
      onDeck: [app.A, app.B].filter((c) => c.track.value?.id === e.id).map((c) => c.id),
    };
  };
  const find = (query: string, crate?: string) => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return app.library.value.filter((e) => {
      if (crate && !e.crates.includes(crate)) return false;
      const hay = `${e.title} ${e.artist}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  };
  const searchLibrary: McpTool = {
    name: "search_library",
    description:
      "Search the library by words in title or artist (all words must match; empty lists everything), optionally within a crate. Returns ids for load_track, with BPM and key once a track is analysed (null before).",
    inputSchema: objectSchema({ query: { type: "string" }, crate: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 100 } }),
    call: async (a) => {
      const q = isRecord(a) ? a : {};
      const rows = find(typeof q.query === "string" ? q.query : "", typeof q.crate === "string" ? q.crate : undefined);
      const limit = Math.min(100, Math.max(1, Math.round(typeof q.limit === "number" ? q.limit : 20)));
      if (!rows.length)
        return ok(
          { total: 0, tracks: [] },
          `No track matches${typeof q.query === "string" && q.query ? ` "${q.query}"` : ""}. The library holds ${app.library.value.length} tracks.`,
        );
      return ok({ total: rows.length, tracks: rows.slice(0, limit).map(rowOf) });
    },
  };

  // ---------- 3. compound tools
  const loadTrack: McpTool = {
    name: "load_track",
    description:
      "Load a library track onto a deck and (by default) wait until its beat grid is ready, so SYNC works right after. Auto gain has levelled it by then (trimDb), so tracks match in loudness without touching TRIM. Give trackId (from search_library) or query (must match exactly one track). A deck that is playing refuses: pause it first.",
    inputSchema: objectSchema(
      {
        deck: { type: "string", enum: ["A", "B"] },
        trackId: { type: "string" },
        query: { type: "string", description: "words of the title or artist; used when trackId is not given" },
        waitForGrid: { type: "boolean", description: "default true" },
        timeoutSec: { type: "integer", minimum: 1, maximum: 110, description: "how long to wait for the analysis, default 60" },
      },
      ["deck"],
    ),
    call: async (a) => {
      if (!isRecord(a)) return fail("Arguments must be an object.");
      const ctl = deckOf(a.deck);
      if (typeof ctl === "string") return fail(ctl);
      let entry: TrackEntry | undefined;
      if (typeof a.trackId === "string") {
        entry = app.library.value.find((e) => e.id === a.trackId);
        if (!entry) return fail(`No library track has id "${a.trackId}". Use search_library to get ids.`);
      } else if (typeof a.query === "string" && a.query.trim()) {
        const hits = find(a.query);
        if (hits.length === 0) return fail(`No track matches "${a.query}". Use search_library to see what is there.`);
        if (hits.length > 1)
          return fail(
            `"${a.query}" matches ${hits.length} tracks: ${hits
              .slice(0, 6)
              .map((e) => `${e.title} (${e.id})`)
              .join("; ")}. Pass trackId.`,
          );
        entry = hits[0];
      } else return fail('Pass "trackId" or "query".');
      const why = app.loadRefusal(ctl);
      if (why) return fail(why);
      if (!(await app.loadInto(ctl, entry!))) return fail(app.notice.value?.text ?? `Deck ${ctl.id} could not load "${entry!.title}".`);
      if (a.waitForGrid !== false) {
        const until = performance.now() + (typeof a.timeoutSec === "number" ? a.timeoutSec : 60) * 1000;
        while (performance.now() < until && ctl.bpm === null && !["failed", "cancelled"].includes(ctl.analysis.value.kind)) await wait(200);
      }
      // until auto gain has measured it, TRIM still shows the level of the track before
      const settled = performance.now() + 10_000;
      while (performance.now() < settled && !levelSettled(app, ctl)) await wait(50);
      const s = deckState(ctl);
      const note =
        ctl.bpm === null
          ? ctl.analysis.value.kind === "failed"
            ? " Analysis failed; SYNC is not possible on this deck."
            : " The beat grid is not ready yet (analysis still running); poll describe_booth."
          : "";
      return ok(s, `Loaded "${entry!.title}" on deck ${ctl.id}${ctl.bpm !== null ? ` (${s.bpm} BPM)` : ""}.${note} State: ${JSON.stringify(s)}`);
    },
  };

  const setPlaying: McpTool = {
    name: "set_playing",
    description: "Play or pause a deck (idempotent, unlike the toggling play button). Plays from the current position.",
    inputSchema: objectSchema({ deck: { type: "string", enum: ["A", "B"] }, playing: { type: "boolean" } }, ["deck", "playing"]),
    call: async (a) => {
      if (!isRecord(a)) return fail("Arguments must be an object.");
      const ctl = deckOf(a.deck);
      if (typeof ctl === "string") return fail(ctl);
      if (typeof a.playing !== "boolean") return fail('"playing" must be true or false.');
      if (!ctl.track.value) return fail(`Deck ${ctl.id} has no track loaded. Use load_track first.`);
      const blocked = a.playing ? await audioBlockedResult(app.ctx) : null;
      if (blocked) return blocked;
      if (ctl.deck.cells.playing.value === a.playing) return ok(deckState(ctl), `Deck ${ctl.id} was already ${a.playing ? "playing" : "paused"}.`);
      const r = await runCommand(`deck.${ctl.id}.play`, undefined);
      return r.isError ? r : ok(deckState(ctl), `Deck ${ctl.id} is now ${a.playing ? "playing" : "paused"}.`);
    },
  };

  const setSync: McpTool = {
    name: "set_sync",
    description:
      "Turn SYNC on or off for a deck (idempotent). On: the deck follows the other deck's tempo (and, in phase mode, jumps onto its bar phase). Needs both decks analysed.",
    inputSchema: objectSchema({ deck: { type: "string", enum: ["A", "B"] }, on: { type: "boolean" } }, ["deck", "on"]),
    call: async (a) => {
      if (!isRecord(a)) return fail("Arguments must be an object.");
      const ctl = deckOf(a.deck);
      if (typeof ctl === "string") return fail(ctl);
      if (typeof a.on !== "boolean") return fail('"on" must be true or false.');
      if (ctl.sync.value !== a.on) {
        const r = await runCommand(`deck.${ctl.id}.sync`, undefined);
        if (r.isError) return r;
      }
      if (ctl.sync.value !== a.on) return fail(`SYNC on deck ${ctl.id} did not change. Is a track loaded and analysed on both decks?`);
      return ok(
        deckState(ctl),
        `SYNC on deck ${ctl.id} is ${ctl.sync.value ? "on" : "off"}. Deck ${ctl.id} now runs at ${deckState(ctl).effectiveBpm} BPM.${ctl.tempoClamped.value && ctl.sync.value ? ` The tempo fader range (±${r3(app.settings.tempoRange.value * 100)} %) is too small to reach the master tempo; press deck.${ctl.id}.tempo.range for the wider range.` : ""}`,
      );
    },
  };

  const blendTool: McpTool = {
    name: "blend",
    description:
      "Crossfade to the other deck over a number of bars (4 beats each, at the master tempo): moves the crossfader smoothly from where it is to the far side of `to`. Returns at once with the duration; watch it with get_levels (samples) or describe_booth. The target deck must be playing (or pass startTarget). Any crossfader command, or blend_stop, ends it.",
    inputSchema: objectSchema(
      {
        to: { type: "string", enum: ["A", "B"], description: "the deck to blend to" },
        bars: { type: "integer", minimum: 1, maximum: 64, description: "default 16" },
        startTarget: { type: "boolean", description: "play the target deck first if it is paused (default false)" },
      },
      ["to"],
    ),
    call: async (a) => {
      if (!isRecord(a)) return fail("Arguments must be an object.");
      const target = deckOf(a.to);
      if (typeof target === "string") return fail(target.replace("deck", "to"));
      const bars = a.bars === undefined ? 16 : a.bars;
      if (typeof bars !== "number" || !Number.isInteger(bars) || bars < 1 || bars > 64) return fail('"bars" must be an integer from 1 to 64.');
      if (!target.track.value) return fail(`Deck ${target.id} has no track loaded. Use load_track first.`);
      if (app.mix.running.value) return fail("A scheduled mix is running and may move the crossfader. Use cancel_mix first.");
      if (!target.deck.cells.playing.value) {
        if (a.startTarget !== true)
          return fail(
            `Deck ${target.id} is paused, so blending to it would fade into silence. Play it first (set_playing), or pass startTarget: true.`,
          );
        const blocked = await audioBlockedResult(app.ctx);
        if (blocked) return blocked;
        const r = await runCommand(`deck.${target.id}.play`, undefined);
        if (r.isError) return r;
      }
      stopBlend();
      const bpm = app.masterBpm();
      const seconds = (bars * 4 * 60) / bpm;
      const goal = target.id === "B" ? 1 : 0;
      const from = app.engine.xf.pos;
      if (Math.abs(from - goal) < 1e-3) return ok({ done: true }, `The crossfader is already all the way on deck ${target.id}.`);
      const startedAt = performance.now();
      const step = () => {
        const f = Math.min(1, (performance.now() - startedAt) / 1000 / seconds);
        app.commands.run("xfader.set", "down", { position: from + (goal - from) * f });
        if (f >= 1) stopBlend();
      };
      const timer = window.setInterval(step, 50);
      blend = { to: target.id, bars, seconds, startedAt, timer };
      step();
      return ok(
        { to: target.id, bars, seconds: r3(seconds), bpm: r3(bpm) },
        `Blending to deck ${target.id} over ${bars} bars: ${seconds.toFixed(1)} s at ${bpm.toFixed(1)} BPM. Watch get_levels or describe_booth.`,
      );
    },
  };
  const blendStop: McpTool = {
    name: "blend_stop",
    description: "Stop a running blend where the crossfader is now.",
    inputSchema: objectSchema({}),
    call: async () => {
      const was = blendInfo();
      stopBlend();
      return ok(
        { stopped: !!was, crossfader: r3(app.engine.xf.pos) },
        was ? `Blend stopped at crossfader ${app.engine.xf.pos.toFixed(2)}.` : "No blend was running.",
      );
    },
  };

  // ---------- mixer params through paramTools
  // The fader is linear gain on the channel; the agent is held to 0..1 (unity), the on-screen fader's own range.
  const fader = (ctl: DeckCtl) => ({
    get value() {
      return ctl.strip.channel.params.gain.value;
    },
    set value(v: number) {
      ctl.strip.channel.params.gain.value = v;
    },
    label: `Deck ${ctl.id} channel fader (linear gain, 1 = unity, 0.1 = -20 dB)`,
    min: 0,
    max: 1,
    step: 0.01,
  });
  const registry: Record<string, ParamLikeRegistryEntry> = {};
  for (const ctl of app.decks) {
    const p = ctl.strip.params;
    registry[`${ctl.id}_trimDb`] = paramView(p.trimDb, `Deck ${ctl.id} TRIM (dB)`);
    registry[`${ctl.id}_high`] = paramView(p.high, `Deck ${ctl.id} HIGH band (dB, -26 is a kill)`);
    registry[`${ctl.id}_mid`] = paramView(p.mid, `Deck ${ctl.id} MID band (dB, -26 is a kill)`);
    registry[`${ctl.id}_low`] = paramView(p.low, `Deck ${ctl.id} LOW band (dB, -26 is a kill)`);
    registry[`${ctl.id}_filter`] = paramView(p.color, `Deck ${ctl.id} FILTER (-1 low-pass closed, 0 off, +1 high-pass closed)`);
    registry[`${ctl.id}_cue`] = paramView(p.cue, `Deck ${ctl.id} headphone cue send`);
    registry[`${ctl.id}_fader`] = fader(ctl) as ParamLikeRegistryEntry;
  }
  const flat = (ctl: DeckCtl) => ({
    [`${ctl.id}_trimDb`]: 0,
    [`${ctl.id}_high`]: 0,
    [`${ctl.id}_mid`]: 0,
    [`${ctl.id}_low`]: 0,
    [`${ctl.id}_filter`]: 0,
  });
  const mixer = paramTools(registry as ParamLikeRegistry, {
    actions: {
      reset_mixer: {
        description: "Set TRIM, the three EQ bands and FILTER of both decks back to flat (0). Faders and crossfader are not touched.",
        update: () => ({ ...flat(app.A), ...flat(app.B) }),
      },
    },
  });

  const tools: McpTool[] = [
    describeBooth,
    getLevels,
    searchLibrary,
    loadTrack,
    setPlaying,
    setSync,
    blendTool,
    blendStop,
    listCommands,
    press,
    ...mixTools(app, { ok, fail, deckOf }, stopBlend),
    ...generated,
    ...mixer,
  ];
  // every call is announced to the indicator and can never reject
  const wrapped = tools.map<McpTool>((tool) => ({
    ...tool,
    call: async (args) => {
      onCall(tool.name);
      try {
        return await tool.call(args);
      } catch (err) {
        return fail(`${tool.name} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  }));
  return { tools: wrapped, dispose: stopBlend };
}

type ParamLikeRegistryEntry = ParamLikeRegistry[string];
/** a core Param as the plain fields paramTools reads: value goes through the param, so its bind and validate apply */
function paramView<T>(p: { value: T; min?: number; max?: number; step?: number }, label: string): ParamLikeRegistryEntry {
  return {
    label,
    get value() {
      return p.value;
    },
    set value(v: T) {
      p.value = v;
    },
    min: p.min,
    max: p.max,
    step: p.step,
  } as ParamLikeRegistryEntry;
}
