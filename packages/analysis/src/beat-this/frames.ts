/**
 * Chunking of a long spectrogram for the model, as `beat_this.inference.split_piece` and `aggregate_prediction` (`keep_first`).
 *
 * The model reads at most `CHUNK` = 1500 frames (30 s) at a time and its predictions are unreliable in the outer `BORDER` = 6 frames of
 * a chunk. So the piece is cut into chunks that overlap by `2 * BORDER`, the first and the last chunk are padded with `BORDER`
 * zero frames, the borders of every prediction are dropped, and where chunks still overlap the earlier chunk wins.
 */

import { MEL_BANDS } from "./mel";

/** Frames per model call. */
export const CHUNK = 1500;
/** Frames discarded on each side of a chunk's prediction. */
export const BORDER = 6;

/** Start frame of each chunk (the first is `-BORDER`); the last start is moved left so that the last chunk ends exactly at the end of the piece. */
export function chunkStarts(frames: number): number[] {
  const starts: number[] = [];
  for (let s = -BORDER; s < frames - BORDER; s += CHUNK - 2 * BORDER) starts.push(s);
  if (frames > CHUNK - 2 * BORDER && starts.length > 0) starts[starts.length - 1] = frames - (CHUNK - BORDER);
  return starts;
}

/** The model input of the chunk starting at `start`: its rows of `spect` with zero rows added where the chunk reaches past the piece. Returns `rows` and the row-major data. */
export function chunkInput(spect: Float32Array, frames: number, start: number): { rows: number; data: Float32Array } {
  const from = Math.max(start, 0);
  const to = Math.min(start + CHUNK, frames);
  const left = Math.max(0, -start);
  const right = Math.max(0, Math.min(BORDER, start + CHUNK - frames));
  const rows = left + (to - from) + right;
  const data = new Float32Array(rows * MEL_BANDS);
  data.set(spect.subarray(from * MEL_BANDS, to * MEL_BANDS), left * MEL_BANDS);
  return { rows, data };
}

/** Collects chunk predictions into one logit track per task over the whole piece. */
export class FrameAssembler {
  /** Beat logits for every frame; frames no chunk covered stay at -1000 (probability zero). */
  readonly beat: Float32Array;
  /** Downbeat logits for every frame, same convention. */
  readonly downbeat: Float32Array;
  private readonly filled: Uint8Array;

  constructor(readonly frames: number) {
    this.beat = new Float32Array(frames).fill(-1000);
    this.downbeat = new Float32Array(frames).fill(-1000);
    this.filled = new Uint8Array(frames);
  }

  /** Adds the prediction of the chunk that starts at `start`; call chunks in order so that earlier chunks win (`keep_first`). */
  add(start: number, beat: ArrayLike<number>, downbeat: ArrayLike<number>): void {
    for (let j = BORDER; j < beat.length - BORDER; j++) {
      const frame = start + j;
      if (frame < 0 || frame >= this.frames || this.filled[frame]) continue;
      this.filled[frame] = 1;
      this.beat[frame] = beat[j];
      this.downbeat[frame] = downbeat[j];
    }
  }
}
