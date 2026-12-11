// The song as sound: one note list (song.ts) played by a Clock through the Kit, and both charts derived from that same list.
// The live engine and the offline tests build it with this one function.
import { MidiClip } from "@audiorective/midi";
import { deriveCharts, type Charts } from "./chart";
import { Kit, type Samplers } from "./kit";
import { BPM, buildSong } from "./song";

/** Clock options of the song: lookAhead 0.3 s covers a 200 ms main-thread stall without a miss (the default 0.1 s does not) */
export const CLOCK_OPTIONS = { bpm: BPM, lookAhead: 0.3, maxLookAhead: 0.8 } as const;

export function createMusic(ctx: BaseAudioContext, samplers: Samplers) {
  const kit = new Kit(ctx, samplers);
  const clip = new MidiClip(buildSong(), { instrument: kit });
  const charts: Charts = deriveCharts(clip.notes.value);
  return { kit, clip, charts };
}
