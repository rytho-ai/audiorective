// Offline measurement: renders the real engine in an OfflineAudioContext and measures the rendered samples (never settings, never the live sound).
// The MCP tools (src/mcp.ts) call these; `render` builds a fresh engine per call and `adopt`s the live engine's sound.
import { renderTimeline, type RenderAction } from "@audiorective/clock";
import { DrawEngine, RATIOS } from "../engine/engine";
import { NOTES } from "../engine/synth";
import { N, PRESETS, sineWave, smoothAll } from "../engine/wave";
import { FLAG_RULES, SR, blendJump, db, readableFrame, fmComponents, isClick, score, toneAmp, type ScoreKind } from "./maths";

type Setup = (e: DrawEngine, ctx: OfflineAudioContext) => void | Promise<void>;
export type Hook = { at: number; run: (e: DrawEngine) => unknown };

/** One offline render of the real engine; `setup` runs before the first sample, hooks at audio times. Channel 0 returned. */
export async function render(seconds: number, setup: Setup, hooks: Hook[] = [], opts: { clean?: boolean } = {}) {
  let eng!: DrawEngine;
  const actions: RenderAction[] = hooks.map((h) => ({ at: h.at, run: () => h.run(eng) as Promise<void> | void }));
  const buf = await renderTimeline({ seconds, channels: 2, sampleRate: SR, actions, tickInterval: 0.01 }, async (ctx, tick) => {
    eng = await DrawEngine.create(ctx, tick);
    eng.drums = false;
    if (opts.clean) eng.clean();
    await setup(eng, ctx as OfflineAudioContext);
    await eng.synth.vco.settled();
  });
  return { y: buf.getChannelData(0), e: eng };
}

export const NOTE_LABELS = ["C3", "D3", "E3", "G3", "A3", "C4"] as const;
export const slotOf = (label: string) => NOTE_LABELS.indexOf(label as (typeof NOTE_LABELS)[number]) + 1;
export const f0Of = (slot: number) => 440 * 2 ** ((NOTES[slot]! - 69) / 12);

/** The sound of `src` (clean chain: no drive, no delay), one held note from 0.05 s. `tweak` changes it before the note starts. */
const held = (src: DrawEngine, slot: number, tweak?: (e: DrawEngine) => void) => (e: DrawEngine) => {
  e.adopt(src, { clean: true });
  tweak?.(e);
  e.synth.env.params.sustain.value = 1;
  e.synth.note(slot, 0.05, 1.5);
};

// ---- click study ------------------------------------------------------------------------------------------------------------
const AT = 0.3; // the change is made here (plus a per-trial offset so the notes' phases differ)
const STEP = 0.00137; // 66 samples: not a divisor of a render quantum or of a note period

export type Mode = "change" | "hardSwitch" | "noChange";
export interface ModeResult {
  trials: number;
  flagged: number;
  worstDRel: number;
  worstMStep: number;
  worstBriefRatio: number;
  worstChange: number;
}
export interface StudyResult {
  kind: ScoreKind;
  flagRule: string;
  results: Record<Mode, ModeResult>;
  controlsValid: boolean;
  controlsNote: string;
}

interface StudySpec {
  kind: ScoreKind;
  seconds: number;
  /** wide score window (seconds) for changes that take effect over several steps */
  win?: number;
  /** when the change is made (seconds; default AT); morph needs a moment where the blend differs, which is mid-bar */
  at0?: number;
  loop?: boolean;
  base: (e: DrawEngine) => void;
  target: (e: DrawEngine) => void;
  /** The change itself, through the engine's own path; returns the frame it takes effect on when the library says. */
  change: (e: DrawEngine) => Promise<number | undefined> | number | undefined | void;
  /** The positive control: this table, switched in on the frame, with no crossfade. */
  hardTable: Float32Array;
}
const LOOP = [1, 0, 3, 0, 4, 0, 1, 3, 0, 4, 0, 1, 0, 3, 0, 4];

