import { emptyPatch, type PatchData } from "../patch/patch";
import { defaultValues, type ModuleType } from "../modules/specs";
import { C4_HZ } from "../engine/signal";
import { renderPatch, type Tap } from "./offline";
import { MidiCvModule } from "../engine/modules";
import { bh, spectrum } from "./dsp";

/**
 * P4 acceptance measurements, offline renders of the real processors (the same RackEngine that plays live, speakers off).
 * Run in the page: `await import('/src/measure/p4.ts')`, then `await window.p4.polyphony()` and so on.
 */
type Mod = [id: string, type: ModuleType, values?: Record<string, number>];
type Wire = [from: string, jack: string, to: string, jack: string];
function build(mods: Mod[], wires: Wire[]): PatchData {
  const p = emptyPatch("measure");
  p.modules = mods.map(([id, type, values], i) => ({ id, type, row: 0, slot: i, values: { ...defaultValues(type), ...values } }));
  p.cables = wires.map(([a, ja, b, jb], i) => ({ id: `c${i + 1}`, from: { module: a, jack: ja }, to: { module: b, jack: jb }, color: "#000" }));
  return p;
}
const tap = (module: string, jack: string, voice?: number): Tap => ({ module, jack, voice });
const noteHz = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
const dB = (x: number) => 20 * Math.log10(x);
const kb = (e: { modules: { get(id: string): unknown } }) => e.modules.get("kb") as MidiCvModule;

/** keyboard -> sine VCO (V/Oct) -> VCA (ENV on the gate) -> MIXER: every cable between them carries the voices */
const voiceChain = (voices: number, vco: "sin" | "saw" = "sin"): PatchData =>
  build(
    [
      ["kb", "midicv", { voices }],
      ["vco", "vco", { frequency: C4_HZ }],
      ["env", "env", { attack: 0.005, decay: 0.05, sustain: 1, release: 0.2 }],
      ["vca", "vca", { level: 0, cv: 1 }],
      ["mix", "mixer", { ch1: 0.5, master: 1 }],
    ],
    [
      ["kb", "voct", "vco", "voct"],
      ["kb", "gate", "env", "gate"],
      ["env", "env", "vca", "cv"],
      ["vco", vco, "vca", "in"],
      ["vca", "out", "mix", "in1"],
    ],
  );

/** peaks of a magnitude spectrum above `floorDb` under the strongest one, as [hz, dB re strongest], merged within 3 bins */
function peaks(mag: Float64Array, fs: number, n: number, floorDb: number) {
  const top = Math.max(...Array.from(mag));
  const out: Array<[number, number]> = [];
  for (let k = 2; k < mag.length - 2; k++) {
    if (mag[k]! < mag[k - 1]! || mag[k]! < mag[k + 1]! || mag[k]! <= mag[k - 2]! || mag[k]! <= mag[k + 2]!) continue;
    const d = dB(mag[k]! / top);
    // parabolic interpolation of the log magnitude: a frequency finer than a bin
    const a = Math.log(mag[k - 1]!),
      b = Math.log(mag[k]!),
      c = Math.log(mag[k + 1]!);
    const off = (0.5 * (a - c)) / (a - 2 * b + c);
    if (d > floorDb) out.push([((k + off) * fs) / n, d]);
  }
  return out;
}
const level = (mag: Float64Array, fs: number, n: number, hz: number, top: number) => {
  const b = Math.round((hz * n) / fs);
  return dB(Math.max(...Array.from(mag.slice(b - 4, b + 5))) / top);
};

/**
 * Eight held notes give eight pitches; releasing one removes only that pitch.
 * Notes 0.2 s apart are held; note 4 is released at 3.0 s; spectra of 1 s windows before (2.0-3.0) and after (4.0-5.0, the 0.2 s release is long over).
 */
