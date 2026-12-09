/** Move an AudioParam to `value` without a step: set outright the first time, glide afterwards. */
export function glide(param: AudioParam, context: BaseAudioContext, value: number, first: boolean, seconds = 0.012): void {
  if (first) {
    param.value = value;
    return;
  }
  const now = context.currentTime;
  param.cancelScheduledValues(now);
  param.setTargetAtTime(value, now, seconds / 3);
}
