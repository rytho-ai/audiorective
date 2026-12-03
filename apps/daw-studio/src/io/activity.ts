/** The activity history: every toast (status, warning, error) and Workspace warning, newest last, kept for the session. */
import { cell } from "@audiorective/core";

export type ActivityKind = "info" | "ok" | "warn" | "error";

export interface ActivityEntry {
  id: number;
  /** Wall-clock time (ms since epoch). */
  at: number;
  kind: ActivityKind;
  message: string;
  /** Stable cause of a Workspace warning (`device.load-failed`...); absent for toasts. */
  code?: string;
}

export const ACTIVITY_LIMIT = 200;

let next = 1;
/** The last ACTIVITY_LIMIT entries, oldest first. */
export const activity = cell<ActivityEntry[]>([]);
/** Entries added since the log was last read (the activity button's badge); only warnings and errors count. */
export const activityUnread = cell(0);

/** Records one line in the history. A repeat of the previous message within a second is dropped (retries and double events). */
export function logActivity(message: string, kind: ActivityKind = "info", meta: { code?: string; at?: number } = {}): void {
  const text = message.trim();
  if (!text) return;
  const list = activity.value;
  const last = list[list.length - 1];
  const now = meta.at ?? Date.now();
  if (last && last.message === text && last.kind === kind && now - last.at < 1000) return;
  activity.value = [...list, { id: next++, at: now, kind, message: text, ...(meta.code ? { code: meta.code } : {}) }].slice(-ACTIVITY_LIMIT);
  if (kind === "warn" || kind === "error") activityUnread.value += 1;
}

export function clearActivity(): void {
  activity.value = [];
  activityUnread.value = 0;
}
