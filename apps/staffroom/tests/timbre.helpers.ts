/** A song of one real instrument for the browser measurements: the app's samples, loops and layers, played through the saved sampler. */
import { Project } from "@audiorective/daw/project";
import { appRegistry } from "../src/app-marks";
import { marksExt, partsExt, setMark, syncScore, type MidiProjectClip } from "../src/binding";
import type { InstrumentId } from "../src/score/instruments";
import { loadZones } from "../src/samples";
import type { ScoreSettings } from "../src/score/marks";
import { BPM, RATE, type SongNote } from "./render-helpers";

const decoder = new AudioContext({ sampleRate: RATE });
export const zonesOf = (id: InstrumentId) => loadZones(decoder, id, "/samples");

/** One part of `instrument` playing `notes` (beats at 120 BPM: two to the second), with the app's samples or a sine. */
export async function instrumentSong(
  instrument: InstrumentId,
  notes: readonly (SongNote & { expression?: { pitch?: { time: number; value: number }[] } })[],
  options: {
    setup?: (api: {
      project: Project;
      ids: string[];
      mark: (args: Parameters<typeof setMark>[3]) => void;
      settings: (settings: ScoreSettings) => void;
    }) => void;
    sampler?: "samples" | "sine";
  } = {},
) {
  const project = new Project({ bpm: BPM });
  const track = project.addTrack("Part", "midi");
  project.addMidiClip(track.id, { duration: 32, notes: notes.map((n) => ({ pitch: 69, velocity: 0.8, ...n })) }, 0);
  if (options.sampler === "sine") {
    const sine = new Float32Array(8 * RATE).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / RATE));
    project.setTrackSampler(track.id, { zones: [{ rootNote: 69, audio: { sampleRate: RATE, channels: [sine] } }] });
  } else project.setTrackSampler(track.id, { zones: [...(await zonesOf(instrument))] });
  const clip = project.tracks[0].clips[0] as MidiProjectClip;
  const env = { registry: appRegistry(), beatsPerSecond: BPM / 60 };
  const ids = clip.midi.notes.value.map((n) => n.id);
  project.extension(partsExt).set({ [track.id]: instrument });
  project.extension(marksExt).set({ notes: {}, ranges: [], settings: {} });
  project.edit("setup", () => {
    options.setup?.({
      project,
      ids,
      mark: (args) => void setMark(project, [clip], env, args),
      settings: (settings) => {
        const cell = project.extension(marksExt);
        cell.set({ ...cell.value, settings });
      },
    });
    syncScore(project, env);
  });
  return { project, clip, ids };
}
