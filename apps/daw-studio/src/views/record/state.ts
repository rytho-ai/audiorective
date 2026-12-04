import { cell, effect } from "@audiorective/core";
import { settings } from "../../settings";

/** Shared record state: the transport button, the settings popover and the recorder all read these cells. */
export type RecordPhase = "idle" | "count-in" | "recording";
export type RecordSource = "mic" | "test";

export const recordPhase = cell<RecordPhase>("idle");
/** Where the next recording takes its signal from. Starts at (and follows) 設定 > 錄音 > 預設輸入來源; the popover can override it for now. */
export const recordSource = cell<RecordSource>(settings.defaultInput.value);
effect(() => void (recordSource.value = settings.defaultInput.value));
/** Count-in on/off: a view of 設定 > 錄音 > 預備拍 (bars; on = at least one bar, the last chosen length comes back when it is switched on again). */
let lastBars = Math.max(1, settings.countInBars.value);
export const recordCountIn = {
  get value(): boolean {
    return settings.countInBars.value > 0;
  },
  set value(on: boolean) {
    if (!on && settings.countInBars.value > 0) lastBars = settings.countInBars.value;
    settings.countInBars.value = on ? lastBars : 0;
  },
};
/** When the loop is on, keep every pass as a separate take (same cell as 設定 > 錄音). */
export const recordLoopTakes = settings.keepLoopTakes;
/** One line shown in the popover: what the last record action did or why it fell back. */
export const recordNote = cell("");
/** Elapsed seconds while recording (set by a timer; not tracked per frame). */
export const recordElapsed = cell(0);

/** Input-latency correction in ms applied to new MIDI and microphone takes (moves them earlier). 0–500. The cell is 設定 > 錄音; the popover edits the same value. */
export const recordLatencyMs = settings.recordLatencyMs;
export function setRecordLatencyMs(ms: number): void {
  recordLatencyMs.value = Number.isFinite(ms) ? Math.min(500, Math.max(0, Math.round(ms))) : 0;
}
