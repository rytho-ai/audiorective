import { Project } from "@audiorective/daw/project";
import { partsExt, type MidiProjectClip } from "@audiorective/daw/score";
import {
  builtinRegistry,
  emptyMarks,
  instancesIn,
  type InstrumentId,
  type MarkRegistry,
  type NoteLike,
  type RangeMark,
  type ScoreSettings,
  type Sound,
  soundOf,
} from "@audiorective/score";

export const BPS = 84 / 60;
export const ENV = { registry: builtinRegistry(), beatsPerSecond: BPS };

export const note = (pitch: number, start: number, duration: number, extra: Partial<NoteLike> = {}): NoteLike => ({
  id: `${pitch}@${start}`,
  pitch,
  start,
  duration,
  ...extra,
});

/** The sound the marks give each note: note marks by note ID then mark ID, range marks as a list. */
export function soundFor(
  notes: readonly NoteLike[],
  marks: Record<string, Record<string, Record<string, unknown>>>,
  options: { ranges?: RangeMark[]; settings?: ScoreSettings; registry?: MarkRegistry; bps?: number } = {},
): Map<string, Sound> {
  const data = { ...emptyMarks(), notes: marks, ranges: options.ranges ?? [], settings: options.settings ?? {} };
  return soundOf(options.registry ?? ENV.registry, notes, instancesIn(data, new Set(notes.map((n) => n.id))), options.bps ?? BPS, data.settings);
}

export const at = (points: readonly { time: number; value: number }[] | undefined, t: number) => {
  if (!points) return undefined;
  for (let i = points.length - 1; i >= 0; i--) {
    if (points[i].time <= t) {
      const a = points[i];
      const b = points[i + 1];
      return b ? a.value + ((t - a.time) / (b.time - a.time)) * (b.value - a.value) : a.value;
    }
  }
  return points[0].value;
};

/** A guitar-like project: three notes in one clip. */
export function guitarProject(
  notes: { pitch: number; start: number; duration: number; velocity?: number }[] = [],
  instrument: InstrumentId = "guitar",
) {
  const project = new Project({ title: "t", bpm: 84, signature: [4, 4] });
  const track = project.addTrack("Guitar", "midi");
  project.extension(partsExt).set({ [track.id]: instrument });
  project.addMidiClip(
    track.id,
    {
      duration: 8,
      notes: notes.length
        ? notes.map((n) => ({ velocity: 0.8, ...n }))
        : [
            { pitch: 60, velocity: 0.8, start: 0, duration: 1 },
            { pitch: 62, velocity: 0.8, start: 1, duration: 1 },
            { pitch: 64, velocity: 0.8, start: 2, duration: 2 },
          ],
    },
    0,
  );
  const clip = project.tracks[0].clips[0] as MidiProjectClip;
  project.clearHistory();
  return { project, clip, ids: clip.midi.notes.value.map((x) => x.id) };
}
