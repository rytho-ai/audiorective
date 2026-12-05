import type { Tag } from "./socket";

/**
 * The AudioSet labels of the `tags` kind that fit almost every track or are not about the sound of the music: broad parents ("Music", "Musical instrument"), noise and
 * silence, and room or setting descriptions. An app that shows the best few tags of a track skips these (`isGenericTag`) so the list says something.
 */
export const GENERIC_TAG_LABELS: ReadonlySet<string> = new Set([
  "Music",
  "Musical instrument",
  "Plucked string instrument",
  "Bowed string instrument",
  "Sound effect",
  "Noise",
  "Silence",
  "Static",
  "Mains hum",
  "Hum",
  "Throbbing",
  "Buzz",
  "Hiss",
  "Rumble",
  "Environmental noise",
  "Inside, small room",
  "Inside, large room or hall",
  "Inside, public space",
  "Outside, urban or manmade",
  "Outside, rural or natural",
]);

/** Whether `tag` (a `Tag`, or any object with its AudioSet `label`) is one of `GENERIC_TAG_LABELS`. */
export function isGenericTag(tag: Pick<Tag, "label">): boolean {
  return GENERIC_TAG_LABELS.has(tag.label);
}
