// MCP tools for the draw synth (opt-in with ?mcp). One list of `McpTool`s served over @audiorective/mcp/page's bridge.
// Every number an agent needs is in the result's `content` (JSON text); `data` carries the same for in-page callers.
// Setters refuse out-of-range values with the allowed range (nothing is clamped). The offline tools render the app's own bank worklet in an
// OfflineAudioContext, so they measure rendered audio, not settings; they never touch the live sound.
import { audioBlockedResult, connectMcpBridge, type McpTool, type McpToolResult } from "@audiorective/mcp/page";
import type { DrawSynth } from "./app";
import { besselJ, decFor, hann, render, swapTrials, tabOf } from "./exam";
import {
  NOTES,
  NOTE_NAMES,
  NP,
  PRESETS,
  RATIOS,
  SINE_AMP,
  fmIndex,
  levelGuard,
  presetPoints,
  sinePoints,
  smoothedGain,
  spectrumOf,
  tablesFromSpectrum,
} from "./wave";

const SR = 48000;
const VEL_GAIN = 0.45; // the voice bus scales a table by 0.9 (velocity) x 0.5
const NOTE_LABELS = ["C3", "D3", "E3", "G3", "A3", "C4"];
const KNOBS = ["fuzz", "smooth", "morph", "release"] as const;
const FADERS = ["drive", "volume", "tempo"] as const;
const PRESET_ALIASES: Record<string, number> = { sine: 0, saw: 1, sawtooth: 1, square: 2, triangle: 3, tri: 3, pulse: 4, organ: 5 };

const r = (v: number, d = 4) => +v.toFixed(d);
const db = (a: number) => (a > 1e-9 ? r(20 * Math.log10(a), 2) : -180);
const ok = (obj: unknown): McpToolResult => ({ content: JSON.stringify(obj), data: obj });
const bad = (msg: string): McpToolResult => ({ content: msg, isError: true });
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

class Refusal extends Error {}
const refuse = (m: string): never => {
  throw new Refusal(m);
};
function num(v: unknown, name: string, lo: number, hi: number): number {
  if (!isNum(v)) refuse(`${name} must be a number from ${lo} to ${hi}; got ${JSON.stringify(v)}.`);
  if ((v as number) < lo || (v as number) > hi) refuse(`${name} is ${v}, outside ${lo} to ${hi}; nothing is clamped.`);
  return v as number;
}
function noteIndex(v: unknown, name = "note"): number {
  if (v === undefined) return 0;
  if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 5) return v;
  const i = NOTE_LABELS.indexOf(String(v).toUpperCase());
  if (i < 0) refuse(`${name} must be one of ${NOTE_LABELS.join(", ")} (or a slot index 0..5); got ${JSON.stringify(v)}.`);
  return i;
}
function presetIndex(v: unknown): number {
  if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < PRESETS.length) return v;
  const s = String(v);
  const byName = PRESETS.findIndex((p) => p.name === s);
  if (byName >= 0) return byName;
  if (s.toLowerCase() in PRESET_ALIASES) return PRESET_ALIASES[s.toLowerCase()]!;
  return refuse(
    `preset must be an index 0..${PRESETS.length - 1} or one of ${PRESETS.map((p, i) => `${i}=${p.name}`).join(", ")} (English: ${Object.keys(PRESET_ALIASES).join(", ")}); got ${JSON.stringify(v)}.`,
  );
}
const slotOf = (v: unknown): number => {
  if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 6) return v;
  const s = String(v);
  if (s === "off" || s === "-" || s === "") return 0;
  const names = ["C", "D", "E", "G", "A", "Ċ"];
  const alt = ["C", "D", "E", "G", "A", "C'"];
  let i = names.indexOf(s);
  if (i < 0) i = alt.indexOf(s);
  if (i < 0) i = ["C3", "D3", "E3", "G3", "A3", "C4"].indexOf(s.toUpperCase());
  if (i < 0) refuse(`a step is 0..6 or off, C, D, E, G, A, Ċ (C' also works); got ${JSON.stringify(v)}.`);
  return i + 1;
};

