import type { Messages } from "../types";
import type { activity as zh } from "../zh/activity";

/** English messages: activity log. */
export const activity: Messages<typeof zh> = {
  "activity.button": "Activity",
  "activity.title": "Activity log",
  "activity.unread": "Activity log, {n} unread warnings or errors",
  "activity.idle": "Ready",
  "activity.clear": "Clear",
  "activity.empty": "Nothing logged yet. Results, warnings and errors of what you do appear here; try playing or editing something.",
  "activity.kind.info": "Info",
  "activity.kind.ok": "Done",
  "activity.kind.warn": "Warning",
  "activity.kind.error": "Error",
};
