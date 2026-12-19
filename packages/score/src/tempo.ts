/** The tempo the score offers: quarter notes per minute. Pure. */
/** The slowest tempo score accepts, in quarter notes per minute. */
export const MIN_BPM = 30;
/** The fastest tempo score accepts, in quarter notes per minute. */
export const MAX_BPM = 240;

/** Why `bpm` is not a tempo the score takes, or null. */
export const checkBpm = (bpm: unknown): string | null =>
  typeof bpm === "number" && Number.isFinite(bpm) && bpm >= MIN_BPM && bpm <= MAX_BPM
    ? null
    : `The tempo must be a number from ${MIN_BPM} to ${MAX_BPM} quarter notes per minute, not ${String(bpm)}.`;

/** The tempo as a person types it, kept inside the range and to one decimal. */
export const clampBpm = (bpm: number): number => Math.round(Math.min(MAX_BPM, Math.max(MIN_BPM, bpm)) * 10) / 10;

/** "88" or "120.5": no trailing zero. */
export const bpmText = (bpm: number): string => String(Math.round(bpm * 10) / 10);
