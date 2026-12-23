// MCP tools for the draw synth (opt-in with ?mcp): one list of `McpTool`s served over @audiorective/mcp/page's bridge.
// Every number an agent needs is in the result's `content` (JSON text); `data` carries the same for in-page callers.
// Setters refuse out-of-range values with the allowed range (nothing is clamped). The measuring tools render the app's own engine in an
// OfflineAudioContext, so they measure rendered audio, not settings, and never touch the live sound.
import { legacyPresetNames } from "./i18n/legacy";
import { audioBlockedResult, connectMcpBridge, type McpTool, type McpToolResult } from "@audiorective/mcp/page";
import type { DrawSynthApp } from "./app";
import { RATIOS, releaseOf } from "./engine/engine";
import { N, PRESETS, harmonics } from "./engine/wave";
import { NOTE_LABELS, analyzeNote, barLine, controlStudy, fmSidebands, slotOf, swapStudy, voiceRun, type ControlChange } from "./measure/lab";
import { FLAG_RULES } from "./measure/maths";
import { nodeStats } from "./measure/probe";

const KNOBS = ["fuzz", "smooth", "morph", "release"] as const;
const FADERS = ["drive", "volume", "tempo"] as const;
const STEP_NAMES = ["C", "D", "E", "G", "A", "Ċ"];
const PRESET_ALIASES: Record<string, number> = { sine: 0, square: 1, saw: 2, sawtooth: 2, triangle: 3, tri: 3, pulse: 4, bell: 5 };
const LIVE_RULE =
  "the live readout flags a replacement when the output meter sees a jump larger than 0.12 AND larger than 2.2 times the largest jump of the last second, within 150 ms after it started";

const r = (v: number, d = 4) => +v.toFixed(d);
const ok = (obj: unknown): McpToolResult => ({ content: JSON.stringify(obj), data: obj });
const bad = (msg: string): McpToolResult => ({ content: msg, isError: true });
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

class Refusal extends Error {}
const refuse = (m: string): never => {
  throw new Refusal(m);
};
const guarded =
  (fn: (args: any) => Promise<McpToolResult>) =>
  async (args: unknown): Promise<McpToolResult> => {
    try {
      return await fn(args ?? {});
    } catch (e) {
      if (e instanceof Refusal) return bad(e.message);
      throw e;
    }
  };
function num(v: unknown, name: string, lo: number, hi: number): number {
  if (!isNum(v)) refuse(`${name} must be a number from ${lo} to ${hi}; got ${JSON.stringify(v)}.`);
  if ((v as number) < lo || (v as number) > hi) refuse(`${name} is ${v}, outside ${lo} to ${hi}; nothing is clamped.`);
  return v as number;
}
function integer(v: unknown, name: string, lo: number, hi: number): number {
  const n = num(v, name, lo, hi);
  if (!Number.isInteger(n)) refuse(`${name} must be a whole number; got ${n}.`);
  return n;
}
/** A note label C3..C4 to its step slot 1..6. */
function noteSlot(v: unknown, name = "note"): number {
  if (v === undefined) return 1;
  const s = slotOf(String(v).toUpperCase());
  if (s < 1) refuse(`${name} must be one of ${NOTE_LABELS.join(", ")}; got ${JSON.stringify(v)}.`);
  return s;
}
function presetIndex(v: unknown): number {
  if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < PRESETS.length) return v;
  const s = String(v);
  const byName = PRESETS.findIndex((p) => p.name === s);
  if (byName >= 0) return byName;
  // Keep preset names from older saved tool calls readable.
  const legacy = legacyPresetNames.indexOf(s);
  if (legacy >= 0) return legacy;
  if (s.toLowerCase() in PRESET_ALIASES) return PRESET_ALIASES[s.toLowerCase()]!;
  return refuse(
    `preset must be an index 0..${PRESETS.length - 1} or one of ${PRESETS.map((p, i) => `${i}=${p.name}`).join(", ")} (English: ${Object.keys(PRESET_ALIASES).join(", ")}); got ${JSON.stringify(v)}.`,
  );
}
/** A step is 0..6 or off, C D E G A Ċ (C' also works, and C3..C4). */
function stepSlot(v: unknown): number {
  if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 6) return v;
  const s = String(v);
  if (s === "off" || s === "-" || s === "") return 0;
  let i = STEP_NAMES.indexOf(s);
  if (i < 0 && s === "C'") i = 5;
  if (i < 0) i = (NOTE_LABELS as readonly string[]).indexOf(s.toUpperCase());
  if (i < 0) refuse(`a step is 0..6 or off, C, D, E, G, A, Ċ (C' also works); got ${JSON.stringify(v)}.`);
  return i + 1;
}

