/** Native DDC log-mel frontend and music peak picker, with preserved tail geometry.
 * The model's exact algorithmic windows/filter constants are separately integrity checked.
 * Reads: spectral.js FFT and exported frontend constants; no DOM or Python runtime.
 */
import {fft} from './spectral.js';

export const SAMPLE_RATE = 44100;
export const FRAME_RATE = 100;
export const DEFAULT_THRESHOLD = 0.20;

export function extractFeatures(audio, assets, checkAbort = () => {}) {
  const frames = Math.ceil((audio.length + 512) / 441);
  const features = new Float32Array(frames * 80 * 3);
  for (let c = 0; c < 3; c++) {
    const n = [1024, 2048, 4096][c], half = n / 2, asset = assets[n];
    const frame = new Float32Array(n), power = new Float32Array(half + 1);
    for (let t = 0; t < frames; t++) {
      if (t % 256 === 0) checkAbort();
      const source = t * 441 - half;
      const available = Math.min(n, audio.length + half - t * 441);
      const padLeft = n - available;
      for (let i = 0; i < n; i++) {
        const index = source + i - padLeft;
        frame[(i + half) % n] = i < padLeft || index < 0 || index >= audio.length ? 0 : Math.fround(audio[index] * asset.window[i]);
      }
      const {real, imag} = fft(frame);
      for (let k = 0; k <= half; k++) power[k] = Math.fround(Math.fround(real[k] * real[k]) + Math.fround(imag[k] * imag[k]));
      for (let m = 0; m < 80; m++) {
        let sum = 0;
        for (const [k, weight] of asset.mel[m]) sum += power[k] * weight;
        features[(t * 80 + m) * 3 + c] = Math.log(Math.fround(Math.fround(sum) + 1e-16));
      }
    }
  }
  return {data: features, frames};
}

export function validateFrontend(assets) {
  for (const n of [1024, 2048, 4096]) {
    const value = assets?.[n];
    if (!Array.isArray(value?.window) || value.window.length !== n || !value.window.every(Number.isFinite) || !Array.isArray(value.mel) || value.mel.length !== 80) throw new Error('Invalid DDC frontend assets');
    for (const row of value.mel) {
      if (!Array.isArray(row) || !row.every(pair => Array.isArray(pair) && pair.length === 2 && Number.isInteger(pair[0]) && pair[0] >= 0 && pair[0] <= n / 2 && Number.isFinite(pair[1]))) throw new Error('Invalid DDC mel filter');
    }
  }
  return assets;
}

export function pickOnsets(salience, threshold = DEFAULT_THRESHOLD) {
  const smooth = new Float64Array(salience.length), weights = [0.08, 0.54, 1, 0.54, 0.08], frames = [];
  for (let i = 0; i < salience.length; i++) {
    for (let k = 0; k < 5; k++) {
      const j = i + k - 2;
      if (j >= 0 && j < salience.length) smooth[i] += salience[j] * weights[k];
    }
  }
  for (let i = 0; i < salience.length; i++) {
    if (smooth[i] >= smooth[Math.max(0, i - 1)] && smooth[i] >= smooth[Math.min(salience.length - 1, i + 1)] && salience[i] >= threshold) frames.push(i);
  }
  return {onsetFrames: frames, onsets: frames.map(frame => frame / FRAME_RATE)};
}
