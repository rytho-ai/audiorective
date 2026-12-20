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
import { instrumentName } from "../names";
import { INSTRUMENTS, isTab, isThroughout } from "@audiorective/score";
import { createScore } from "../templates";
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
export const registry = appRegistry();
export const scoreEnv = () => ({ registry, beatsPerSecond: project.tempoMap.initialBpm / 60, instrumentName });
/** Keep a part's note expressions and velocities (the sound its marks call for) in step with them; call inside the edit. */
export function syncSound(part: number) {
  const p = readParts(project)[part];
  const clip = p ? midiClip(project, p.clipId) : undefined;
  syncScore(project, scoreEnv(), clip ? [clip] : []);
}
// The operations come from the daw score entry; their Undo labels are Staffroom's own words.
project.operations.register(setMarkOperation(midiClipsOf, scoreEnv, { label: "記號" }));
project.operations.register(setRepeatOperation({ label: "反覆記號" }));
project.operations.register(setTempoOperation(scoreEnv, { label: "速度" }));
project.operations.register(readOperation(scoreEnv));
project.operations.register(writeRangeOperation(scoreEnv, { label: "改寫小節" }));
project.operations.register(writeDrumPatternOperation(scoreEnv, { label: "寫入鼓型" }));
project.operations.register(setTimeSignatureOperation({ label: "拍號" }));
project.operations.register(setKeyOperation({ label: "調號" }));
project.operations.register(setTitleOperation({ label: "標題" }));
project.operations.register(setMeasureCountOperation({ label: "小節數" }));
project.operations.register(setSpellingOperation({ label: "寫法" }));
project.operations.register(setVoiceOperation({ label: "聲部" }));
project.operations.register(proposeKeyAndMeterOperation());
project.operations.register(exportMusicXmlOperation());
export const partsCell = project.extension(partsExt);
export const mine = selectionFor(project, YOU);
export const others = selectionsOf(project);
export const context = new AudioContext({ latencyHint: "interactive" });

export const parts = () => readParts(project);
/** Mirror "you"'s note selection into the Project's per-writer selection. */
export function syncMine(part: number | null, ids: readonly string[]) {
  const clipId = part === null ? undefined : parts()[part]?.clipId;
  mine.selectClipNotes(clipId ? ids.map((noteId) => ({ clipId, noteId })) : []);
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

/** Whether the scripted agent's tasks apply: they are written for 4/4. */
export const scriptsFit = () => isThroughout(map(), 4, 4);
