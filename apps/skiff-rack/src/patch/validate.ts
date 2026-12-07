import { defaultValues, ROWS, ROW_CAPACITY, SPECS, type ModuleType } from "../modules/specs";
import { t } from "../i18n";
import { PatchStore, emptyPatch, type MidiBinding, type PatchData } from "./patch";

/**
 * The patch file: the `PatchData` object as JSON, nothing wrapped around it. `format` names it, `version` is the version of its shape.
 * RACK reads versions up to FORMAT_VERSION; a file from a newer RACK is refused with the reason instead of being half understood.
 * The same checks guard every way a patch comes in (a file, the browser's storage, and later MCP).
 */
export const FORMAT = "audiorective-rack";
export const FORMAT_VERSION = 1;

export type Loaded = { ok: true; patch: PatchData } | { ok: false; why: string };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const int = (v: unknown): v is number => num(v) && Number.isInteger(v);
const fail = (why: string): Loaded => ({ ok: false, why });

/** parse the text of a patch file */
export function parsePatchText(text: string): Loaded {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return fail(t("validate.json", { why: e instanceof Error ? e.message : String(e) }));
  }
  return checkPatch(raw);
}

/** check a value that should be a patch; returns a clean copy (defaults filled in, slots renumbered) or the reason it is refused */
export function checkPatch(raw: unknown): Loaded {
  if (!isObj(raw)) return fail(t("validate.notObject"));
  if (raw.format !== FORMAT) return fail(t("validate.format", { found: JSON.stringify(raw.format ?? null), expected: FORMAT }));
  if (!int(raw.version) || raw.version < 1) return fail(t("validate.noVersion", { found: JSON.stringify(raw.version ?? null) }));
  if (raw.version > FORMAT_VERSION) return fail(t("validate.newer", { version: raw.version, max: FORMAT_VERSION }));
  if (typeof raw.name !== "string") return fail(t("validate.noName"));
  const set = raw.settings;
  if (!isObj(set) || !num(set.tempo) || !num(set.clockRun)) return fail(t("validate.settings"));
  if (set.tempo < 20 || set.tempo > 400) return fail(t("validate.tempo", { tempo: set.tempo }));
  if (!Array.isArray(raw.modules)) return fail(t("validate.noModules"));
  if (!Array.isArray(raw.cables)) return fail(t("validate.noCables"));

  const modules: PatchData["modules"] = [];
  const ids = new Set<string>();
  for (const [n, m] of raw.modules.entries()) {
    if (!isObj(m) || typeof m.id !== "string" || !m.id) return fail(t("validate.moduleNoId", { n: n + 1 }));
    if (ids.has(m.id)) return fail(t("validate.moduleDupId", { id: m.id }));
    ids.add(m.id);
    if (typeof m.type !== "string" || !(m.type in SPECS)) return fail(t("validate.moduleType", { id: m.id, type: JSON.stringify(m.type) }));
    const type = m.type as ModuleType;
    if (!int(m.row) || m.row < 0 || m.row >= ROWS) return fail(t("validate.moduleRow", { id: m.id, row: JSON.stringify(m.row), max: ROWS - 1 }));
    if (!int(m.slot) || m.slot < 0) return fail(t("validate.moduleSlot", { id: m.id }));
    if (!isObj(m.values)) return fail(t("validate.moduleValues", { id: m.id }));
    const spec = SPECS[type];
    const values: Record<string, number> = { ...defaultValues(type) };
    for (const [k, v] of Object.entries(m.values)) {
      const d = spec.params.find((x) => x.id === k);
      if (!d) return fail(t("validate.moduleKnob", { id: m.id, title: spec.title, knob: k }));
      if (!num(v)) return fail(t("validate.valueNaN", { title: spec.title, id: m.id, knob: k }));
      if (v < d.min - 1e-9 || v > d.max + 1e-9)
        return fail(t("validate.valueRange", { title: spec.title, id: m.id, knob: k, value: v, min: d.min, max: d.max }));
      values[k] = v;
    }
    modules.push({ id: m.id, type, row: m.row, slot: m.slot, values });
  }
  // rows in order, slots renumbered from 0, every row within the case
  modules.sort((a, b) => a.row - b.row || a.slot - b.slot);
  for (let r = 0; r < ROWS; r++) {
    const row = modules.filter((m) => m.row === r);
    row.forEach((m, i) => (m.slot = i));
    const w = row.reduce((s, m) => s + SPECS[m.type].width, 0);
    if (w > ROW_CAPACITY) return fail(t("validate.rowWidth", { row: r + 1, w, max: ROW_CAPACITY }));
  }

  // cables go through the same rule as a cable made by hand (jacks exist, output to input, no loop without an ECHO)
  const scratch = new PatchStore({ ...emptyPatch(raw.name), modules: structuredClone(modules) });
  const cables: PatchData["cables"] = [];
  const cids = new Set<string>();
  for (const [n, c] of raw.cables.entries()) {
    if (!isObj(c) || typeof c.id !== "string" || !c.id) return fail(t("validate.cableNoId", { n: n + 1 }));
    if (cids.has(c.id)) return fail(t("validate.cableDupId", { id: c.id }));
    cids.add(c.id);
    const ref = (x: unknown) => (isObj(x) && typeof x.module === "string" && typeof x.jack === "string" ? { module: x.module, jack: x.jack } : null);
    const from = ref(c.from),
      to = ref(c.to);
    if (!from || !to) return fail(t("validate.cableEnds", { id: c.id }));
    if (typeof c.color !== "string") return fail(t("validate.cableColor", { id: c.id }));
    if (c.depth !== undefined && !num(c.depth)) return fail(t("validate.cableDepth", { id: c.id }));
    const r = scratch.dispatch({ type: "connect", from, to, id: c.id, color: c.color, depth: c.depth });
    if (!r.ok)
      return fail(t("validate.cableRefused", { id: c.id, from: `${from.module}.${from.jack}`, to: `${to.module}.${to.jack}`, why: r.why ?? "" }));
    cables.push({ id: c.id, from, to, color: c.color, ...(c.depth !== undefined && c.depth !== 1 ? { depth: c.depth } : {}) });
  }

  const midiMap: MidiBinding[] = [];
  if (raw.midiMap !== undefined) {
    if (!Array.isArray(raw.midiMap)) return fail(t("validate.midiList"));
    for (const b of raw.midiMap) {
      if (!isObj(b) || typeof b.module !== "string" || typeof b.param !== "string" || !int(b.cc) || !int(b.channel))
        return fail(t("validate.midiEntry"));
      const m = modules.find((x) => x.id === b.module);
      if (!m || !SPECS[m.type].params.some((d) => d.id === b.param)) return fail(t("validate.midiTarget", { target: `${b.module}.${b.param}` }));
      if (b.cc < 0 || b.cc > 127 || b.channel < -1 || b.channel > 15) return fail(t("validate.midiRange", { target: `${b.module}.${b.param}` }));
      midiMap.push({ module: b.module, param: b.param, cc: b.cc, channel: b.channel });
    }
  }

  return {
    ok: true,
    patch: {
      format: FORMAT,
      version: FORMAT_VERSION,
      name: raw.name.trim() || "Untitled",
      settings: { tempo: set.tempo, clockRun: set.clockRun >= 0.5 ? 1 : 0 },
      modules,
      cables,
      midiMap,
    },
  };
}