/** A wave spec: exactly one of points (256 values -1..1), preset (name or index), harmonics (1..32 amplitudes 0..1, sine phase). */
type WaveSpec = { points?: unknown; preset?: unknown; harmonics?: unknown };
function parseWave(spec: WaveSpec | undefined, what: string) {
  if (!spec || typeof spec !== "object") return refuse(`${what}: give one of points, preset or harmonics.`);
  const given = (["points", "preset", "harmonics"] as const).filter((k) => spec[k] !== undefined);
  if (given.length !== 1) return refuse(`${what}: give exactly one of points, preset, harmonics (got ${given.join(", ") || "none"}).`);
  const kind = given[0]!;
  if (kind === "preset") {
    const i = presetIndex(spec.preset);
    return { kind, preset: i, label: `preset ${PRESETS[i]!.name}`, points: presetPoints(i) };
  }
  if (kind === "points") {
    const p = spec.points;
    if (!Array.isArray(p) || p.length !== NP)
      refuse(`${what}.points must be an array of exactly ${NP} numbers (one cycle, -1..1); got ${Array.isArray(p) ? p.length : typeof p} items.`);
    (p as unknown[]).forEach((v, i) => num(v, `${what}.points[${i}]`, -1, 1));
    return { kind, preset: -1, label: "points", points: Float32Array.from(p as number[]) };
  }
  const h = spec.harmonics;
  if (!Array.isArray(h) || h.length < 1 || h.length > 32)
    refuse(
      `${what}.harmonics must be an array of 1..32 amplitudes (index 0 = harmonic 1), each 0..1; got ${Array.isArray(h) ? h.length : typeof h} items.`,
    );
  (h as unknown[]).forEach((v, i) => num(v, `${what}.harmonics[${i}]`, 0, 1));
  const w = new Float32Array(NP);
  (h as number[]).forEach((a, i) => {
    for (let n = 0; n < NP; n++) w[n] = w[n]! + a * Math.sin((2 * Math.PI * (i + 1) * n) / NP);
  });
  return { kind, preset: -1, label: "harmonics", points: w, harmonics: h as number[] };
}

const schemaWave = {
  type: "object",
  description: "Exactly one of: points, preset, harmonics.",
  properties: {
    points: {
      type: "array",
      items: { type: "number", minimum: -1, maximum: 1 },
      minItems: 256,
      maxItems: 256,
      description: "one cycle, 256 values -1..1; index i is phase i/256, the sound starts at index 0 going up",
    },
    preset: {
      description: `preset index 0..5 or name: ${PRESETS.map((p, i) => `${i}=${p.name}`).join(", ")}; English sine, saw, square, triangle, pulse, organ also work`,
      anyOf: [{ type: "integer" }, { type: "string" }],
    },
    harmonics: {
      type: "array",
      items: { type: "number", minimum: 0, maximum: 1 },
      minItems: 1,
      maxItems: 32,
      description:
        "amplitudes of harmonics 1..32 (index 0 = harmonic 1), sine phase; missing ones are 0. A set whose sum is large (peak above 3) is level-guarded",
    },
  },
};