export async function polyphony() {
  const notes = [48, 52, 55, 60, 64, 67, 72, 76];
  const released = 3; // index of the note released
  const r = await renderPatch(voiceChain(8), 6.0, [tap("mix", "mix")], {
    before: (e) => {
      notes.forEach((n, k) => kb(e).noteOn(n, { when: 0.05 + k * 0.01 }));
      kb(e).noteOff(notes[released]!, 3.0);
    },
  });
  const fs = r.sampleRate,
    n = 1 << 16;
  const x = r.channels[0]!;
  const win = bh(n);
  const before = spectrum(x, Math.round(2.0 * fs), n, win);
  const after = spectrum(x, Math.round(4.2 * fs), n, win);
  const top = Math.max(...Array.from(before));
  const pk = (m: Float64Array) => peaks(m, fs, n, -40).map(([hz, d]) => ({ hz: +hz.toFixed(2), db: +d.toFixed(1) }));
  const cents = (f: number, n: number) => +(1200 * Math.log2(f / noteHz(n))).toFixed(2);
  const found = pk(before),
    foundAfter = pk(after);
  return {
    before: {
      peaks: found.length,
      hz: found.map((p) => p.hz),
      centsOff: found.map((p) => cents(p.hz, notes.find((m) => Math.abs(cents(p.hz, m)) < 50) ?? 0)),
    },
    after: { peaks: foundAfter.length, hz: foundAfter.map((p) => p.hz) },
    releasedPitchHz: +noteHz(notes[released]!).toFixed(2),
    releasedLevelBefore: +level(before, fs, n, noteHz(notes[released]!), top).toFixed(1),
    releasedLevelAfter: +level(after, fs, n, noteHz(notes[released]!), top).toFixed(1),
    othersLevelAfterMin: +Math.min(...notes.filter((_, k) => k !== released).map((m) => level(after, fs, n, noteHz(m), top))).toFixed(1),
  };
}

/** Nine notes into eight voices: the ninth takes the voice of the oldest note. Read per voice from the rendered V/Oct and Gate jacks. */
export async function steal() {
  const notes = [48, 50, 52, 53, 55, 57, 59, 60, 62];
  let order: number[] = [];
  const taps: Tap[] = [];
  for (let v = 0; v < 8; v++) taps.push(tap("kb", "voct", v), tap("kb", "gate", v));
  const r = await renderPatch(voiceChain(8), 1.2, taps, {
    before: (e) => {
      order = notes.map((n, k) => kb(e).noteOn(n, { when: 0.1 + k * 0.05 }).voice);
    },
  });
  const fs = r.sampleRate;
  const at = (ch: number, t: number) => r.channels[ch]![Math.round(t * fs)]!;
  const voltsToNote = (v: number) => Math.round(60 + (v / 0.2) * 12);
  const rows = Array.from({ length: 8 }, (_, v) => ({
    voice: v,
    noteBefore9: voltsToNote(at(v * 2, 0.1 + 8 * 0.05 - 0.005)),
    noteAfter9: voltsToNote(at(v * 2, 0.1 + 8 * 0.05 + 0.1)),
    gateAfter9: +at(v * 2 + 1, 0.1 + 8 * 0.05 + 0.1).toFixed(2),
    // the stolen voice's gate drops low for 4 ms between the old and the new note
    gateDip: Math.min(...Array.from(r.channels[v * 2 + 1]!.slice(Math.round((0.1 + 8 * 0.05) * fs), Math.round((0.1 + 8 * 0.05 + 0.01) * fs)))) < 0.1,
  }));
  return { allocation: order, ninthNoteVoice: order[8], expectOldest: 0, rows };
}

/** with three voices, a fourth note steals the oldest and the spectrum loses that pitch (heard, not only read from the allocator) */
export async function stealSpectrum() {
  const notes = [48, 55, 60, 64];
  const r = await renderPatch(voiceChain(3), 3.4, [tap("mix", "mix")], {
    before: (e) => notes.forEach((n, k) => kb(e).noteOn(n, { when: k < 3 ? 0.05 + k * 0.1 : 1.5 })),
  });
  const fs = r.sampleRate,
    n = 1 << 15;
  const win = bh(n);
  const a = spectrum(r.channels[0]!, Math.round(0.6 * fs), n, win); // three notes sounding (0.6 - 1.28 s)
  const b = spectrum(r.channels[0]!, Math.round(2.4 * fs), n, win); // the fourth struck at 1.5 s (2.4 - 3.08 s)
  const top = Math.max(...Array.from(a));
  return {
    threeNotes_dB: notes.map((m) => +level(a, fs, n, noteHz(m), top).toFixed(1)),
    afterFourth_dB: notes.map((m) => +level(b, fs, n, noteHz(m), top).toFixed(1)),
  };
}

/**
 * The P3 mixer gap: a built-in node's mono down-mix only summed 2, 4 and 6 channels. For 1 to 8 voices held (voices knob = n, n notes), through MIXER and
 * through OUT's L jack: how many spectral peaks reach the output and how strong the weakest is (a dropped voice shows as a missing peak).
 */