/** A wave spec: exactly one of points (256 values -1..1), preset (name or index), harmonics (1..32 amplitudes 0..1, sine phase). */
type WaveSpec = { points?: unknown; preset?: unknown; harmonics?: unknown };
type ParsedWave = { kind: "preset" | "points" | "harmonics"; preset: number; label: string; points: Float32Array; scaledBy?: number };
export function parseWave(spec: WaveSpec | undefined, what: string): ParsedWave {
  if (!spec || typeof spec !== "object") return refuse(`${what}: give one of points, preset or harmonics.`);
  const given = (["points", "preset", "harmonics"] as const).filter((k) => spec[k] !== undefined);
  if (given.length !== 1) return refuse(`${what}: give exactly one of points, preset, harmonics (got ${given.join(", ") || "none"}).`);
  const kind = given[0]!;
  if (kind === "preset") {
    const i = presetIndex(spec.preset);
    return { kind, preset: i, label: `preset ${PRESETS[i]!.name}`, points: PRESETS[i]!.make() };
  }
  if (kind === "points") {
    const p = spec.points;
    if (!Array.isArray(p) || p.length !== N)
      refuse(`${what}.points must be an array of exactly ${N} numbers (one cycle, -1..1); got ${Array.isArray(p) ? p.length : typeof p} items.`);
    (p as unknown[]).forEach((v, i) => num(v, `${what}.points[${i}]`, -1, 1));
    return { kind, preset: -1, label: "points", points: Float32Array.from(p as number[]) };
  }
  const h = spec.harmonics;
  if (!Array.isArray(h) || h.length < 1 || h.length > 32)
    refuse(
      `${what}.harmonics must be an array of 1..32 amplitudes (index 0 = harmonic 1), each 0..1; got ${Array.isArray(h) ? h.length : typeof h} items.`,
    );
  (h as unknown[]).forEach((v, i) => num(v, `${what}.harmonics[${i}]`, 0, 1));
  const w = new Float32Array(N);
  (h as number[]).forEach((a, i) => {
    for (let n = 0; n < N; n++) w[n] = w[n]! + a * Math.sin((2 * Math.PI * (i + 1) * n) / N);
  });
  let pk = 0;
  for (const v of w) pk = Math.max(pk, Math.abs(v));
  if (pk > 1) for (let n = 0; n < N; n++) w[n] = w[n]! / pk; // the dish holds -1..1: the whole set is scaled together, the ratios between harmonics stay
  return { kind, preset: -1, label: "harmonics", points: w, ...(pk > 1 ? { scaledBy: r(1 / pk) } : {}) };
}

const schemaWave = {
  type: "object",
  description: "Exactly one of: points, preset, harmonics.",
  properties: {
    points: {
      type: "array",
      items: { type: "number", minimum: -1, maximum: 1 },
      minItems: N,
      maxItems: N,
      description: "one cycle, 256 values -1..1; index i is phase i/256, the sound starts at index 0 going up",
    },
    preset: {
      description: `preset index 0..5 or name: ${PRESETS.map((p, i) => `${i}=${p.name}`).join(", ")}; English sine, square, saw, triangle, pulse, bell also work`,
      anyOf: [{ type: "integer" }, { type: "string" }],
    },
    harmonics: {
      type: "array",
      items: { type: "number", minimum: 0, maximum: 1 },
      minItems: 1,
      maxItems: 32,
      description:
        "amplitudes of harmonics 1..32 (index 0 = harmonic 1), sine phase; missing ones are 0. A set whose peak is above 1 is scaled as a whole to peak 1 (scaledBy says by how much)",
    },
  },
};

