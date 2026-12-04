/**
 * Recipes: starting points for new projects, built in code like the demo song (real clips, real notes, the studio's own
 * sounds saved as samplers in the project). A recipe is a small spec; `buildRecipe` makes the Project, `recipeCover` draws the
 * same arrangement without synthesizing a single sound (so the start screen opens fast).
 */
import { Project } from "@audiorective/daw/project";
import { PALETTE, setTrackColor } from "../colors";
import { INSTRUMENT_PRESETS, type PresetZone } from "../demo/sounds";
import { t, type MsgId } from "../i18n";
import type { CoverSummary } from "../io/storage";

export type RecipeId = "basic" | "lofi" | "house" | "trap" | "dnb" | "ambient" | "pop";

type Voice = "drums" | "hat" | "perc" | "bass" | "bass808" | "sub" | "keys" | "pad" | "lead" | "bell" | "pluck";
type Notes = Array<[step16: number, midi: number, length16: number]>;

interface TrackSpec {
  name: string;
  color: string;
  voice: Voice;
  /** [first bar (0-based), bars] */
  clips: Array<[number, number]>;
  /** `steps`: one char per sixteenth (16 per bar), repeated; `notes`: [step, midi, length] in sixteenths over `bars` bars, repeated. */
  pat: { steps: string } | { bars: number; notes: Notes };
}

export interface RecipeSpec {
  id: RecipeId;
  /** Shown name; `nameKey` when it is translated. */
  name: string;
  nameKey?: MsgId;
  bpm: number;
  bars: number;
  tracks: TrackSpec[];
}

const C = PALETTE;
const chords = (cs: number[][], hits: Array<[number, number]>): Notes =>
  cs.flatMap((c, b) => hits.flatMap(([s, l]) => c.map((p): [number, number, number] => [b * 16 + s, p, l])));
const roots = (rs: number[], hits: Array<[number, number]>): Notes =>
  rs.flatMap((r, b) => hits.map(([s, l]): [number, number, number] => [b * 16 + s, r, l]));
const arp = (cs: number[][]): Notes =>
  cs.flatMap((c, b) => [0, 1, 2, 1, 0, 1, 2, 1].map((k, i): [number, number, number] => [b * 16 + i * 2, c[k]! + 12, 2]));

