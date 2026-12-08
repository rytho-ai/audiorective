import { loadAudioBuffer } from "@audiorective/core";
import { bassKit, drumKit, fxKit, keysKit, type KitPad, type KitStyle } from "./synth";
import type { PadSeed } from "./types";
import drums from "../../../web/public/stems/drums.mp3?url";
import bass from "../../../web/public/stems/bass.mp3?url";
import synth1 from "../../../web/public/stems/synth1.mp3?url";
import synth2 from "../../../web/public/stems/synth2.mp3?url";
import vox from "../../../web/public/stems/vox.mp3?url";

const FX_URLS = Object.entries(import.meta.glob("../../../web/public/fx/*.mp3", { query: "?url", import: "default", eager: true })).sort(([a], [b]) =>
  a.localeCompare(b),
);
const STEM_URLS: Record<string, string> = { drums, bass, synth1, synth2, vox };
for (const [path, url] of FX_URLS) STEM_URLS[path.split("/").pop()!.replace(".mp3", "")] = url as string;

// The stems are 105.384 s = twelve four-bar phrases at about 109.3 BPM; a slice is one beat, a loop is one phrase.
export const PHRASE = 105.384 / 12;
export const SLICE = PHRASE / 16;
const VOX_AT = 8 * PHRASE; // the vocal enters 70 s in
const KITS: KitStyle[] = [
  { pitch: 1, decay: 1, drive: 0.5, crush: 0, seed: 1 }, // 808-ish
  { pitch: 1.12, decay: 0.7, drive: 1.6, crush: 0, seed: 2 }, // punchy
  { pitch: 0.92, decay: 1, drive: 0.3, crush: 7, seed: 3 }, // dusty
];

const fromKit = (bank: number, pads: KitPad[], over: Partial<PadSeed> = {}): PadSeed[] =>
  pads.map((p, i) => ({ name: p.name, buffer: p.buffer, mode: "oneshot", latch: false, group: i === 4 || i === 5 ? `hat:${bank}` : null, ...over }));

/** All ten banks of sixteen pads. Pads that need a decoded stem hold `src` and a null buffer until `resolveSeed` fills them. */
export function buildBanks(sr: number): PadSeed[][] {
  const fx = fxKit(sr);
  const stemPads = (stem: string, label: string, mode: PadSeed["mode"] = "oneshot", from = 0, count = 16): PadSeed[] =>
    Array.from({ length: count }, (_, i) => ({
      name: `${label}${i + 1}`,
      buffer: null,
      src: { stem, at: from + i * SLICE, len: SLICE },
      mode,
      latch: false,
      group: null,
    }));
  const loop = (stem: string, name: string, at = 0): PadSeed => ({
    name,
    buffer: null,
    src: { stem, at, len: PHRASE },
    mode: "loop",
    latch: true,
    group: null,
  });
  const one = (stem: string, name: string): PadSeed => ({
    name,
    buffer: null,
    src: { stem, at: 0, len: undefined },
    mode: "oneshot",
    latch: false,
    group: null,
  });
  const synthFx = (k: number[]) => k.map((i) => ({ name: fx[i]!.name, buffer: fx[i]!.buffer, mode: "oneshot" as const, latch: false, group: null }));

  return [
    fromKit(0, drumKit(sr, KITS[0]!)),
    fromKit(1, drumKit(sr, KITS[1]!)),
    fromKit(2, drumKit(sr, KITS[2]!)),
    fromKit(3, bassKit(sr, 36), { mode: "gate" }),
    fromKit(4, keysKit(sr, 48), { mode: "gate" }),
    [
      loop("drums", "DRUMS"),
      loop("bass", "BASS"),
      loop("synth1", "SYN-1"),
      loop("synth2", "SYN-2"),
      loop("vox", "VOX", VOX_AT),
      ...Array.from({ length: 8 }, (_, i) => one(`vfx${i + 1}`, `VFX${i + 1}`)),
      ...synthFx([0, 3, 7]),
    ],
    stemPads("drums", "DR"),
    stemPads("bass", "BS", "gate"),
    stemPads("synth1", "SY"),
    [...synthFx([0, 1, 2, 3, 4, 5, 6, 7]), ...stemPads("vox", "VX", "oneshot", VOX_AT, 8)],
  ];
}

export type Stems = Record<string, AudioBuffer>;

/** Decode the repo's stems and effect files (apps/web/public); resolves each as it arrives through `onLoad`. */
export async function loadStems(ctx: BaseAudioContext, names: string[], onLoad: (name: string, buffer: AudioBuffer) => void): Promise<void> {
  await Promise.all(names.map(async (n) => onLoad(n, await loadAudioBuffer(ctx, STEM_URLS[n]!))));
}

export function stemNames(banks: PadSeed[][]): string[] {
  return [...new Set(banks.flat().flatMap((p) => (p.src ? [p.src.stem] : [])))];
}

/** A slice (or the whole stem) as its own buffer, with 2 ms fades so it never starts or ends on a step. */
export function sliceStem(stem: AudioBuffer, at = 0, len?: number): AudioBuffer {
  const sr = stem.sampleRate;
  const from = Math.min(stem.length - 1, Math.round(at * sr));
  const n = len === undefined ? stem.length - from : Math.min(stem.length - from, Math.round(len * sr));
  if (len === undefined) return stem; // a full loop is the decoded stem itself
  const out = new AudioBuffer({ length: n, numberOfChannels: stem.numberOfChannels, sampleRate: sr });
  const f = Math.round(sr * 0.002);
  for (let c = 0; c < stem.numberOfChannels; c++) {
    const d = stem.getChannelData(c).slice(from, from + n);
    for (let i = 0; i < f && i < n; i++) {
      d[i]! *= i / f;
      d[n - 1 - i]! *= i / f;
    }
    out.copyToChannel(d, c);
  }
  return out;
}