const noteEnum = { type: "string", enum: [...NOTE_LABELS] };

export function mcpTools(app: DrawSynthApp): McpTool[] {
  const waveSummary = (w: Float32Array) => {
    let pk = 0,
      sq = 0;
    for (const v of w) {
      pk = Math.max(pk, Math.abs(v));
      sq += v * v;
    }
    return { peak: r(pk), rms: r(Math.sqrt(sq / w.length)) };
  };
  const names = (p: number[]) => p.map((s) => (s ? STEP_NAMES[s - 1]! : "-"));
  const describe = (e: Awaited<ReturnType<typeof app.ensure>>) =>
    `current sound (preset ${PRESETS[e.preset]!.name}${e.edited ? " edited" : ""}, Smooth ${r(e.knobs.smooth, 2)}${e.depth > 0.001 ? `, FM x${e.ratio} depth ${r(e.depth, 2)}` : ""})`;

  const state = async () => {
    const e = await app.ensure();
    const synth = e.synth;
    return {
      playing: e.playing,
      audio: app.ctx?.state ?? "not-created",
      sampleRate: app.ctx?.sampleRate,
      tool: e.tool,
      preset: { name: PRESETS[e.preset]!.name, edited: e.edited },
      wave: waveSummary(e.drawn),
      knobs: { ...e.knobs, releaseSeconds: r(releaseOf(e.knobs.release), 3) },
      faders: { ...e.faders, bpm: Math.round(e.bpm) },
      fm: { ratio: e.ratio, depth: r(e.depth), indexRadians: r(e.beta), ratios: RATIOS },
      steps: names(e.pending),
      heardSteps: names(e.heard),
      stepsNote: "steps = the pattern you edited; heardSteps = what plays now. While playing, an edit is heard from the next bar line",
      voices: { sounding: synth.sounding, notesStarted: synth.notesOn, late: e.late, clockMisses: e.misses },
      replacements: { ...app.clicks, rule: LIVE_RULE },
      ...(nodeStats
        ? { webAudioNodes: { created: nodeStats.created, disconnected: nodeStats.disconnectedAll, collected: nodeStats.collected } }
        : {}),
    };
  };

  const getState: McpTool = {
    name: "get_state",
    description:
      "Everything the controls show: transport, preset, knobs, faders, FM, the 16 steps (edited and heard), live voice counts, and the click readout of the last 20 wave replacements with its flag rule.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async call() {
      return ok(await state());
    },
  };

  const readWave = async (withPoints: boolean) => {
    const e = await app.ensure();
    return {
      preset: { name: PRESETS[e.preset]!.name, edited: e.edited },
      wave: waveSummary(e.drawn),
      harmonicsDrawn: Array.from(harmonics(e.drawn).amp, (v) => r(v)),
      harmonicsHeard: Array.from(e.harmView(), (v) => r(v)),
      heardNote: `harmonicsHeard = what the spokes show: the drawn cycle after the Smooth low-pass (Smooth ${r(e.knobs.smooth, 2)})`,
      fmOn: e.depth > 0.001,
      ...(withPoints ? { points: Array.from(e.drawn, (v) => r(v)) } : {}),
    };
  };

  const setWave: McpTool = {
    name: "set_wave",
    description:
      "Replace the drawn wave. Give exactly one of `points` (256 values), `preset` (name or index) or `harmonics` (amplitudes of harmonics 1..32). Notes already sounding follow it with a 5 ms crossfade, it is one undo step, and it shows on the dish. Returns the harmonics drawn and heard.",
    inputSchema: { type: "object", properties: schemaWave.properties, additionalProperties: false },
    call: guarded(async (args) => {
      const spec = parseWave(args as WaveSpec, "set_wave");
      const e = await app.ensure();
      if (spec.kind === "preset") e.setPreset(spec.preset);
      else e.setPoints(spec.points);
      return ok({ set: spec.label, ...(spec.scaledBy ? { scaledBy: spec.scaledBy } : {}), ...(await readWave(false)) });
    }),
  };

  const readWaveTool: McpTool = {
    name: "read_wave",
    description:
      "Read the drawn wave: its harmonics 1..32 (drawn amplitude, and the amplitude heard after Smooth), peak, rms, preset. `points: true` adds the 256 points. These are the app's numbers; use analyze_note to measure rendered audio.",
    inputSchema: {
      type: "object",
      properties: { points: { type: "boolean", description: "include the 256 points (default false)" } },
      additionalProperties: false,
    },
    async call(args) {
      return ok(await readWave(!!(args as { points?: boolean } | undefined)?.points));
    },
  };

  const setControls: McpTool = {
    name: "set_controls",
    description:
      "Set any of: knobs (fuzz, smooth = Smooth, morph = Morph, release = Release; each 0..1), faders (drive, volume, tempo; each 0..1, tempo 0..1 = 70..160 BPM), fm_ratio (one of 0.5, 1, 1.5, 2, 3, 3.5, 4, 7), fm_depth (0..1, index = 8 x depth radians). All values are checked first; one bad value refuses the whole call and changes nothing.",
    inputSchema: {
      type: "object",
      properties: {
        knobs: {
          type: "object",
          properties: Object.fromEntries(KNOBS.map((k) => [k, { type: "number", minimum: 0, maximum: 1 }])),
          additionalProperties: false,
        },
        faders: {
          type: "object",
          properties: Object.fromEntries(FADERS.map((k) => [k, { type: "number", minimum: 0, maximum: 1 }])),
          additionalProperties: false,
        },
        fm_ratio: { type: "number", enum: RATIOS },
        fm_depth: { type: "number", minimum: 0, maximum: 1 },
      },
      additionalProperties: false,
    },
    call: guarded(async (a: { knobs?: Record<string, unknown>; faders?: Record<string, unknown>; fm_ratio?: unknown; fm_depth?: unknown }) => {
      const knobs: [(typeof KNOBS)[number], number][] = [];
      const faders: [(typeof FADERS)[number], number][] = [];
      for (const [k, v] of Object.entries(a.knobs ?? {})) {
        if (!(KNOBS as readonly string[]).includes(k)) refuse(`unknown knob "${k}"; knobs are ${KNOBS.join(", ")}.`);
        knobs.push([k as (typeof KNOBS)[number], num(v, `knobs.${k}`, 0, 1)]);
      }
      for (const [k, v] of Object.entries(a.faders ?? {})) {
        if (!(FADERS as readonly string[]).includes(k)) refuse(`unknown fader "${k}"; faders are ${FADERS.join(", ")}.`);
        faders.push([k as (typeof FADERS)[number], num(v, `faders.${k}`, 0, 1)]);
      }
      let ratio: number | undefined;
      if (a.fm_ratio !== undefined) {
        if (!isNum(a.fm_ratio) || !RATIOS.includes(a.fm_ratio))
          refuse(`fm_ratio must be one of ${RATIOS.join(", ")}; got ${JSON.stringify(a.fm_ratio)}.`);
        ratio = a.fm_ratio as number;
      }
      const depth = a.fm_depth === undefined ? undefined : num(a.fm_depth, "fm_depth", 0, 1);
      if (!knobs.length && !faders.length && ratio === undefined && depth === undefined)
        refuse("nothing to set: give knobs, faders, fm_ratio or fm_depth.");
      const e = await app.ensure();
      for (const [k, v] of knobs) e.setKnob(k, v);
      for (const [k, v] of faders) e.setFader(k, v);
      if (ratio !== undefined) e.setRatioIndex(RATIOS.indexOf(ratio));
      if (depth !== undefined) e.setDepth(depth);
      app.echoControls(e);
      const s = await state();
      return ok({ knobs: s.knobs, faders: s.faders, fm: s.fm });
    }),
  };

  const setSteps: McpTool = {
    name: "set_steps",
    description:
      "Edit the 16-step pattern. `steps`: the whole pattern as 16 entries (each 0..6 or off, C, D, E, G, A, Ċ = C3 D3 E3 G3 A3 C4; C' also works), or `set`: a list of {step 0..15, note} edits. While playing, an edit is heard from the next bar line, and on it even when that bar line is already given to the audio thread (use bar_line to measure that).",
    inputSchema: {
      type: "object",
      properties: {
        steps: { type: "array", minItems: 16, maxItems: 16, items: { anyOf: [{ type: "integer", minimum: 0, maximum: 6 }, { type: "string" }] } },
        set: {
          type: "array",
          items: {
            type: "object",
            properties: { step: { type: "integer", minimum: 0, maximum: 15 }, note: { anyOf: [{ type: "integer" }, { type: "string" }] } },
            required: ["step", "note"],
          },
        },
      },
      additionalProperties: false,
    },
    call: guarded(async (a: { steps?: unknown[]; set?: { step: number; note: unknown }[] }) => {
      const edits: [number, number][] = [];
      if (a.steps !== undefined) {
        if (!Array.isArray(a.steps) || a.steps.length !== 16)
          refuse(`steps must have exactly 16 entries; got ${Array.isArray(a.steps) ? a.steps.length : typeof a.steps}.`);
        a.steps.forEach((v, i) => edits.push([i, stepSlot(v)]));
      }
      for (const x of a.set ?? []) edits.push([integer(x.step, "set.step", 0, 15), stepSlot(x.note)]);
      if (!edits.length) refuse("nothing to set: give steps (16 entries) or set ([{step, note}]).");
      const e = await app.ensure();
      for (const [i, slot] of edits) if (e.pending[i] !== slot) e.setStep(i, slot);
      return ok({
        steps: names(e.pending),
        heardSteps: names(e.heard),
        playing: e.playing,
        landsAt: e.playing ? "the next bar line" : "bar 0 when you play",
      });
    }),
  };

  const transport: McpTool = {
    name: "transport",
    description:
      'Start or stop the loop: action "play" or "stop". Playing needs a running AudioContext; a browser holds it paused until the person clicks the page once, then this answers with that request (ask them to click, then retry). The measuring tools render offline and need no sound.',
    inputSchema: {
      type: "object",
      properties: { action: { type: "string", enum: ["play", "stop"] } },
      required: ["action"],
      additionalProperties: false,
    },
    async call(args) {
      const action = (args as { action?: string } | undefined)?.action;
      if (action !== "play" && action !== "stop") return bad(`action must be "play" or "stop"; got ${JSON.stringify(action)}.`);
      const e = await app.ensure();
      if (action === "stop") {
        if (e.playing) await app.toggle();
        return ok({ playing: e.playing });
      }
      const blocked = await audioBlockedResult(app.ctx!);
      if (blocked) return blocked;
      if (!e.playing) await app.toggle();
      return ok({ playing: e.playing, audio: app.ctx!.state, bpm: Math.round(e.bpm) });
    },
  };

  // ------------------------------------------------------------------ offline measurements
  const analyze: McpTool = {
    name: "analyze_note",
    description:
      "Render one sustained note of the CURRENT sound offline (the drawn wave, Smooth and, unless with_fm is false, FM; no Morph, drive or delay) and return the amplitude of harmonics 1..N measured from the rendered samples (Hann-windowed projection at exactly k x f0), as a fraction of a unit sine and in dB, next to what the app's own view of the same cycle predicts (the drawn spokes, or the FM sideband view when FM is on); diffDb = measured - expected. Use it to prove that the harmonics you drew are the ones you hear. Arguments: note (C3 D3 E3 G3 A3 C4, default C3), harmonics (1..32, default 16), seconds (0.6..8, default 1.2), with_fm (default true).",
    inputSchema: {
      type: "object",
      properties: {
        note: noteEnum,
        harmonics: { type: "integer", minimum: 1, maximum: 32 },
        seconds: { type: "number", minimum: 0.6, maximum: 8 },
        with_fm: { type: "boolean" },
      },
      additionalProperties: false,
    },
    call: guarded(async (a: { note?: unknown; harmonics?: number; seconds?: number; with_fm?: boolean }) => {
      const slot = noteSlot(a.note);
      const H = a.harmonics === undefined ? 16 : integer(a.harmonics, "harmonics", 1, 32);
      const seconds = a.seconds === undefined ? 1.2 : num(a.seconds, "seconds", 0.6, 8);
      const e = await app.ensure();
      const res = await analyzeNote(e, { slot, harmonics: H, seconds, withFm: a.with_fm !== false });
      return ok({
        sound: describe(e),
        note: NOTE_LABELS[slot - 1],
        f0Hz: r(res.f0, 2),
        fmOn: res.fmOn,
        rendered: `${seconds} s at 48000 Hz, window 0.3 s to ${r(seconds - 0.1, 2)} s`,
        chainGain: r(res.chainGain, 4),
        comparedHarmonics: res.compared,
        maxAbsDiffDb: res.maxAbsDiffDb === null ? null : r(res.maxAbsDiffDb, 3),
        note2: res.fmOn
          ? "FM is on: expected is the app's sideband view (integer harmonics of the carrier); pass with_fm false to compare the drawn spokes"
          : "expected = the heard spokes (drawn x Smooth); measured is divided by the chain gain (a unit sine's output), so 1 = full scale of the dish",
        harmonics: res.rows,
      });
    }),
  };

  const sidebands: McpTool = {
    name: "fm_sidebands",
    description:
      "Render one note offline with phase-modulation FM on a SINE and compare every component with the Bessel prediction: a component at (1 + ratio x n) x f0 has amplitude A x |sum of J_n(I)| over the orders n that land on it, with I = 8 x depth radians and A the carrier measured with FM off. The current wave must be a sine (preset 0, Smooth low) unless `sine: true`, which renders a pure sine instead of the drawn wave. Defaults to the current FM ratio and depth; give `ratio` (0.5, 1, 1.5, 2, 3, 3.5, 4, 7) and `depth` (0..1) to test others. Returns, per component, measured and expected dB and the difference, and the worst difference over components within 40 dB of the strongest.",
    inputSchema: {
      type: "object",
      properties: {
        note: noteEnum,
        ratio: { type: "number", enum: RATIOS },
        depth: { type: "number", minimum: 0, maximum: 1 },
        sine: { type: "boolean" },
        orders: { type: "integer", minimum: 2, maximum: 30, description: "Bessel orders summed each way (default 14)" },
      },
      additionalProperties: false,
    },
    call: guarded(async (a: { note?: unknown; ratio?: number; depth?: number; sine?: boolean; orders?: number }) => {
      const slot = noteSlot(a.note);
      const e = await app.ensure();
      if (a.ratio !== undefined && !RATIOS.includes(a.ratio)) refuse(`ratio must be one of ${RATIOS.join(", ")}; got ${JSON.stringify(a.ratio)}.`);
      const ratio = a.ratio ?? e.ratio;
      const depth = a.depth === undefined ? e.depth : num(a.depth, "depth", 0, 1);
      const orders = a.orders === undefined ? 14 : integer(a.orders, "orders", 2, 30);
      if (depth <= 0) refuse("depth is 0: there are no sidebands. Set depth > 0 (or pass `depth`).");
      if (!a.sine) {
        const h = e.harmView();
        let rest = 0;
        for (let k = 1; k < 32; k++) rest += h[k]! * h[k]!;
        if (h[0]! < 0.05 || Math.sqrt(rest) / h[0]! > 0.01)
          return bad(
            "the heard wave is not a sine (harmonics 2..32 are above 1 % of harmonic 1), so Bessel does not apply. Set preset 0 (Sine) with Smooth 0 first, or pass sine: true to render a pure sine instead.",
          );
      }
      const res = await fmSidebands(e, { slot, ratio, depth, sine: !!a.sine, orders });
      return ok({
        note: NOTE_LABELS[slot - 1],
        f0Hz: r(res.f0, 2),
        ratio,
        depth,
        indexRadians: r(res.beta, 4),
        carrier: a.sine ? "pure sine (sine: true)" : "the drawn wave (a sine) as heard",
        components: res.components.length,
        comparedWithin40dB: res.comparedWithin40dB,
        maxAbsDiffDb: r(res.maxAbsDiffDb, 4),
        note2:
          "orders that land on the same frequency (fractional ratios, negative orders folding over 0) are summed with sign before the absolute value; expected = carrier amplitude measured with FM off x |sum J_n(I)|, from an independent Bessel integral",
        sidebands: res.components,
      });
    }),
  };

  const clickStats: McpTool = {
    name: "click_stats",
    description:
      "Does a change click? Measured offline on rendered samples, over many moments of sustained notes. Give EXACTLY ONE of: `to` = {points | preset | harmonics} (replace the drawn wave; the new wave uses the current Smooth) or `change` = {control, value} with control one of smooth (Smooth), morph (Morph), fm_depth, fm_ratio (the change goes from the current setting to `value`). A trial renders the notes untouched (O), with the new sound from the start (N) and with the change at one moment (A). Flag rule for a wave or Smooth change: " +
      FLAG_RULES.table +
      ". Flag rule for Morph: " +
      FLAG_RULES.linear +
      ". Flag rule for FM depth or ratio (run on a pure sine carrier): " +
      FLAG_RULES.smoothCarrier +
      ". Controls run in the same call: the same trials with a hard (no-crossfade) switch, which must be flagged, and with nothing changed, which must not; if either fails the result says so. Arguments: to or change, phases (4..40, default 10), notes (C3..C4, default C3 and G3).",
    inputSchema: {
      type: "object",
      properties: {
        to: schemaWave,
        change: {
          type: "object",
          properties: {
            control: { type: "string", enum: ["smooth", "morph", "fm_depth", "fm_ratio"] },
            value: { type: "number", description: "smooth, morph, fm_depth: 0..1; fm_ratio: one of 0.5 1 1.5 2 3 3.5 4 7" },
          },
          required: ["control", "value"],
          additionalProperties: false,
        },
        phases: { type: "integer", minimum: 4, maximum: 40 },
        notes: { type: "array", items: noteEnum },
      },
      additionalProperties: false,
    },
    call: guarded(async (a: { to?: WaveSpec; change?: { control?: string; value?: unknown }; phases?: number; notes?: unknown[] }) => {
      if ((a.to === undefined) === (a.change === undefined)) refuse("give exactly one of `to` (a new wave) or `change` (a control change).");
      const phases = a.phases === undefined ? 10 : integer(a.phases, "phases", 4, 40);
      const slots = a.notes === undefined ? [1, 4] : Array.from(new Set(a.notes.map((n) => noteSlot(n, "notes[]"))));
      if (!slots.length) refuse("notes must not be empty.");
      const e = await app.ensure();
      const from = describe(e);
      let study, what;
      if (a.to) {
        const spec = parseWave(a.to, "to");
        what = spec.label;
        study = await swapStudy(e, spec.points, { phases, slots });
      } else {
        const c = a.change!;
        let change: ControlChange;
        if (c.control === "smooth" || c.control === "morph")
          change = { control: c.control, value: num(c.value, `change.value (${c.control})`, 0, 1) };
        else if (c.control === "fm_depth") change = { control: "fm_depth", value: num(c.value, "change.value (fm_depth)", 0, 1) };
        else if (c.control === "fm_ratio") {
          if (!isNum(c.value) || !RATIOS.includes(c.value))
            refuse(`change.value for fm_ratio must be one of ${RATIOS.join(", ")}; got ${JSON.stringify(c.value)}.`);
          change = { control: "fm_ratio", value: c.value as number };
        } else return refuse(`change.control must be one of smooth, morph, fm_depth, fm_ratio; got ${JSON.stringify(c.control)}.`);
        what = `${change.control} to ${change.value}`;
        study = await controlStudy(e, change, { phases, slots });
      }
      const ch = study.results.change;
      return ok({
        from,
        change: what,
        verdict: ch.flagged === 0 ? "no click" : `${ch.flagged} of ${ch.trials} trials click`,
        flagRule: study.flagRule,
        measuredOn:
          study.kind === "smoothCarrier"
            ? "a pure sine carrier (the metric is only valid on a smooth wave)"
            : "the current wave, clean chain (no drive, no delay)",
        result: ch,
        controls: {
          hardSwitchPositive: study.results.hardSwitch,
          noChangeNegative: study.results.noChange,
          controlsValid: study.controlsValid,
          note: study.controlsNote,
        },
        fields:
          "dRel = |output - ideal crossfade of O and N| / max|N - O|; mStep = for Morph the most the blend fraction moves within 2 ms (blendJump), otherwise the largest step of the blend fraction between neighbouring samples; briefRatio = largest jump around the change / largest jump away from it; worstChange = max|N - O| (how different the two sounds are)",
      });
    }),
  };

  const voiceCounts: McpTool = {
    name: "voice_counts",
    description:
      "Voice counts: live (the running page) and from an offline render of the CURRENT pattern for `bars` bars (default 2, 1..8) plus a 2 s tail at the current tempo, release, wave, Smooth, Morph and FM, with the kick and hat. Offline returns the notes and drums scheduled, the most voices sounding at once (12 voices), voices still sounding at the end (should be 0 after the tail) and events applied late.",
    inputSchema: { type: "object", properties: { bars: { type: "integer", minimum: 1, maximum: 8 } }, additionalProperties: false },
    call: guarded(async (a: { bars?: number }) => {
      const bars = a.bars === undefined ? 2 : integer(a.bars, "bars", 1, 8);
      const e = await app.ensure();
      const offline = await voiceRun(e, bars);
      return ok({
        live: { sounding: e.synth.sounding, notesStarted: e.synth.notesOn, late: e.late, clockMisses: e.misses, playing: e.playing },
        offline,
        note: "sounding = voices whose output is above -80 dBFS within the last 20 ms, sampled every 20 ms of the render; drums are separate and uncounted",
      });
    }),
  };

  const barLineTool: McpTool = {
    name: "bar_line",
    description:
      "Where does an edit land? Offline, the loop runs with every step off and step 0 is switched on `before_ms` before the second bar line; the onset of the note in the rendered samples is compared with the same bar line when step 0 was on from the start. Returns, per edit time, how many ms before the bar line the edit was made (the render quantum is 2.7 ms), the onset offset in samples and whether it landed on that bar line. A negative before_ms edits after the bar line, which must NOT land on it (the negative control). Arguments: before_ms (list of -400..400, default 200, 100, 50, 20, 10, 5, -10), bpm (70..160, default the current tempo).",
    inputSchema: {
      type: "object",
      properties: {
        before_ms: { type: "array", items: { type: "number", minimum: -400, maximum: 400 }, minItems: 1, maxItems: 12 },
        bpm: { type: "number", minimum: 70, maximum: 160 },
      },
      additionalProperties: false,
    },
    call: guarded(async (a: { before_ms?: unknown[]; bpm?: number }) => {
      const before = (a.before_ms ?? [200, 100, 50, 20, 10, 5, -10]).map((v, i) => num(v, `before_ms[${i}]`, -400, 400) / 1000);
      const e = await app.ensure();
      const bpm = a.bpm === undefined ? e.bpm : num(a.bpm, "bpm", 70, 160);
      return ok(await barLine(e, { before, bpm: Math.round(bpm * 100) / 100 }));
    }),
  };

  return [getState, setWave, readWaveTool, setControls, setSteps, transport, analyze, sidebands, clickStats, voiceCounts, barLineTool];
}

/** `?mcp` = port 7777, `?mcp=PORT` another port, `?mcp=ws://host:port` another host. Null when the page was not opened with `?mcp`. */
export function mcpUrlFromSearch(search: string): string | null {
  const q = new URLSearchParams(search);
  if (!q.has("mcp")) return null;
  const v = (q.get("mcp") ?? "").trim();
  if (v === "") return "ws://127.0.0.1:7777";
  if (/^\d+$/.test(v)) return `ws://127.0.0.1:${v}`;
  return v;
}

/** Connect the page to the MCP server. A browser holds a new AudioContext paused until a gesture: the first click, key or touch resumes it. */
export function connectMcp(app: DrawSynthApp, url: string, token?: string) {
  const resume = () => void app.ctx?.resume();
  for (const ev of ["pointerdown", "keydown", "touchend"] as const) window.addEventListener(ev, resume, { capture: true });
  return connectMcpBridge(mcpTools(app), url, { audio: () => app.ctx ?? undefined, ...(token ? { token } : {}) });
}