async function runStudy(src: DrawEngine, spec: StudySpec, phases: number, slots: number[]): Promise<StudyResult> {
  const out: Record<Mode, ModeResult> = {
    change: blank(),
    hardSwitch: blank(),
    noChange: blank(),
  };
  for (const slot of slots) {
    const prepare =
      (tweak: (e: DrawEngine) => void) =>
      (e: DrawEngine): void => {
        e.adopt(src, { clean: true });
        tweak(e);
        e.synth.env.params.sustain.value = 1;
        if (spec.loop) {
          LOOP.forEach((s, i) => e.pattern.set(i, s, false));
          e.pattern.settle();
          e.setFader("tempo", (120 - 70) / 90);
          e.start(0);
        } else e.synth.note(slot, 0.05, 1.5);
      };
    const O = await render(spec.seconds, prepare(spec.base), [], { clean: true });
    const Nn = await render(
      spec.seconds,
      async (e) => {
        prepare(spec.base)(e);
        spec.target(e);
      },
      [],
      { clean: true },
    );
    for (let j = 0; j < phases; j++) {
      const at = (spec.at0 ?? AT) + j * STEP;
      for (const mode of ["change", "hardSwitch", "noChange"] as Mode[]) {
        let frame = Math.round(at * SR) - 128;
        // morph is judged as a blend of two renders of the same notes, so its hard-switch control is the same splice with no render of its own:
        // O up to the frame, N from it. (A table switch, the wave controls' control, is a different change that morph at 1 would not even hear.)
        const splice = spec.kind === "linear" && mode === "hardSwitch";
        if (splice) frame = readableFrame(O.y, Nn.y, frame, Math.round((spec.win ?? 0.15) * SR));
        const A = splice
          ? { y: Float32Array.from(O.y, (v, i) => (i >= frame ? Nn.y[i]! : v)) }
          : await render(
              spec.seconds,
              prepare(spec.base),
              [
                {
                  at,
                  run: async (e) => {
                    if (mode === "change") frame = ((await spec.change(e)) as number | undefined) ?? frame;
                    else if (mode === "hardSwitch") frame = (await e.synth.setWave(spec.hardTable, undefined, 0)).frame;
                  },
                },
              ],
              { clean: true },
            );
        const ref = mode === "noChange" ? O.y : Nn.y; // "no change" is judged against itself: there is nothing to cross to
        const win = Math.round((spec.win ?? 0.15) * SR);
        const s0 = score(O.y, ref, A.y, frame, 0.005, win);
        const s = spec.kind === "linear" ? { ...s0, mStep: blendJump(O.y, ref, A.y, frame - 2, frame + win + 2) } : s0;
        const r = out[mode];
        r.trials++;
        if (isClick(s, spec.kind)) r.flagged++;
        r.worstDRel = Math.max(r.worstDRel, s.dRel);
        r.worstMStep = Math.max(r.worstMStep, s.mStep);
        r.worstBriefRatio = Math.max(r.worstBriefRatio, s.briefRatio);
        r.worstChange = Math.max(r.worstChange, s.change);
      }
    }
  }
  for (const r of Object.values(out)) for (const k of ["worstDRel", "worstMStep", "worstBriefRatio", "worstChange"] as const) r[k] = +r[k].toFixed(4);
  const need = spec.kind === "linear" ? 0.75 : 0.25; // a spliced morph switch is judged on the same samples as the change: a miss means the check is blind
  const valid = out.hardSwitch.flagged >= out.hardSwitch.trials * need && out.noChange.flagged === 0;
  return {
    kind: spec.kind,
    flagRule: kindRule(spec.kind),
    results: out,
    controlsValid: valid,
    controlsNote: valid
      ? "the hard switch is flagged in at least a quarter of the trials (a switch only shows where the two sounds differ at that moment) and the no-change run never, so the change result means something"
      : "CONTROLS FAILED (the hard switch was flagged in fewer than a quarter of the trials, or a no-change run was flagged): do not trust the change result. A change that is almost no change in the sound also fails the positive control; look at worstChange",
  };
}
const blank = (): ModeResult => ({ trials: 0, flagged: 0, worstDRel: 0, worstMStep: 0, worstBriefRatio: 0, worstChange: 0 });
const kindRule = (k: ScoreKind) => (k === "table" ? FLAG_RULES.table : k === "linear" ? FLAG_RULES.linear : FLAG_RULES.smoothCarrier);

