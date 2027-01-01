/**
 * Live-edit stability: plays a song on a real 48 kHz AudioContext, records the master (and a track tap) with an AudioWorklet over the live graph,
 * makes edits while it plays, and looks for clicks (sample-to-sample jumps above what the steady signal itself produces) and dropouts.
 * Edits that share a song run one after another on one context in one capture (a "group"), each in windows of its own, so a failure names the edit
 * and the second of the capture it happened at.
 *
 * A jump is measured against the signal's own steady behaviour: the largest first and second difference in quiet reference windows before and
 * after the edit, scaled by level. A pure tone has a known maximum slope, so a ratio near 1 is "as smooth as the tone"; a click shows as a large ratio.
 * Every edit must stay under the thresholds. The detector itself is tested on offline renders with a known click and a known gap, or "clean" means nothing.
 * The numbers print as a table at the end of the run.
 */
import type { SoundFactory } from "@audiorective/core";
import { afterAll, afterEach, expect, test } from "vitest";
import { Project, Workspace, sessionFor, type AudioClip, type MidiClip, type WorkspaceOptions } from "../src";

const RATE = 48_000;
const FREQ = 250; // 192 samples per period: a whole number of periods in any multiple of 4 ms, so a shifted copy stays in phase
const worklet = "/@fs" + new URL("../../host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");
const oxo = "/@fs" + new URL("../../../apps/daw-studio/public/plugin/oxo-synth2.wclap", import.meta.url).pathname.replace(/^\/@fs/, "");
/** An effect with its `mix` at 0, which hands the sound on unchanged. */
const dry = {
  kind: "webclap",
  pluginId: "uk.co.signalsmith.basics.freq-shifter",
  name: "Shifter",
  vendor: "",
  version: "",
  bundleUrl: "/@fs" + new URL("../../../apps/daw-studio/public/plugin/signalsmith-basics.wclap", import.meta.url).pathname.replace(/^\/@fs/, ""),
  parameters: [{ id: "1223226259", name: "mix", min: 0, max: 1, default: 1, value: 0 }],
} as const;

/** Looks 20 ms ahead and leaves a sound below its limit as it is. */
const limiter = { ...dry, pluginId: "uk.co.signalsmith.basics.limiter", name: "Limiter", parameters: [] };

/** First difference may be this many times the steady signal's own largest slope; second difference likewise. */
const JUMP1_LIMIT = 3;
const JUMP2_LIMIT = 6;
/** A span this long (ms) below 2% of the steady level, where sound should continue, is a dropout. */
const DROPOUT_MS = 3;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sine = (seconds: number, amplitude = 0.3, frequency = FREQ) => ({
  sampleRate: RATE,
  channels: [Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => amplitude * Math.sin((2 * Math.PI * frequency * i) / RATE))],
});

/** A held sine with a 4 ms attack; the player releases it over 5 ms. Pitch 60 plays FREQ. */
const held: SoundFactory = (context, hit) => {
  const osc = new OscillatorNode(context, { frequency: FREQ * 2 ** (hit.pitch / 12) });
  const env = new GainNode(context);
  env.gain.setValueAtTime(0, hit.when);
  env.gain.linearRampToValueAtTime(0.3, hit.when + 0.004);
  osc.connect(env);
  return { output: env, sources: [osc] };
};

const recorderSource = `
class TapRecorder extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const frames = options.processorOptions.frames;
    this.l = new Float32Array(frames);
    this.r = new Float32Array(frames);
    this.i = 0;
    this.first = -1;
    this.port.onmessage = () => this.port.postMessage({ first: this.first, l: this.l.slice(0, this.i), r: this.r.slice(0, this.i) });
  }
  process(inputs) {
    if (this.i + 128 <= this.l.length) {
      if (this.first < 0) this.first = currentFrame;
      const a = inputs[0][0];
      const b = inputs[0][1] || a;
      if (a) { this.l.set(a, this.i); this.r.set(b, this.i); }
      this.i += 128;
    }
    return true;
  }
}
registerProcessor("tap-recorder", TapRecorder);`;

type Recording = { first: number; l: Float32Array; r: Float32Array };
class Tap {
  private readonly node: AudioWorkletNode;
  private readonly sink: GainNode;
  constructor(
    context: AudioContext,
    source: AudioNode,
    readonly label: string,
    frames: number,
  ) {
    this.node = new AudioWorkletNode(context, "tap-recorder", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 2,
      channelCountMode: "explicit",
      processorOptions: { frames },
    });
    this.sink = new GainNode(context, { gain: 0 });
    source.connect(this.node);
    this.node.connect(this.sink).connect(context.destination);
  }
  dump(): Promise<Recording> {
    return new Promise((resolve) => {
      this.node.port.onmessage = (event) => resolve(event.data as Recording);
      this.node.port.postMessage("dump");
    });
  }
  dispose() {
    this.node.disconnect();
    this.sink.disconnect();
  }
}
let moduleUrl: string | undefined;
const loadRecorder = (context: AudioContext) =>
  context.audioWorklet.addModule((moduleUrl ??= URL.createObjectURL(new Blob([recorderSource], { type: "text/javascript" }))));

type Window = { from: number; to: number };
type Stat = { peak: number; d1: number; d2: number };
function stat(x: Float32Array, window: Window, first: number): Stat {
  const a = Math.max(2, Math.round(window.from * RATE) - first);
  const b = Math.min(x.length - 1, Math.round(window.to * RATE) - first);
  let peak = 0;
  let d1 = 0;
  let d2 = 0;
  for (let i = a; i < b; i++) {
    peak = Math.max(peak, Math.abs(x[i]));
    d1 = Math.max(d1, Math.abs(x[i] - x[i - 1]));
    d2 = Math.max(d2, Math.abs(x[i + 1] - 2 * x[i] + x[i - 1]));
  }
  return { peak, d1, d2 };
}
/** Longest run, in milliseconds, where both channels stay under `level`. */
function longestQuiet(rec: Recording, window: Window, level: number): number {
  const a = Math.max(0, Math.round(window.from * RATE) - rec.first);
  const b = Math.min(rec.l.length, Math.round(window.to * RATE) - rec.first);
  let run = 0;
  let worst = 0;
  for (let i = a; i < b; i++) {
    if (Math.abs(rec.l[i]) < level && Math.abs(rec.r[i]) < level) worst = Math.max(worst, ++run);
    else run = 0;
  }
  return (worst / RATE) * 1000;
}

