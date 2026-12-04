// engine/tags.ts: what the library keeps and shows of a track's sound tags. EfficientAT scores all 527 AudioSet labels for the whole track; the
// library stores the best few (label and score, a few hundred bytes), and turns them into a short list of readable names. Several AudioSet
// labels say the same thing to a DJ (Singing, Male singing, Female singing are all vocals), so a label can map to a short name; that name is
// also what the library filters by. A label with no short name keeps its AudioSet name. Generic labels ("Music", "Musical instrument") are
// true of almost every track and tell nothing, so they are never shown. Names are looked up by key `tag.<id>` in the library strings.
import type { TagsResult } from "@audiorective/analysis";

/** what is stored per track: an AudioSet label and its score (0 to 1, three decimals) */
export interface TrackTag {
  label: string;
  score: number;
}

/** how many labels a track keeps: enough for the filter and the detail list, a fraction of the 527 */
export const STORED_TAGS = 12;
/** a label scoring less than this is not shown and not filtered by: below it the model is mostly noise */
export const MIN_TAG_SCORE = 0.1;
/** chips in a table row */
export const ROW_TAGS = 3;

export function storedTags(result: TagsResult): TrackTag[] {
  return result.tags.slice(0, STORED_TAGS).map((tag) => ({ label: tag.label, score: Math.round(tag.score * 1000) / 1000 }));
}

/** AudioSet label -> id of the short name */
const SHORT: Record<string, string> = {};
const group = (id: string, labels: string[]) => labels.forEach((l) => (SHORT[l] = id));
group("vocals", ["Singing", "Male singing", "Female singing", "Child singing", "Choir", "Vocal music", "A capella", "Humming", "Chant"]);
group("speech", ["Speech", "Male speech, man speaking", "Female speech, woman speaking", "Narration, monologue", "Conversation"]);
group("drums", ["Drum", "Drum kit", "Snare drum", "Bass drum", "Hi-hat", "Cymbal", "Tom-tom", "Drum roll"]);
group("drum-machine", ["Drum machine"]);
group("percussion", ["Percussion"]);
group("guitar", ["Guitar", "Electric guitar", "Acoustic guitar", "Steel guitar, slide guitar", "Strum"]);
group("bass", ["Bass guitar", "Double bass"]);
group("piano", ["Piano", "Electric piano"]);
group("keys", ["Keyboard (musical)"]);
group("organ", ["Organ", "Electronic organ", "Hammond organ"]);
group("synth", ["Synthesizer"]);
group("sampler", ["Sampler"]);
group("strings", ["Violin, fiddle", "Cello", "String section", "Orchestra"]);
group("brass", ["Trumpet", "Brass instrument", "Trombone"]);
group("sax", ["Saxophone"]);
group("scratching", ["Scratching (performance technique)"]);
group("house", ["House music"]);
group("techno", ["Techno"]);
group("trance", ["Trance music"]);
group("electronic", ["Electronic music", "Electronica"]);
group("edm", ["Electronic dance music"]);
group("dance", ["Dance music"]);
group("dubstep", ["Dubstep"]);
group("dnb", ["Drum and bass"]);
group("hiphop", ["Hip hop music"]);
group("pop", ["Pop music"]);
group("rock", ["Rock music"]);
group("ambient", ["Ambient music"]);
group("disco", ["Disco"]);
group("funk", ["Funk"]);
group("soul", ["Soul music"]);
group("jazz", ["Jazz"]);
group("classical", ["Classical music"]);

/** the ids that have a translated short name (the keys `tag.<id>` of the library strings) */
export const SHORT_IDS: readonly string[] = [...new Set(Object.values(SHORT))];

/** labels that fit almost every track, or are not about the sound of the music: never shown */
const GENERIC = new Set([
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

/** one tag as the library shows and filters it: `id` is the short name's id (or the lower-cased AudioSet label), `label` the AudioSet label it stands for */
export interface ShownTag {
  id: string;
  label: string;
  score: number;
}

/** the tags of a track that count (not generic, at least `MIN_TAG_SCORE`), one per id with the best score of its labels, best first */
export function trackTagList(tags: readonly TrackTag[] | undefined): ShownTag[] {
  const best = new Map<string, ShownTag>();
  for (const { label, score } of tags ?? []) {
    if (score < MIN_TAG_SCORE || GENERIC.has(label)) continue;
    const id = SHORT[label] ?? label.toLowerCase();
    const have = best.get(id);
    if (!have || score > have.score) best.set(id, { id, label, score });
  }
  return [...best.values()].sort((a, b) => b.score - a.score);
}
