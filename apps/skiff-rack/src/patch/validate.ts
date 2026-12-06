import { defaultValues, ROWS, ROW_CAPACITY, SPECS, type ModuleType } from "../modules/specs";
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
    return fail(`This is not a patch file: it is not valid JSON (${e instanceof Error ? e.message : String(e)}).`);
  }
  return checkPatch(raw);
}

/** check a value that should be a patch; returns a clean copy (defaults filled in, slots renumbered) or the reason it is refused */
export function checkPatch(raw: unknown): Loaded {
  if (!isObj(raw)) return fail("This is not a patch file: the top level is not an object.");
  if (raw.format !== FORMAT) return fail(`This is not a RACK patch: its format is ${JSON.stringify(raw.format ?? null)}, not "${FORMAT}".`);
  if (!int(raw.version) || raw.version < 1) return fail(`The patch has no valid format version (found ${JSON.stringify(raw.version ?? null)}).`);
  if (raw.version > FORMAT_VERSION)
    return fail(
      `This patch was made by a newer RACK (format version ${raw.version}). This RACK reads up to version ${FORMAT_VERSION}, so it will not open it.`,
    );
  if (typeof raw.name !== "string") return fail('The patch has no "name".');
  const set = raw.settings;
  if (!isObj(set) || !num(set.tempo) || !num(set.clockRun))
    return fail('The patch settings are broken: "settings" needs numbers "tempo" and "clockRun".');
  if (set.tempo < 20 || set.tempo > 400) return fail(`The tempo ${set.tempo} is outside 20 to 400 BPM.`);
  if (!Array.isArray(raw.modules)) return fail('The patch has no "modules" list.');
  if (!Array.isArray(raw.cables)) return fail('The patch has no "cables" list.');

  const modules: PatchData["modules"] = [];
  const ids = new Set<string>();
  for (const [n, m] of raw.modules.entries()) {
    if (!isObj(m) || typeof m.id !== "string" || !m.id) return fail(`Module ${n + 1} has no id.`);
    if (ids.has(m.id)) return fail(`Two modules have the id ${m.id}.`);
    ids.add(m.id);
    if (typeof m.type !== "string" || !(m.type in SPECS)) return fail(`Module ${m.id} has the unknown type ${JSON.stringify(m.type)}.`);
    const type = m.type as ModuleType;
    if (!int(m.row) || m.row < 0 || m.row >= ROWS)
      return fail(`Module ${m.id} sits in row ${JSON.stringify(m.row)}; the case has rows 0 to ${ROWS - 1}.`);
    if (!int(m.slot) || m.slot < 0) return fail(`Module ${m.id} has a broken slot.`);
    if (!isObj(m.values)) return fail(`Module ${m.id} has no "values".`);
    const spec = SPECS[type];
    const values: Record<string, number> = { ...defaultValues(type) };
    for (const [k, v] of Object.entries(m.values)) {
      const d = spec.params.find((x) => x.id === k);
      if (!d) return fail(`Module ${m.id} (${spec.title}) has no knob "${k}".`);
      if (!num(v)) return fail(`${spec.title} ${m.id}: the value of "${k}" is not a number.`);
      if (v < d.min - 1e-9 || v > d.max + 1e-9) return fail(`${spec.title} ${m.id}: "${k}" is ${v}, outside its range ${d.min} to ${d.max}.`);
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
    if (w > ROW_CAPACITY) return fail(`Row ${r + 1} is ${w} px wide; the case holds ${ROW_CAPACITY}.`);
  }

  // cables go through the same rule as a cable made by hand (jacks exist, output to input, no loop without an ECHO)
  const scratch = new PatchStore({ ...emptyPatch(raw.name), modules: structuredClone(modules) });
  const cables: PatchData["cables"] = [];
  const cids = new Set<string>();
  for (const [n, c] of raw.cables.entries()) {
    if (!isObj(c) || typeof c.id !== "string" || !c.id) return fail(`Cable ${n + 1} has no id.`);
    if (cids.has(c.id)) return fail(`Two cables have the id ${c.id}.`);
    cids.add(c.id);
    const ref = (x: unknown) => (isObj(x) && typeof x.module === "string" && typeof x.jack === "string" ? { module: x.module, jack: x.jack } : null);
    const from = ref(c.from),
      to = ref(c.to);
    if (!from || !to) return fail(`Cable ${c.id} needs "from" and "to" with a module and a jack.`);
    if (typeof c.color !== "string") return fail(`Cable ${c.id} has no colour.`);
    if (c.depth !== undefined && !num(c.depth)) return fail(`Cable ${c.id}: "depth" is not a number.`);
    const r = scratch.dispatch({ type: "connect", from, to, id: c.id, color: c.color, depth: c.depth });
    if (!r.ok) return fail(`Cable ${c.id} (${from.module}.${from.jack} to ${to.module}.${to.jack}) is refused: ${r.why}`);
    cables.push({ id: c.id, from, to, color: c.color, ...(c.depth !== undefined && c.depth !== 1 ? { depth: c.depth } : {}) });
  }

  const midiMap: MidiBinding[] = [];
  if (raw.midiMap !== undefined) {
    if (!Array.isArray(raw.midiMap)) return fail('"midiMap" is not a list.');
    for (const b of raw.midiMap) {
      if (!isObj(b) || typeof b.module !== "string" || typeof b.param !== "string" || !int(b.cc) || !int(b.channel))
        return fail("A MIDI map entry is broken: it needs a module, a knob, a controller number and a channel.");
      const m = modules.find((x) => x.id === b.module);
      if (!m || !SPECS[m.type].params.some((d) => d.id === b.param))
        return fail(`The MIDI map points at ${b.module}.${b.param}, which does not exist.`);
      if (b.cc < 0 || b.cc > 127 || b.channel < -1 || b.channel > 15)
        return fail(`The MIDI map entry for ${b.module}.${b.param} has a controller or channel out of range.`);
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
