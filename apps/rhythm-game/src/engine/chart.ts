// Both charts are derived from the notes the music plays. Nothing here invents a note.
import type { MidiNote } from "@audiorective/midi";
import type { DrumNote, HighwayNote } from "../shell";
import { CH, DRUM, SPB } from "./song";

export type Charts = { drum: DrumNote[]; highway: HighwayNote[] };

const LANE_OF_PC: Record<number, number> = { 9: 0, 0: 1, 2: 2, 4: 3, 7: 4 }; // A C D E G -> D F J K L
const HOLD_MIN_BEATS = 1.5; // a lead note at least this long is a hold

/** Time of a note in song seconds (beat 0 = 0 s). Chart times and draw times use this axis. */
export const songTime = (beat: number) => beat * SPB;

export function deriveCharts(notes: readonly MidiNote[]): Charts {
  const drum: DrumNote[] = [];
  const highway: HighwayNote[] = [];
  for (const n of notes) {
    const time = songTime(n.start);
    if (n.channel === CH.drums) {
      // hats are texture, not chart
      if (n.pitch === DRUM.kick) drum.push({ id: n.id, time, type: "centre" });
      else if (n.pitch === DRUM.bigKick) drum.push({ id: n.id, time, type: "centre", big: true });
      else if (n.pitch === DRUM.snare) drum.push({ id: n.id, time, type: "rim" });
      else if (n.pitch === DRUM.bigSnare) drum.push({ id: n.id, time, type: "rim", big: true });
    } else if (n.channel === CH.lead) {
      const hold = n.duration >= HOLD_MIN_BEATS;
      highway.push({ id: n.id, time, lane: LANE_OF_PC[n.pitch % 12], ...(hold ? { duration: songTime(n.duration) } : {}) });
    }
  }
  // the accented bass root of each bar joins the highway when its lane is free at that moment
  const busy = (lane: number, t: number) => highway.some((h) => h.lane === lane && t < h.time + (h.duration ?? 0.12) + 0.12 && h.time < t + 0.12);
  for (const n of notes) {
    if (n.channel !== CH.bass || n.velocity < 0.95 || LANE_OF_PC[n.pitch % 12] === undefined) continue;
    const lane = LANE_OF_PC[n.pitch % 12];
    const time = songTime(n.start);
    if (!busy(lane, time)) highway.push({ id: n.id, time, lane });
  }
  drum.sort((a, b) => a.time - b.time);
  highway.sort((a, b) => a.time - b.time);
  return { drum, highway };
}
