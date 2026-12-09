import { defineExtension } from "@audiorective/daw";
import type { Project } from "@audiorective/daw/project";

/**
 * Before the library had `track.color` and `project.moveTrack`, this app kept the track colours and the arrangement's display order in two song
 * extensions. Songs saved then still carry them: `migrateLegacyTrackData` moves that data into the model once when a song opens, then empties
 * the extensions so they are not written again. Nothing else reads or writes them.
 */
const legacyTrackColors = defineExtension({ id: "studio.trackColors", defaultValue: (): Record<string, string> => ({}) });
const legacyTrackOrder = defineExtension({ id: "studio.trackOrder", defaultValue: (): string[] => [] });

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * Move `studio.trackColors` into `track.color` (a track that already has a colour keeps it; a value that is not `#rrggbb` is dropped) and
 * `studio.trackOrder` into the order of `project.tracks` (the listed non-bus tracks take the first lane places, in that order, the rest keep their
 * order after them; buses stay where they are), then empty both extensions. Not an Undo step. Does nothing for a song without the old data.
 */
export function migrateLegacyTrackData(project: Project): void {
  const colors = project.extension(legacyTrackColors);
  const order = project.extension(legacyTrackOrder);
  const saved = colors.value;
  const listed = order.value;
  if (!Object.keys(saved).length && !listed.length) return;
  for (const track of project.tracks) {
    const color = saved[track.id];
    if (track.color === null && typeof color === "string" && HEX.test(color)) project.setTrackColor(track.id, color);
  }
  if (listed.length) {
    const lanes = project.tracks.filter((track) => track.kind !== "bus");
    const rank = new Map(listed.map((id, index) => [id, index]));
    const key = (id: string) => rank.get(id) ?? listed.length + lanes.findIndex((track) => track.id === id);
    const sorted = lanes.map((track) => track.id).sort((a, b) => key(a) - key(b));
    let next = 0;
    const wanted = project.tracks.map((track) => (track.kind === "bus" ? track.id : sorted[next++]));
    for (const [index, id] of wanted.entries()) if (project.tracks[index].id !== id) project.moveTrack(id, index);
  }
  if (Object.keys(saved).length) colors.set({});
  if (listed.length) order.set([]);
}
