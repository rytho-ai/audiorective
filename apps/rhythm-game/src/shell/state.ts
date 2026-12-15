import type { DrumNote, HighwayNote, Judgment, Layout, NoteId, NotePos, Phase, Theme, HitFxOptions, KeyOptions } from "./types";

export interface Mark {
  state: "hit" | "miss";
  /** performance.now() when marked. Used only for the short hit animation. */
  at: number;
}

export interface Live extends Judgment {
  /** performance.now() when shown. Animation only. */
  at: number;
}

/** Everything the shell remembers. Renderers read it; only index.ts writes it. */
export interface State {
  layout: Layout;
  theme: Theme;
  phase: Phase;
  drum: DrumNote[];
  highway: HighwayNote[];
  marks: Map<NoteId, Mark>;
  score: number;
  combo: number;
  progress: number;
  countdown: string | null;
  live: Live | null;
  tempo: { bpm: number; first: number } | null;
  /** Keys currently shown as pressed ("D" "F" "J" "K" "L"). */
  down: Set<string>;
  energyEnabled: boolean;
  energy: number;
  bloom: boolean;
  /** Animation stamps (performance.now()) written by setCombo. */
  popAt: number;
  mileAt: number;
  tagAt: number;
  /** Visual calibration: the canvas flash is on while flashAt <= now < flashAt + 0.12. */
  flashAt: number | null;
  visualPad: boolean;
}

export const makeState = (): State => ({
  layout: "drum",
  theme: "night",
  phase: "start",
  drum: [],
  highway: [],
  marks: new Map(),
  score: 0,
  combo: 0,
  progress: 0,
  countdown: null,
  live: null,
  tempo: null,
  down: new Set(),
  energyEnabled: false,
  energy: 0,
  bloom: false,
  popAt: -9e9,
  mileAt: -9e9,
  tagAt: -9e9,
  flashAt: null,
  visualPad: false,
});

/** What index.ts needs from a layout renderer. */
export interface Renderer {
  draw(now: number): void;
  hitFx(target: number | "centre" | "rim", opts: HitFxOptions): void;
  keyDown(id: string, opts: KeyOptions): void;
  keyUp(id: string): void;
  judgment(j: Judgment): void;
  /** Combo reached a multiple of 10. */
  milestone(): void;
  notePos(id: NoteId, now: number): NotePos | null;
  reset(): void;
}

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const hex = (c: string, a: number) =>
  c +
  Math.round(clamp(a, 0, 1) * 255)
    .toString(16)
    .padStart(2, "0");
export const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);

/** Beat phase 0..1 (0 = on the beat) from the engine clock; `null` without a tempo. */
export const beatFrac = (S: State, now: number): number | null => {
  if (!S.tempo) return null;
  const beat = (now - S.tempo.first) / (60 / S.tempo.bpm);
  return beat - Math.floor(beat);
};

export const TEXT = {
  fonts: [
    ['800 30px "Barlow Condensed"', "0123456789"],
    ['600 18px "Barlow Condensed"', "NO.1 BPM ms"],
    [
      '900 44px "Noto Sans TC"',
      "Downbeat Etude No.1 Perfect Good Miss Wrong Combo Ready Set Early Late Score HIGH BEAMS Press Space CONFETTI BURST Rim Center",
    ],
    ['500 16px "Noto Sans TC"', "Amber studs are the center; press F / J. White rings are the rim; press D / K. Big notes take both keys. Use"],
    ["700 30px Fredoka", "DFJKL0123456789"],
    ["500 16px Fredoka", "No.1 BPM ms"],
    ['700 52px "LXGW WenKai TC"', "Downbeat Etude No.1 Perfect Good Miss Wrong Combo Ready Set Early Late Score CONFETTI BURST Rim Center"],
    [
      '400 16px "LXGW WenKai TC"',
      "Coral paper chips are the center; press F / J. Teal rings are the rim; press D / K. Big notes take both keys. Use",
    ],
  ] as const,
};
