import { PatchStore, patchKey, type Command, type PatchData } from "../patch/patch";
import { FACTORY, initTemplate } from "../patch/factory";
import { checkPatch, parsePatchText } from "../patch/validate";
import { MidiCvModule } from "../engine/modules";
import { renderPatch, type Rendered } from "./offline";
import { welch } from "./dsp";

/**
 * P5 acceptance measurements. Everything renders through the real module processors (the engine that plays live, speakers off).
 * Run in the page: `await import('/src/measure/p5.ts')`, then `await window.p5.audit()` and so on.
 */
const dB = (x: number) => 20 * Math.log10(Math.max(x, 1e-12));
const SECONDS = 10;
const CHORD = [57, 60, 64, 69]; // held notes for patches that have MIDI·CV

const outOf = (p: PatchData) => p.modules.find((m) => m.type === "out")!.id;
/** render one patch for `seconds`: the OUT module's Phones jack (the stereo pair mixed to one channel); MIDI·CV patches get a held chord from time 0 */
export async function render(p: PatchData, seconds = SECONDS, chord = CHORD): Promise<Float32Array> {
  const r: Rendered = await renderPatch(p, seconds, [{ module: outOf(p), jack: "phones" }], {
    before: (e) => {
      for (const m of e.modules.values()) if (m instanceof MidiCvModule) for (const n of chord) m.noteOn(n);
    },
  });
  return r.channels[0]!;
}

const rms = (x: Float32Array, a = 0, b = x.length) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, b - a));
};
/** how far two renders cancel: rms of the difference against the rms of the first, in dB (more negative is better), and the largest single difference */
export function cancel(a: Float32Array, b: Float32Array) {
  const n = Math.min(a.length, b.length);
  const d = new Float32Array(n);
  let maxDiff = 0;
  for (let i = 0; i < n; i++) {
    d[i] = a[i]! - b[i]!;
    maxDiff = Math.max(maxDiff, Math.abs(d[i]!));
  }
  const rd = rms(d);
  return { cancelDb: rd === 0 ? -Infinity : +dB(rd / rms(a, 0, n)).toFixed(1), maxDiff, lengthsEqual: a.length === b.length };
}