export const RECIPES: RecipeSpec[] = [
  {
    id: "basic",
    name: "Basic 4 tracks",
    nameKey: "start.recipe.basic",
    bpm: 120,
    bars: 0,
    tracks: [
      { name: "MIDI 1", color: C.blue, voice: "keys", clips: [], pat: { steps: "" } },
      { name: "MIDI 2", color: C.green, voice: "keys", clips: [], pat: { steps: "" } },
      { name: "Audio 1", color: C.amber, voice: "keys", clips: [], pat: { steps: "" } },
      { name: "Audio 2", color: C.pink, voice: "keys", clips: [], pat: { steps: "" } },
    ],
  },
  {
    id: "lofi",
    name: "Lo-fi hip-hop 85",
    bpm: 85,
    bars: 8,
    tracks: [
      { name: "Drums", color: C.blue, voice: "drums", clips: [[2, 6]], pat: { steps: "k...s..k..k.s..." } },
      { name: "Hats", color: C.blue, voice: "hat", clips: [[2, 6]], pat: { steps: "x.xxx.x.x.xxx.x." } },
      {
        name: "Keys",
        color: C.orange,
        voice: "keys",
        clips: [[0, 8]],
        pat: {
          bars: 4,
          notes: chords(
            [
              [50, 57, 60, 65],
              [55, 59, 62, 65],
              [52, 55, 59, 64],
              [57, 60, 64, 67],
            ],
            [
              [0, 6],
              [10, 4],
            ],
          ),
        },
      },
      {
        name: "Bass",
        color: C.amber,
        voice: "bass",
        clips: [[2, 6]],
        pat: {
          bars: 4,
          notes: roots(
            [38, 31, 36, 33],
            [
              [0, 6],
              [10, 3],
            ],
          ),
        },
      },
      {
        name: "Lead",
        color: C.purple,
        voice: "lead",
        clips: [[4, 4]],
        pat: {
          bars: 4,
          notes: [
            [0, 69, 4],
            [6, 72, 2],
            [8, 74, 4],
            [16, 72, 4],
            [22, 69, 2],
            [24, 67, 6],
            [32, 65, 4],
            [38, 67, 2],
            [40, 69, 6],
            [48, 64, 4],
            [52, 67, 4],
            [56, 69, 6],
          ],
        },
      },
    ],
  },
  {
    id: "house",
    name: "House 124",
    bpm: 124,
    bars: 8,
    tracks: [
      { name: "Kick", color: C.blue, voice: "drums", clips: [[0, 8]], pat: { steps: "k...k...k...k..." } },
      { name: "Clap", color: C.blue, voice: "drums", clips: [[2, 6]], pat: { steps: "....c.......c..." } },
      { name: "Hats", color: C.blue, voice: "hat", clips: [[1, 7]], pat: { steps: "..o...o...o...o." } },
      {
        name: "Bass",
        color: C.amber,
        voice: "bass",
        clips: [[2, 6]],
        pat: {
          bars: 4,
          notes: roots(
            [33, 29, 31, 31],
            [
              [2, 2],
              [6, 2],
              [10, 2],
              [14, 2],
            ],
          ),
        },
      },
      {
        name: "Stabs",
        color: C.orange,
        voice: "keys",
        clips: [[4, 4]],
        pat: {
          bars: 4,
          notes: chords(
            [
              [57, 60, 64, 67],
              [53, 57, 60, 64],
              [55, 59, 62, 65],
              [55, 59, 62, 65],
            ],
            [
              [3, 2],
              [6, 2],
              [11, 2],
            ],
          ),
        },
      },
    ],
  },
  {
    id: "trap",
    name: "Trap 140",
    bpm: 140,
    bars: 8,
    tracks: [
      { name: "Drums", color: C.blue, voice: "drums", clips: [[0, 8]], pat: { steps: "k.......s.k....." + "k..k....s...k..k" } },
      { name: "Hats", color: C.blue, voice: "hat", clips: [[0, 8]], pat: { steps: "x.x.x.xxx.x.x.xx" + "x.x.x.x.x.xxxxxx" } },
      { name: "Perc", color: C.green, voice: "perc", clips: [[4, 4]], pat: { steps: "......x.......x." } },
      {
        name: "808",
        color: C.amber,
        voice: "bass808",
        clips: [[2, 6]],
        pat: {
          bars: 2,
          notes: [
            [0, 36, 8],
            [10, 36, 4],
            [16, 34, 6],
            [24, 34, 4],
            [26, 31, 6],
          ],
        },
      },
      {
        name: "Bell",
        color: C.purple,
        voice: "bell",
        clips: [[4, 4]],
        pat: {
          bars: 2,
          notes: [
            [0, 72, 2],
            [4, 75, 2],
            [8, 79, 4],
            [16, 77, 2],
            [20, 75, 2],
            [24, 72, 4],
          ],
        },
      },
      {
        name: "Pad",
        color: C.pink,
        voice: "pad",
        clips: [[0, 8]],
        pat: {
          bars: 4,
          notes: chords(
            [
              [60, 63, 67],
              [60, 63, 67],
              [58, 62, 65],
              [56, 60, 63],
            ],
            [[0, 16]],
          ),
        },
      },
    ],
  },
  {
    id: "dnb",
    name: "Drum & bass 174",
    bpm: 174,
    bars: 8,
    tracks: [
      { name: "Drums", color: C.blue, voice: "drums", clips: [[0, 8]], pat: { steps: "k...s.....k.s..." } },
      { name: "Hats", color: C.blue, voice: "hat", clips: [[1, 7]], pat: { steps: "x.x.x.x.x.x.x.x." } },
      {
        name: "Reese",
        color: C.amber,
        voice: "bass",
        clips: [[2, 6]],
        pat: {
          bars: 2,
          notes: [
            [0, 33, 6],
            [8, 33, 2],
            [12, 36, 4],
            [16, 29, 6],
            [24, 29, 2],
            [28, 31, 4],
          ],
        },
      },
      {
        name: "Pad",
        color: C.pink,
        voice: "pad",
        clips: [[0, 8]],
        pat: {
          bars: 4,
          notes: chords(
            [
              [57, 60, 64, 69],
              [53, 57, 60, 65],
              [48, 55, 60, 64],
              [55, 59, 62, 67],
            ],
            [[0, 16]],
          ),
        },
      },
      {
        name: "Stab",
        color: C.purple,
        voice: "pluck",
        clips: [[4, 4]],
        pat: {
          bars: 2,
          notes: [
            [0, 69, 1],
            [3, 72, 1],
            [6, 76, 2],
            [16, 65, 1],
            [19, 69, 1],
            [22, 72, 2],
          ],
        },
      },
    ],
  },
  {
    id: "ambient",
    name: "Ambient 70",
    bpm: 70,
    bars: 8,
    tracks: [
      {
        name: "Pad",
        color: C.pink,
        voice: "pad",
        clips: [[0, 8]],
        pat: {
          bars: 4,
          notes: chords(
            [
              [48, 55, 59, 62],
              [45, 52, 57, 60],
              [41, 48, 57, 64],
              [43, 50, 55, 62],
            ],
            [[0, 16]],
          ),
        },
      },
      {
        name: "Strings",
        color: C.pink,
        voice: "pad",
        clips: [[2, 6]],
        pat: {
          bars: 4,
          notes: chords(
            [
              [60, 67, 71, 74],
              [57, 64, 69, 72],
              [60, 65, 69, 76],
              [59, 62, 67, 74],
            ],
            [[0, 16]],
          ),
        },
      },
      {
        name: "Bells",
        color: C.purple,
        voice: "bell",
        clips: [[3, 5]],
        pat: {
          bars: 4,
          notes: [
            [8, 79, 4],
            [24, 83, 4],
            [40, 76, 4],
            [56, 81, 6],
          ],
        },
      },
      {
        name: "Sub",
        color: C.amber,
        voice: "sub",
        clips: [[0, 8]],
        pat: {
          bars: 4,
          notes: [
            [0, 36, 16],
            [16, 33, 16],
            [32, 29, 16],
            [48, 31, 16],
          ],
        },
      },
    ],
  },
  {
    id: "pop",
    name: "Pop 100",
    bpm: 100,
    bars: 8,
    tracks: [
      { name: "Drums", color: C.blue, voice: "drums", clips: [[0, 8]], pat: { steps: "k...s...k.k.s..." } },
      { name: "Hats", color: C.blue, voice: "hat", clips: [[2, 6]], pat: { steps: "x.x.x.x.x.x.x.x." } },
      {
        name: "Bass",
        color: C.amber,
        voice: "bass",
        clips: [[0, 8]],
        pat: {
          bars: 4,
          notes: roots(
            [36, 31, 33, 29],
            [
              [0, 3],
              [6, 2],
              [8, 3],
              [14, 2],
            ],
          ),
        },
      },
      {
        name: "Keys",
        color: C.orange,
        voice: "keys",
        clips: [[0, 8]],
        pat: {
          bars: 4,
          notes: chords(
            [
              [60, 64, 67],
              [59, 62, 67],
              [57, 60, 64],
              [57, 60, 65],
            ],
            [
              [0, 8],
              [8, 4],
              [12, 4],
            ],
          ),
        },
      },
      {
        name: "Guitar",
        color: C.green,
        voice: "pluck",
        clips: [[2, 6]],
        pat: {
          bars: 4,
          notes: arp([
            [60, 64, 67],
            [59, 62, 67],
            [57, 60, 64],
            [57, 60, 65],
          ]),
        },
      },
      {
        name: "Lead",
        color: C.purple,
        voice: "lead",
        clips: [[4, 4]],
        pat: {
          bars: 4,
          notes: [
            [0, 76, 4],
            [4, 74, 2],
            [6, 72, 2],
            [8, 74, 4],
            [16, 71, 4],
            [20, 74, 4],
            [24, 72, 8],
            [32, 69, 4],
            [36, 72, 4],
            [40, 74, 4],
            [44, 72, 2],
            [48, 69, 8],
          ],
        },
      },
    ],
  },
];

