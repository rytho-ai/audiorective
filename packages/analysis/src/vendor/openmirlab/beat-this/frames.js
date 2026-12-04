/** Reference numeric implementation extracted from audiorective, MIT.
 * Source: 399872077ae2800f98a53885e8662cb24c38da12; see THIRD_PARTY_NOTICES.md.
 */
import { MEL_BANDS } from "./mel.js";
const CHUNK = 1500;
const BORDER = 6;
function chunkStarts(frames) {
  const starts = [];
  for (let s = -BORDER; s < frames - BORDER; s += CHUNK - 2 * BORDER) starts.push(s);
  if (frames > CHUNK - 2 * BORDER && starts.length > 0) starts[starts.length - 1] = frames - (CHUNK - BORDER);
  return starts;
}
function chunkInput(spect, frames, start) {
  const from = Math.max(start, 0);
  const to = Math.min(start + CHUNK, frames);
  const left = Math.max(0, -start);
  const right = Math.max(0, Math.min(BORDER, start + CHUNK - frames));
  const rows = left + (to - from) + right;
  const data = new Float32Array(rows * MEL_BANDS);
  data.set(spect.subarray(from * MEL_BANDS, to * MEL_BANDS), left * MEL_BANDS);
  return { rows, data };
}
class FrameAssembler {
  constructor(frames) {
    this.frames = frames;
    this.beat = new Float32Array(frames).fill(-1e3);
    this.downbeat = new Float32Array(frames).fill(-1e3);
    this.filled = new Uint8Array(frames);
  }
  frames;
  /** Beat logits for every frame; frames no chunk covered stay at -1000 (probability zero). */
  beat;
  /** Downbeat logits for every frame, same convention. */
  downbeat;
  filled;
  /** Adds the prediction of the chunk that starts at `start`; call chunks in order so that earlier chunks win (`keep_first`). */
  add(start, beat, downbeat) {
    for (let j = BORDER; j < beat.length - BORDER; j++) {
      const frame = start + j;
      if (frame < 0 || frame >= this.frames || this.filled[frame]) continue;
      this.filled[frame] = 1;
      this.beat[frame] = beat[j];
      this.downbeat[frame] = downbeat[j];
    }
  }
}
export {
  BORDER,
  CHUNK,
  FrameAssembler,
  chunkInput,
  chunkStarts
};
