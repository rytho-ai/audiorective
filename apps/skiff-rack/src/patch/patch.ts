import { defaultValues, SPECS, ROWS, ROW_CAPACITY, type ModuleType } from "../modules/specs";
import { PatchHistory } from "./history";

/**
 * The patch is data: one plain object. The rack view and the audio engine both read it, and every edit is a
 * named command on it (mouse, keyboard, MIDI, undo, file open and MCP all go through `PatchStore.dispatch`).
 * A later block-grid app can read the same object.
 */
export interface JackRef {
  module: string;
  jack: string;
}
export interface ModuleData {
  id: string;
  type: ModuleType;
  /** which row of the case, and the place in that row (low first) */
  row: number;
  slot: number;
  values: Record<string, number>;
}
export interface CableData {
  id: string;
  from: JackRef;
  to: JackRef;
  color: string;
}
/** a knob that follows a MIDI controller: `cc` 0..127 on `channel` 0..15 (-1: any channel) sets the knob across its whole travel */
export interface MidiBinding {
  module: string;
  param: string;
  cc: number;
  channel: number;
}
export interface PatchData {
  format: "audiorective-rack";
  version: 1;
  name: string;
  /** the global clock: one tempo (BPM) and whether it runs (1 or 0); CLOCK modules, the toolbar readout and every global knob show these */
  settings: { tempo: number; clockRun: number };
  modules: ModuleData[];
  cables: CableData[];
  /** MIDI learn bindings, saved with the patch (absent in a patch made before P4) */
  midiMap?: MidiBinding[];
}

export const CABLE_COLORS = ["#d2202a", "#e9c21a", "#1b6fd0", "#f2f2ee", "#16a34a", "#e8791e", "#2a2a2c"];

export type Command =
  | { type: "addModule"; moduleType: ModuleType; id?: string; row?: number; slot?: number; values?: Record<string, number> }
  | { type: "removeModule"; id: string }
  | { type: "moveModule"; id: string; row: number; slot: number }
  | { type: "connect"; from: JackRef; to: JackRef; id?: string; color?: string }
  | { type: "disconnect"; id: string }
  | { type: "moveCable"; id: string; from?: JackRef; to?: JackRef }
  | { type: "clearCables" }
  | { type: "setValue"; module: string; param: string; value: number }
  | { type: "setCableColor"; id: string; color: string }
  | { type: "setSetting"; key: "tempo" | "clockRun"; value: number }
  | { type: "setMidiBinding"; module: string; param: string; binding: { cc: number; channel: number } | null }
  | { type: "setName"; name: string }
  /** replace the whole patch. `keep` (undo, redo): the engine keeps the modules whose id and type are unchanged and only adjusts what differs, so the sound goes on */
  | { type: "loadPatch"; patch: PatchData; keep?: boolean };

export interface CommandResult {
  ok: boolean;
  /** plain-language reason when a command is refused */
  why?: string;
  id?: string;
}

export const emptyPatch = (name = "Untitled"): PatchData => ({
  format: "audiorective-rack",
  version: 1,
  name,
  settings: { tempo: 120, clockRun: 1 },
  modules: [],
  cables: [],
  midiMap: [],
});

const jackDef = (ref: JackRef, patch: Readonly<PatchData>) => {
  const m = patch.modules.find((x) => x.id === ref.module);
  return m && SPECS[m.type].jacks.find((j) => j.id === ref.jack);
};
/** the sentence that refuses a loop with no delay in it; `titles` are the modules of the loop in order, starting at the one the cable leaves */
export function loopMessage(titles: string[]): string {
  return `That would make a loop (${[...titles, titles[0]!].join(" > ")}) with no delay in it. Web Audio cannot run such a loop: the spec silences it, and Chrome gives it one 3 ms step so it rings or runs away. Put an ECHO in the loop: a feedback loop needs a delay.`;
}

/**
 * The feedback rule over the patch data, for a patch no engine holds yet (file validation; with an engine the graph's `check` decides):
 * a cable from `from` to `to` closes a loop when every hop of the way back is delay-free, a hop being a cable or a module path that
 * does not hold a delay (`ModulePath.delays`, declared in `engine/defs.ts`). Returns the sentence, or null.
 */