export const recipeById = (id: string): RecipeSpec | undefined => RECIPES.find((r) => r.id === id);

/** Seconds of a recipe's arrangement (the same figure the built project reports). */
export const recipeSeconds = (r: RecipeSpec) => (r.bars * 4 * 60) / r.bpm;

/** The cover of a recipe, from its spec (no sounds are made). Matches `coverOf(buildRecipe(...))`. */
export function recipeCover(r: RecipeSpec): CoverSummary {
  const bar = 240 / r.bpm;
  const tracks = r.tracks.map((tr) => ({ c: tr.color, clips: tr.clips.map(([s, l]): [number, number] => [r4(s * bar), r4(l * bar)]) }));
  return { len: r4(r.bars * bar), bar: r4(bar), tracks };
}
const r4 = (n: number) => Math.round(n * 1000) / 1000;

// ------------------------------------------------------------------ sounds

const preset = (id: string) => INSTRUMENT_PRESETS.find((p) => p.id === id)!;
const KIT_KEYS: Record<"drums" | "hat" | "perc", number[]> = { drums: [36, 38, 39, 41], hat: [42, 46], perc: [37, 56, 70] };
const PITCHED: Record<Exclude<Voice, "drums" | "hat" | "perc">, { preset: string; volume: number }> = {
  bass: { preset: "bass-saw", volume: 0.85 },
  bass808: { preset: "bass-sub", volume: 0.9 },
  sub: { preset: "bass-sub", volume: 0.75 },
  keys: { preset: "keys-ep", volume: 0.45 },
  pad: { preset: "pad", volume: 0.4 },
  lead: { preset: "lead", volume: 0.45 },
  bell: { preset: "bell", volume: 0.5 },
  pluck: { preset: "pluck", volume: 0.55 },
};
const KIT_VOLUME = { drums: 0.8, hat: 0.5, perc: 0.55 } as const;
/** Step characters: k kick, s snare, c clap, x closed hat / rim, o open hat. */
const STEP_PITCH: Record<"drums" | "hat" | "perc", Record<string, number>> = {
  drums: { k: 36, s: 38, c: 39 },
  hat: { x: 42, o: 46 },
  perc: { x: 37 },
};

