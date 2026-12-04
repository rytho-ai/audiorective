/**
 * What a MIDI Learn binding can drive. A control is named by a stable key ("track:keys:volume", "master:volume",
 * "device:<id>:<param>", "macro:<track>:<macro>"). A mounted knob / fader registers itself under its key (so any control
 * built with `mountControl` can be learned); the mixer-level keys also resolve without a view, so a binding works while
 * another view is open.
 */
import type { App } from "../app";
import { t } from "../i18n";
import { trackById, writeSend } from "../views/mixer/routing";

export interface MidiTarget {
  label: string;
  min: number;
  max: number;
  scale?: "linear" | "log";
  /** Direct read. */
  get(): number;
  /** Direct write (heard at once, no Undo step). */
  set(value: number): void;
  /** Label of the Undo step for one finished gesture. */
  undoLabel: string;
}

const mounted = new Map<string, MidiTarget[]>();

/** A mounted control offers itself as the target of `key`; returns the unregister function. */
export function registerTarget(key: string, target: MidiTarget): () => void {
  const list = mounted.get(key) ?? [];
  list.push(target);
  mounted.set(key, list);
  return () => {
    const now = mounted.get(key) ?? [];
    const i = now.indexOf(target);
    if (i >= 0) now.splice(i, 1);
    if (!now.length) mounted.delete(key);
  };
}

export function resolveTarget(app: App, key: string): MidiTarget | null {
  const live = mounted.get(key);
  if (live?.length) return live[live.length - 1]!;
  const project = app.project;
  const parts = key.split(":");
  if (parts[0] === "master" && parts[1] === "volume") {
    return {
      label: t("midi.target.master"),
      min: 0,
      max: 1.5,
      get: () => project.masterVolume,
      set: (v) => project.setMasterVolume(v),
      undoLabel: t("midi.target.masterUndo"),
    };
  }
  if (parts[0] !== "track" || !parts[1]) return null;
  const id = parts[1];
  const track = trackById(project, id);
  if (!track) return null;
  if (parts[2] === "volume")
    return {
      label: t("midi.target.volume", { name: track.name }),
      min: 0,
      max: 1.5,
      get: () => trackById(project, id)?.volume ?? 0,
      set: (v) => project.setTrackVolume(id, v),
      undoLabel: t("midi.target.volumeUndo"),
    };
  if (parts[2] === "pan")
    return {
      label: t("midi.target.pan", { name: track.name }),
      min: -1,
      max: 1,
      get: () => trackById(project, id)?.pan ?? 0,
      set: (v) => project.setTrackPan(id, v),
      undoLabel: t("midi.target.panUndo"),
    };
  if (parts[2] === "send" && parts[3]) {
    const bus = parts[3];
    return {
      label: t("midi.target.send", { name: track.name }),
      min: 0,
      max: 1,
      get: () => trackById(project, id)?.routing.sends.find((s) => s.busId === bus)?.gain ?? 0,
      set: (v) => writeSend(project, id, bus, v),
      undoLabel: t("midi.target.sendUndo"),
    };
  }
  return null;
}

/** The value a 7-bit CC means for a target (log targets, e.g. filter frequency, follow the knob's own curve). */
export function ccToValue(t: MidiTarget, cc: number): number {
  const f = Math.min(1, Math.max(0, cc / 127));
  if (t.scale === "log" && t.min > 0) return t.min * Math.pow(t.max / t.min, f);
  return t.min + f * (t.max - t.min);
}

/** Where a target's current value sits between its minimum and maximum, 0..1 (the inverse of `ccToValue`, on the same curve). */
export function valueToFraction(t: MidiTarget, value: number): number {
  const f = t.scale === "log" && t.min > 0 ? Math.log(Math.max(value, t.min) / t.min) / Math.log(t.max / t.min) : (value - t.min) / (t.max - t.min);
  return Math.min(1, Math.max(0, Number.isFinite(f) ? f : 0));
}
