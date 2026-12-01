import { defineExtension } from "@audiorective/daw";

/**
 * Display order of the arrangement lanes. `Project` has no method to reorder tracks, so the order is
 * app data in the song (saved in the file, undoable inside project.edit).
 */
export const trackOrderExt = defineExtension({
  id: "studio.trackOrder",
  defaultValue: (): string[] => [],
});
