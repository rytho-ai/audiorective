import { SPECS } from "../modules/specs";
import type { Command, PatchData, PatchStore } from "./patch";
import { patchKey } from "./patch";
import { t } from "../i18n";

/**
 * Undo and redo for the patch. The patch is plain data, so a step is the whole patch as it was before the command
 * (one `structuredClone`, a few KB). Undo loads that snapshot through the same `loadPatch` command every other source
 * uses, with `keep` so the engine only changes what differs and the sound goes on.
 *
 * Which commands are steps:
 * - every command that changes the patch: add, remove, move, connect, disconnect, move cable, clear cables, cable colour,
 *   knob values, the MIDI map, tempo and run (settings), and loads (New, Open, Import, Revert, a factory patch);
 * - NOT steps: `setName` (a name is not part of the sound; undo keeps the current name), and everything that is not a
 *   patch command at all: Start/Stop of the audio engine, notes played, the skin, cable style, lock and keys strip (view
 *   preferences), and the connection of MIDI devices.
 * - Commands that change nothing (a clamped value that stays, Clear with no cables) leave no step.
 * - A change that goes on (a knob drag, wheel notches, a tempo drag, a MIDI controller sweep) is one step: consecutive
 *   changes of the same knob merge while a gesture holds (`hold`) or when less than `MERGE_MS` passes between them.
 */
const MERGE_MS = 900;
const LIMIT = 300;

interface Step {
  /** the patch as it was before the command (for a redo entry: before the undo) */
  snap: PatchData;
  label: string;
  /** what the file layer knew before a load (which saved patch is open, the baseline of "edited"), restored with it */
  meta?: unknown;
}
interface Pending {
  step: Step | null;
  merge: boolean;
  key: string | null;
}

export class PatchHistory {
  private undos: Step[] = [];
  private redos: Step[] = [];
  private lastKey: string | null = null;
  private lastAt = 0;
  private held = false;
  private applying = false;
  private readonly listeners = new Set<() => void>();
  /** the file layer plugs in here so that undoing a load also brings back which saved patch was open */
  meta: { capture(): unknown; restore(m: unknown): void } | null = null;

  constructor(private readonly store: PatchStore) {}

  get canUndo() {
    return this.undos.length > 0;
  }
  get canRedo() {
    return this.redos.length > 0;
  }
  /** what undo would undo, for the tooltip */
  get undoLabel() {
    return this.undos.at(-1)?.label ?? null;
  }
  get redoLabel() {
    return this.redos.at(-1)?.label ?? null;
  }
  get depth() {
    return this.undos.length;
  }
  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private changed() {
    for (const l of this.listeners) l();
  }
  clear() {
    this.undos = [];
    this.redos = [];
    this.lastKey = null;
    this.changed();
  }
  /** a gesture (a knob drag) holds the current merge group open until `hold(false)`, however long the pointer rests */
  hold(on: boolean) {
    this.held = on;
    this.lastKey = null; // a gesture starts a step of its own and ends it on release
    this.lastAt = performance.now();
  }

  private keyOf(cmd: Command): string | null {
    switch (cmd.type) {
      case "setValue":
        return `v:${cmd.module}:${cmd.param}`;
      case "setSetting":
        return `s:${cmd.key}`;
      case "setCableColor":
        return `c:${cmd.id}`;
      default:
        return null;
    }
  }
  private title(id: string) {
    const m = this.store.module(id);
    return m ? SPECS[m.type].title : id;
  }
  private labelOf(cmd: Command): string {
    switch (cmd.type) {
      case "addModule":
        return t("history.add", { title: SPECS[cmd.moduleType].title });
      case "removeModule":
        return t("history.delete", { title: this.title(cmd.id) });
      case "moveModule":
        return t("history.move", { title: this.title(cmd.id) });
      case "connect":
        return t("history.connect");
      case "disconnect":
        return t("history.disconnect");
      case "moveCable":
        return t("history.moveCable");
      case "clearCables":
        return t("history.clearCables");
      case "setValue": {
        const m = this.store.module(cmd.module);
        const d = m && SPECS[m.type].params.find((x) => x.id === cmd.param);
        return t("history.setValue", { label: d?.label ?? cmd.param, title: this.title(cmd.module) });
      }
      case "setCableColor":
        return t("history.cableColor");
      case "setSetting":
        return cmd.key === "tempo" ? t("history.tempo") : t("history.clockRun");
      case "setMidiBinding":
        return cmd.binding ? t("history.midiLearn") : t("history.midiForget");
      case "loadPatch":
        return t("history.load");
      case "setName":
        return t("history.rename");
    }
  }

  /** called by the store before a command applies: decides whether it starts a step and takes the snapshot */
  begin(cmd: Command): Pending | null {
    if (this.applying || cmd.type === "setName") return null;
    const key = this.keyOf(cmd);
    const now = performance.now();
    if (key && key === this.lastKey && this.undos.length && (this.held || now - this.lastAt < MERGE_MS)) {
      return { step: null, merge: true, key };
    }
    const step: Step = { snap: structuredClone(this.store.patch) as PatchData, label: this.labelOf(cmd) };
    if (cmd.type === "loadPatch") step.meta = this.meta?.capture();
    return { step, merge: false, key };
  }
  /** called after it applied */
  end(p: Pending | null, ok: boolean) {
    if (!p || !ok) return;
    this.lastAt = performance.now();
    if (p.merge) return;
    // a command that left the patch as it was is not a step
    if (patchKey(p.step!.snap) === patchKey(this.store.patch)) {
      this.lastKey = null;
      return;
    }
    this.undos.push(p.step!);
    if (this.undos.length > LIMIT) this.undos.shift();
    this.redos = [];
    this.lastKey = p.key;
    this.changed();
  }

  private restore(snap: PatchData, keepName: boolean) {
    this.applying = true;
    try {
      // the name is not undone: Save as keeps it whatever the steps around it do
      const target = structuredClone(snap);
      if (keepName) target.name = this.store.patch.name;
      this.store.dispatch({ type: "loadPatch", patch: target, keep: true });
    } finally {
      this.applying = false;
    }
    this.lastKey = null;
  }
  undo(): string | null {
    const step = this.undos.pop();
    if (!step) return null;
    const redo: Step = { snap: structuredClone(this.store.patch) as PatchData, label: step.label };
    if (step.meta !== undefined) {
      redo.meta = this.meta?.capture();
      this.meta?.restore(step.meta);
    }
    this.redos.push(redo);
    this.restore(step.snap, step.meta === undefined);
    this.changed();
    return step.label;
  }
  redo(): string | null {
    const step = this.redos.pop();
    if (!step) return null;
    const undo: Step = { snap: structuredClone(this.store.patch) as PatchData, label: step.label };
    if (step.meta !== undefined) {
      undo.meta = this.meta?.capture();
      this.meta?.restore(step.meta);
    }
    this.undos.push(undo);
    this.restore(step.snap, step.meta === undefined);
    this.changed();
    return step.label;
  }
}