export interface SwapOptions {
  phases: number;
  slots: number[];
}
/** Replace the drawn wave by `to` while notes sound (the engine's own `setPoints` path), at `phases` different moments of the note. */
export function swapStudy(src: DrawEngine, to: Float32Array, o: SwapOptions) {
  const hard = smoothAll(to, src.knobs.smooth);
  return runStudy(
    src,
    {
      kind: "table",
      seconds: 0.8,
      base: () => {},
      target: (e) => e.setPoints(to),
      change: async (e) => {
        e.setPoints(to);
        await e.idle();
        return e.replacements[e.replacements.length - 1]?.frame;
      },
      hardTable: hard,
    },
    o.phases,
    o.slots,
  );
}

export type ControlChange =
  | { control: "smooth" | "morph"; value: number }
  | { control: "fm_depth"; value: number }
  | { control: "fm_ratio"; value: number };

const sinePlus2 = () => Float32Array.from({ length: N }, (_, i) => Math.sin((2 * Math.PI * i) / N) + 0.4 * Math.sin((4 * Math.PI * i) / N));

/**
 * A control change while notes sound. smooth swaps the table (judged like a wave change). morph rides the loop's per-step ramps (judged on the blend fraction).
 * FM depth and ratio act on a pure sine carrier (the click metric is only valid on a smooth carrier).
 */
export function controlStudy(src: DrawEngine, c: ControlChange, o: SwapOptions) {
  const fm = {
    seconds: 0.8,
    kind: "smoothCarrier" as const,
    base: (e: DrawEngine) => {
      e.drawn = sineWave();
      e.setKnob("smooth", 0);
      if (e.depth < 0.001) e.setDepth(0.1);
    },
    hardTable: sinePlus2(),
  };
  if (c.control === "smooth") {
    return runStudy(
      src,
      {
        kind: "table",
        seconds: 0.8,
        base: () => {},
        target: (e) => e.setKnob("smooth", c.value),
        change: async (e) => {
          e.setKnob("smooth", c.value);
          await e.idle();
          return e.replacements[e.replacements.length - 1]?.frame;
        },
        hardTable: smoothAll(src.drawn, c.value),
      },
      o.phases,
      o.slots,
    );
  }
  if (c.control === "morph") {
    const from = src.knobs.morph;
    return runStudy(
      src,
      {
        kind: "linear",
        seconds: 1.4,
        win: 0.6,
        at0: 0.7,
        loop: true,
        base: (e) => e.setKnob("morph", from),
        target: (e) => e.setKnob("morph", c.value),
        change: (e) => void e.setKnob("morph", c.value),
        hardTable: sineWave(), // morph at its far end is a sine: switching the table to one in a single frame is the step a blend with no glide would make
      },
      o.phases,
      o.slots,
    );
  }
  if (c.control === "fm_depth")
    return runStudy(src, { ...fm, target: (e) => e.setDepth(c.value), change: (e) => void e.setDepth(c.value) }, o.phases, o.slots);
  const idx = RATIOS.indexOf(c.value);
  return runStudy(src, { ...fm, target: (e) => e.setRatioIndex(idx), change: (e) => void e.setRatioIndex(idx) }, o.phases, o.slots);
}

// ---- spectrum measurements --------------------------------------------------------------------------------------------------
const WIN0 = Math.round(0.3 * SR);
const winEnd = (seconds: number) => Math.round((seconds - 0.1) * SR);

/** Output amplitude of a unit sine through the clean chain at this note: the chain's gain, so a measured harmonic can be compared with a drawn one. */
async function chainGain(src: DrawEngine, slot: number, seconds: number): Promise<number> {
  const r = await render(
    seconds,
    held(src, slot, (e) => {
      e.drawn = sineWave();
      e.setKnob("smooth", 0);
      e.setDepth(0);
    }),
    [],
    { clean: true },
  );
  return toneAmp(r.y, f0Of(slot), WIN0, winEnd(seconds));
}

