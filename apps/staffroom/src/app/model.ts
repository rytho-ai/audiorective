/**
 * The piece being edited: the Project and its extension cells, the registered score operations, the audio context, and the readers every module shares (parts, measure map, written pitch, key, tab tuning).
 *
 * Reads: the template chosen in the URL; `state.layout` for what is drawn.
 */

import { appRegistry } from "../app-marks";
import {
  exportMusicXmlOperation,
  fretsExt,
  keyExt,
  marksExt,
  measureMapOf,
  midiClip,
  midiClipsOf,
  partsExt,
  proposeKeyAndMeterOperation,
  readOperation,
  readParts,
  repeatsExt,
  setKeyOperation,
  setMeasureCountOperation,
  setMarkOperation,
  setRepeatOperation,
  setSpellingOperation,
  setTempoOperation,
  setTimeSignatureOperation,
  setTitleOperation,
  spellingExt,
  setVoiceOperation,
  syncScore,
  voicesExt,
  writeDrumPatternOperation,
  writeRangeOperation,
} from "@audiorective/daw/score";
import { YOU } from "../authors";
import { t } from "../i18n";
import { instrumentName } from "../names";
import { INSTRUMENTS, isTab, measureSpan } from "@audiorective/score";
import { createScore } from "../templates";
import { notationExt, notationMetadata, offersNumbered, setNotationOperation } from "../notation";
import { state } from "./state";
import { selectionFor, selectionsOf } from "@audiorective/daw/selection";

const templateId = new URLSearchParams(location.search).get("t") ?? "demo";
export const { project, template } = createScore(templateId);

export const spellingCell = project.extension(spellingExt);
export const voicesCell = project.extension(voicesExt);
export const fretsCell = project.extension(fretsExt);
export const marksCell = project.extension(marksExt);
export const repeatsCell = project.extension(repeatsExt);
export const keyCell = project.extension(keyExt);
export const notationCell = project.extension(notationExt);
export const registry = appRegistry();
export const scoreEnv = () => ({ registry, beatsPerSecond: project.tempoMap.initialBpm / 60, instrumentName });
/** Keep a part's note expressions and velocities (the sound its marks call for) in step with them; call inside the edit. */
export function syncSound(part: number) {
  const p = readParts(project)[part];
  const clip = p ? midiClip(project, p.clipId) : undefined;
  syncScore(project, scoreEnv(), clip ? [clip] : []);
}
// The operations come from the daw score entry; their Undo labels are Staffroom's own words, in the language in use. They are registered
// again when the language changes, so an edit made after the switch is labelled in the new language.
let unregisterOperations: (() => void)[] = [];
export function registerOperations() {
  unregisterOperations.forEach((off) => off());
  const add = (op: Parameters<typeof project.operations.register>[0]) => project.operations.register(op);
  unregisterOperations = [
    add(setMarkOperation(midiClipsOf, scoreEnv, { label: t("op.mark") })),
    add(setRepeatOperation({ label: t("op.repeat") })),
    add(setTempoOperation(scoreEnv, { label: t("op.tempo") })),
    add(readOperation(scoreEnv)),
    add(writeRangeOperation(scoreEnv, { label: t("op.writeRange") })),
    add(writeDrumPatternOperation(scoreEnv, { label: t("op.drumPattern") })),
    add(setTimeSignatureOperation({ label: t("op.meter") })),
    add(setKeyOperation({ label: t("op.key") })),
    add(setTitleOperation({ label: t("op.title") })),
    add(setMeasureCountOperation({ label: t("op.measures") })),
    add(setSpellingOperation({ label: t("op.spelling") })),
    add(setVoiceOperation({ label: t("op.voice") })),
    add(setNotationOperation({ label: t("op.notation") })),
    add(proposeKeyAndMeterOperation()),
    add(exportMusicXmlOperation({ metadata: notationMetadata })),
  ];
}
registerOperations();
export const partsCell = project.extension(partsExt);
export const mine = selectionFor(project, YOU);
export const others = selectionsOf(project);
export const context = new AudioContext({ latencyHint: "interactive" });

export const parts = () => readParts(project);
// `?notation=numbered` (or `both`) opens a template with every pitched part written that way, as a way to see it without a click.
{
  const asked = new URLSearchParams(location.search).get("notation");
  if (asked === "numbered" || asked === "both") {
    const all: Record<string, "numbered" | "both"> = {};
    for (const p of readParts(project)) if (offersNumbered(p.instrument)) all[p.trackId] = asked;
    notationCell.set(all);
    project.clearHistory();
  }
}

/** Whether the per-writer selection now names whole measures (a range and the pointer that says in which part). */
let measuresShown = false;
/** Mirror "you"'s note selection into the Project's per-writer selection; `measures` (first and last, from 0) when whole measures are selected. */
export function syncMine(part: number | null, ids: readonly string[], measures?: readonly [number, number]) {
  const of = part === null ? undefined : parts()[part];
  mine.selectClipNotes(of ? ids.map((noteId) => ({ clipId: of.clipId, noteId })) : []);
  if (of && measures) {
    const [startBeat] = measureSpan(map(), measures[0]);
    mine.point({ trackId: of.trackId, beat: startBeat });
    mine.selectRange({ startBeat, endBeat: measureSpan(map(), measures[1])[1] });
  } else if (measuresShown) {
    mine.selectRange(null);
    mine.point(null);
  }
  measuresShown = !!(of && measures);
}
/** The piece's measures: the Project's meter laid over the parts' length. */
export const map = () => measureMapOf(project, parts());
export const measures = () => map().measures.length;
/** Written pitch = sounding + shift for this part, as currently drawn. */
export const shiftOf = (part: number) => state.layout?.shift[part] ?? INSTRUMENTS[parts()[part].instrument].transpose;
export const tabOf = (part: number, staff: number) => {
  const spec = INSTRUMENTS[parts()[part].instrument].staves[staff];
  return spec && isTab(spec) ? spec.tab : undefined;
};

/** The key signature a part is drawn in, as the layout shows it. */
export const keyOf = (part: number) => state.layout?.keys[part] ?? keyCell.value.fifths;

export function partClip(part: number) {
  const p = parts()[part];
  const clip = p && midiClip(project, p.clipId);
  if (!p || !clip) throw new Error("missing part");
  return { p, clip };
}
