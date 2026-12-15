/** The mel spectrogram of the demo, reduced to what a lane draws: pure, so the worker computes it and a test checks the binning. */

export interface MelImage {
  /** Time columns, left to right. */
  columns: number;
  /** Mel rows per column, lowest frequency first. */
  bins: number;
  /** `columns * bins` brightness values 0..255, column after column. */
  data: Uint8Array;
}

/**
 * Downsamples a `frames x bins` decibel spectrogram (row-major, as `measureSpectrogram` returns it) to `columns` time columns: each column keeps the
 * loudest dB of the frames it covers, and decibels from `floorDb` (0) up to `ceilDb` (255) become brightness.
 */
export function melColumns(data: ArrayLike<number>, frames: number, bins: number, columns: number, floorDb = -80, ceilDb = -20): MelImage {
  const count = Math.max(0, Math.min(columns, frames));
  const out = new Uint8Array(count * bins);
  for (let c = 0; c < count; c++) {
    const from = Math.floor((c * frames) / count);
    const to = Math.max(from + 1, Math.floor(((c + 1) * frames) / count));
    for (let b = 0; b < bins; b++) {
      let peak = -Infinity;
      for (let f = from; f < to; f++) peak = Math.max(peak, data[f * bins + b]!);
      const level = (peak - floorDb) / (ceilDb - floorDb);
      out[c * bins + b] = Math.round(Math.min(1, Math.max(0, level)) * 255);
    }
  }
  return { columns: count, bins, data: out };
}