function loopByPaths(patch: Readonly<PatchData>, cables: readonly CableData[], from: JackRef, to: JackRef): string | null {
  const next = new Map<string, string[]>();
  const hop = (a: string, b: string) => next.set(a, [...(next.get(a) ?? []), b]);
  for (const c of cables) hop(`${c.from.module}.${c.from.jack}`, `${c.to.module}.${c.to.jack}`);
  for (const m of patch.modules) for (const p of SPECS[m.type].paths) if (!p.delays) hop(`${m.id}.${p.from}`, `${m.id}.${p.to}`);
  const goal = `${from.module}.${from.jack}`;
  const seen = new Set<string>();
  const walk = (at: string, path: string[]): string[] | null => {
    if (at === goal) return path;
    if (seen.has(at)) return null;
    seen.add(at);
    for (const n of next.get(at) ?? []) {
      const r = walk(n, [...path, n]);
      if (r) return r;
    }
    return null;
  };
  const found = walk(`${to.module}.${to.jack}`, [`${to.module}.${to.jack}`]);
  if (!found) return null;
  // the modules on the way back, then rotated to start at the module the cable leaves
  const ids = found.map((n) => n.slice(0, n.lastIndexOf("."))).filter((id, i, a) => id !== a[i - 1]);
  const at = Math.max(0, ids.indexOf(from.module));
  const ring = [...ids.slice(at), ...ids.slice(0, at)];
  return loopMessage(ring.map((id) => SPECS[patch.modules.find((m) => m.id === id)!.type].title));
}

const rowWidth = (patch: Readonly<PatchData>, row: number) => patch.modules.filter((m) => m.row === row).reduce((w, m) => w + SPECS[m.type].width, 0);

type Listener = (cmd: Command, result: CommandResult) => void;

export class PatchStore {
  /**
   * The feedback rule, asked of the engine's graph (`RackEngine` sets it): a plain-language reason when a cable from `from` to `to` would
   * close a loop with no delay in it, else null. `ignore` is a cable being moved. Without an engine every cable is allowed.
   */
  loopCheck: ((from: JackRef, to: JackRef, ignore?: string) => string | null) | null = null;
  private _patch: PatchData;
  private listeners = new Set<Listener>();
  private seq = 0;
  readonly log: Command[] = [];
  /** undo and redo: every command except `setName` is a step (a knob drag is one) */
  readonly history = new PatchHistory(this);

  constructor(patch: PatchData = emptyPatch()) {
    this._patch = structuredClone(patch);
    this.seq = this.maxSeq();
  }
  get patch(): Readonly<PatchData> {
    return this._patch;
  }
  private maxSeq() {
    return Math.max(0, ...this._patch.modules.map((m) => +m.id.slice(1) || 0), ...this._patch.cables.map((c) => +c.id.slice(1) || 0));
  }
  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  module(id: string) {
    return this._patch.modules.find((m) => m.id === id);
  }
  /** the modules of one row in slot order */
  row(n: number): ModuleData[] {
    return this._patch.modules.filter((m) => m.row === n).sort((a, b) => a.slot - b.slot);
  }
  get rowCount() {
    return Math.max(2, ...this._patch.modules.map((m) => m.row + 1));
  }

  /** the MIDI binding of a knob, if it has one */
  binding(moduleId: string, paramId: string) {
    return this._patch.midiMap?.find((b) => b.module === moduleId && b.param === paramId);
  }

  /** the value of a knob: from the module, or from the settings for a knob of the global clock */
  value(moduleId: string, paramId: string): number {
    const m = this.module(moduleId);
    if (!m) return NaN;
    const d = SPECS[m.type].params.find((x) => x.id === paramId);
    if (d?.global) return this._patch.settings[d.global] ?? d.default;
    return m.values[paramId] ?? d?.default ?? NaN;
  }

  dispatch(cmd: Command): CommandResult {
    // a knob of the global clock is a setting, not a module value: the same command names it for every listener
    if (cmd.type === "setValue") {
      const { module, param, value } = cmd;
      const m = this.module(module);
      const g = m && SPECS[m.type].params.find((x) => x.id === param)?.global;
      if (g) cmd = { type: "setSetting", key: g, value };
    }
    const step = this.history.begin(cmd);
    const result = this.apply(cmd);
    this.history.end(step, result.ok);
    if (result.ok) {
      this.log.push(cmd);
      for (const l of this.listeners) l(cmd, result);
    }
    return result;
  }

