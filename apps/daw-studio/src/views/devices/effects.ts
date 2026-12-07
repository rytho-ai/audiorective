// Shared effect operations for the mixer strips, the device panel and the sound browser.
// Every structural change goes through project.edit + setTrackEffects: one Undo step each.
import { cell } from "@audiorective/core";
import type { Project, ProjectTrack, EffectSlot } from "@audiorective/daw/project";
import type { App } from "../../app";
import { t, type MsgId } from "../../i18n";
import { DUCKER_ID, duckerEffect } from "./ducker";

export type EffectType = "eq" | "compressor" | "limiter" | "reverb" | "delay" | "filter";

/** `label` is the name in the current language (a getter, so menus built later pick up a language change); `en` is the standard English name. */
export const EFFECT_TYPES: ReadonlyArray<{ type: EffectType; readonly label: string; en: string }> = (
  [
    ["eq", "EQ"],
    ["compressor", "Compressor"],
    ["limiter", "Limiter"],
    ["reverb", "Reverb"],
    ["delay", "Delay"],
    ["filter", "Filter"],
  ] as const
).map(([type, en]) => ({
  type,
  en,
  get label() {
    return t(`devices.fx.${type}` as MsgId);
  },
}));

export const effectLabel = (type: string) => (type === "rack" ? t("devices.fx.rack") : (EFFECT_TYPES.find((e) => e.type === type)?.label ?? type));

/** Parameter id -> name in the current language; undefined when the id has no catalogue entry (the library's own name is shown). */
export function paramName(id: string): string | undefined {
  const band = /^band(\d+)\.(frequency|gain|q)$/.exec(id);
  if (band)
    return t("devices.param.band", {
      n: Number(band[1]) + 1,
      what: band[2] === "frequency" ? t("devices.param.frequency") : band[2] === "gain" ? t("devices.param.gain") : "Q",
    });
  const key = `devices.param.${id}`;
  return PARAM_IDS.has(id) ? t(key as MsgId) : undefined;
}
const PARAM_IDS = new Set([
  "wet",
  "depth",
  "frequency",
  "q",
  "mode",
  "delayTime",
  "feedback",
  "threshold",
  "ratio",
  "knee",
  "attack",
  "release",
  "decay",
  "preDelay",
]);

/** The bus every strip ultimately feeds: it carries the master limiter (the master itself has no effects). */
export const MAIN_BUS_ID = "bus-main";

/** The insert opened in the device panel (page state, not saved). */
export const selectedInsert = cell<{ trackId: string; slotId: string } | null>(null);

/** A fresh slot of a type with documented starting values. */
export function makeSlot(type: EffectType, taken: ReadonlySet<string>): EffectSlot {
  let n = 1;
  while (taken.has(`${type}${n}`)) n++;
  const id = `${type}${n}`;
  switch (type) {
    case "eq":
      return {
        id,
        type,
        enabled: true,
        wet: 1,
        bands: [
          { frequency: 120, gain: 0, q: 0.8 },
          { frequency: 1000, gain: 0, q: 1 },
          { frequency: 6000, gain: 0, q: 0.8 },
        ],
      };
    case "compressor":
      return { id, type, enabled: true, wet: 1, threshold: -24, ratio: 4, knee: 6, attack: 0.003, release: 0.25 };
    case "limiter":
      return { id, type, enabled: true, wet: 1, threshold: -1, release: 0.05 };
    case "reverb":
      return { id, type, enabled: true, wet: 0.3, decay: 1.5, preDelay: 0.01 };
    case "delay":
      return { id, type, enabled: true, wet: 0.3, delayTime: 0.25, feedback: 0.3 };
    case "filter":
      return { id, type, enabled: true, wet: 1, mode: "lowpass", frequency: 4000, q: 0.7 };
  }
}

const trackOf = (project: Project, trackId: string): ProjectTrack | undefined => project.tracks.find((t) => t.id === trackId);

function write(app: App, trackId: string, label: string, next: EffectSlot[]) {
  app.project.edit(label, () => app.project.setTrackEffects(trackId, next), { author: app.author });
}

export function addEffect(app: App, trackId: string, type: EffectType, at?: number): string | undefined {
  const track = trackOf(app.project, trackId);
  if (!track) return undefined;
  const slot = makeSlot(type, new Set(track.effects.map((e) => e.id)));
  const next = [...track.effects];
  next.splice(at ?? next.length, 0, slot);
  write(app, trackId, t("devices.undo.add", { effect: effectLabel(type) }), next);
  selectedInsert.value = { trackId, slotId: slot.id };
  return slot.id;
}

export function removeEffect(app: App, trackId: string, slotId: string) {
  const track = trackOf(app.project, trackId);
  const slot = track?.effects.find((e) => e.id === slotId);
  if (!track || !slot) return;
  write(
    app,
    trackId,
    t("devices.undo.remove", { effect: slotLabel(slot) }),
    track.effects.filter((e) => e.id !== slotId),
  );
  if (selectedInsert.value?.slotId === slotId) selectedInsert.value = null;
}

/** Move a slot to `to` (clamped). */
export function moveEffect(app: App, trackId: string, slotId: string, to: number) {
  const track = trackOf(app.project, trackId);
  if (!track) return;
  const from = track.effects.findIndex((e) => e.id === slotId);
  const target = Math.max(0, Math.min(track.effects.length - 1, to));
  if (from < 0 || from === target) return;
  const next = [...track.effects];
  const [slot] = next.splice(from, 1);
  next.splice(target, 0, slot!);
  write(app, trackId, t("devices.undo.reorder", { effect: slotLabel(slot!) }), next);
}

export function toggleBypass(app: App, trackId: string, slotId: string) {
  const track = trackOf(app.project, trackId);
  const slot = track?.effects.find((e) => e.id === slotId);
  if (!track || !slot) return;
  write(
    app,
    trackId,
    t(slot.enabled ? "devices.undo.bypass" : "devices.undo.enable", { effect: slotLabel(slot) }),
    track.effects.map((e) => (e.id === slotId ? { ...e, enabled: !e.enabled } : e)),
  );
}

/** Open an insert in the device panel and select its track. */
export function openInsert(app: App, trackId: string, slotId: string | null) {
  app.ui.selectedTrackId.value = trackId;
  selectedInsert.value = slotId ? { trackId, slotId } : null;
  app.ui.dock.value = "devices";
}

/** The name of an insert in the current language: a built-in kind by its label, the Ducker by its name, another custom effect by its ID. */
export const slotLabel = (slot: EffectSlot): string =>
  slot.type === "custom" ? (slot.effect === DUCKER_ID ? t("devices.fx.ducker") : slot.effect) : effectLabel(slot.type);

/** Adds a Ducker insert at the end of a track's chain (one Undo step) and selects it. */
export function addDucker(app: App, trackId: string): string | undefined {
  const track = trackOf(app.project, trackId);
  if (!track) return undefined;
  const taken = new Set(track.effects.map((e) => e.id));
  let n = 1;
  while (taken.has(`ducker${n}`)) n++;
  const slot = duckerEffect.slot({ id: `ducker${n}` });
  write(app, trackId, t("devices.undo.add", { effect: t("devices.fx.ducker") }), [...track.effects, slot]);
  selectedInsert.value = { trackId, slotId: slot.id };
  return slot.id;
}