export async function mixerSum() {
  const rows = [];
  for (let n = 1; n <= 8; n++) {
    const notes = [48, 52, 55, 60, 64, 67, 72, 76].slice(0, n);
    const p = voiceChain(n);
    // a second path: the same VCA output into OUT L, read from the OUT module's Phones jack
    p.modules.push({ id: "out", type: "out", row: 0, slot: 9, values: defaultValues("out") });
    p.cables.push({ id: "c9", from: { module: "vca", jack: "out" }, to: { module: "out", jack: "l" }, color: "#000" });
    const r = await renderPatch(p, 1.6, [tap("mix", "mix"), tap("out", "phones")], {
      before: (e) => notes.forEach((m) => kb(e).noteOn(m, { when: 0.05 })),
    });
    const fs = r.sampleRate,
      nn = 1 << 15,
      win = bh(nn);
    const row: Record<string, unknown> = { voices: n };
    for (const [name, ch] of [
      ["mixer", 0],
      ["out", 1],
    ] as const) {
      const m = spectrum(r.channels[ch]!, Math.round(0.9 * fs), nn, win);
      const top = Math.max(...Array.from(m));
      row[name] = { peaks: peaks(m, fs, nn, -30).length, weakestDb: +Math.min(...notes.map((x) => level(m, fs, nn, noteHz(x), top))).toFixed(1) };
    }
    rows.push(row);
  }
  return rows;
}

/**
 * The two coupling rules. (1) A mono source into a polyphonic input feeds every voice: a mono 220 Hz sine into the VCA's In, four notes held on
 * the keyboard that drives ENV: the output grows with the number of held notes (1 : 2 : 4 in amplitude). (2) A polyphonic source into a mono-only
 * input is summed: the same four voices into ECHO's In (mix 0, so Out L is the dry sum) give the same level as through MIXER.
 */
export async function coupling() {
  const rms = (x: Float32Array, a: number, b: number) => {
    let s = 0;
    for (let i = a; i < b; i++) s += x[i]! * x[i]!;
    return Math.sqrt(s / (b - a));
  };
  const out: Record<string, number> = {};
  for (const held of [1, 2, 4]) {
    const p = build(
      [
        ["kb", "midicv", { voices: 4 }],
        ["vco", "vco", { frequency: 220 }],
        ["env", "env", { attack: 0.005, sustain: 1, decay: 0.05 }],
        ["vca", "vca", { level: 0, cv: 1 }],
        ["mix", "mixer", { ch1: 1, master: 1 }],
        ["echo", "echo", { mix: 0, feedback: 0 }],
      ],
      [
        ["kb", "gate", "env", "gate"],
        ["env", "env", "vca", "cv"],
        ["vco", "sin", "vca", "in"], // mono -> polyphonic input
        ["vca", "out", "mix", "in1"],
        ["vca", "out", "echo", "in"], // polyphonic -> mono-only input
      ],
    );
    const r = await renderPatch(p, 1.2, [tap("mix", "mix"), tap("echo", "outl")], {
      before: (e) => [48, 52, 55, 60].slice(0, held).forEach((n) => kb(e).noteOn(n, { when: 0.05 })),
    });
    const fs = r.sampleRate;
    out[`mixer_${held}`] = +rms(r.channels[0]!, Math.round(0.6 * fs), Math.round(1.1 * fs)).toFixed(4);
    out[`echo_${held}`] = +rms(r.channels[1]!, Math.round(0.6 * fs), Math.round(1.1 * fs)).toFixed(4);
  }
  return {
    ...out,
    mixerRatio_2_over_1: +(out.mixer_2! / out.mixer_1!).toFixed(3),
    mixerRatio_4_over_1: +(out.mixer_4! / out.mixer_1!).toFixed(3),
    echoRatio_4_over_1: +(out.echo_4! / out.echo_1!).toFixed(3),
  };
}

/**
 * A mono cable and a polyphonic cable on one jack: MIDI·CV's mono Bend stacked on the polyphonic V/Oct of the VCO. Three notes held, the wheel goes
 * full up at 1.5 s (range 2 semitones): every one of the three pitches must move up by 2 semitones, not only voice 0.
 */