  /** can a cable run from `from` to `to`? The reason is plain text for the person patching. `ignore` leaves one cable out (it is being moved). */
  checkConnect(from: JackRef, to: JackRef, ignore?: string): CommandResult {
    const p = this._patch;
    const ja = jackDef(from, p),
      jb = jackDef(to, p);
    const missing = (r: JackRef, d?: unknown) => {
      const m = p.modules.find((x) => x.id === r.module);
      if (d) return null;
      return m
        ? `${SPECS[m.type].title} ${r.module} has no jack "${r.jack}"; its jacks are: ${SPECS[m.type].jacks.map((j) => `${j.id} (${j.dir})`).join(", ")}`
        : `there is no module "${r.module}"; the modules are: ${p.modules.map((x) => `${x.id} (${SPECS[x.type].title})`).join(", ") || "none"}`;
    };
    if (!ja || !jb) return { ok: false, why: `that jack does not exist: ${(!ja && missing(from, ja)) || missing(to, jb)}` };
    if (ja.dir !== "out") return { ok: false, why: `a cable starts at an output jack, and ${from.module}.${from.jack} is an input` };
    if (jb.dir !== "in") return { ok: false, why: `a cable ends at an input jack, and ${to.module}.${to.jack} is an output` };
    const cables = p.cables.filter((c) => c.id !== ignore);
    if (cables.some((c) => c.from.module === from.module && c.from.jack === from.jack && c.to.module === to.module && c.to.jack === to.jack))
      return { ok: false, why: "these two jacks are already connected" };
    // the feedback rule: with an engine, its graph says (the library's `check`); a patch with no engine yet (a file being validated) is checked by the same rule over the modules' paths
    const loop = this.loopCheck ? this.loopCheck(from, to, ignore) : loopByPaths(p, cables, from, to);
    if (loop) return { ok: false, why: loop };
    return { ok: true };
  }

  /** where a new module of this type goes: the first row with room, in rack order (null when the rack is full) */
  firstFreeSpace(type: ModuleType): { row: number; slot: number } | null {
    for (let row = 0; row < ROWS; row++)
      if (rowWidth(this._patch, row) + SPECS[type].width <= ROW_CAPACITY) return { row, slot: this.row(row).length };
    return null;
  }

  /**
   * Put the modules of each row in order, then make every row fit the case: what overflows the end of a row is
   * pushed to the start of the next one. Returns false (and changes nothing) when even the last row would overflow.
   */
  private fit(order: string[][]): boolean {
    const w = (id: string) => SPECS[this.module(id)!.type].width;
    const rows = order.map((r) => [...r]);
    for (let r = 0; r < ROWS; r++) {
      let total = rows[r]!.reduce((s, id) => s + w(id), 0);
      while (total > ROW_CAPACITY && rows[r]!.length > 1) {
        const spill = rows[r]!.pop()!;
        total -= w(spill);
        if (r + 1 >= ROWS) return false;
        rows[r + 1]!.unshift(spill);
      }
      if (total > ROW_CAPACITY) return false;
    }
    rows.forEach((ids, r) =>
      ids.forEach((id, i) => {
        const m = this.module(id)!;
        m.row = r;
        m.slot = i;
      }),
    );
    return true;
  }

  private renumber(row: number) {
    this.row(row).forEach((m, i) => (m.slot = i));
  }