export interface HarmonicRow {
  h: number;
  measured: number; // amplitude re a unit sine at the fundamental
  expected: number | null;
  measuredDb: number;
  expectedDb: number | null;
  diffDb: number | null;
}
/**
 * Render one sustained note of the current sound (no morph, drive or delay) and read harmonics 1..H off the samples (Hann-windowed projection at exactly
 * k x f0). Expected is the app's own view of the same cycle: the drawn spokes (FM off) or the FM sideband view (FM on).
 */
export async function analyzeNote(src: DrawEngine, o: { slot: number; harmonics: number; seconds: number; withFm: boolean }) {
  const G = await chainGain(src, o.slot, o.seconds);
  const f0 = f0Of(o.slot);
  const r = await render(
    o.seconds,
    held(src, o.slot, (e) => {
      e.setKnob("morph", 0);
      if (!o.withFm) e.setDepth(0);
    }),
    [],
    { clean: true },
  );
  const fmOn = o.withFm && src.depth > 0.001;
  const view = fmOn ? r.e.sideView()! : r.e.harmView();
  const i1 = winEnd(o.seconds);
  const rows: HarmonicRow[] = Array.from({ length: o.harmonics }, (_, k) => {
    const m = toneAmp(r.y, f0 * (k + 1), WIN0, i1) / G;
    const exp = view[k]!;
    const usable = exp > 0.003;
    return {
      h: k + 1,
      measured: +m.toFixed(5),
      expected: +exp.toFixed(5),
      measuredDb: +db(m).toFixed(2),
      expectedDb: usable ? +db(exp).toFixed(2) : null,
      diffDb: usable ? +(db(m) - db(exp)).toFixed(3) : null,
    };
  });
  const diffs = rows.filter((x) => x.diffDb !== null).map((x) => Math.abs(x.diffDb!));
  return { f0, chainGain: G, fmOn, rows, compared: diffs.length, maxAbsDiffDb: diffs.length ? Math.max(...diffs) : null };
}

/** Phase-modulation FM on a sine, every component against Bessel (the app's `sidebands` maths is not used: expected comes from `fmComponents`). */
export async function fmSidebands(
  src: DrawEngine,
  o: { slot: number; ratio: number; depth: number; sine: boolean; orders: number; seconds?: number },
) {
  const secs = o.seconds ?? 1.2;
  const f0 = f0Of(o.slot);
  const beta = 8 * o.depth;
  const carrier = (e: DrawEngine) => {
    if (o.sine) {
      e.drawn = sineWave();
      e.setKnob("smooth", 0);
    }
    e.setKnob("morph", 0);
  };
  const ref = await render(
    secs,
    held(src, o.slot, (e) => (carrier(e), e.setDepth(0))),
    [],
    { clean: true },
  );
  const A = toneAmp(ref.y, f0, WIN0, winEnd(secs)); // the carrier as rendered, FM off
  const idx = RATIOS.indexOf(o.ratio);
  const r = await render(
    secs,
    held(src, o.slot, (e) => {
      carrier(e);
      e.setRatioIndex(idx);
      e.setDepth(o.depth);
    }),
    [],
    { clean: true },
  );
  const comps = fmComponents(o.ratio, beta, o.orders).filter((c) => c.f * f0 < SR * 0.45);
  const rows = comps.map((c) => ({ ...c, expected: A * c.amp, measured: toneAmp(r.y, c.f * f0, WIN0, winEnd(secs)) }));
  const top = Math.max(...rows.map((x) => x.expected));
  const shown = rows.filter((x) => x.expected > top * 0.003);
  const strong = shown.filter((x) => x.expected > top * 0.01);
  const diff = (x: { expected: number; measured: number }) => db(x.measured) - db(x.expected);
  return {
    f0,
    beta,
    carrierAmp: A,
    comparedWithin40dB: strong.length,
    maxAbsDiffDb: strong.length ? Math.max(...strong.map((x) => Math.abs(diff(x)))) : 0,
    components: shown.map((x) => ({
      fOverF0: +x.f.toFixed(3),
      orders: x.orders.join(","),
      expectedDb: +db(x.expected).toFixed(2),
      measuredDb: +db(x.measured).toFixed(2),
      diffDb: x.expected > top * 0.01 ? +diff(x).toFixed(3) : null,
    })),
  };
}