export async function bendStack() {
  const notes = [48, 55, 60];
  const p = voiceChain(3);
  p.cables.push({ id: "cb", from: { module: "kb", jack: "bend" }, to: { module: "vco", jack: "voct" }, color: "#000" });
  const r = await renderPatch(p, 3.2, [tap("mix", "mix")], {
    before: (e) => {
      notes.forEach((n, k) => kb(e).noteOn(n, { when: 0.05 + k * 0.01 }));
      kb(e).scheduleMidi(new Uint8Array([0xe0, 0x7f, 0x7f]), 1.5); // full bend up
    },
  });
  const fs = r.sampleRate,
    n = 1 << 15,
    win = bh(n);
  const hz = (m: number) => peaks(spectrum(r.channels[0]!, m, n, win), fs, n, -30).map(([f]) => +f.toFixed(2));
  const before = hz(Math.round(0.7 * fs)),
    after = hz(Math.round(2.3 * fs));
  const ratio = after.map((f, i) => +(1200 * Math.log2(f / before[i]!)).toFixed(2));
  return { before, after, shiftCents: ratio, expectCents: 200 };
}

/** wall time of an offline render, median of `reps` */
async function time(p: PatchData, seconds: number, taps: Tap[], before: (e: any) => void, reps: number) {
  const ms: number[] = [];
  for (let i = 0; i < reps; i++) {
    const t0 = performance.now();
    await renderPatch(p, seconds, taps, { before });
    ms.push(performance.now() - t0);
  }
  ms.sort((a, b) => a - b);
  return ms[Math.floor(reps / 2)]!;
}

/**
 * CPU: the offline render time of the same chain (keyboard, saw VCO, VCF, ENV, VCA, MIXER) with 1 voice and 8 held notes; and 8 separate
 * mono chains (what "N nodes" would cost) for comparison. Time ratio is render time / audio length: below 1 is faster than real time.
 */
export async function cpu(seconds = 20, reps = 3) {
  const chain = (id: string, voices: number): { mods: Mod[]; wires: Wire[] } => ({
    mods: [
      [`${id}kb`, "midicv", { voices }],
      [`${id}vco`, "vco", { frequency: C4_HZ }],
      [`${id}vcf`, "vcf", { cutoff: 3000 }],
      [`${id}env`, "env"],
      [`${id}vca`, "vca", { level: 0 }],
    ],
    wires: [
      [`${id}kb`, "voct", `${id}vco`, "voct"],
      [`${id}kb`, "gate", `${id}env`, "gate"],
      [`${id}env`, "env", `${id}vca`, "cv"],
      [`${id}vco`, "saw", `${id}vcf`, "in"],
      [`${id}vcf`, "lp", `${id}vca`, "in"],
    ],
  });
  const one = chain("a", 1);
  const eight = chain("a", 8);
  const many = Array.from({ length: 8 }, (_, k) => chain(`s${k}`, 1));
  const play = (ids: string[], notes: number[]) => (e: { modules: { get(id: string): unknown } }) =>
    ids.forEach((id, k) => (e.modules.get(`${id}kb`) as MidiCvModule).noteOn(notes[k]!, { when: 0.01 }));
  const notes = [48, 52, 55, 60, 64, 67, 72, 76];
  const tapOf = (id: string) => [tap(`${id}vca`, "out")];
  const t1 = await time(build(one.mods, one.wires), seconds, tapOf("a"), play(["a"], [60]), reps);
  const t8 = await time(
    build(eight.mods, eight.wires),
    seconds,
    tapOf("a"),
    (e) => notes.forEach((n, k) => (e.modules.get("akb") as MidiCvModule).noteOn(n, { when: 0.01 + k * 0.001 })),
    reps,
  );
  const tn = await time(
    build(
      many.flatMap((c) => c.mods),
      many.flatMap((c) => c.wires),
    ),
    seconds,
    many.flatMap((_, k) => tapOf(`s${k}`)),
    play(
      many.map((_, k) => `s${k}`),
      notes,
    ),
    reps,
  );
  const idle = await time(build([["x", "out"]], []), seconds, [tap("x", "phones")], () => {}, reps);
  const f = (ms: number) => ({ renderMs: Math.round(ms), ratioToRealtime: +(ms / (seconds * 1000)).toFixed(3) });
  return {
    seconds,
    oneVoice: f(t1),
    eightVoicesOneChain: f(t8),
    eightMonoChains: f(tn),
    emptyRack: f(idle),
    eightOverOne: +(t8 / t1).toFixed(2),
    eightChainsOverOne: +(tn / t1).toFixed(2),
  };
}

(window as unknown as { p4: unknown }).p4 = { polyphony, steal, stealSpectrum, mixerSum, coupling, bendStack, cpu };
