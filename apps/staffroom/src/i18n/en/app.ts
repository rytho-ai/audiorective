import type { Messages } from "../types";
import type { app as zh } from "../zh/app";

/** English: startup, operations and parts. */
export const app: Messages<typeof zh> = {
  "room.bus": "Room",
  "op.mark": "Mark",
  "op.repeat": "Repeat marks",
  "op.tempo": "Tempo",
  "op.writeRange": "Rewrite measures",
  "op.drumPattern": "Write drum pattern",
  "op.meter": "Time signature",
  "op.key": "Key",
  "op.title": "Title",
  "op.measures": "Measure count",
  "op.spelling": "Spelling",
  "op.voice": "Voice",
  "op.notation": "Notation",
  "top.loadingProgress": "Loading sounds {done}/{total}",
  "app.playbackFailed": "Playback setup failed: {why}",
  "app.soundsFailed": "The sounds failed to load: {why}",
};
