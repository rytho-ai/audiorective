import type { SamplerZoneInput } from "@audiorective/daw/project";

export type Clef = "treble" | "bass" | "alto";
/** One staff of an instrument: a five-line staff with a clef, or a tablature staff with a tuning. */
export type StaffSpec = Readonly<{ clef: Clef; octave?: "8vb"; tab?: undefined } | { clef?: undefined; tab: readonly number[] }>;

/** One instrument the score offers: its staves, how it is written and the FluidR3 samples it plays. */
export type Instrument = Readonly<{
  id: InstrumentId;
  name: string;
  short: string;
  staves: readonly StaffSpec[];
  /** Two five-line staves split at middle C (piano). Otherwise every staff shows every note. */
  split?: boolean;
  /** Written pitch = sounding pitch + transpose (B♭ clarinet +2, guitar +12). */
  transpose: number;
  /** Written as the second voice on the previous part's staff (SATB alto and bass). */
  sharesStaff?: boolean;
  /** Sample set rendered by scripts/render-samples.py. */
  sample: string;
  release: number;
}>;

export type InstrumentId =
  | "flute"
  | "clarinet"
  | "trumpet"
  | "violin"
  | "viola"
  | "cello"
  | "piano"
  | "soprano"
  | "alto"
  | "tenor"
  | "bass"
  | "guitar"
  | "electric"
  | "drive"
  | "bassguitar";

const GUITAR = [64, 59, 55, 50, 45, 40]; // strings 1-6, high E to low E (sounding)
const BASS = [43, 38, 33, 28];

export const INSTRUMENTS: Record<InstrumentId, Instrument> = {
  flute: { id: "flute", name: "長笛", short: "Fl.", staves: [{ clef: "treble" }], transpose: 0, sample: "flute", release: 0.18 },
  clarinet: { id: "clarinet", name: "單簧管 B♭", short: "Cl.", staves: [{ clef: "treble" }], transpose: 2, sample: "clarinet", release: 0.18 },
  trumpet: { id: "trumpet", name: "小號 B♭", short: "Tpt.", staves: [{ clef: "treble" }], transpose: 2, sample: "trumpet", release: 0.15 },
  violin: { id: "violin", name: "小提琴", short: "Vn.", staves: [{ clef: "treble" }], transpose: 0, sample: "violin", release: 0.22 },
  viola: { id: "viola", name: "中提琴", short: "Va.", staves: [{ clef: "alto" }], transpose: 0, sample: "viola", release: 0.22 },
  cello: { id: "cello", name: "大提琴", short: "Vc.", staves: [{ clef: "bass" }], transpose: 0, sample: "cello", release: 0.25 },
  piano: {
    id: "piano",
    name: "鋼琴",
    short: "Pno.",
    staves: [{ clef: "treble" }, { clef: "bass" }],
    split: true,
    transpose: 0,
    sample: "piano",
    release: 0.35,
  },
  soprano: { id: "soprano", name: "女高音", short: "S", staves: [{ clef: "treble" }], transpose: 0, sample: "choir", release: 0.3 },
  alto: { id: "alto", name: "女低音", short: "A", staves: [{ clef: "treble" }], transpose: 0, sharesStaff: true, sample: "choir", release: 0.3 },
  tenor: { id: "tenor", name: "男高音", short: "T", staves: [{ clef: "bass" }], transpose: 0, sample: "choir", release: 0.3 },
  bass: { id: "bass", name: "男低音", short: "B", staves: [{ clef: "bass" }], transpose: 0, sharesStaff: true, sample: "choir", release: 0.3 },
  guitar: {
    id: "guitar",
    name: "古典吉他",
    short: "Gtr.",
    staves: [{ clef: "treble", octave: "8vb" }, { tab: GUITAR }],
    transpose: 12,
    sample: "nylon",
    release: 0.3,
  },
  electric: {
    id: "electric",
    name: "電吉他",
    short: "E.Gtr.",
    staves: [{ clef: "treble", octave: "8vb" }, { tab: GUITAR }],
    transpose: 12,
    sample: "clean",
    release: 0.25,
  },
  drive: {
    id: "drive",
    name: "破音吉他",
    short: "Dist.",
    staves: [{ clef: "treble", octave: "8vb" }, { tab: GUITAR }],
    transpose: 12,
    sample: "drive",
    release: 0.12,
  },
  bassguitar: {
    id: "bassguitar",
    name: "電貝斯",
    short: "Bass",
    staves: [{ clef: "bass", octave: "8vb" }, { tab: BASS }],
    transpose: 12,
    sample: "bass",
    release: 0.15,
  },
};

/** Notes at or above this pitch sit on a split instrument's upper staff. */
export const SPLIT_PITCH = 60;

export const isTab = (s: StaffSpec): s is { tab: readonly number[] } => !!s.tab;

let manifest: Promise<Record<string, number[]>> | undefined;
const zoneCache = new Map<string, Promise<SamplerZoneInput[]>>();

/** Decode a sample set into sampler zones, each covering the keys nearest its root. */
export function loadZones(context: BaseAudioContext, id: InstrumentId): Promise<SamplerZoneInput[]> {
  const { sample, release, name } = INSTRUMENTS[id];
  const key = `${sample}:${release}`;
  let zones = zoneCache.get(key);
  if (!zones) {
    zones = (async () => {
      manifest ??= fetch("./samples/manifest.json").then((r) => r.json());
      const roots = (await manifest)[sample];
      const buffers = await Promise.all(
        roots.map(async (root) => {
          const bytes = await (await fetch(`./samples/${sample}/${root}.mp3`)).arrayBuffer();
          return context.decodeAudioData(bytes);
        }),
      );
      return roots.map((root, i) => {
        const buffer = buffers[i];
        const lowNote = i === 0 ? 0 : Math.floor((roots[i - 1] + root) / 2) + 1;
        const highNote = i === roots.length - 1 ? 127 : Math.floor((root + roots[i + 1]) / 2);
        return {
          id: `${sample}-${root}`,
          name: `${name} ${root}`,
          audio: { sampleRate: buffer.sampleRate, channels: [buffer.getChannelData(0)] },
          rootNote: root,
          lowNote,
          highNote,
          release,
          volume: 1,
        };
      });
    })();
    zoneCache.set(key, zones);
  }
  return zones;
}

/** Key signature that a transposing instrument shows when the piece is in `fifths` (C = 0). */
export function writtenKey(fifths: number, transpose: number): number {
  let k = fifths + ((((transpose * 7) % 12) + 12) % 12);
  if (k > 6) k -= 12;
  if (k < -6) k += 12;
  return k;
}

/**
 * Choose strings and frets for notes sounding together: highest pitch on the highest string that can play it,
 * each note on its own string, preferring low frets. Returns string numbers (1 = highest) and frets, or
 * undefined for a pitch no free string reaches.
 */
export function finger(
  pitches: readonly number[],
  tuning: readonly number[],
  fixed: ReadonlyMap<number, { string: number; fret: number }> = new Map(),
) {
  const used = new Set<number>([...fixed.values()].map((f) => f.string));
  return pitches.map((pitch, i) => {
    const f = fixed.get(i);
    if (f && tuning[f.string - 1] + f.fret === pitch) return f;
    let best: { string: number; fret: number } | undefined;
    tuning.forEach((open, s) => {
      const fret = pitch - open;
      if (fret < 0 || fret > 20 || used.has(s + 1)) return;
      if (!best || fret < best.fret) best = { string: s + 1, fret };
    });
    if (best) used.add(best.string);
    return best;
  });
}