  private apply(cmd: Command): CommandResult {
    const p = this._patch;
    switch (cmd.type) {
      case "addModule": {
        const id = cmd.id ?? `m${++this.seq}`;
        if (this.module(id)) return { ok: false, why: `module ${id} already exists` };
        const where = cmd.row === undefined ? this.firstFreeSpace(cmd.moduleType) : { row: cmd.row, slot: cmd.slot ?? this.row(cmd.row).length };
        if (!where) return { ok: false, why: "The rack is full: there is no room for another module in either row. Remove one first." };
        const added: ModuleData = {
          id,
          type: cmd.moduleType,
          row: where.row,
          slot: where.slot,
          values: { ...defaultValues(cmd.moduleType), ...cmd.values },
        };
        const order = Array.from({ length: ROWS }, (_, r) => this.row(r).map((m) => m.id));
        order[where.row]!.splice(Math.min(where.slot, order[where.row]!.length), 0, id);
        p.modules.push(added);
        if (!this.fit(order)) {
          p.modules.pop();
          return { ok: false, why: "The rack is full: there is no room for that module. Remove one first." };
        }
        return { ok: true, id };
      }
      case "removeModule": {
        const m = this.module(cmd.id);
        if (!m) return { ok: false, why: `no module ${cmd.id}` };
        p.cables = p.cables.filter((c) => c.from.module !== m.id && c.to.module !== m.id);
        if (p.midiMap) p.midiMap = p.midiMap.filter((b) => b.module !== m.id);
        p.modules = p.modules.filter((x) => x !== m);
        this.renumber(m.row);
        return { ok: true };
      }
      case "moveModule": {
        const m = this.module(cmd.id);
        if (!m) return { ok: false, why: `no module ${cmd.id}` };
        const before = p.modules.map((x) => ({ x, row: x.row, slot: x.slot }));
        const order = Array.from({ length: ROWS }, (_, r) =>
          this.row(r)
            .filter((x) => x !== m)
            .map((x) => x.id),
        );
        const row = Math.max(0, Math.min(ROWS - 1, cmd.row));
        order[row]!.splice(Math.max(0, Math.min(cmd.slot, order[row]!.length)), 0, m.id);
        if (!this.fit(order)) {
          for (const b of before) ((b.x.row = b.row), (b.x.slot = b.slot));
          return { ok: false, why: "The rack is full: that row has no room for the module. Make space first." };
        }
        return { ok: true };
      }
      case "connect": {
        const check = this.checkConnect(cmd.from, cmd.to);
        if (!check.ok) return check;
        const id = cmd.id ?? `c${++this.seq}`;
        p.cables.push({
          id,
          from: { ...cmd.from },
          to: { ...cmd.to },
          color: cmd.color ?? CABLE_COLORS[(p.cables.length + this.seq) % CABLE_COLORS.length]!,
        });
        return { ok: true, id };
      }
      case "moveCable": {
        const c = p.cables.find((x) => x.id === cmd.id);
        if (!c) return { ok: false, why: `no cable ${cmd.id}` };
        const from = cmd.from ?? c.from,
          to = cmd.to ?? c.to;
        const check = this.checkConnect(from, to, c.id);
        if (!check.ok) return check;
        c.from = { ...from };
        c.to = { ...to };
        return { ok: true, id: c.id };
      }
      case "disconnect": {
        if (!p.cables.some((c) => c.id === cmd.id)) return { ok: false, why: `no cable ${cmd.id}` };
        p.cables = p.cables.filter((c) => c.id !== cmd.id);
        return { ok: true };
      }
      case "clearCables":
        if (!p.cables.length) return { ok: false, why: "there are no cables" };
        p.cables = [];
        return { ok: true };
      case "setValue": {
        const m = this.module(cmd.module);
        const d = m && SPECS[m.type].params.find((x) => x.id === cmd.param);
        if (!m || !d) return { ok: false, why: "no such knob" };
        m.values[cmd.param] = Math.min(d.max, Math.max(d.min, cmd.value));
        return { ok: true };
      }
      case "setMidiBinding": {
        const m = this.module(cmd.module);
        if (!m || !SPECS[m.type].params.some((x) => x.id === cmd.param)) return { ok: false, why: "no such knob" };
        // one controller drives one knob: binding a controller takes it from any knob that had it
        p.midiMap = (p.midiMap ?? []).filter(
          (b) =>
            !(b.module === cmd.module && b.param === cmd.param) && !(cmd.binding && b.cc === cmd.binding.cc && b.channel === cmd.binding.channel),
        );
        if (cmd.binding) p.midiMap.push({ module: cmd.module, param: cmd.param, ...cmd.binding });
        return { ok: true };
      }
      case "setCableColor": {
        const c = p.cables.find((x) => x.id === cmd.id);
        if (!c) return { ok: false, why: `no cable ${cmd.id}` };
        c.color = cmd.color;
        return { ok: true };
      }
      case "setSetting":
        p.settings[cmd.key] = cmd.key === "tempo" ? Math.min(400, Math.max(20, cmd.value)) : cmd.value >= 0.5 ? 1 : 0;
        return { ok: true };
      case "setName":
        p.name = cmd.name.trim() || "Untitled";
        return { ok: true };
      case "loadPatch":
        this._patch = structuredClone(cmd.patch);
        this.seq = this.maxSeq();
        return { ok: true };
    }
  }
}

/** the patch as text with its keys in a fixed order: two patches with the same content give the same text, whatever order the keys were written in */
export function patchKey(p: Readonly<PatchData>): string {
  const walk = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(walk)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, walk((v as Record<string, unknown>)[k])]),
          )
        : v;
  return JSON.stringify(walk(p));
}
