import { encodeWavBytes, pcmFromAudioBuffer, renderOffline } from "@audiorective/core";
import type { Buses, BusNo, Where } from "./buses";
import { buildSlab, type Slab } from "./engine";
import { BAR, MAX_BARS, PATTERNS, type PatternPlayer } from "./patterns";
import { Performer } from "./performer";
import { BANKS, type BankLetter, type Pad, type PadMode } from "./types";

/** What a pad keeps in a project. The sound itself is in `ProjectDoc.audio` for a pad that holds a user's take (`custom`), else it is the factory one. */
export interface PadDoc {
  id: string;
  name: string;
  mode: PadMode;
  latch: boolean;
  reverse: boolean;
  muteGroup: number;
  gain: number;
  pitch: number;
  start: number;
  end: number;
  custom: boolean;
}
export interface BusDoc {
  routing: "serial" | "parallel";
  dryJoin: "pre" | "post";
  muted: [boolean, boolean];
  fxIdx: [number, number];
  on: [boolean, boolean, boolean, boolean];
  keyPad: string | null;
  duckOn: boolean;
  depth: number;
  release: number;
  threshold: number;
  selected: number;
  /** knob positions 0..1: [bus 1, bus 2][fx 0..5][3], then bus 3 and bus 4 */
  knobs: number[][][];
  routes: [string, number][];
}
export interface PatternDoc {
  bars: number;
  /** pad id -> [step, velocity] pairs of the steps that are on */
  rows: Record<string, [number, number][]>;
}
export interface ProjectDoc {
  format: "slab-project";
  version: 1;
  savedAt: string;
  sampleRate: number;
  tempo: number;
  swing: number;
  volume: number;
  bank: BankLetter;
  sel: number;
  editPat: number;
  chain: number[];
  resampleBars: number;
  pads: PadDoc[];
  buses: BusDoc;
  patterns: PatternDoc[];
  /** the audio blobs after the JSON: 32-bit float WAV bytes per custom pad */
  audio: { pad: string; offset: number; length: number }[];
}

export type Snapshot = { doc: ProjectDoc; audio: Map<string, AudioBuffer> };
type Live = { gb: Slab; perf: Performer; player: PatternPlayer; resampleBars: () => number };

/** The whole device state as data: pads, buses, patterns, chain, tempo. Audio is returned apart, for the pads that hold a user's take. */
export function snapshot(p: Live, savedAt = new Date().toISOString()): Snapshot {
  const { gb, perf, player } = p;
  const audio = new Map<string, AudioBuffer>();
  const b = gb.buses;
  const pads: PadDoc[] = perf.pads.map((q) => {
    if (q.custom && q.buffer) audio.set(q.id, q.buffer);
    return {
      id: q.id,
      name: q.name,
      mode: q.mode,
      latch: q.latch,
      reverse: q.reverse,
      muteGroup: q.muteGroup,
      gain: q.gain,
      pitch: q.pitch,
      start: q.start,
      end: q.end,
      custom: q.custom && !!q.buffer,
    };
  });
  const patterns: PatternDoc[] = player.patterns.map((pt) => ({
    bars: pt.bars,
    rows: Object.fromEntries(
      [...pt.rows]
        .map(([id, r]) => [id, [...r].flatMap((v, s): [number, number][] => (v > 0 ? [[s, v]] : []))] as const)
        .filter(([, steps]) => steps.length),
    ),
  }));
  const doc: ProjectDoc = {
    format: "slab-project",
    version: 1,
    savedAt,
    sampleRate: gb.core.context.sampleRate,
    tempo: player.tempo.value,
    swing: player.swing.value,
    volume: gb.master.params.volume.value,
    bank: perf.bank.value,
    sel: perf.sel.value,
    editPat: player.editPat.value,
    chain: [...player.chain.value],
    resampleBars: p.resampleBars(),
    pads,
    buses: {
      routing: b.routing.value,
      dryJoin: b.dryJoin.value,
      muted: [b.muted[0].value, b.muted[1].value],
      fxIdx: [b.fxIdx[0].value, b.fxIdx[1].value],
      on: [b.on[0].value, b.on[1].value, b.on[2].value, b.on[3].value],
      keyPad: b.keyPad.value,
      duckOn: b.duckOn.value,
      depth: b.depth.value,
      release: b.release.value,
      threshold: b.threshold.value,
      selected: b.selected.value,
      knobs: b.knobs.map((bus) => bus.map((fx) => [...fx])),
      routes: b.routes(),
    },
    patterns,
    audio: [],
  };
  return { doc, audio };
}

