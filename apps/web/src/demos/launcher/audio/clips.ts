import { StepSequencer, type LaneOptions } from "@audiorective/sequencer";
import type { ClipSpec } from "@audiorective/launcher";
import { createDrumKit } from "../../sequencer/audio/drumKit";
import { BASS_ROOT, chordVoice, sawBass, subBass, type ChordShape } from "./voices";

export const TRACK_KEYS = ["drums", "bass", "chords"] as const;
export type TrackKey = (typeof TRACK_KEYS)[number];
export const TRACK_LABELS: Record<TrackKey, string> = { drums: "Drums", bass: "Bass", chords: "Chords" };
/** One scene per slot: a scene launches its own row. */
export const SCENE_NAMES = ["Groove", "Drive", "Half-time", "Break"] as const;
export const SLOTS = SCENE_NAMES.length;
/** Steps in every clip: one bar of sixteenths. */
export const STEPS = 16;

type DrumClip = { name: string; kick: string; snare: string; hat: string };
type BassClip = { name: string; notes: readonly (readonly [step: number, midi: number])[]; sub?: boolean };
type ChordClip = { name: string; chords: readonly (readonly [step: number, notes: readonly number[]])[]; shape: ChordShape };

export const DRUM_CLIPS: readonly DrumClip[] = [
  { name: "Steady", kick: "x...x...x...x...", snare: "....x.......x...", hat: "..x...x...x...x." },
  { name: "Busy", kick: "x..x..x.x..x..x.", snare: "....x..x....x.x.", hat: "xxxxxxxxxxxxxxxx" },
  { name: "Half", kick: "x.........x.....", snare: "........x.......", hat: "x.x.x.x.x.x.x.x." },
  { name: "Break", kick: "x.x...x...x..x..", snare: "....x..x.x..x..x", hat: "x.xxx.x.x.xxx.x." },
];
export const BASS_CLIPS: readonly BassClip[] = [
  {
    name: "Root",
    notes: [
      [0, 45],
      [6, 45],
      [8, 41],
      [14, 43],
    ],
  },
  {
    name: "Walk",
    notes: [
      [0, 45],
      [3, 47],
      [6, 48],
      [8, 41],
      [11, 43],
      [14, 45],
    ],
  },
  {
    name: "Octave",
    notes: [
      [0, 33],
      [2, 45],
      [4, 33],
      [6, 45],
      [8, 29],
      [10, 41],
      [12, 31],
      [14, 43],
    ],
  },
  {
    name: "Sub",
    sub: true,
    notes: [
      [0, 33],
      [8, 29],
    ],
  },
];
export const CHORD_CLIPS: readonly ChordClip[] = [
  {
    name: "Am – F",
    shape: "chord",
    chords: [
      [0, [57, 60, 64]],
      [8, [53, 57, 60]],
    ],
  },
  {
    name: "C – G",
    shape: "chord",
    chords: [
      [0, [55, 60, 64]],
      [8, [55, 59, 62]],
    ],
  },
  {
    name: "Stabs",
    shape: "stab",
    chords: [
      [2, [57, 60, 64]],
      [6, [57, 60, 64]],
      [10, [53, 57, 60]],
      [14, [55, 59, 62]],
    ],
  },
  { name: "Pad", shape: "pad", chords: [[0, [57, 60, 64, 69]]] },
];

/** A pattern string with `on` wherever the source has an "x". */
const velocities = (steps: string, on: string) => steps.replaceAll("x", on);

function drumLanes(clip: DrumClip, kit: ReturnType<typeof createDrumKit>): Record<string, LaneOptions> {
  return {
    kick: { pattern: velocities(clip.kick, "X"), sound: kit.kick },
    snare: { pattern: velocities(clip.snare, "7"), sound: kit.snare },
    hat: { pattern: velocities(clip.hat, "3"), sound: kit.hat },
  };
}

function bassLanes(clip: BassClip): Record<string, LaneOptions> {
  const pattern = Array.from({ length: STEPS }, (_, i) => (clip.notes.some(([step]) => step === i) ? "X" : ".")).join("");
  return { bass: { pattern, sound: clip.sub ? subBass : sawBass } };
}

function chordLanes(clip: ChordClip): Record<string, LaneOptions> {
  // One lane per distinct chord: the lane's sound plays that chord on every step it has.
  const byChord = new Map<string, { notes: readonly number[]; steps: number[] }>();
  for (const [step, notes] of clip.chords) {
    const key = notes.join("-");
    byChord.set(key, { notes, steps: [...(byChord.get(key)?.steps ?? []), step] });
  }
  return Object.fromEntries(
    [...byChord.values()].map(({ notes, steps }, i) => [
      `chord${i}`,
      {
        pattern: Array.from({ length: STEPS }, (_, s) => (steps.includes(s) ? "X" : ".")).join(""),
        sound: chordVoice(notes, clip.shape),
      } satisfies LaneOptions,
    ]),
  );
}

/** One pattern clip: a `StepSequencer` the launcher plays and switches on the bar; it is never attached to the clock itself. */
function patternClip(
  name: string,
  lanes: Record<string, LaneOptions>,
  context: BaseAudioContext,
  afterBuild?: (sequencer: StepSequencer) => void,
): ClipSpec {
  const scheduler = new StepSequencer(lanes, { context });
  afterBuild?.(scheduler);
  return { name, scheduler, loop: true, length: "1m" };
}

/** The twelve clips, one array per track, ready for `new ClipLauncher(...)`. */
export function buildClips(context: BaseAudioContext): Record<TrackKey, ClipSpec[]> {
  const kit = createDrumKit(context);
  return {
    drums: DRUM_CLIPS.map((clip) => patternClip(clip.name, drumLanes(clip, kit), context)),
    bass: BASS_CLIPS.map((clip) =>
      patternClip(clip.name, bassLanes(clip), context, (sequencer) => {
        // A step's pitch is semitones above BASS_ROOT.
        for (const [step, midi] of clip.notes) sequencer.lanes.bass!.steps[step]!.pitch = midi - BASS_ROOT;
      }),
    ),
    chords: CHORD_CLIPS.map((clip) => patternClip(clip.name, chordLanes(clip), context)),
  };
}