export function mcpTools(app: DrawSynth): McpTool[] {
  const spokes = () => Array.from(app.spokes, (v) => r(v, 4));
  const waveSummary = () => {
    const w = app.drawn;
    let pk = 0;
    let sq = 0;
    for (const v of w) {
      pk = Math.max(pk, Math.abs(v));
      sq += v * v;
    }
    return { peak: r(pk), rms: r(Math.sqrt(sq / w.length)) };
  };
  const state = () => {
    const st = app.shellState;
    const k = app.stats;
    const pat = app.patternNow;
    const last20 = app.clicks.slice(-20);
    return {
      playing: app.isPlaying,
      audio: app.ctx.state,
      sampleRate: app.ctx.sampleRate,
      tool: st.tool,
      mode: st.mode,
      preset: app.presetNow,
      wave: waveSummary(),
      knobs: { ...st.knobs, releaseSeconds60dB: r(app.releaseSeconds, 3) },
      faders: { ...st.faders, bpm: app.tempoBpm },
      fm: { ratio: app.ratioNow, depth: r(app.fm.depth), indexRadians: r(app.fm.index), ratios: RATIOS },
      steps: pat.map((s) => (s ? NOTE_NAMES[s - 1] : "-")),
      stepsNote: "pending pattern: edits made while playing sound from the next bar line",
      levelGuardGain: r(app.guard, 4),
      voices: k && { sounding: k.sounding, created: k.created, freed: k.freed, stolen: k.stolen, lateEvents: k.late, storedTables: k.stored },
      lastReplacements: { n: last20.length, clicks: last20.filter((c) => c.excess > 1e-3 && c.ratio > 2).length },
    };
  };

  // ------------------------------------------------------------------ set / read
  const setWave: McpTool = {
    name: "set_wave",
    description:
      "Replace the drawn wave. Give exactly one of `points` (256 values), `preset` (name or index) or `harmonics` (amplitudes of harmonics 1..32). It replaces the sound of notes already sounding with a 2 ms crossfade, is one undo step, and shows on the dish. Returns the wave's harmonics (drawn and as played).",
    inputSchema: { type: "object", properties: schemaWave.properties, additionalProperties: false },
    async call(args) {
      try {
        const spec = parseWave(args as WaveSpec, "set_wave");
        if (spec.kind === "preset") app.agentSetPreset(spec.preset);
        else if (spec.kind === "harmonics") app.agentSetHarmonics(spec.harmonics!);
        else app.agentSetWave(spec.points);
        return ok({ set: spec.label, ...readWave(false) });
      } catch (e) {
        if (e instanceof Refusal) return bad(e.message);
        throw e;
      }
    },
  };

  function readWave(withPoints: boolean) {
    const sp = app.spectrumNow;
    const drawn = Array.from({ length: 32 }, (_, i) => r(Math.hypot(sp.re[i + 1]!, sp.im[i + 1]!), 4));
    const smooth = app.smoothNow;
    return {
      preset: app.presetNow,
      wave: waveSummary(),
      harmonicsDrawn: drawn,
      harmonicsPlayed: spokes(),
      playedNote:
        "harmonicsPlayed = what the spokes show: drawn x 抹平 low-pass (" +
        r(smoothedGain(32, smooth), 3) +
        " at H32) x level guard (" +
        r(app.guard, 3) +
        "), capped at 1",
      fmOn: app.fm.index > 0.001,
      ...(withPoints ? { points: Array.from(app.drawn, (v) => r(v, 4)) } : {}),
    };
  }
  const readWaveTool: McpTool = {
    name: "read_wave",
    description:
      "Read the drawn wave: its harmonics 1..32 (drawn amplitude, and the amplitude actually played after 抹平 and the level guard), peak, rms, preset. `points: true` adds the 256 points. These are the app's numbers; use analyze_note to measure rendered audio.",
    inputSchema: {
      type: "object",
      properties: { points: { type: "boolean", description: "include the 256 points (default false)" } },
      additionalProperties: false,
    },
    async call(args) {
      return ok(readWave(!!(args as { points?: boolean } | undefined)?.points));
    },
  };

  const getState: McpTool = {
    name: "get_state",
    description:
      "Everything the controls show: transport, preset, knobs, faders, FM, the 16 pending steps, level guard, live voice counts and the click count of the last 20 replacements.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async call() {
      return ok(state());
    },
  };

  const setControls: McpTool = {
    name: "set_controls",
    description:
      "Set any of: knobs (fuzz, smooth = 抹平, morph = 變形, release = 釋放; each 0..1), faders (drive, volume, tempo; each 0..1, tempo 0..1 = 70..160 BPM), fm_ratio (one of 0.5, 1, 1.5, 2, 3, 3.5, 4, 7), fm_depth (0..1, index = 8 x depth radians). All values are validated first, then applied together; out-of-range values are refused, not clamped. Knobs and faders take effect at once on sounding notes (抹平 and FM replace the sound; the tempo applies from the next step).",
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
    async call(args) {
      try {
        const a = (args ?? {}) as { knobs?: Record<string, unknown>; faders?: Record<string, unknown>; fm_ratio?: unknown; fm_depth?: unknown };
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
        for (const [k, v] of knobs) app.agentKnob(k, v);
        for (const [k, v] of faders) app.agentFader(k, v);
        if (ratio !== undefined || depth !== undefined) app.agentFm(ratio, depth);
        const s = state();
        return ok({ knobs: s.knobs, faders: s.faders, fm: s.fm, levelGuardGain: s.levelGuardGain });
      } catch (e) {
        if (e instanceof Refusal) return bad(e.message);
        throw e;
      }
    },
  };

  const setSteps: McpTool = {
    name: "set_steps",
    description:
      "Edit the 16-step pattern. `steps`: the whole pattern as 16 entries (each 0..6 or off, C, D, E, G, A, Ċ = C3 D3 E3 G3 A3 C4; C' also works), or `set`: a list of {step 0..15, note} edits. While playing, an edit is first heard on the NEXT bar line (the ring shows it pending until then, to the sample); stopped, it is heard from bar 0. Returns the pending pattern and when it lands.",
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
    async call(args) {
      try {
        const a = (args ?? {}) as { steps?: unknown[]; set?: { step: number; note: unknown }[] };
        const edits: [number, number][] = [];
        if (a.steps !== undefined) {
          if (!Array.isArray(a.steps) || a.steps.length !== 16)
            refuse(`steps must have exactly 16 entries; got ${Array.isArray(a.steps) ? a.steps.length : typeof a.steps}.`);
          a.steps.forEach((v, i) => edits.push([i, slotOf(v)]));
        }
        for (const e of a.set ?? []) edits.push([num(e.step, "set.step", 0, 15), slotOf(e.note)]);
        if (!edits.length) refuse("nothing to set: give steps (16 entries) or set ([{step, note}]).");
        const before = app.patternNow;
        for (const [i] of edits) if (!Number.isInteger(i)) refuse(`step ${i} is not an integer.`);
        for (const [i, slot] of edits) if (before[i] !== slot) app.agentStep(i, slot);
        return ok({
          pendingSteps: app.patternNow.map((s) => (s ? NOTE_NAMES[s - 1] : "-")),
          playing: app.isPlaying,
          landsAt: app.isPlaying ? "the next bar line" : "bar 0 when you play",
        });
      } catch (e) {
        if (e instanceof Refusal) return bad(e.message);
        throw e;
      }
    },
  };

  const transport: McpTool = {
    name: "transport",
    description:
      'Start or stop the loop: action "play" or "stop". Playing needs a running AudioContext; a browser holds it paused until the person clicks the page once, then this answers with that request (ask them to click, then retry). Offline tools (analyze_note, fm_sidebands, click_stats, voice_counts) do not need sound or a click.',
    inputSchema: {
      type: "object",
      properties: { action: { type: "string", enum: ["play", "stop"] } },
      required: ["action"],
      additionalProperties: false,
    },
    async call(args) {
      const action = (args as { action?: string } | undefined)?.action;
      if (action === "stop") {
        if (app.isPlaying) app.stop();
        return ok({ playing: app.isPlaying });
      }
      if (action !== "play") return bad(`action must be "play" or "stop"; got ${JSON.stringify(action)}.`);
      const blocked = await audioBlockedResult(app.ctx);
      if (blocked) return blocked;
      if (!app.isPlaying) await app.toggle();
      return ok({ playing: app.isPlaying, audio: app.ctx.state, bpm: app.tempoBpm });
    },
  };

  // ------------------------------------------------------------------ offline measurements
  /** the tables, level guard and FM of the sound as it is now */
  const current = () => {
    const smooth = app.smoothNow;
    const tab = tablesFromSpectrum(app.spectrumNow, smooth, SR);
    return { tab, gain: levelGuard(tab), smooth, fm: app.fm };
  };

  const analyzeNote: McpTool = {
    name: "analyze_note",
    description:
      "Render one sustained note of the CURRENT sound offline (the drawn wave, 抹平, level guard and, unless with_fm is false, FM; no 變形, drive or delay) and return the amplitude of harmonics 1..N measured from the rendered samples (Hann-windowed DFT at exactly k x f0), in dBFS and re the fundamental, next to what the drawn spectrum predicts when FM is off (diffDb = measured - expected). Use it to prove that the harmonics you drew are the ones you hear. Arguments: note (C3 D3 E3 G3 A3 C4, default C3), harmonics (1..32, default 16), seconds (0.6..8, default 1), with_fm (default true).",
    inputSchema: {
      type: "object",
      properties: {
        note: { type: "string", enum: NOTE_LABELS },
        harmonics: { type: "integer", minimum: 1, maximum: 32 },
        seconds: { type: "number", minimum: 0.6, maximum: 8 },
        with_fm: { type: "boolean" },
      },
      additionalProperties: false,
    },
    async call(args) {
      try {
        const a = (args ?? {}) as { note?: unknown; harmonics?: number; seconds?: number; with_fm?: boolean };
        const pc = noteIndex(a.note);
        const H = a.harmonics === undefined ? 16 : num(a.harmonics, "harmonics", 1, 32);
        const secs = a.seconds === undefined ? 1 : num(a.seconds, "seconds", 0.6, 8);
        const useFm = a.with_fm !== false && app.fm.index > 0.001;
        const { tab, gain, smooth, fm } = current();
        const f0 = NOTES[pc]!;
        const t0 = 14400;
        let len = 4096;
        while (len * 2 <= secs * SR - t0) len *= 2;
        const { pcm } = await render({
          seconds: secs,
          tap: "voices",
          notes: [{ at: 2000, pc, dec: 1 }],
          repl: [{ at: 1, tab, gain }],
          fm: useFm ? [{ at: 1, idx: fm.index, ratio: fm.ratio, snap: true }] : undefined,
        });
        const sp = app.spectrumNow;
        const meas = Array.from({ length: H }, (_, i) => hann(pcm, t0, len, (i + 1) * f0));
        const fund = meas[0]!;
        const rows = meas.map((m, i) => {
          const k = i + 1;
          const exp = useFm ? null : VEL_GAIN * Math.hypot(sp.re[k]!, sp.im[k]!) * smoothedGain(k, smooth) * gain;
          return {
            h: k,
            dBFS: db(m),
            dBre1: db(m / Math.max(fund, 1e-12)),
            expectedDBFS: exp === null ? null : db(exp),
            diffDb: exp !== null && exp > 1e-4 ? r(20 * Math.log10(Math.max(m, 1e-12) / exp), 3) : null,
          };
        });
        const diffs = rows.filter((x) => x.diffDb !== null).map((x) => Math.abs(x.diffDb!));
        return ok({
          note: NOTE_LABELS[pc],
          f0Hz: r(f0, 2),
          fmOn: useFm,
          rendered: `${secs} s at ${SR} Hz; window ${len} samples from ${t0}`,
          levelGuardGain: r(gain, 4),
          comparedHarmonics: diffs.length,
          maxAbsDiffDb: diffs.length ? r(Math.max(...diffs), 3) : null,
          note2: useFm
            ? "FM is on: energy sits at sidebands too and expected is not given; use fm_sidebands, or with_fm false"
            : "expected = 0.45 x |drawn coefficient| x 抹平 gain x level guard (0.45 = the voice bus gain); diffs are the table's linear interpolation (~0.03 dB at H32)",
          harmonics: rows,
        });
      } catch (e) {
        if (e instanceof Refusal) return bad(e.message);
        throw e;
      }
    },
  };

  const fmSidebands: McpTool = {
    name: "fm_sidebands",
    description:
      "Render one note offline with phase-modulation FM on a SINE and compare every sideband with the Bessel prediction: a component at (1 + ratio x n) x f0 has amplitude A x |sum of J_n(I)| over the orders n that land on it, with I = 8 x depth radians. The current wave must be a sine (preset 0) unless `sine: true`, which renders a pure sine instead of the drawn wave. Defaults to the current FM ratio and depth; give `ratio` (0.5, 1, 1.5, 2, 3, 3.5, 4, 7) and `depth` (0..1) to test others. Returns, per component, measured and expected dBFS and the difference, and the worst difference over components within 40 dB of the strongest.",
    inputSchema: {
      type: "object",
      properties: {
        note: { type: "string", enum: NOTE_LABELS },
        ratio: { type: "number", enum: RATIOS },
        depth: { type: "number", minimum: 0, maximum: 1 },
        sine: { type: "boolean" },
        orders: { type: "integer", minimum: 2, maximum: 30, description: "Bessel orders summed each way (default 14)" },
      },
      additionalProperties: false,
    },
    async call(args) {
      try {
        const a = (args ?? {}) as { note?: unknown; ratio?: number; depth?: number; sine?: boolean; orders?: number };
        const pc = noteIndex(a.note);
        if (a.ratio !== undefined && !RATIOS.includes(a.ratio)) refuse(`ratio must be one of ${RATIOS.join(", ")}; got ${JSON.stringify(a.ratio)}.`);
        const ratio = a.ratio ?? app.fm.ratio;
        const depth = a.depth === undefined ? app.fm.depth : num(a.depth, "depth", 0, 1);
        const N = a.orders === undefined ? 14 : num(a.orders, "orders", 2, 30);
        const I = fmIndex(depth);
        if (I <= 0) refuse("depth is 0: there are no sidebands. Set depth > 0 (or pass `depth`).");
        const sp = app.spectrumNow;
        const h2 = Array.from({ length: 31 }, (_, i) => Math.hypot(sp.re[i + 2]!, sp.im[i + 2]!));
        const h1 = Math.hypot(sp.re[1]!, sp.im[1]!);
        const isSine = h1 > 0.05 && Math.sqrt(h2.reduce((s, v) => s + v * v, 0)) / h1 < 0.01;
        let tab: Float32Array;
        let amp: number;
        let gain: number;
        let used: string;
        if (a.sine) {
          tab = tabOf(sinePoints(), 0);
          amp = SINE_AMP;
          gain = 1;
          used = "pure sine (sine: true), 抹平 ignored";
        } else if (isSine) {
          const smooth = app.smoothNow;
          tab = tablesFromSpectrum(sp, smooth, SR);
          gain = levelGuard(tab);
          amp = h1 * smoothedGain(1, smooth) * gain;
          used = "the drawn wave (a sine), with 抹平 " + r(smoothedGain(1, smooth), 4) + " on its amplitude";
        } else {
          return bad(
            "the drawn wave is not a sine (harmonics 2..32 are above 1 % of harmonic 1), so Bessel does not apply. Set preset 0 (正弦) first, or pass sine: true to render a pure sine instead.",
          );
        }
        const f0 = NOTES[pc]!;
        const { pcm } = await render({
          seconds: 1,
          tap: "voices",
          notes: [{ at: 2000, pc, dec: 1 }],
          repl: [{ at: 1, tab, gain }],
          fm: [{ at: 1, idx: I, ratio, snap: true }],
        });
        const groups = new Map<number, { f: number; sum: number; orders: number[] }>();
        for (let n = -N; n <= N; n++) {
          const f = 1 + ratio * n;
          if (Math.abs(f) < 1e-9) continue;
          const key = Math.round(Math.abs(f) * 1000);
          const g = groups.get(key) ?? { f: Math.abs(f), sum: 0, orders: [] };
          g.sum += Math.sign(f) * besselJ(n, I);
          g.orders.push(n);
          groups.set(key, g);
        }
        const rows = [...groups.values()]
          .filter((g) => g.f * f0 < SR * 0.45)
          .map((g) => {
            const expected = VEL_GAIN * amp * Math.abs(g.sum);
            const measured = hann(pcm, 24000, 16384, g.f * f0);
            return { g, expected, measured };
          })
          .sort((x, y) => x.g.f - y.g.f);
        const top = Math.max(...rows.map((x) => x.expected));
        const shown = rows.filter((x) => x.expected > top * 0.003);
        const strong = rows.filter((x) => x.expected > top * 0.01);
        const diffs = strong.map((x) => Math.abs(20 * Math.log10(Math.max(x.measured, 1e-12) / x.expected)));
        return ok({
          note: NOTE_LABELS[pc],
          f0Hz: r(f0, 2),
          ratio,
          depth,
          indexRadians: r(I, 4),
          carrier: used,
          components: shown.length,
          comparedWithin40dB: strong.length,
          maxAbsDiffDb: r(Math.max(0, ...diffs), 4),
          note2:
            "orders that land on the same frequency (fractional ratios, negative orders folding over 0) are summed with sign before |.|; expected = 0.45 x carrier amplitude x |sum J_n(I)|",
          sidebands: shown.map((x) => ({
            fOverF0: r(x.g.f, 3),
            orders: x.g.orders.join(","),
            expectedDBFS: db(x.expected),
            measuredDBFS: db(x.measured),
            diffDb: x.expected > top * 0.01 ? r(20 * Math.log10(Math.max(x.measured, 1e-12) / x.expected), 4) : null,
          })),
        });
      } catch (e) {
        if (e instanceof Refusal) return bad(e.message);
        throw e;
      }
    },
  };

  const clickStats: McpTool = {
    name: "click_stats",
    description:
      "Click statistics for replacing the CURRENT sound (drawn wave, 抹平, FM) with a new wave while notes sound, measured offline by the bank's own click metric over many phases. `to` = {points | preset | harmonics}; the new wave uses the current 抹平. For each trial a sustained note is replaced at a different phase of its cycle (phases x notes trials). The metric (identical to the live status line): while the 2 ms crossfade runs the bank also renders the same voices as if the old wave stayed (O) and as if the new one had always been there (N); `excess` is the largest jump of the real output beyond what O or N do alone at the same sample, in dBFS; `ratio` = excess over what a 96-frame crossfade can add (<= 1 for the crossfade, about 64 for a hard switch). A click = excess above -60 dBFS and ratio above 2. Controls are run in the same call: the same trials with a 1-frame (hard) switch (must be flagged) and a replacement by the same sound (must not). Arguments: to, phases (4..64, default 16), notes (list of C3..C4, default all six).",
    inputSchema: {
      type: "object",
      properties: {
        to: schemaWave,
        phases: { type: "integer", minimum: 4, maximum: 64 },
        notes: { type: "array", items: { type: "string", enum: NOTE_LABELS } },
      },
      required: ["to"],
      additionalProperties: false,
    },
    async call(args) {
      try {
        const a = (args ?? {}) as { to?: WaveSpec; phases?: number; notes?: unknown[] };
        const spec = parseWave(a.to, "to");
        const phases = a.phases === undefined ? 16 : num(a.phases, "phases", 4, 64);
        const pcs = a.notes === undefined ? undefined : Array.from(new Set(a.notes.map((n) => noteIndex(n, "notes[]"))));
        if (pcs && !pcs.length) refuse("notes must not be empty.");
        const { tab: A, gain: gA, smooth, fm } = current();
        const B = tablesFromSpectrum(spectrumOf(spec.points), smooth, SR);
        const gB = levelGuard(B);
        const fmArg = fm.index > 0.001 ? { idx: fm.index, ratio: fm.ratio } : undefined;
        const base = { phases, pcs, fm: fmArg };
        const swap = await swapTrials(A, B, { ...base, gains: [gA, gB] });
        const hard = await swapTrials(A, B, { ...base, hard: true, gains: [gA, gB] });
        const same = await swapTrials(A, A, { ...base, gains: [gA, gA] });
        const fmt = (x: Awaited<ReturnType<typeof swapTrials>>) => ({
          trials: x.measured,
          flagged: x.flagged,
          worstExcessDBFS: x.worstExcess > 0 ? r(x.worstExcessDb, 1) : -180,
          worstRatio: r(x.worstRatio, 3),
          medianRatio: r(x.medianRatio, 3),
          meanChange: r(x.meanChange, 3),
        });
        const verdict = swap.flagged === 0 ? "no click" : `${swap.flagged} of ${swap.measured} replacements click`;
        const controlsOk = hard.flagged > 0 && same.flagged === 0;
        return ok({
          from: `current sound (preset ${app.presetNow.name}${app.presetNow.edited ? " edited" : ""}, 抹平 ${r(smooth, 2)}${fmArg ? ", FM x" + fm.ratio + " depth " + r(fm.depth, 2) : ""})`,
          to: spec.label,
          verdict,
          swap: fmt(swap),
          controls: {
            hardSwitchPositive: fmt(hard),
            sameSoundNegative: fmt(same),
            controlsValid: controlsOk,
            note: controlsOk
              ? "the metric flags a hard switch and stays quiet for no change, so the swap result is meaningful"
              : "CONTROLS FAILED: a hard switch was not flagged, or a no-op was; do not trust the swap number (a hard switch between very similar waves also reads small: compare change)",
          },
          metric:
            "excess = largest jump added by the switch beyond the old-only and new-only renders at the same sample; ratio = excess / (1.5/96 x max|new-old|); click = excess > -60 dBFS and ratio > 2; notes sustained, replacement at `phases` phase offsets",
          change:
            "meanChange = the mean largest |new - old| of the two sounds on the voice bus (how different the two sounds were); a ratio is meaningless when it is ~0",
        });
      } catch (e) {
        if (e instanceof Refusal) return bad(e.message);
        throw e;
      }
    },
  };

  const voiceCounts: McpTool = {
    name: "voice_counts",
    description:
      "Voice counts: live (the running page) and from an offline render of the CURRENT pending pattern for `bars` bars (default 2, 1..8) plus a 2 s tail at the current tempo, release, wave, 抹平, 變形 and FM. Offline returns the notes and drums scheduled, the most voices sounding at once, voices created and freed, voices still sounding at the end (should be 0 after the tail), voices stolen (the bank has 24) and events applied late. The live numbers come from the bank's own counters (created = freed + sounding).",
    inputSchema: { type: "object", properties: { bars: { type: "integer", minimum: 1, maximum: 8 } }, additionalProperties: false },
    async call(args) {
      try {
        const bars = (args as { bars?: number } | undefined)?.bars === undefined ? 2 : num((args as { bars: number }).bars, "bars", 1, 8);
        const pat = app.patternNow;
        const bpm = app.tempoBpm;
        const stepF = Math.round((60 / bpm / 4) * SR);
        const lead = Math.round(0.1 * SR);
        const dec = decFor(app.releaseSeconds);
        const notes: { at: number; pc: number; dec: number; step: number }[] = [];
        const drums: { kind: "k" | "h"; at: number }[] = [];
        for (let b = 0; b < bars; b++)
          for (let s = 0; s < 16; s++) {
            const at = lead + (b * 16 + s) * stepF;
            if (pat[s]) notes.push({ at, pc: pat[s]! - 1, dec, step: s });
            if (s % 4 === 0) drums.push({ kind: "k", at });
            else if (s % 4 === 2) drums.push({ kind: "h", at });
          }
        const { tab, gain, fm } = current();
        const secs = (lead + bars * 16 * stepF) / SR + 2;
        const { stats } = await render({
          seconds: secs,
          tap: "voices",
          notes,
          drums,
          repl: [{ at: 1, tab, gain }],
          fm: fm.index > 0.001 ? [{ at: 1, idx: fm.index, ratio: fm.ratio, snap: true }] : undefined,
          morph: app.shellState.knobs.morph,
        });
        const last = stats[stats.length - 1];
        const live = app.stats;
        return ok({
          live: live && {
            sounding: live.sounding,
            created: live.created,
            freed: live.freed,
            stolen: live.stolen,
            lateEvents: live.late,
            storedTables: live.stored,
            playing: app.isPlaying,
          },
          offline: last && {
            bars,
            bpm,
            notesScheduled: notes.length,
            drumsScheduled: drums.length,
            maxSounding: Math.max(...stats.map((s) => s.sounding)),
            created: last.created,
            freed: last.freed,
            soundingAtEnd: last.sounding,
            stolen: last.stolen,
            lateEvents: last.late,
            rendered: `${r(secs, 2)} s, ${stats.length} counter reports`,
          },
          note: "voices = wavetable notes only (drums are separate and uncounted). created - freed - sounding must be 0",
        });
      } catch (e) {
        if (e instanceof Refusal) return bad(e.message);
        throw e;
      }
    },
  };

  return [getState, setWave, readWaveTool, setControls, setSteps, transport, analyzeNote, fmSidebands, clickStats, voiceCounts];
}

/** Connect the page to the MCP server (`?mcp` = port 7777, `?mcp=PORT` another). */
export function connectMcp(app: DrawSynth, port: number) {
  const url = `ws://127.0.0.1:${port}`;
  return connectMcpBridge(mcpTools(app), url, { audio: app.ctx });
}