// ---- the file: "GBX1", u32 json length, the JSON, then each custom pad's audio as a 32-bit float WAV (`encodeWavBytes`) ----
const MAGIC = [0x47, 0x42, 0x58, 0x31];

export function encodeProject(s: Snapshot): Uint8Array {
  const wavs = [...s.audio].map(([pad, buf]) => ({ pad, bytes: encodeWavBytes(pcmFromAudioBuffer(buf), { bitDepth: 32 }) }));
  let at = 0;
  const doc: ProjectDoc = {
    ...s.doc,
    audio: wavs.map((w) => ({ pad: w.pad, offset: (at += w.bytes.length) - w.bytes.length, length: w.bytes.length })),
  };
  const json = new TextEncoder().encode(JSON.stringify(doc));
  const out = new Uint8Array(8 + json.length + at);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, json.length, true);
  out.set(json, 8);
  wavs.forEach((w, i) => out.set(w.bytes, 8 + json.length + doc.audio[i]!.offset));
  return out;
}

export function readDoc(bytes: Uint8Array): { doc: ProjectDoc; base: number } {
  if (bytes.length < 8 || MAGIC.some((m, i) => bytes[i] !== m)) throw new Error("not a SLAB project file");
  const n = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
  const doc = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + n))) as ProjectDoc;
  if (((doc.format as string) !== "slab-project" && (doc.format as string) !== "groovebox-project") || doc.version !== 1)
    throw new Error("unsupported project version");
  return { doc, base: 8 + n };
}

/** The saved project's document and its audio decoded on `ctx` (a sample rate other than the context's is resampled by the browser). */
export async function decodeProject(bytes: Uint8Array, ctx: BaseAudioContext): Promise<Snapshot> {
  const { doc, base } = readDoc(bytes);
  const audio = new Map<string, AudioBuffer>();
  for (const a of doc.audio) {
    const wav = bytes.slice(base + a.offset, base + a.offset + a.length);
    audio.set(a.pad, await ctx.decodeAudioData(wav.buffer));
  }
  return { doc, audio };
}

// ---- putting a document back (the live device and the offline render share these) ----
export function restorePads(perf: Performer, doc: ProjectDoc, bufferOf: (d: PadDoc) => AudioBuffer | null | undefined) {
  doc.pads.forEach((d, i) => {
    const p = perf.pads[i]!;
    if (p.id !== d.id) throw new Error(`project pad ${d.id} is not pad ${p.id}`);
    perf.restore(
      p,
      {
        name: d.name,
        mode: d.mode,
        latch: d.latch,
        reverse: d.reverse,
        muteGroup: d.muteGroup,
        gain: d.gain,
        pitch: d.pitch,
        start: d.start,
        end: d.end,
        custom: d.custom,
      },
      bufferOf(d),
    );
  });
}

export function restoreBuses(b: Buses, d: BusDoc) {
  d.knobs.forEach((bus, bi) => bus.forEach((fx, f) => fx.forEach((v, i) => b.setKnobAt((bi + 1) as BusNo, f, i as 0 | 1 | 2, v))));
  const keep = new Set(d.routes.map(([id]) => id));
  for (const [id] of b.routes()) if (!keep.has(id)) b.setWhere(id, 0);
  for (const [id, w] of d.routes) b.setWhere(id, w as Where);
  b.setKeyPad(d.keyPad);
  b.routing.value = d.routing;
  b.dryJoin.value = d.dryJoin;
  b.muted[0].value = d.muted[0];
  b.muted[1].value = d.muted[1];
  b.fxIdx[0].value = d.fxIdx[0];
  b.fxIdx[1].value = d.fxIdx[1];
  d.on.forEach((v, i) => (b.on[i]!.value = v));
  b.duckOn.value = d.duckOn;
  b.depth.value = d.depth;
  b.release.value = d.release;
  b.threshold.value = d.threshold;
  b.selected.value = d.selected as BusNo;
}

export function restorePatterns(player: PatternPlayer, d: ProjectDoc) {
  for (let i = 0; i < PATTERNS; i++) {
    const pd = d.patterns[i];
    const rows = new Map<string, Float32Array>();
    for (const [id, steps] of Object.entries(pd?.rows ?? {})) {
      const r = new Float32Array(BAR * MAX_BARS);
      for (const [s, v] of steps) r[s] = v;
      rows.set(id, r);
    }
    player.patterns[i] = { bars: pd?.bars ?? 1, rows };
  }
  player.chain.value = [...d.chain];
  player.editPat.value = d.editPat;
  player.setSwing(d.swing);
  player.setTempo(d.tempo);
  player.request(d.editPat, false);
}