/** `loud` is the highest peak near the edit against the steady level, and `after` the peak in the last reference window. */
export type Measure = { jump1: number; jump2: number; dropMs: number; loud: number; after: number; at: number };
function measure(rec: Recording, edit: Window, refs: Window[]): Measure {
  let n1 = 0;
  let n2 = 0;
  let level = 0;
  for (const window of refs)
    for (const x of [rec.l, rec.r]) {
      const s = stat(x, window, rec.first);
      if (s.peak < 0.003) continue;
      n1 = Math.max(n1, s.d1 / s.peak);
      n2 = Math.max(n2, s.d2 / s.peak);
      level = Math.max(level, s.peak);
    }
  if (!level)
    console.log(
      `no reference level; whole-recording peak ${stat(rec.l, { from: 0, to: 60 }, rec.first).peak} length ${rec.l.length} first ${rec.first} refs ${JSON.stringify(refs)} segs ${Array.from({ length: 19 }, (_, i) => stat(rec.l, { from: i * 0.5, to: i * 0.5 + 0.5 }, rec.first).peak.toFixed(3)).join(" ")}`,
    );
  if (!level) return { jump1: Infinity, jump2: Infinity, dropMs: Infinity, loud: Infinity, after: Infinity };
  let d1 = 0;
  let d2 = 0;
  let peak = 0;
  for (const x of [rec.l, rec.r]) {
    const s = stat(x, edit, rec.first);
    d1 = Math.max(d1, s.d1);
    d2 = Math.max(d2, s.d2);
    peak = Math.max(peak, s.peak);
  }
  return {
    jump1: d1 / (n1 * level),
    jump2: d2 / (n2 * level),
    dropMs: longestQuiet(rec, edit, level * 0.02),
    loud: peak / level,
    after: Math.max(...[rec.l, rec.r].map((x) => stat(x, refs.at(-1)!, rec.first).peak)) / level,
    at: worstAt(rec, edit),
  };
}
/** Seconds into the window of the largest second difference on either channel, for the failure message. */
function worstAt(rec: Recording, window: Window): number {
  const a = Math.max(1, Math.round(window.from * RATE) - rec.first);
  const b = Math.min(rec.l.length, Math.round(window.to * RATE) - rec.first);
  let best = 0;
  let at = a;
  for (let i = a; i < b; i++)
    for (const x of [rec.l, rec.r]) {
      const d = Math.abs(x[i + 1] - 2 * x[i] + x[i - 1]) * 40;
      if (d > best) {
        best = d;
        at = i;
      }
    }
  return (at + rec.first) / RATE - window.from;
}

type Rig = {
  project: Project;
  workspace: Workspace;
  context: AudioContext;
  /** Track IDs by the key the setup gave them. */
  ids: Record<string, string>;
  /** Scratch space for an action to remember what it did last time. */
  memory: Record<string, unknown>;
  clips: Record<string, AudioClip | MidiClip>;
};
type Setup = {
  project: Project;
  ids: Record<string, string>;
  clips?: Record<string, AudioClip | MidiClip>;
  options?: Partial<WorkspaceOptions>;
  /** Seconds to seek to before playing. */
  seek?: number;
  /** Runs before play, with the workspace built. */
  prepare?: (rig: Rig) => Promise<void>;
};
/** One edit kind, judged on its own windows of a shared capture. */
type Edit = {
  name: string;
  /** "clean": every window must be click-free. "flagged": the detector must see a click or a gap (its own test). */
  expect: "clean" | "flagged";
  /** Which recordings to judge; default all ("master" and the group's tap keys). */
  judge?: string[];
  /** Repetitions, each its own window. One covers a deterministic path; two cover both directions of an alternating edit. */
  reps?: number;
  steps?: number;
  /** Milliseconds between steps of a drag-like sequence. */
  interval?: number;
  /** Seconds the edit is allowed to take to land after its last step. */
  hold?: number;
  /** Runs once before the edit's first window, for state the edit needs; a pause lets it settle before the window. */
  before?: (rig: Rig) => Promise<void> | void;
  act: (rig: Rig, rep: number, step: number) => Promise<void> | void;
  /** Silence is part of the edit (mute, stop): the dropout check is skipped. */
  quiet?: boolean;
  /** The edit ends the sound: it must be silent afterwards. Implies `quiet`. */
  ends?: boolean;
  /**
   * Extra attempts a repetition gets when its window is not clean. A real click repeats on every attempt; a kink from a preempted audio or main thread
   * on a loaded runner does not, so only a repetition that fails all of its attempts fails the test. The retries print. Only for edits whose act
   * leaves the state as it found it, so a repeat is the same edit.
   */
  retries?: number;
  /** The most the sound may rise above its steady level, as a factor; not checked when omitted (the edit may change the level). */
  loudest?: number;
  /** Second-difference limit when the edit joins two sources by sample rounding (a split), where a sub-sample kink is inherent. */
  limit2?: number;
};
/**
 * Edits that share a song, played once on one 48 kHz context and recorded in one capture. They run one after another, each in windows of its own, so a
 * failure names the edit and the second of the capture it happened at. Edits that change what the next one needs (a split, a loop) go last or set
 * their state in `before`.
 */
type Group = {
  name: string;
  setup: () => Setup;
  /** Track keys whose strip output is recorded besides the master. */
  tap?: string[];
  /** Runs once after play starts and before the first edit. */
  warm?: (rig: Rig) => Promise<void> | void;
  edits: Edit[];
};

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

export type Row = {
  group: string;
  name: string;
  expect: string;
  tap: string;
  jump1: number;
  jump2: number;
  dropMs: number;
  after: number;
  at: number;
  /** Seconds of the context clock at which the worst window opened. */
  when: number;
  ok: boolean;
};
const rows: Row[] = [];
/** The longest a group may play. Its clips are only a little longer: every new source copies its whole clip, which stops the page. */
const CAPTURE_SECONDS = 20;