// ---- the bar line ------------------------------------------------------------------------------------------------------------
/**
 * Step 0 is switched on `before` seconds before a bar line (all other steps off); the rendered onset is compared with the same bar line when step 0 was
 * on from the start. `landed`: it sounded on that bar line (within 2 ms of the unedited onset); otherwise it is first heard a bar later.
 */
export async function barLine(src: DrawEngine, o: { before: number[]; bpm: number }) {
  const bar = 16 * (60 / o.bpm / 4);
  const barFrame = Math.round(bar * SR);
  const tempo = (o.bpm - 70) / 90;
  const secs = bar * 2 + 0.5;
  const setup = (on: boolean) => (e: DrawEngine) => {
    e.adopt(src, { clean: true });
    e.setFader("tempo", tempo);
    for (let i = 0; i < 16; i++) e.pattern.set(i, i === 0 && on ? 1 : 0, false);
    e.pattern.settle();
    e.start(0);
  };
  const onset = (y: Float32Array, from: number, to = y.length) => {
    for (let i = from; i < to; i++) if (Math.abs(y[i]!) > 1e-5) return i;
    return -1;
  };
  const ref = await render(secs, setup(true), [], { clean: true });
  const refOnset = onset(ref.y, barFrame - Math.round(0.05 * SR));
  const rows = [];
  for (const before of o.before) {
    let when = 0;
    const r = await render(
      secs,
      setup(false),
      [
        {
          at: bar - before,
          run: (e) => {
            when = e.ctx.currentTime;
            e.pressStep(0, false);
          },
        },
      ],
      { clean: true },
    );
    const on = onset(r.y, barFrame - Math.round(0.05 * SR));
    rows.push({
      requestedBeforeMs: +(before * 1000).toFixed(1),
      editedBeforeMs: +((bar - when) * 1000).toFixed(2),
      onsetFrame: on,
      offsetSamples: on < 0 ? null : on - refOnset,
      landed: on >= 0 && Math.abs(on - refOnset) <= 96,
      heardAt: on < 0 ? "not within this render (the next bar or later)" : on - refOnset <= 96 ? "this bar line" : "later",
      late: r.e.late,
    });
  }
  return { bpm: o.bpm, barFrame, uneditedOnsetFrame: refOnset, rows };
}

// ---- voices -----------------------------------------------------------------------------------------------------------------
/** The pending pattern, `bars` bars with drums, then a 2 s tail: notes and drums scheduled, most voices sounding at once, voices still sounding at the end. */
export async function voiceRun(src: DrawEngine, bars: number) {
  const bar = 16 * (60 / src.bpm / 4);
  const tail = 2;
  const secs = bars * bar + tail;
  const sounding: number[] = [];
  const hooks: Hook[] = [];
  for (let t = 0.02; t < secs; t += 0.02) hooks.push({ at: t, run: (e) => void sounding.push(e.synth.sounding) });
  const r = await render(
    secs,
    (e) => {
      e.adopt(src, { clean: false });
      e.drums = true;
      for (let i = 0; i < 16; i++) e.pattern.set(i, src.pending[i]!, false);
      e.pattern.settle();
      e.start(0);
    },
    [...hooks, { at: bars * bar - 0.005, run: (e) => e.stop() }],
  );
  return {
    bars,
    bpm: src.bpm,
    seconds: secs,
    notesScheduled: r.e.synth.notesOn,
    drumsScheduled: r.e.synth.drumsHit,
    maxSounding: Math.max(0, ...sounding),
    soundingAtEnd: sounding[sounding.length - 1] ?? 0,
    late: r.e.late,
    misses: r.e.misses,
    reports: sounding.length,
  };
}

export const presetNames = () => PRESETS.map((p) => p.name);