/** Replace the live device's state with a project's. Stops the transport and every voice first, as opening a project on hardware does. */
export function applyProject(p: Live, s: Snapshot) {
  const { gb, perf, player } = p;
  if (player.playing) player.stop();
  perf.stopAll();
  restorePads(perf, s.doc, (d) => (d.custom ? (s.audio.get(d.id) ?? null) : undefined));
  restoreBuses(gb.buses, s.doc.buses);
  restorePatterns(player, s.doc);
  gb.master.params.volume.value = s.doc.volume;
  perf.setBank(s.doc.bank);
  perf.sel.value = s.doc.sel;
}

// ---- browser storage and files ----
const DB = "slab-sampler";
const KEY = "last";
const idb = <T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("kv");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("kv", mode);
      const req = run(tx.objectStore("kv"));
      tx.oncomplete = () => (open.result.close(), resolve(req.result));
      tx.onerror = () => reject(tx.error);
    };
  });
export const storeProject = (bytes: Uint8Array) => idb("readwrite", (s) => s.put(bytes, KEY)).then(() => undefined);
export const fetchProject = () => idb<Uint8Array | undefined>("readonly", (s) => s.get(KEY));
export const storeNote = (key: string, v: unknown) => idb("readwrite", (s) => s.put(v, key)).then(() => undefined);
export const fetchNote = <T>(key: string) => idb<T | undefined>("readonly", (s) => s.get(key));

export function downloadProject(bytes: Uint8Array, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/octet-stream" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
/** Open the browser's file chooser (call from a key or click handler) and read the chosen file. */
export function pickProjectFile(): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    const i = document.createElement("input");
    i.type = "file";
    i.accept = ".slab,.gbx,application/octet-stream";
    i.onchange = async () => resolve(i.files?.[0] ? new Uint8Array(await i.files[0].arrayBuffer()) : null);
    i.oncancel = () => resolve(null);
    i.click();
  });
}

// ---- hits of a document, and an offline render of it ----
export interface DocHit {
  pad: string;
  vel: number;
  when: number;
  stepSec: number;
}
/** Every hit of the document's chain (or its edited pattern, looped) over `seconds` from the first step, swing and tempo as the live clock applies them. */
export function expandHits(doc: ProjectDoc, seconds: number): DocHit[] {
  const beat = 60 / doc.tempo;
  const delay = (0.25 * 2 * (doc.swing - 50)) / 100;
  const seq = doc.chain.length ? doc.chain : [doc.editPat];
  const hits: DocHit[] = [];
  let g = 0;
  for (let i = 0; g * 0.25 * beat < seconds; i++) {
    const pt = doc.patterns[seq[i % seq.length]!]!;
    for (let s = 0; s < pt.bars * BAR; s++, g++) {
      const when = (g * 0.25 + (g % 2 ? delay : 0)) * beat;
      if (when >= seconds) continue;
      for (const [pad, steps] of Object.entries(pt.rows))
        for (const [at, vel] of steps) if (at === s) hits.push({ pad, vel, when, stepSec: 0.25 * beat });
    }
  }
  return hits;
}

/**
 * The document through a second copy of the whole graph in an OfflineAudioContext: pads (sounds from the live pads, settings from the document),
 * buses, tempo and the pattern hits. `only` plays one pad's hit at 0 instead of the patterns. Deterministic: the same state renders the same samples.
 */
export async function renderProject(
  live: Performer,
  doc: ProjectDoc,
  seconds: number,
  only?: { pad: string; velocity: number },
): Promise<Float32Array[]> {
  const sr = doc.sampleRate;
  const buf = await renderOffline({ seconds, channels: 2, sampleRate: sr }, async (ctx) => {
    const g = buildSlab(ctx);
    // every worklet-backed effect must be ready before rendering starts (docs/effects.md, Offline render)
    await Promise.all([g.limiter.ready, g.buses.ducker.ready, g.buses.glue.ready]);
    const perf = new Performer({ ...g, core: { context: ctx } } as unknown as Slab);
    restorePads(perf, doc, (d) => live.pads[BANKS.indexOf(d.id[0] as BankLetter) * 16 + Number(d.id.split("-")[1]) - 1]!.buffer);
    restoreBuses(g.buses, doc.buses);
    g.buses.tempo.value = doc.tempo;
    g.master.params.volume.value = doc.volume;
    const hits = only ? [{ pad: only.pad, vel: only.velocity, when: 0.02, stepSec: 0.25 }] : expandHits(doc, seconds);
    for (const h of hits) {
      const pad = perf.padById(h.pad);
      if (pad) perf.playSeq(pad, h.vel, h.when, h.stepSec);
    }
  });
  return [buf.getChannelData(0).slice(), buf.getChannelData(1).slice()];
}

export type { Pad };