/* ---------- is it good? (measured, since nobody here can listen) ---------- */
export async function auditOne(p: PatchData, seconds = SECONDS, chord = CHORD) {
  const x = await render(p, seconds, chord);
  const sr = 48000;
  let peak = 0,
    sum = 0,
    bad = 0;
  for (const v of x) {
    if (!Number.isFinite(v)) bad++;
    peak = Math.max(peak, Math.abs(v));
    sum += v;
  }
  // loudness per second: a drone must not die away or run away
  const perSec = Array.from({ length: seconds }, (_, s) => +dB(rms(x, s * sr, (s + 1) * sr)).toFixed(1));
  // 5 ms rms windows: onsets are where the level jumps by 3x over the quietest of the 25 ms before, above -50 dBFS
  const win = Math.round(sr * 0.005);
  const env: number[] = [];
  for (let i = 0; i + win <= x.length; i += win) env.push(rms(x, i, i + win));
  const onsets: number[] = [];
  for (let i = 5; i < env.length; i++) {
    const before = Math.min(...env.slice(i - 5, i));
    if (env[i]! > 3.2e-3 && env[i]! > 3 * before + 1e-4 && (!onsets.length || (i - onsets.at(-1)!) * 5 > 80)) onsets.push(i);
  }
  const iois = onsets.slice(1).map((o, k) => (o - onsets[k]!) * 5);
  const median = [...iois].sort((a, b) => a - b)[Math.floor(iois.length / 2)] ?? 0;
  // silence: the longest run of 20 ms windows below -60 dBFS
  const w20 = Math.round(sr * 0.02);
  let run = 0,
    longest = 0;
  for (let i = 0; i + w20 <= x.length; i += w20) {
    run = rms(x, i, i + w20) < 1e-3 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  // strongest spectral lines (2^15-point Welch, 1.5 Hz bins), reported against the loudest
  const P = welch(x, 1 << 15, sr, x.length);
  const peaks: { hz: number; db: number }[] = [];
  const top = Math.max(...P);
  for (let k = 3; k < P.length - 1; k++) {
    if (P[k]! > P[k - 1]! && P[k]! >= P[k + 1]! && P[k]! > top * 1e-4)
      peaks.push({ hz: +((k * sr) / (1 << 15)).toFixed(1), db: +(10 * Math.log10(P[k]! / top)).toFixed(1) });
  }
  peaks.sort((a, b) => b.db - a.db);
  let num = 0,
    den = 0;
  for (let k = 0; k < P.length; k++) {
    num += k * P[k]!;
    den += P[k]!;
  }
  return {
    name: p.name,
    peakDb: +dB(peak).toFixed(1),
    rmsDb: +dB(rms(x)).toFixed(1),
    dc: +(sum / x.length).toExponential(2),
    nonFinite: bad,
    perSecondDb: perSec,
    onsets: onsets.length,
    medianOnsetMs: median,
    longestSilentMs: longest * 20,
    centroidHz: Math.round(((num / den) * sr) / (1 << 15)),
    lines: peaks.slice(0, 8),
  };
}
export async function audit() {
  const out = [];
  for (const f of FACTORY) out.push(await auditOne(f.make()));
  return out;
}

/* ---------- storage of the renders across a page reload (a harness, not the app) ---------- */
const idb = <T>(f: (s: IDBObjectStore) => IDBRequest<T>, mode: IDBTransactionMode = "readwrite"): Promise<T> =>
  new Promise((res, rej) => {
    const open = indexedDB.open("p5-measure", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("r");
    open.onsuccess = () => {
      const r = f(open.result.transaction("r", mode).objectStore("r"));
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    };
    open.onerror = () => rej(open.error);
  });

/** step 1 of the round trip, before the reload: render every factory patch, keep the render, save the patch under its name, keep the export text */
export async function beforeReload() {
  const rack = (window as unknown as { rack: { files: import("../patch/files").PatchFiles; store: PatchStore } }).rack;
  const rows = [];
  for (const f of FACTORY) {
    const p = f.make();
    const a = await render(p);
    await idb((s) => s.put(a, `A:${f.id}`));
    rack.files.openFactory(f.id);
    rack.files.saveAs(`rt-${f.id}`);
    const text = rack.files.exportText();
    await idb((s) => s.put(text, `X:${f.id}`));
    await idb((s) => s.put(patchKey(rack.store.patch), `K:${f.id}`));
    rows.push({ id: f.id, bytes: text.length, rmsDb: +dB(rms(a)).toFixed(1) });
  }
  return rows;
}
/** step 2, after the reload: open each saved patch from the browser (render B), and import each export text (render C), both against the render made before the reload */
export async function afterReload() {
  const rack = (window as unknown as { rack: { files: import("../patch/files").PatchFiles; store: PatchStore } }).rack;
  const saved = rack.files.list();
  const rows = [];
  for (const f of FACTORY) {
    const a = (await idb((s) => s.get(`A:${f.id}`))) as Float32Array;
    const want = (await idb((s) => s.get(`K:${f.id}`))) as string;
    const entry = saved.find((e) => e.name === `rt-${f.id}`);
    rack.files.open(entry!.id);
    const sameData = patchKey(rack.store.patch) === want;
    const b = await render(structuredClone(rack.store.patch) as PatchData);
    const text = (await idb((s) => s.get(`X:${f.id}`))) as string;
    const imp = rack.files.importText(text, `${f.id}.rack.json`);
    const sameImport = imp.ok && patchKey(rack.store.patch) === want;
    const c = await render(structuredClone(rack.store.patch) as PatchData);
    rows.push({ id: f.id, openedDataEqual: sameData, openedCancel: cancel(a, b), importedDataEqual: sameImport, importedCancel: cancel(a, c) });
  }
  return rows;
}
/** NOISE: the noise buffer is seeded by the module id, so a patch with a NOISE module also cancels */
export async function noisePatch() {
  const p = FACTORY[2]!.make();
  const noiseId = "m90";
  p.modules.push({ id: noiseId, type: "noise", row: 1, slot: 4, values: { level: 0.4, colour: 0.3 } });
  p.cables.push({
    id: "c90",
    from: { module: noiseId, jack: "white" },
    to: { module: p.modules.find((m) => m.type === "mixer")!.id, jack: "in4" },
    color: "#000",
  });
  const mix = p.modules.find((m) => m.type === "mixer")!;
  mix.values.ch4 = 0.3;
  const ok = checkPatch(p);
  if (!ok.ok) return { error: ok.why };
  const a = await render(ok.patch, 4);
  const b = await render(
    parsePatchText(JSON.stringify(ok.patch)).ok ? (parsePatchText(JSON.stringify(ok.patch)) as { patch: PatchData }).patch : ok.patch,
    4,
  );
  return { noiseRoundTrip: cancel(a, b), rmsDb: +dB(rms(a)).toFixed(1) };
}

/* ---------- undo ---------- */
/** deep structural equality (not text): the same shape, the same numbers, key order ignored */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object),
    kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => k in (b as object) && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** 30 mixed commands on the Clocked bleeps factory patch; no two neighbours share a knob, so none merge */
export function thirtyCommands(p: PatchData): Command[] {
  const id = (t: string) => p.modules.find((m) => m.type === t)!.id;
  const mix = "m24";
  const vcf = id("vcf"),
    env = id("env"),
    echo = id("echo"),
    out = id("out"),
    vca = id("vca"),
    clock = id("clock");
  const vco1 = p.modules.filter((m) => m.type === "vco")[0]!.id;
  const cs = p.cables;
  const cmds: Command[] = [
    { type: "addModule", moduleType: "mixer", id: mix },
    { type: "addModule", moduleType: "lfo", id: "m20" },
    { type: "addModule", moduleType: "noise", id: "m21" },
    { type: "connect", from: { module: "m20", jack: "sin" }, to: { module: vcf, jack: "cutoff" }, id: "c20", color: "#e9c21a" },
    { type: "setValue", module: "m20", param: "rate", value: 3.3 },
    { type: "moveModule", id: vco1, row: 1, slot: 0 },
    { type: "setValue", module: vcf, param: "reso", value: 14 },
    { type: "connect", from: { module: "m21", jack: "white" }, to: { module: mix, jack: "in3" }, id: "c21", color: "#16a34a" },
    { type: "setValue", module: mix, param: "ch3", value: 0.15 },
    { type: "setSetting", key: "tempo", value: 126 },
    { type: "setCableColor", id: cs[0]!.id, color: "#1b6fd0" },
    { type: "disconnect", id: cs[1]!.id },
    { type: "setValue", module: env, param: "decay", value: 0.4 },
    { type: "connect", from: { module: clock, jack: "x1" }, to: { module: env, jack: "gate" }, id: "c22", color: "#d2202a" },
    { type: "setMidiBinding", module: vcf, param: "cutoff", binding: { cc: 30, channel: -1 } },
    { type: "moveCable", id: cs[9]!.id, from: { module: echo, jack: "outl" } },
    { type: "addModule", moduleType: "scope", id: "m22" },
    { type: "connect", from: { module: vca, jack: "out" }, to: { module: "m22", jack: "ina" }, id: "c23", color: "#f2f2ee" },
    { type: "removeModule", id: "m21" },
    { type: "setValue", module: vco1, param: "frequency", value: 49 },
    { type: "setValue", module: out, param: "volume", value: 0.4 },
    { type: "setSetting", key: "clockRun", value: 0 },
    { type: "addModule", moduleType: "midicv", id: "m23", values: { voices: 3 } },
    { type: "setValue", module: "m23", param: "voices", value: 4 },
    { type: "connect", from: { module: "m23", jack: "voct" }, to: { module: vco1, jack: "voct" }, id: "c24", color: "#e8791e" },
    { type: "removeModule", id: "m20" },
    { type: "setSetting", key: "tempo", value: 99 },
    { type: "setValue", module: echo, param: "feedback", value: 0.6 },
    { type: "setMidiBinding", module: echo, param: "mix", binding: { cc: 31, channel: 2 } },
    { type: "setSetting", key: "clockRun", value: 1 },
  ];
  return cmds;
}

/** data level: 30 commands, undo to the start, deep equal; redo to the end, deep equal */
export function undoData() {
  const start = FACTORY[3]!.make();
  const store = new PatchStore(start);
  const before = structuredClone(store.patch) as PatchData;
  const cmds = thirtyCommands(start);
  const failures: string[] = [];
  const snaps: PatchData[] = [];
  for (const c of cmds) {
    const r = store.dispatch(c);
    if (!r.ok) failures.push(`${c.type}: ${r.why}`);
    snaps.push(structuredClone(store.patch) as PatchData);
  }
  const end = structuredClone(store.patch) as PatchData;
  const steps = store.history.depth;
  // undo one by one: each state equals the snapshot after the previous command
  let eachEqual = true;
  for (let k = cmds.length - 2; k >= -1; k--) {
    store.history.undo();
    const want = k < 0 ? before : snaps[k]!;
    if (!deepEqual(store.patch, want)) eachEqual = false;
  }
  const undoEqualsStart = deepEqual(store.patch, before);
  let n = 0;
  while (store.history.canRedo) (store.history.redo(), n++);
  return {
    commands: cmds.length,
    failures,
    steps,
    undoEachStateEqual: eachEqual,
    undoEqualsStart,
    redoCount: n,
    redoEqualsEnd: deepEqual(store.patch, end),
    canUndoAfterRedo: store.history.canUndo,
  };
}

/** sound: render the start patch; render a patch where the 30 commands were applied then undone (engine built first, then commands, then audio); same with redo against the end state */
export async function undoSound() {
  const start = FACTORY[3]!.make();
  const cmds = thirtyCommands(start);
  const renderWith = async (f: (s: PatchStore) => void, base = start) => {
    const r = await renderPatch(base, 6, [{ module: outOf(base), jack: "phones" }], { before: (_e, s) => f(s) });
    return r.channels[0]!;
  };
  const a = await renderWith(() => {});
  const undone = await renderWith((s) => {
    for (const c of cmds) s.dispatch(c);
    while (s.history.canUndo) s.history.undo();
  });
  // the end state, rendered from a fresh engine that got the commands directly
  const ref = new PatchStore(start);
  for (const c of cmds) ref.dispatch(c);
  const endPatch = structuredClone(ref.patch) as PatchData;
  const b = await renderWith(() => {}, endPatch);
  const redone = await renderWith((s) => {
    for (const c of cmds) s.dispatch(c);
    while (s.history.canUndo) s.history.undo();
    while (s.history.canRedo) s.history.redo();
  });
  // what the same engine does if it plays the end state live from the commands (no undo): the reference for the redo render
  const direct = await renderWith((s) => {
    for (const c of cmds) s.dispatch(c);
  });
  return {
    startRmsDb: +dB(rms(a)).toFixed(1),
    undoneVsStart: cancel(a, undone),
    endRmsDb: +dB(rms(b)).toFixed(1),
    redoneVsEndFresh: cancel(b, redone),
    redoneVsDirect: cancel(direct, redone),
    startVsEnd: cancel(a, b),
  };
}

/** one undo step per command type, and the merge rule */
export function undoEach() {
  const out: Record<string, unknown> = {};
  const mk = () => {
    const s = new PatchStore(FACTORY[0]!.make());
    s.history.meta = { capture: () => 0, restore: () => {} }; // as the file layer does: a load step brings its own name back
    return s;
  };
  const check = (name: string, f: (s: PatchStore) => void) => {
    const s = mk();
    const before = structuredClone(s.patch) as PatchData;
    f(s);
    const after = structuredClone(s.patch) as PatchData;
    const changed = !deepEqual(before, after);
    const steps = s.history.depth;
    s.history.undo();
    const u = deepEqual(s.patch, before);
    s.history.redo();
    out[name] = { changed, steps, undoOk: u, redoOk: deepEqual(s.patch, after) };
  };
  const p = FACTORY[0]!.make();
  const vcf = p.modules.find((m) => m.type === "vcf")!.id;
  check("clearCables", (s) => s.dispatch({ type: "clearCables" }));
  check("loadPatch", (s) => s.dispatch({ type: "loadPatch", patch: initTemplate() }));
  check("noop setValue (same value)", (s) => s.dispatch({ type: "setValue", module: vcf, param: "cutoff", value: s.value(vcf, "cutoff") }));
  check("noop clamp (already at max)", (s) => {
    s.dispatch({ type: "setValue", module: vcf, param: "cutoff", value: 12000 });
    s.history.hold(true);
    s.history.hold(false);
    const n = s.history.depth;
    s.dispatch({ type: "setValue", module: vcf, param: "cutoff", value: 99999 });
    out.clampAddedSteps = s.history.depth - n;
  });
  // merge: 200 changes of one knob while a gesture holds are one step; two gestures are two
  const s = mk();
  s.history.hold(true);
  for (let i = 0; i < 200; i++) s.dispatch({ type: "setValue", module: vcf, param: "cutoff", value: 100 + i * 20 });
  s.history.hold(false);
  const oneDrag = s.history.depth;
  s.history.hold(true);
  for (let i = 0; i < 200; i++) s.dispatch({ type: "setValue", module: vcf, param: "cutoff", value: 4000 - i * 10 });
  s.history.hold(false);
  const twoDrags = s.history.depth;
  s.history.undo();
  const backToFirst = s.value(vcf, "cutoff");
  out.merge = { oneDragSteps: oneDrag, twoDragsSteps: twoDrags, afterUndoValue: backToFirst, expected: 100 + 199 * 20 };
  out.setName = (() => {
    const t = mk();
    t.dispatch({ type: "setName", name: "Other" });
    return { steps: t.history.depth };
  })();
  return out;
}

/** the files that must be refused, each with the reason shown to the user */
export function refusals() {
  const good = FACTORY[0]!.make();
  const mut = (f: (p: Record<string, any>) => void) => {
    const p = structuredClone(good) as unknown as Record<string, any>;
    f(p);
    return JSON.stringify(p);
  };
  const cases: [string, string][] = [
    ["not json", "{ this is not json"],
    ["a list", "[1,2,3]"],
    ["other format", mut((p) => (p.format = "midi"))],
    ["newer version", mut((p) => (p.version = 2))],
    ["version 0", mut((p) => (p.version = 0))],
    ["no version", mut((p) => delete p.version)],
    ["unknown module type", mut((p) => (p.modules[0].type = "reverb"))],
    ["unknown knob", mut((p) => (p.modules[2].values.nope = 1))],
    ["knob out of range", mut((p) => (p.modules[2].values.frequency = 99999))],
    ["cable to nowhere", mut((p) => (p.cables[0].to.module = "m99"))],
    [
      "loop without echo",
      mut((p) => p.cables.push({ id: "cx", from: { module: "m8", jack: "out" }, to: { module: "m6", jack: "in" }, color: "#000" })),
    ],
    ["duplicate module id", mut((p) => (p.modules[1].id = p.modules[0].id))],
    ["midi map to nothing", mut((p) => (p.midiMap = [{ module: "m99", param: "x", cc: 1, channel: 0 }]))],
    ["tempo", mut((p) => (p.settings.tempo = 9000))],
  ];
  const acceptedEmptyOk = parsePatchText(JSON.stringify(good)).ok;
  return {
    control: acceptedEmptyOk,
    cases: cases
      .map(([name, text]) => ({ name, result: parsePatchText(text) }))
      .map((r) => ({ name: r.name, refused: !r.result.ok, why: r.result.ok ? null : r.result.why })),
  };
}

Object.assign(window, {
  p5: { render, auditOne, audit, beforeReload, afterReload, noisePatch, undoData, undoSound, undoEach, refusals, cancel, deepEqual },
});