const zone = (z: PresetZone, sr: number) => ({
  id: z.id,
  name: z.name,
  audio: { sampleRate: sr, channels: [z.pcm] },
  rootNote: z.rootNote,
  lowNote: z.lowNote,
  highNote: z.highNote,
  volume: z.volume,
  release: z.release,
  ...(z.chokeGroup ? { chokeGroup: z.chokeGroup } : {}),
});

function clipNotes(tr: TrackSpec, bars: number) {
  const out: Array<{ pitch: number; velocity: number; start: number; duration: number }> = [];
  for (let b = 0; b < bars; b++) {
    if ("steps" in tr.pat) {
      const pb = tr.pat.steps.length / 16;
      const map = STEP_PITCH[tr.voice as "drums" | "hat" | "perc"];
      for (let i = 0; i < 16; i++) {
        const ch = tr.pat.steps[(b % pb) * 16 + i]!;
        const pitch = map[ch];
        if (pitch === undefined) continue;
        const accent = i % 4 === 0 ? 0.95 : i % 2 === 0 ? 0.8 : 0.62;
        out.push({ pitch, velocity: tr.voice === "hat" ? accent * 0.85 : 0.9, start: b * 4 + i / 4, duration: ch === "o" ? 0.4 : 0.2 });
      }
    } else {
      const pb = b % tr.pat.bars;
      for (const [st, midi, len] of tr.pat.notes) {
        if (st >= pb * 16 && st < pb * 16 + 16) out.push({ pitch: midi, velocity: 0.8, start: b * 4 + (st - pb * 16) / 4, duration: len / 4 });
      }
    }
  }
  return out;
}

/** Builds a recipe as a real project: MIDI clips with notes, each track playing its own sampler saved in the project. */
export function buildRecipe(id: RecipeId, name: string, sampleRate: number): Project {
  const r = recipeById(id)!;
  const project = new Project({ title: name, bpm: r.bpm, signature: [4, 4] });
  if (id === "basic") {
    r.tracks.forEach((tr, i) => {
      // the same four tracks the old "basic" template made: MIDI 1, MIDI 2, Audio 1, Audio 2
      const n = (i % 2) + 1;
      const track = project.addTrack(i < 2 ? `MIDI ${n}` : t("files.track.audio", { n }), i < 2 ? "midi" : "audio");
      setTrackColor(project, track.id, tr.color);
    });
    return project;
  }
  for (const tr of r.tracks) {
    const track = project.addTrack(tr.name, "midi", {
      volume: tr.voice === "drums" || tr.voice === "hat" || tr.voice === "perc" ? KIT_VOLUME[tr.voice] : PITCHED[tr.voice].volume,
    });
    setTrackColor(project, track.id, tr.color);
    if (tr.voice === "drums" || tr.voice === "hat" || tr.voice === "perc") {
      const keys = KIT_KEYS[tr.voice];
      const zones = preset("kit-full")
        .zones(sampleRate)
        .filter((z) => keys.includes(z.lowNote));
      project.setTrackSampler(track.id, { zones: zones.map((z) => zone(z, sampleRate)) });
    } else {
      project.setTrackSampler(track.id, {
        zones: preset(PITCHED[tr.voice].preset)
          .zones(sampleRate)
          .map((z) => zone(z, sampleRate)),
      });
    }
    for (const [startBar, bars] of tr.clips) {
      project.addMidiClip(track.id, { duration: bars * 4, notes: clipNotes(tr, bars) }, startBar * 4, { name: tr.name });
    }
  }
  project.setMasterVolume(0.6);
  project.clearHistory();
  return project;
}