async function runGroup(group: Group): Promise<Row[]> {
  const setup = group.setup();
  const context = new AudioContext({ sampleRate: RATE });
  await loadRecorder(context);
  const workspace = await Workspace.create(context, setup.project, { workletUrl: worklet, ...setup.options });
  cleanups.push(async () => {
    workspace.dispose();
    setup.project.dispose();
    await context.close();
  });
  const rig: Rig = { project: setup.project, workspace, context, ids: setup.ids, memory: {}, clips: setup.clips ?? {} };
  await setup.prepare?.(rig);
  const taps = [new Tap(context, workspace.output, "master", RATE * CAPTURE_SECONDS)];
  for (const key of group.tap ?? []) taps.push(new Tap(context, workspace.trackMixerOutput(setup.ids[key])!, key, RATE * CAPTURE_SECONDS));
  cleanups.push(() => taps.forEach((tap) => tap.dispose()));
  if (setup.seek) workspace.seek(setup.seek);
  await workspace.play();
  await group.warm?.(rig);
  const wait = async (time: number) => {
    while (context.currentTime < time) await sleep(2);
  };
  const windows = new Map<Edit, Window[]>();
  let next = context.currentTime + 0.8;
  let lastEdit = 0;
  for (const edit of group.edits) {
    const edits: Window[] = [];
    windows.set(edit, edits);
    if (edit.before) {
      // Not before the last edit's windows are over (its tail and reference run to 0.55 s after it), and its own change must settle before the first window.
      await wait(lastEdit + 0.6);
      await edit.before(rig);
      next = Math.max(next, context.currentTime + 1);
    }
    for (let rep = 0; rep < (edit.reps ?? 1); rep++) {
      for (let attempt = 0; ; attempt++) {
        await wait(next);
        const from = context.currentTime;
        for (let step = 0; step < (edit.steps ?? 1); step++) {
          await edit.act(rig, rep, step);
          if (step < (edit.steps ?? 1) - 1) await sleep(edit.interval ?? 10);
        }
        const to = Math.max(context.currentTime, from + (edit.hold ?? 0));
        lastEdit = to;
        next = to + 1.1;
        if (attempt < (edit.retries ?? 0)) {
          await wait(to + 0.6);
          const row = judge(group, edit, "master", await taps[0].dump(), [{ from, to }]);
          if (!row.ok) {
            console.log(
              `[${group.name} / ${edit.name}] rep ${rep} attempt ${attempt} was not clean (jump1 ${row.jump1.toFixed(2)}, jump2 ${row.jump2.toFixed(2)}, drop ${row.dropMs.toFixed(2)} ms); trying again`,
            );
            continue;
          }
        }
        edits.push({ from, to });
        break;
      }
    }
  }
  await wait(next - 0.6);
  const out: Row[] = [];
  for (const tap of taps) {
    const recording = await tap.dump();
    for (const edit of group.edits) {
      if (edit.judge && !edit.judge.includes(tap.label)) continue;
      out.push(judge(group, edit, tap.label, recording, windows.get(edit)!));
    }
  }
  rows.push(...out);
  return out;
}

/** Measures every window of one edit in one recording and keeps the worst jump and dropout. */
function judge(group: Group, edit: Edit, label: string, rec: Recording, edits: Window[]): Row {
  let worst: Measure = { jump1: 0, jump2: 0, dropMs: 0, loud: 0, after: 0, at: 0 };
  let when = 0;
  for (const { from, to } of edits) {
    const result = measure(rec, { from: from - 0.06, to: to + 0.35 }, [
      { from: from - 0.5, to: from - 0.1 },
      { from: to + 0.4, to: to + 0.55 },
    ]);
    if ((result.jump1 > JUMP1_LIMIT || result.jump2 > JUMP2_LIMIT) && Number.isFinite(result.jump1)) {
      const i = Math.round((from - 0.06 + result.at) * RATE) - rec.first;
      const around = rec.l.slice(i - 8, i + 8);
      console.log(`[${group.name} / ${edit.name}] L around the jump: ${Array.from(around, (v) => v.toFixed(3)).join(" ")}`);
    }
    if (Math.max(result.jump1, result.jump2 / 40) >= Math.max(worst.jump1, worst.jump2 / 40)) {
      worst.at = result.at;
      when = from;
    }
    worst = {
      at: worst.at,
      jump1: Math.max(worst.jump1, result.jump1),
      jump2: Math.max(worst.jump2, result.jump2),
      dropMs: edit.quiet || edit.ends ? 0 : Math.max(worst.dropMs, result.dropMs),
      loud: Math.max(worst.loud, result.loud),
      after: Math.max(worst.after, result.after),
    };
  }
  const click =
    worst.jump1 > JUMP1_LIMIT ||
    worst.jump2 > (edit.limit2 ?? JUMP2_LIMIT) ||
    worst.dropMs > DROPOUT_MS ||
    worst.loud > (edit.loudest ?? Infinity) ||
    (edit.ends && worst.after > 0.02);
  return { group: group.name, name: edit.name, expect: edit.expect, tap: label, ...worst, when, ok: edit.expect === "clean" ? !click : click };
}

afterAll(() => {
  const fmt = (n: number) => (Number.isFinite(n) ? n.toFixed(2) : "inf");
  const lines = rows.map(
    (r) =>
      `${r.ok ? "ok   " : "FAIL "} ${r.expect.padEnd(7)} ${(r.group + " / " + r.name).padEnd(70)} ${r.tap.padEnd(7)} jump1 ${fmt(r.jump1).padStart(7)}/${JUMP1_LIMIT}  jump2 ${fmt(r.jump2).padStart(8)}/${JUMP2_LIMIT}  drop ${fmt(r.dropMs).padStart(6)}ms  loud ${fmt(r.loud)}  at ${r.when.toFixed(1)}s+${(r.at * 1000).toFixed(0).padStart(4)}ms`,
  );
  console.log(`\nLIVE-EDIT RESULTS\n${lines.join("\n")}`);
});

