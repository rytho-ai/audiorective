// What the patch card and the patch editor share: which patch is open, how a patch is read from the song, how a jack is coloured, and the knob maths.
import { cell } from "@audiorective/core";
import type { ModuleDescription } from "@audiorective/core";
import { effectDeviceId, patchDeviceId, type DeviceParameterRecord } from "@audiorective/daw/project";
import type { Patch } from "@audiorective/rack";
import type { App } from "../../app";
import { t, type MsgId } from "../../i18n";

/** What a patch is on: a rack insert (`slotId`) or the track's instrument (no slot). */
export type PatchTarget = Readonly<{ trackId: string; slotId?: string }>;
export type PatchData = Readonly<{ patch: Patch; parameters: readonly DeviceParameterRecord[] }>;
export type ParamDescription = ModuleDescription["params"][string];
export type JackDescription = ModuleDescription["jacks"][string];

/** The patch whose editor replaces the arrangement (page state, not saved). */
export const openPatch = cell<PatchTarget | null>(null);
export const samePatch = (a: PatchTarget | null, b: PatchTarget | null) => !!a && !!b && a.trackId === b.trackId && a.slotId === b.slotId;

/** A tracked read of the patch a target names in the song. */
export function patchDataOf(app: App, target: PatchTarget): PatchData | undefined {
  const track = app.project.tracks.find((item) => item.id === target.trackId);
  if (!track) return undefined;
  if (target.slotId === undefined) return track.patch ?? undefined;
  const slot = track.effects.find((item) => item.id === target.slotId);
  return slot?.type === "rack" ? slot : undefined;
}

/** The device ID the exposed parameters of a patch are addressed by. */
export const patchDevice = (target: PatchTarget): string =>
  target.slotId === undefined ? patchDeviceId(target.trackId) : effectDeviceId(target.trackId, target.slotId);

export const describeTypes = (app: App): Map<string, ModuleDescription> => new Map(app.ws.moduleCatalog.describe().map((m) => [m.type, m]));

/** The patch with one module param set. */
export function withModuleParam(patch: Patch, moduleId: string, name: string, value: number | string | boolean): Patch {
  return { ...patch, modules: patch.modules.map((m) => (m.id === moduleId ? { ...m, params: { ...m.params, [name]: value } } : m)) };
}

export const paramValue = (patch: Patch, moduleId: string, name: string, d: ParamDescription): number | string | boolean =>
  patch.modules.find((m) => m.id === moduleId)?.params?.[name] ?? d.default;

// ---- signals

export type Signal = "audio" | "pitch" | "gate" | "mod";
/** What a jack carries, from the module's own description: audio, or a control signal of a declared kind (pitch, gate) or else a modulation. */
export const signalOf = (j: JackDescription): Signal => (j.signal === "audio" ? "audio" : (j.kind ?? "mod"));
export const SIGNALS: readonly Signal[] = ["audio", "pitch", "gate", "mod"];
export const signalName = (s: Signal) => t(`devices.patch.legend.${s}` as MsgId);

// ---- the palette

/** The palette tab of a module type; the library has no categories, so the studio names them. */
const CATEGORY: Readonly<Record<string, string>> = {
  "audio-in": "io",
  "audio-out": "io",
  "midi-to-cv": "io",
  vco: "src",
  noise: "src",
  filter: "flt",
  vcf: "flt",
  env: "mod",
  lfo: "mod",
  vca: "amp",
};
export const CATEGORIES = ["io", "src", "flt", "mod", "amp", "other"] as const;
export const categoryOf = (type: string): (typeof CATEGORIES)[number] => (CATEGORY[type] ?? "other") as (typeof CATEGORIES)[number];

/** Why a module type cannot be added to this patch now, or `""`. */
export function tileReason(type: string, patch: Patch, instrument: boolean): string {
  const single = type === "audio-in" || type === "audio-out" || type === "midi-to-cv";
  if (single && patch.modules.some((m) => m.type === type)) return t("devices.patch.tile.single");
  if (type === "audio-in" && instrument) return t("devices.patch.tile.noAudioIn");
  if (type === "midi-to-cv" && !instrument) return t("devices.patch.tile.noMidi");
  if (type === "filter" && instrument) return t("devices.patch.tile.useVcf");
  if (type === "vcf" && !instrument) return t("devices.patch.tile.useFilter");
  return "";
}

// ---- reachability

/** Why no sound reaches Audio Out (a message id), or `undefined` when something does. */
export function silentReason(patch: Patch, descriptions: Map<string, ModuleDescription>): MsgId | undefined {
  const outs = patch.modules.filter((m) => m.type === "audio-out");
  if (!outs.length) return "devices.patch.why.noOut";
  const jackOf = (ref: string) => {
    const [id, name] = [ref.slice(0, ref.indexOf(".")), ref.slice(ref.indexOf(".") + 1)];
    const m = patch.modules.find((x) => x.id === id);
    return m ? { m, jack: descriptions.get(m.type)?.jacks[name] } : undefined;
  };
  const seen = new Set<string>();
  const queue = outs.map((m) => m.id);
  let fed = false;
  let source = false;
  while (queue.length) {
    const id = queue.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const c of patch.cables) {
      if (c.to.slice(0, c.to.indexOf(".")) !== id) continue;
      const to = jackOf(c.to);
      const from = jackOf(c.from);
      if (!to?.jack || !from?.jack || to.jack.signal !== "audio") continue;
      fed = true;
      const ins = Object.values(descriptions.get(from.m.type)?.jacks ?? {}).filter((j) => j.direction === "in" && j.signal === "audio");
      if (from.m.type === "audio-in" || !ins.length) source = true;
      queue.push(from.m.id);
    }
  }
  if (!fed) return "devices.patch.why.outEmpty";
  return source ? undefined : "devices.patch.why.noSource";
}

// ---- knob maths

export const toNorm = (d: ParamDescription, v: number) =>
  d.scale === "log" ? Math.log(v / d.min!) / Math.log(d.max! / d.min!) : (v - d.min!) / (d.max! - d.min!);
export function fromNorm(d: ParamDescription, n: number): number {
  n = Math.min(1, Math.max(0, n));
  let v = d.scale === "log" ? d.min! * Math.pow(d.max! / d.min!, n) : d.min! + n * (d.max! - d.min!);
  if (d.step) v = Math.round(v / d.step) * d.step;
  return v;
}
export const angleOf = (d: ParamDescription, v: number) => -135 + 270 * Math.min(1, Math.max(0, toNorm(d, v)));
export function formatValue(d: Pick<ParamDescription, "unit" | "step">, v: number): string {
  switch (d.unit) {
    case "Hz":
      return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz` : `${v >= 100 ? v.toFixed(0) : v.toFixed(2)} Hz`;
    case "s":
      return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
    case "cent":
      return `${Math.round(v)} ct`;
    case "dB":
      return `${v.toFixed(1)} dB`;
    case "st":
      return `${Math.round(v)} st`;
    case "°":
      return `${Math.round(v)}°`;
    default:
      return d.step === 1 ? String(Math.round(v)) : v.toFixed(2);
  }
}
