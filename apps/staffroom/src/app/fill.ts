/**
 * The rest of the sounds: a part starts with only the zones its notes play on (`loadNeededZones`), and once the page is playable this fetches the other zones
 * in the background and gives each part's track the full set.
 *
 * Replacing a track's sampler ends the notes it is sounding, so the full sets are put in only while the transport is not playing: a song that is playing
 * keeps its first set until it stops. Until then a note outside the first set sounds shifted from the nearest zone, the way a sparser set would.
 *
 * Reads: the samples, the playback Project and the Workspace's transport.
 */

import type { SamplerZoneInput } from "@audiorective/daw/project";
import { effect, untracked } from "@audiorective/core";
import type { InstrumentId } from "@audiorective/score";
import { loadZones } from "../samples";
import { syncPlayback } from "../ui/transport";
import { context, project } from "./model";
import { state } from "./state";

let pendingFill = 0;
let onFilled: (() => void)[] = [];
const noteFill = (n: number) => {
  pendingFill = n;
  if (!n) for (const done of onFilled.splice(0)) done();
};
/** Whether some part still plays a first set of its sounds (the rest is being fetched). */
export const fillPending = () => pendingFill > 0;
/** Resolves once every part has its full set (at once when none is waiting). */
export const whenFilled = (): Promise<void> => (pendingFill ? new Promise((resolve) => onFilled.push(resolve)) : Promise.resolve());

/** A track that plays a first set only: which instrument, and the zone IDs of that set (to tell it is still what the track holds). */
export type FirstSet = Readonly<{ trackId: string; instrument: InstrumentId; ids: string }>;

/** A sampler's zones as one comparable string. */
export const idsOf = (zones: readonly { id?: string }[] | undefined) =>
  (zones ?? [])
    .map((z) => z.id ?? "")
    .sort()
    .join(",");

/**
 * Fetch the full sets of these tracks (after everything else, `priority: "low"`) and swap them in when the transport is stopped. A track whose sampler is no longer its first set
 * (another instrument was chosen, or it already holds the full one) is left alone; an Undo that brings the first set back is filled in again.
 */
export function fillInBackground(partials: readonly FirstSet[]) {
  type Entry = FirstSet & { zones?: SamplerZoneInput[] };
  let waiting: Entry[] = partials.map((p) => ({ ...p }));
  /** The parts still waiting for their full set; assigning it tells `whenFilled`. */
  const setWaiting = (next: Entry[]) => noteFill((waiting = next).length);
  setWaiting(waiting);
  if (!waiting.length) return;
  for (const entry of waiting)
    loadZones(context, entry.instrument, "./samples", { background: true }).then(
      (zones) => {
        entry.zones = zones;
        apply();
      },
      (error: Error) => {
        console.warn(`Staffroom: the rest of the ${entry.instrument} sounds did not load (${error.message}); the first set stays.`);
        setWaiting(waiting.filter((w) => w !== entry));
      },
    );

  function apply() {
    const workspace = state.workspace;
    if (!workspace || workspace.transport.state.value === "playing") return;
    for (const entry of waiting) {
      if (!entry.zones) continue;
      const track = project.tracks.find((t) => t.id === entry.trackId);
      const held = idsOf(track?.sampler?.zones);
      if (!track) setWaiting(waiting.filter((w) => w !== entry));
      else if (held === idsOf(entry.zones)) setWaiting(waiting.filter((w) => w !== entry));
      else if (held === entry.ids) {
        project.setTrackSampler(entry.trackId, { zones: entry.zones });
        setWaiting(waiting.filter((w) => w !== entry));
      }
    }
    syncPlayback();
  }

  // Run again when playback stops and after any edit, which is how an Undo back to a first set is noticed.
  effect(() => {
    void state.workspace?.transport.state.value;
    void project.cells.version.value;
    untracked(() => waiting.length && apply());
  });
}