/** One test per group; its failure message lists each failing edit with the context second of its worst window. */
function register(groups: Group[]) {
  for (const group of groups) {
    test(
      group.name,
      async () => {
        const result = await runGroup(group);
        const failed = result
          .filter((row) => !row.ok)
          .map(
            (row) =>
              `"${row.name}" on ${row.tap}: click or dropout in the window at ${row.when.toFixed(1)} s of the capture (jump1 ${row.jump1.toFixed(2)} of ${JUMP1_LIMIT}, jump2 ${row.jump2.toFixed(2)} of ${JUMP2_LIMIT}, dropout ${row.dropMs.toFixed(1)} ms of ${DROPOUT_MS}, level afterwards ${row.after.toFixed(2)}, worst ${(row.at * 1000).toFixed(0)} ms into it)`,
          );
        expect(failed, `${group.name}: failing edits`).toEqual([]);
      },
      180_000,
    );
  }
}

/** Away from a zero crossing of the tone, where a step would be small. */
const MARK = 0.8005;
test.each<{ name: string; expect: Edit["expect"]; shape: (gain: AudioParam) => void; jump: boolean; gap: boolean }>([
  { name: "an untouched tone is clean", expect: "clean", shape: () => {}, jump: false, gap: false },
  { name: "a raw gain step is a click", expect: "flagged", shape: (gain) => gain.setValueAtTime(0.4, MARK), jump: true, gap: false },
  {
    name: "a 5 ms gap with smooth edges is a dropout",
    expect: "flagged",
    shape: (gain) => {
      gain.setValueAtTime(1, MARK);
      gain.linearRampToValueAtTime(0, MARK + 0.01);
      gain.setValueAtTime(0, MARK + 0.015);
      gain.linearRampToValueAtTime(1, MARK + 0.025);
    },
    jump: false,
    gap: true,
  },
])("detector: $name", async ({ name, expect: expected, shape, jump, gap }) => {
  const context = new OfflineAudioContext(1, RATE * 1.5, RATE);
  const { channels } = sine(1.5);
  const buffer = new AudioBuffer({ length: channels[0].length, sampleRate: RATE });
  buffer.copyToChannel(channels[0], 0);
  const source = new AudioBufferSourceNode(context, { buffer });
  const gain = new GainNode(context);
  source.connect(gain).connect(context.destination);
  shape(gain.gain);
  source.start();
  const sound = (await context.startRendering()).getChannelData(0);
  const edit: Edit = { name, expect: expected, act: () => {} };
  const row = judge({ name: "detector", setup: audioSong, edits: [edit] }, edit, "offline", { first: 0, l: sound, r: sound }, [
    { from: MARK, to: MARK },
  ]);
  expect(row).toMatchObject({ ok: true });
  expect(row.jump1 > JUMP1_LIMIT || row.jump2 > JUMP2_LIMIT).toBe(jump);
  expect(row.dropMs > DROPOUT_MS).toBe(gap);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Songs. 120 BPM: a beat is 0.5 s. Audio clips are in seconds, MIDI clips in beats.

/** Track A holds a 250 Hz tone; B a 400 Hz tone; FX is an empty effect bus. Clips last the whole capture. The song plays from 2.0 s. */
function audioSong(options: { effects?: "eq+filter"; sendTo?: boolean } = {}): Setup {
  const project = new Project({ bpm: 120 });
  const a = project.addTrack("A", "audio");
  const b = project.addTrack("B", "audio");
  const fx = project.addTrack("FX", "bus", { busRole: "effect" });
  const clipA = project.addAudioClip(a.id, sine(CAPTURE_SECONDS + 10), 0.5);
  const clipB = project.addAudioClip(b.id, sine(CAPTURE_SECONDS + 10, 0.2, 400), 0.5);
  project.setTrackRouting(a.id, { outputBusId: null, sends: options.sendTo ? [{ busId: fx.id, gain: 0.2 }] : [] });
  if (options.effects) project.setTrackEffects(a.id, [eqEffect(0), lowpass(8000)]);
  return { project, ids: { a: a.id, b: b.id, fx: fx.id }, clips: { a: clipA, b: clipB }, seek: 2 };
}
const eqEffect = (gain: number) => ({ id: "eq", type: "eq" as const, enabled: true, wet: 1, bands: [{ frequency: 250, gain, q: 1 }] });
const lowpass = (frequency: number) => ({ id: "lp", type: "filter" as const, enabled: true, wet: 1, mode: "lowpass" as const, frequency, q: 0.7 });

/** The same held sound with a stereo output: adding a stereo plug-in to a track whose source is mono switches the channel's pan law, which is a level step of its own. */
const heldStereo: SoundFactory = (context, hit) => {
  const voice = held(context, hit) as { output: AudioNode; sources: AudioScheduledSourceNode[] };
  const panner = new StereoPannerNode(context);
  voice.output.connect(panner);
  return { output: panner, sources: voice.sources };
};

/** The held sound on the left side only, so a moment in mono is heard on the right. */
const heldLeft: SoundFactory = (context, hit) => {
  const voice = heldStereo(context, hit) as { output: StereoPannerNode; sources: AudioScheduledSourceNode[] };
  voice.output.pan.value = -1;
  return voice;
};

/** A held 250 Hz note (380 beats in a 400-beat clip placed at `beat`) through a sine sound, and a short 67 later in the clip. */
const heldNotes = (): MidiNoteInput[] => [
  { pitch: 60, velocity: 1, start: 0, duration: 380 },
  { pitch: 67, velocity: 0.8, start: 300, duration: 1 },
];
type MidiNoteInput = { pitch: number; velocity: number; start: number; duration: number };
function midiSong(beat = 0): Setup {
  const project = new Project({ bpm: 120 });
  const m = project.addTrack("M", "midi");
  const clip = project.addMidiClip(m.id, { duration: 400, notes: heldNotes() }, beat);
  return { project, ids: { m: m.id }, clips: { m: clip }, options: { instruments: { [m.id]: { sound: held } } } };
}
const untilTime = (seconds: number) => async (rig: Rig) => {
  while (rig.context.currentTime < seconds) await sleep(5);
};

/** The held-note track played by oxo-synth2 instead of a sine. */
function oxoSong(): Setup {
  const project = new Project({ bpm: 120 });
  const m = project.addTrack("M", "midi");
  const clip = project.addMidiClip(m.id, { duration: 400, notes: [{ pitch: 60, velocity: 0.8, start: 0, duration: 380 }] }, 0);
  return {
    project,
    ids: { m: m.id },
    clips: { m: clip },
    prepare: async (rig) => void (await rig.workspace.addWebClapDevice(m.id, oxo)),
  };
}

/** Two session scenes of a held note each (C and G) on one MIDI track. */
function sessionSong(): Setup {
  const project = new Project({ bpm: 120 });
  const m = project.addTrack("M", "midi");
  const session = sessionFor(project);
  const [one, two] = [session.addScene({ name: "One" }), session.addScene({ name: "Two" })];
  session.setMidiClip({ trackId: m.id, sceneId: one.id }, { duration: 32, notes: [{ pitch: 60, velocity: 1, start: 0, duration: 31 }] });
  session.setMidiClip({ trackId: m.id, sceneId: two.id }, { duration: 32, notes: [{ pitch: 60, velocity: 1, start: 0, duration: 31 }] });
  return { project, ids: { m: m.id }, options: { instruments: { [m.id]: { sound: held } } } };
}

const alternate = <T>(rep: number, a: T, b: T) => (rep % 2 === 0 ? a : b);
const clipOf = (rig: Rig, key: string) => rig.project.tracks.flatMap((track) => track.clips).find((clip) => clip.id === rig.clips[key].id)!;
const playhead = (rig: Rig) => rig.workspace.position;
/** Seeks to just before the held note, which starts it again. */
const strike = (rig: Rig) => {
  const clip = clipOf(rig, "m") as MidiClip;
  rig.workspace.seek((clip.time + clip.midi.notes.value[0].start) / 2 - 0.1);
};

register([
  {
    // The first edit is a control: nothing is edited.
    name: "mixer: volume, pan, master and send edits, mute and solo",
    setup: () => audioSong({ sendTo: true }),
    edits: [
      { name: "control: nothing edited", expect: "clean", act: () => {} },
      {
        name: "track volume step",
        expect: "clean",
        reps: 2,
        act: (rig, rep) => rig.workspace.project.setTrackVolume(rig.ids.a, alternate(rep, 0.4, 1)),
      },
      {
        name: "track volume drag (30 steps, 8 ms)",
        expect: "clean",
        steps: 30,
        interval: 8,
        act: (rig, _rep, step) => rig.workspace.project.setTrackVolume(rig.ids.a, 1 - step * 0.02),
      },
      {
        name: "track pan step",
        expect: "clean",
        reps: 2,
        act: (rig, rep) => rig.workspace.project.setTrackPan(rig.ids.a, alternate(rep, -1, 1)),
      },
      {
        name: "track pan drag (30 steps, 8 ms)",
        expect: "clean",
        steps: 30,
        interval: 8,
        act: (rig, _rep, step) => rig.workspace.project.setTrackPan(rig.ids.a, 1 - step / 15),
      },
      {
        name: "master volume step",
        expect: "clean",
        reps: 2,
        act: (rig, rep) => rig.workspace.project.setMasterVolume(alternate(rep, 0.4, 1)),
      },
      {
        name: "master volume drag (30 steps, 8 ms)",
        expect: "clean",
        steps: 30,
        interval: 8,
        act: (rig, _rep, step) => rig.workspace.project.setMasterVolume(1 - step * 0.02),
      },
      {
        name: "send amount step",
        expect: "clean",
        act: (rig) => rig.workspace.project.setTrackRouting(rig.ids.a, { outputBusId: null, sends: [{ busId: rig.ids.fx, gain: 0.9 }] }),
      },
      {
        name: "send amount drag (30 steps, 8 ms)",
        expect: "clean",
        steps: 30,
        interval: 8,
        act: (rig, _rep, step) =>
          rig.workspace.project.setTrackRouting(rig.ids.a, { outputBusId: null, sends: [{ busId: rig.ids.fx, gain: 0.9 - step * 0.03 }] }),
      },
      {
        name: "track mute on then off",
        expect: "clean",
        steps: 2,
        interval: 400,
        quiet: true,
        act: (rig, _rep, step) => rig.workspace.project.setTrackMuted(rig.ids.a, step === 0),
      },
      {
        name: "solo on then off (other track silenced)",
        expect: "clean",
        steps: 2,
        interval: 400,
        quiet: true,
        act: (rig, _rep, step) => rig.workspace.project.setTrackSolo(rig.ids.a, step === 0),
      },
    ],
  },
  {
    name: "effects: EQ band and filter cutoff",
    setup: () => audioSong({ effects: "eq+filter" }),
    edits: [
      {
        name: "EQ band gain step",
        expect: "clean",
        reps: 2,
        act: (rig, rep) => rig.project.setTrackEffects(rig.ids.a, [eqEffect(alternate(rep, 9, -9)), lowpass(8000)]),
      },
      {
        name: "EQ band gain drag (20 steps, 10 ms)",
        expect: "clean",
        steps: 20,
        interval: 10,
        act: (rig, _rep, step) => rig.project.setTrackEffects(rig.ids.a, [eqEffect(step * 0.6), lowpass(8000)]),
      },
      {
        name: "filter cutoff step",
        expect: "clean",
        reps: 2,
        act: (rig, rep) => rig.project.setTrackEffects(rig.ids.a, [eqEffect(0), lowpass(alternate(rep, 1200, 8000))]),
      },
      {
        name: "filter cutoff drag (20 steps, 10 ms)",
        expect: "clean",
        steps: 20,
        interval: 10,
        act: (rig, _rep, step) => rig.project.setTrackEffects(rig.ids.a, [eqEffect(0), lowpass(8000 - step * 300)]),
      },
    ],
  },
  {
    // Audio clip edits under the playhead, then the same edits faster than the 12 ms crossfade. The hard stop (on B) and the split (on A, last: it
    // leaves A's clip id on the piece behind the playhead) change what a later edit would find, so they come last.
    name: "audio clip edits under the playhead",
    setup: () => audioSong(),
    edits: [
      {
        name: "clip move by whole periods (0.5 s)",
        expect: "clean",
        reps: 2,
        act: (rig, rep) => {
          const clip = clipOf(rig, "a");
          rig.project.moveClip(clip.id, rig.ids.a, alternate(rep, clip.time + 0.5, clip.time - 0.5));
        },
      },
      {
        name: "clip trim start (behind the playhead)",
        expect: "clean",
        act: (rig) => {
          const clip = clipOf(rig, "a");
          rig.project.resizeClip(clip.id, { start: clip.time + 0.2 });
        },
      },
      {
        name: "clip trim end (ahead of the playhead)",
        expect: "clean",
        act: (rig) => {
          const clip = clipOf(rig, "a");
          rig.project.resizeClip(clip.id, { end: clip.time + clip.duration - 1 });
        },
      },
      {
        name: "setClipSourceRange by whole periods",
        expect: "clean",
        reps: 2,
        act: (rig, rep) => {
          const clip = clipOf(rig, "a") as AudioClip;
          const start = alternate(rep, 0.5, 0);
          rig.project.setClipSourceRange(clip.id, { start, end: 25 + start });
        },
      },
      // Each rapid edit leaves the clip as it found it (an even number of moves, a fixed trim), so a retry is the same edit.
      { name: "rapid: 10 clip moves in 50 ms", expect: "clean", retries: 2, steps: 10, interval: 5, act: (rig, _rep, step) => flip(rig, step) },
      { name: "rapid: 4 clip moves at 12 ms", expect: "clean", retries: 2, steps: 4, interval: 12, act: (rig, _rep, step) => flip(rig, step) },
      {
        name: "rapid: 60 Hz clip drag (30 moves at 16.7 ms)",
        expect: "clean",
        retries: 2,
        steps: 30,
        interval: 16.7,
        act: (rig, _rep, step) => flip(rig, step),
      },
      {
        name: "rapid: 10 clip trim-ends in 50 ms",
        expect: "clean",
        retries: 2,
        steps: 10,
        interval: 5,
        act: (rig, _rep, step) => trimmed(rig, step),
      },
      {
        name: "rapid: 60 Hz trim-end drag (30 at 16.7 ms)",
        expect: "clean",
        retries: 2,
        steps: 30,
        interval: 16.7,
        act: (rig, _rep, step) => trimmed(rig, step),
      },
      {
        name: "clip trim end to the playhead (hard stop)",
        expect: "clean",
        quiet: true,
        act: (rig) => {
          const clip = clipOf(rig, "b");
          rig.project.resizeClip(clip.id, { end: playhead(rig) + 0.03 });
        },
      },
      {
        name: "clip split at the playhead",
        expect: "clean",
        reps: 2,
        act: (rig) => {
          const clip = rig.project.tracks
            .find((t) => t.id === rig.ids.a)!
            .clips.find((c) => c.time <= playhead(rig) && playhead(rig) < c.time + c.duration)!;
          rig.project.splitClip(clip.id, Math.round((playhead(rig) + 0.03 - clip.time) * 250) / 250);
        },
      },
    ],
  },
  {
    // The held note's clip starts at beat 3 and covers the whole capture; the edits that leave the held note alone come first, then those that stop it.
    name: "MIDI note and clip edits in a playing clip",
    setup: () => {
      const setup = midiSong(3);
      const first = setup.clips!.m as MidiClip;
      const twin = setup.project.duplicateClip(first.id, 300, { linked: true }) as MidiClip;
      return { ...setup, clips: { ...setup.clips, twin } };
    },
    warm: untilTime(2.2),
    edits: [
      {
        name: "add a future note while another is held",
        expect: "clean",
        act: (rig) =>
          (rig.clips.m as MidiClip).midi.edit((notes) => {
            notes.push({ pitch: 67, velocity: 0.8, start: 310, duration: 1 });
          }),
      },
      {
        name: "edit a different note's velocity while one is held",
        expect: "clean",
        act: (rig, rep) =>
          (rig.clips.m as MidiClip).midi.edit((notes) => {
            notes[1].velocity = alternate(rep, 0.4, 0.9);
          }),
      },
      {
        name: "edit the held note's length (still under the playhead)",
        expect: "clean",
        act: (rig, rep) =>
          (rig.clips.m as MidiClip).midi.edit((notes) => {
            notes[0].duration = alternate(rep, 300, 380);
          }),
      },
      {
        name: "linked clip: edit through the other placement",
        expect: "clean",
        act: (rig) =>
          (rig.clips.twin as MidiClip).midi.edit((notes) => {
            notes.push({ pitch: 67, velocity: 0.8, start: 320, duration: 1 });
          }),
      },
      {
        // The held note still covers the playhead after a 3-beat move either way, so it keeps sounding without a break.
        name: "MIDI clip move by 3 beats under the playhead (held note continues)",
        expect: "clean",
        reps: 2,
        act: (rig, rep) => rig.project.moveClip(clipOf(rig, "m").id, rig.ids.m, alternate(rep, 0, 3)),
      },
      {
        name: "edit the held note's own pitch (the note ends with its release)",
        expect: "clean",
        ends: true,
        before: strike,
        act: (rig) =>
          (rig.clips.m as MidiClip).midi.edit((notes) => {
            notes[0].pitch = 67;
          }),
      },
      {
        name: "edit the held note's start, still behind the playhead (the note ends with its release)",
        expect: "clean",
        ends: true,
        before: strike,
        act: (rig) =>
          (rig.clips.m as MidiClip).midi.edit((notes) => {
            notes[0].start = 1;
          }),
      },
      {
        name: "MIDI clip move that uncovers the playhead (note ends with its release)",
        expect: "clean",
        ends: true,
        before: strike,
        act: (rig) => rig.project.moveClip(clipOf(rig, "m").id, rig.ids.m, Math.ceil(playhead(rig) * 2) + 20),
      },
    ],
  },
  {
    // The loop edits come in this order because each leaves the transport as the next one needs it: a 1 s loop, a wide loop, the loop off, no loop.
    name: "transport and loop while playing",
    setup: () => audioSong(),
    edits: [
      {
        name: "loop wrap (1 s region, whole periods)",
        expect: "clean",
        reps: 2,
        before: (rig) => {
          rig.workspace.loop.setRegion({ startBeat: 4, endBeat: 6 });
          rig.workspace.loop.setEnabled(true);
        },
        act: async (rig) => {
          // Wait for the wrapping transport to come back to the region start.
          let last = playhead(rig);
          for (let i = 0; i < 800; i++) {
            await sleep(2);
            const now = playhead(rig);
            if (now < last - 0.5) break;
            last = now;
          }
        },
      },
      {
        name: "loop region change while looping",
        expect: "clean",
        reps: 2,
        before: (rig) => rig.workspace.loop.setRegion({ startBeat: 4, endBeat: 120 }),
        act: (rig, rep) => rig.workspace.loop.setRegion(alternate(rep, { startBeat: 5, endBeat: 120 }, { startBeat: 4, endBeat: 90 })),
      },
      {
        name: "loop on then off (region far from the playhead)",
        expect: "clean",
        steps: 2,
        interval: 400,
        before: (rig) => rig.workspace.loop.setEnabled(false),
        act: (rig, _rep, step) => rig.workspace.loop.setEnabled(step === 0),
      },
      {
        name: "seek to a later whole second while playing",
        expect: "clean",
        reps: 2,
        act: (rig, rep) => rig.workspace.seek(20 + rep),
      },
    ],
  },
  {
    name: "session scenes",
    setup: () => sessionSong(),
    warm: async (rig) => {
      rig.workspace.cells.session.value.launchScene(0);
      await sleep(2600);
    },
    edits: [
      {
        name: "scene launch (one held note to the next)",
        expect: "clean",

        hold: 2.2,
        act: (rig, rep) => rig.workspace.cells.session.value.launchScene(rep % 2 === 0 ? 1 : 0),
      },
      {
        name: "scene stop at the boundary",
        expect: "clean",
        hold: 2.2,
        ends: true,
        act: (rig) => rig.workspace.cells.session.value.tracks[rig.ids.m].stop(),
      },
    ],
  },
  {
    // Every device edit below swaps a track's chain with a crossfade; they differ in where the device goes and what feeds it. B plays through the Sub bus.
    name: "WebCLAP devices added and removed while playing",
    tap: ["a"],
    setup: () => {
      const setup = audioSong();
      const bus = setup.project.addTrack("Sub", "bus", { busRole: "submix" });
      setup.project.setTrackRouting(setup.ids.b, { outputBusId: bus.id, sends: [] });
      const mono = setup.project.addTrack("Mono", "midi");
      setup.project.addMidiClip(mono.id, { duration: 400, notes: [{ pitch: 60, velocity: 1, start: 0, duration: 380 }] }, 0);
      const stereo = setup.project.addTrack("Stereo", "midi");
      setup.project.addMidiClip(stereo.id, { duration: 400, notes: [{ pitch: 60, velocity: 1, start: 0, duration: 380 }] }, 0);
      const x = setup.project.addTrack("X", "midi");
      setup.project.addMidiClip(x.id, { duration: 400, notes: [{ pitch: 60, velocity: 1, start: 0, duration: 380 }] }, 0);
      return {
        ...setup,
        ids: { ...setup.ids, bus: bus.id, mono: mono.id, stereo: stereo.id, x: x.id },
        options: { instruments: { [mono.id]: { sound: held }, [stereo.id]: { sound: heldStereo } } },
      };
    },
    edits: [
      {
        name: "add then remove a device on another track (this one's strip stays clean)",
        expect: "clean",
        judge: ["a"],
        steps: 2,
        interval: 300,
        act: async (rig, _rep, step) => (step === 0 ? addDevice(rig, rig.ids.x) : removeDevice(rig)),
      },
      {
        // A mono source into a plug-in that outputs stereo: the channel's pan law switches, which must be a glide inside the chain crossfade, not a step.
        name: "add then remove a stereo plug-in on a mono audio track",
        expect: "clean",
        judge: ["master"],
        quiet: true,
        steps: 2,
        interval: 300,
        act: async (rig, _rep, step) => (step === 0 ? addDevice(rig, rig.ids.a) : removeDevice(rig)),
      },
      {
        // Audio goes through a submix bus; the plug-in goes on the bus.
        name: "add then remove a stereo plug-in on a bus",
        expect: "clean",
        judge: ["master"],
        quiet: true,
        steps: 2,
        interval: 300,
        act: async (rig, _rep, step) => (step === 0 ? addDevice(rig, rig.ids.bus) : removeDevice(rig)),
      },
      {
        // The sound is a mono instrument: the width of its source is not known from the project, so the switch must not need it.
        name: "add then remove a stereo plug-in on a track playing a mono instrument sound",
        expect: "clean",
        judge: ["master"],
        quiet: true,
        steps: 2,
        interval: 300,
        act: async (rig, _rep, step) => (step === 0 ? addDevice(rig, rig.ids.mono) : removeDevice(rig)),
      },
      {
        name: "add a device to a track playing a stereo instrument sound",
        expect: "clean",
        judge: ["master"],
        // The sampler's held notes end with their own 5 ms linear release; its corners show in the second difference.
        limit2: 10,
        quiet: true,
        act: async (rig) => void (await rig.workspace.addWebClapDevice(rig.ids.stereo, oxo)),
      },
    ],
  },
  {
    name: "WebCLAP effect on the sound of a built-in instrument",
    setup: () => midiSong(),
    edits: [
      {
        // Without a mix the plug-in hands the sound on as it is, so the note must go on as if nothing had happened.
        name: "add then remove an effect under a held note",
        expect: "clean",
        judge: ["master"],
        reps: 2,
        steps: 2,
        interval: 300,
        act: async (rig, _rep, step) => {
          if (step === 1) return removeDevice(rig);
          rig.memory.device = rig.project.edit("Add effect", () => rig.project.addDevice(rig.ids.m, dry));
          await rig.workspace.flush();
        },
      },
    ],
  },
  {
    name: "WebCLAP effect that a stereo built-in instrument had from the start",
    setup: () => {
      const song = midiSong();
      const device = song.project.addDevice(song.ids.m, dry);
      return { ...song, options: { instruments: { [song.ids.m]: { sound: heldLeft } } }, prepare: async (rig) => void (rig.memory.device = device) };
    },
    edits: [
      {
        // Nothing measured the sound's width while the song was opened, so the removal has to.
        name: "remove it, then add it again, under a held note",
        expect: "clean",
        judge: ["master"],
        steps: 2,
        interval: 300,
        act: async (rig, _rep, step) => {
          if (step === 0) return removeDevice(rig);
          rig.project.edit("Add effect", () => rig.project.addDevice(rig.ids.m, dry));
          await rig.workspace.flush();
        },
      },
    ],
  },
  ...[
    { on: "an audio track", song: () => audioSong(), track: "a" },
    { on: "the sound of a built-in instrument", song: () => midiSong(), track: "m" },
  ].map(
    ({ on, song, track }): Group => ({
      name: `two WebCLAP effects on ${on}`,
      setup: () => {
        const made = song();
        for (let i = 0; i < 2; i++) made.project.addDevice(made.ids[track], dry);
        return made;
      },
      edits: [
        {
          // The effect that stays gets its sound from another node, and must not get it from both at once.
          name: "remove the first and undo",
          expect: "clean",
          judge: ["master"],
          loudest: 1.1,
          reps: 2,
          steps: 2,
          interval: 300,
          act: async (rig, _rep, step) => {
            if (step === 0) rig.project.edit("Remove first", () => rig.project.removeDevice(devicesOf(rig, track)[0].id));
            else rig.project.undo();
            await rig.workspace.flush();
          },
        },
        {
          // Each would feed the other if the two orders were connected at once, so the sound makes way for a moment.
          name: "change their order",
          expect: "clean",
          judge: ["master"],
          loudest: 1.1,
          quiet: true,
          reps: 2,
          act: async (rig) => {
            moveLast(rig, track);
            await rig.workspace.flush();
          },
        },
        {
          name: "change their order twice, 20 ms apart",
          expect: "clean",
          judge: ["master"],
          loudest: 1.1,
          quiet: true,
          reps: 2,
          steps: 2,
          interval: 20,
          act: (rig) => moveLast(rig, track),
          hold: 0.5,
        },
      ],
    }),
  ),
  ...[
    { on: "a mono audio track", song: () => audioSong(), track: "a" },
    { on: "a mono built-in sound", song: () => midiSong(), track: "m" },
  ].map(
    ({ on, song, track }): Group => ({
      name: `the only WebCLAP effect of ${on}`,
      setup: () => {
        const made = song();
        made.project.addDevice(made.ids[track], dry);
        return made;
      },
      edits: [
        {
          // The track becomes mono in two steps, and the plug-in sounds until the second one is over.
          name: "remove it",
          expect: "clean",
          judge: ["master"],
          act: async (rig) => {
            rig.project.edit("Remove", () => rig.project.removeDevice(devicesOf(rig, track)[0].id));
            await rig.workspace.flush();
          },
          hold: 0.3,
        },
        {
          // At the centre the same sound is 1.41 times louder with the stereo law, which the plug-in brings.
          name: "remove it and undo at once",
          expect: "clean",
          judge: ["master"],
          loudest: 1.45,
          before: async (rig) => {
            rig.project.undo();
            await rig.workspace.flush();
          },
          reps: 2,
          steps: 2,
          interval: 5,
          act: (rig, _rep, step) => {
            if (step === 0) rig.project.edit("Remove", () => rig.project.removeDevice(devicesOf(rig, track)[0].id));
            else rig.project.undo();
          },
          hold: 0.6,
        },
      ],
    }),
  ),
  {
    name: "WebCLAP effects with latency",
    setup: () => {
      const song = midiSong();
      for (const device of [{ ...dry, parameters: [] }, limiter, limiter]) song.project.addDevice(song.ids.m, device);
      return song;
    },
    edits: [
      {
        // What goes into a limiter comes out 20 ms later: a hard switch at its input would be heard when the track is back. The first plug-in moves the pitch, so its place matters.
        name: "change their order",
        expect: "clean",
        judge: ["master"],
        quiet: true,
        reps: 3,
        act: async (rig) => {
          moveLast(rig, "m");
          await rig.workspace.flush();
        },
        hold: 0.3,
      },
    ],
  },
  {
    name: "WebCLAP instrument: device added and removed on the playing track",
    setup: () => oxoSong(),
    edits: [
      {
        name: "add then remove a device on the playing track",
        expect: "clean",
        quiet: true,
        reps: 2,
        steps: 2,
        interval: 300,
        act: async (rig, _rep, step) => (step === 0 ? addDevice(rig, rig.ids.m) : removeDevice(rig)),
      },
    ],
  },
]);

/** Moves the clip by half a second back and forth (a whole number of periods), one move per step. */
function flip(rig: Rig, step: number) {
  const clip = clipOf(rig, "a");
  rig.project.moveClip(clip.id, rig.ids.a, clip.time + (step % 2 === 0 ? 0.5 : -0.5));
}
function trimmed(rig: Rig, step: number) {
  const clip = clipOf(rig, "a");
  const end = ((rig.memory.end as number | undefined) ?? (rig.memory.end = clip.time + clip.duration)) as number;
  rig.project.resizeClip(clip.id, { end: end - (step % 2 === 0 ? 1 : 2) });
}
const devicesOf = (rig: Rig, track: string) => rig.project.tracks.find(({ id }) => id === rig.ids[track])!.devices;
const moveLast = (rig: Rig, track: string) => {
  rig.project.edit("Move", () => rig.project.moveDevice(devicesOf(rig, track).at(-1)!.id, 0));
};
async function addDevice(rig: Rig, trackId: string) {
  rig.memory.device = await rig.workspace.addWebClapDevice(trackId, oxo);
}
async function removeDevice(rig: Rig) {
  const device = rig.memory.device as { id: string };
  rig.project.edit("Remove device", () => rig.project.removeDevice(device.id));
  await rig.workspace.flush();
}
