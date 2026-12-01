/** Pure measurements of rendered PCM for reading a mix without hearing it. Loudness and peaks come from `measureLoudness` of `@audiorective/analysis`. */

const seamSeconds = 0.002;
const contextSeconds = 0.05;
const minimumClick = 0.01;
const clickRatio = 4;

/** Compare the largest sample-to-sample step at `frame` with the steps around it. A large ratio suggests a click, or a hard attack placed there. */
export function measureSeam(
  channels: readonly Float32Array[],
  frame: number,
  sampleRate: number,
): { jump: number; localJump: number; hasClick: boolean } {
  const frames = channels[0]?.length ?? 0;
  const near = Math.max(1, Math.round(seamSeconds * sampleRate));
  const context = Math.round(contextSeconds * sampleRate);
  let jump = 0;
  let localJump = 0;
  for (let index = Math.max(1, frame - context); index < Math.min(frames, frame + context); index++) {
    let step = 0;
    for (const channel of channels) step = Math.max(step, Math.abs(channel[index] - channel[index - 1]));
    if (Math.abs(index - frame) <= near) jump = Math.max(jump, step);
    else localJump = Math.max(localJump, step);
  }
  return { jump, localJump, hasClick: jump > minimumClick && jump > localJump * clickRatio };
}
