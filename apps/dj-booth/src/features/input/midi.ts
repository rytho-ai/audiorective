// The MIDI controller: `MidiInputs` (@audiorective/midi/web) gives every connected input's raw messages and which input sent them; everything
// a DJ controller needs on top of that is here, as app code: the mapping lookup, 14-bit pairs, relative jog, soft takeover, Learn with a type
// check, button lights, and the monitor. Every mapped control ends in `app.commands.run`, so a controller does what the screen button does.
import { cell } from "@audiorective/core";
import { MidiInputs, type MidiInputMessageEvent } from "@audiorective/midi/web";
import type { App } from "../../core/app";
import { actionFor, CONTROLS, controlById, type Action, type ControlDef } from "./midi-controls";
import {
  accepts,
  activeMap,
  classifyCc,
  editMap,
  enabledSetting,
  ignoredSetting,
  mineSetting,
  relSteps,
  sourceText,
  useSetting,
  type Got,
  type Source,
} from "./midi-map";

export type MidiStatus = "off" | "connecting" | "on" | "denied" | "unsupported" | "error";

/** one monitor line; `did` is a string key plus values so it follows a language switch */
export interface LogEntry {
  raw: string;
  did: { key: string; params?: Record<string, string | number>; ctl?: string };
  kind: "ok" | "wait" | "bad";
  /** how many identical messages in a row this line stands for */
  count: number;
}

const LOG_MAX = 9;
/** a fader within this much (0..1) of the on-screen value, or one that crossed it, takes over */
const TAKEOVER = 0.02;
/** how long after the first CC of a Learn the messages are collected before the type is decided */
const LEARN_WINDOW_MS = 300;
const hex = (n: number) => `0x${n.toString(16).toUpperCase().padStart(2, "0")}`;

interface Entry {
  id: string;
  src: Source;
  /** a 14-bit pair arrives as two CCs */
  part: "main" | "msb" | "lsb";
}

export class MidiController {
  readonly status = cell<MidiStatus>("off");
  readonly error = cell("");
  /** connected inputs, mirrored from `MidiInputs.inputs` (hot-plug included) */
  readonly devices = cell<readonly MIDIInput[]>([]);
  readonly learning = cell(false);
  /** the control waiting for a message in Learn mode */
  readonly target = cell<string | null>(null);
  /** soft takeover: controls whose hardware sits away from the screen value, with the screen value to reach (0..1) */
  readonly waiting = cell<Record<string, number>>({});
  readonly log = cell<LogEntry[]>([]);
  /** bumped each time a light changes or a device list is rebuilt: the Settings page shows "lights" per device */
  readonly lightsOn = cell(false);

  private app!: App;
  private midi: MidiInputs | null = null;
  private stopInputs: (() => void) | null = null;
  private index = new Map<string, Entry[]>();
  private actions = new Map<string, Action>();
  /** 14-bit pairs: "ch:msb" -> the two halves */
  private pairs = new Map<string, { msb: number; lsb: number }>();
  private taken = new Set<string>();
  private lastHw = new Map<string, number>();
  private applied = new Map<string, number>();
  private lit = new Map<string, boolean>();
  private win: { ch: number; msgs: { n: number; v: number }[]; timer: number } | null = null;

  start(app: App): () => void {
    this.app = app;
    for (const c of CONTROLS) this.actions.set(c.id, actionFor(app, c));
    const rebuild = () => {
      this.rebuildIndex();
      this.taken.clear();
      this.waiting.value = {};
      this.lit.clear();
    };
    const subs = [
      useSetting.subscribe(rebuild, { immediate: false }),
      mineSetting.subscribe(rebuild, { immediate: false }),
      ignoredSetting.subscribe(() => this.lit.clear(), { immediate: false }),
      app.onFrame(() => this.updateLights()),
    ];
    this.rebuildIndex();
    // MIDI that was on last time reconnects at start when the browser still allows it (a prompt would need a click, so ask first)
    void this.autoConnect();
    return () => {
      subs.forEach((u) => u());
      this.disconnect(false);
    };
  }

  // ---------- connection

  private async autoConnect() {
    if (!enabledSetting.value) return;
    try {
      const perm = await navigator.permissions?.query({ name: "midi" as PermissionName });
      if (perm && perm.state !== "granted") return;
    } catch {
      return;
    }
    await this.connect();
  }

  /** Open Web MIDI (call from a click: the browser may ask for permission). */
  async connect() {
    if (this.midi || this.status.value === "connecting") return;
    this.status.value = "connecting";
    this.error.value = "";
    try {
      const inputs = await MidiInputs.open();
      this.midi = inputs;
      inputs.addEventListener("midimessage", this.onMessage);
      this.stopInputs = inputs.inputs.subscribe(
        (list) => {
          this.devices.value = list;
          this.lit.clear(); // a new or returning device gets every light again
          this.lightsOn.value = this.outputsFor().length > 0;
        },
        { immediate: true },
      );
      this.status.value = "on";
      enabledSetting.value = true;
    } catch (e) {
      const err = e as DOMException;
      this.status.value =
        err.name === "NotAllowedError" || err.name === "SecurityError" ? "denied" : err.name === "NotSupportedError" ? "unsupported" : "error";
      this.error.value = err.message ?? String(e);
    }
  }

  disconnect(forget = true) {
    this.midi?.removeEventListener("midimessage", this.onMessage);
    this.stopInputs?.();
    this.midi?.dispose();
    this.midi = this.stopInputs = null;
    this.devices.value = [];
    this.lightsOn.value = false;
    this.cancelLearnWindow();
    if (forget) enabledSetting.value = false;
    this.status.value = "off";
  }

  isIgnored(input: MIDIInput) {
    return ignoredSetting.value.includes(input.name ?? input.id);
  }
  toggleIgnored(input: MIDIInput) {
    const name = input.name ?? input.id;
    ignoredSetting.value = this.isIgnored(input) ? ignoredSetting.value.filter((n) => n !== name) : [...ignoredSetting.value, name];
  }
  /** does this input have an output of the same name (button lights)? Web MIDI pairs a controller's ports only by name. */
  hasLights(input: MIDIInput) {
    return this.outputsFor().some((o) => o.name === input.name);
  }

  // ---------- Learn

  setLearning(on: boolean) {
    this.learning.value = on;
    this.target.value = null;
    this.cancelLearnWindow();
  }
  pickTarget(id: string) {
    if (this.learning.value) this.target.value = id;
    this.cancelLearnWindow();
  }
  clearAll() {
    editMap((m) => Object.keys(m).forEach((k) => delete m[k]));
  }

  // ---------- messages

  private onMessage = (e: MidiInputMessageEvent) => {
    const d = e.data;
    const status = d[0] ?? 0;
    if (status >= 0xf0 || status < 0x80) return; // clock, sysex, running garbage: not for a DJ mapping
    if (e.input && this.isIgnored(e.input)) return;
    const type = status & 0xf0;
    const ch = status & 0x0f;
    const a = d[1] ?? 0;
    const b = d[2] ?? 0;
    if (type === 0x90 && b > 0) return this.onNote(ch, a, true);
    if (type === 0x80 || type === 0x90) return this.onNote(ch, a, false);
    if (type === 0xb0) return this.onCc(ch, a, b);
  };

  private onNote(ch: number, n: number, on: boolean) {
    const raw = `ch${ch + 1} note ${hex(n)} ${on ? "on" : "off"}`;
    const target = this.learning.value ? this.target.value : null;
    if (target) {
      if (on) this.learned(target, { got: "button", source: { t: "note", ch, n } }, raw);
      return;
    }
    const entries = this.index.get(`n:${ch}:${n}`);
    if (!entries) return on ? this.push(raw, { key: "midi.did.unmapped" }, "wait") : undefined;
    for (const { id } of entries) {
      const action = this.actions.get(id)!;
      if (!action.command) continue;
      const cmd = this.app.commands.get(action.command);
      if (on) {
        this.app.commands.run(action.command, "down");
        this.push(raw, { key: "midi.did.pressed", ctl: id }, "ok");
      } else if (cmd?.release) {
        this.app.commands.run(action.command, "up");
        this.push(raw, { key: "midi.did.released", ctl: id }, "ok");
      }
    }
  }

  private onCc(ch: number, n: number, v: number) {
    const target = this.learning.value ? this.target.value : null;
    if (target) return this.learnCc(target, ch, n, v);
    const entries = this.index.get(`c:${ch}:${n}`);
    if (!entries) return this.push(`ch${ch + 1} CC ${hex(n)} = ${v}`, { key: "midi.did.unmapped" }, "wait");
    for (const entry of entries) {
      const action = this.actions.get(entry.id)!;
      if (entry.src.t === "rel" && action.jog) {
        const steps = relSteps(v);
        if (steps === 0) continue;
        action.jog(steps);
        this.push(
          `ch${ch + 1} CC ${hex(n)} = ${v}`,
          { key: "midi.did.jog", params: { steps: steps > 0 ? `+${steps}` : String(steps) }, ctl: entry.id },
          "ok",
        );
      } else if (entry.src.t === "cc14") {
        const key = `${ch}:${entry.src.n}`;
        const pair = this.pairs.get(key) ?? { msb: 0, lsb: 0 };
        if (entry.part === "msb") pair.msb = v;
        else pair.lsb = v;
        this.pairs.set(key, pair);
        const raw14 = (pair.msb << 7) | pair.lsb;
        this.absolute(entry.id, raw14 / 16383, `ch${ch + 1} CC ${hex(entry.src.n)}/${hex(entry.src.n + 32)} = ${raw14}`, true);
      } else if (entry.src.t === "cc") {
        this.absolute(entry.id, v / 127, `ch${ch + 1} CC ${hex(n)} = ${v}`, false);
      }
    }
  }

  /** an absolute control: soft takeover decides whether the hardware value may move the on-screen one */
  private absolute(id: string, hw: number, raw: string, fine: boolean) {
    const action = this.actions.get(id)!;
    if (!action.set || !action.get) return;
    const cur = action.get();
    if (this.taken.has(id) && Math.abs(cur - (this.applied.get(id) ?? cur)) > TAKEOVER) this.taken.delete(id); // moved from the screen, a key or a tool
    if (!this.taken.has(id)) {
      const prev = this.lastHw.get(id);
      const reached = Math.abs(hw - cur) <= TAKEOVER || (prev !== undefined && (prev - cur) * (hw - cur) <= 0);
      this.lastHw.set(id, hw);
      if (!reached) {
        this.waiting.value = { ...this.waiting.value, [id]: cur };
        return this.push(raw, { key: "midi.did.wait", params: { pct: Math.round(cur * 100) }, ctl: id }, "wait");
      }
      this.taken.add(id);
      const { [id]: _gone, ...rest } = this.waiting.value;
      this.waiting.value = rest;
    }
    this.lastHw.set(id, hw);
    action.set(hw);
    this.applied.set(id, action.get());
    this.push(raw, { key: fine ? "midi.did.abs14" : "midi.did.abs", params: { pct: Math.round(hw * 100) }, ctl: id }, "ok");
  }

  // ---------- Learn: the type check

  private learnCc(target: string, ch: number, n: number, v: number) {
    const raw = `ch${ch + 1} CC ${hex(n)} = ${v}`;
    if (!this.win || this.win.ch !== ch) {
      this.cancelLearnWindow();
      this.win = { ch, msgs: [], timer: window.setTimeout(() => this.finishWindow(target), LEARN_WINDOW_MS) };
    }
    this.win.msgs.push({ n, v });
    this.push(raw, { key: "midi.did.learning", ctl: target }, "wait");
  }
  private finishWindow(target: string) {
    const w = this.win;
    this.win = null;
    if (!w || !w.msgs.length) return;
    const c = controlById(target);
    if (!c) return;
    const { got, source } = classifyCc(w.ch, w.msgs, c.kind);
    const first = w.msgs[0]!;
    this.learned(target, { got, source }, `ch${w.ch + 1} CC ${hex(first.n)} = ${first.v}`);
  }
  private cancelLearnWindow() {
    if (this.win) window.clearTimeout(this.win.timer);
    this.win = null;
  }
  private learned(target: string, found: { got: Got; source: Source }, raw: string) {
    const c = controlById(target) as ControlDef;
    if (!accepts[c.kind].includes(found.got)) {
      this.push(raw, { key: "midi.did.refused", params: { need: `midi.need.${c.kind}`, got: `midi.got.${found.got}` }, ctl: target }, "bad");
      return; // the target stays, so the user can try the right control
    }
    editMap((m) => {
      for (const [k, s] of Object.entries(m))
        if (k !== target && s.t === found.source.t && s.ch === found.source.ch && s.n === found.source.n) delete m[k];
      m[target] = found.source;
    });
    this.target.value = null;
    this.push(raw, { key: "midi.did.learned", params: { source: sourceText(found.source) }, ctl: target }, "ok");
  }

  // ---------- lights

  private outputsFor(): MIDIOutput[] {
    const outs: MIDIOutput[] = [];
    const access = this.midi?.access;
    if (!access) return outs;
    const names = new Set(this.devices.value.filter((i) => !this.isIgnored(i)).map((i) => i.name));
    access.outputs.forEach((o) => names.has(o.name) && o.state !== "disconnected" && outs.push(o));
    return outs;
  }
  /** each frame: a mapped button whose state changed sends a note on (lit) or off (dark) to the controller's output of the same name */
  private updateLights() {
    if (!this.midi) return;
    let outs: MIDIOutput[] | null = null;
    for (const [id, src] of Object.entries(activeMap())) {
      if (src.t !== "note") continue;
      const on = this.actions.get(id)?.lit?.();
      if (on === undefined || this.lit.get(id) === on) continue;
      this.lit.set(id, on);
      outs ??= this.outputsFor();
      for (const o of outs) {
        try {
          o.send([0x90 | src.ch, src.n, on ? 127 : 0]);
        } catch {
          /* a port that closed under us: the next device change rebuilds the list */
        }
      }
    }
  }

  // ---------- plumbing

  private rebuildIndex() {
    this.index.clear();
    this.pairs.clear();
    const add = (key: string, e: Entry) => this.index.set(key, [...(this.index.get(key) ?? []), e]);
    for (const [id, src] of Object.entries(activeMap())) {
      if (!controlById(id)) continue;
      if (src.t === "note") add(`n:${src.ch}:${src.n}`, { id, src, part: "main" });
      else if (src.t === "cc14") {
        add(`c:${src.ch}:${src.n}`, { id, src, part: "msb" });
        add(`c:${src.ch}:${src.n + 32}`, { id, src, part: "lsb" });
      } else add(`c:${src.ch}:${src.n}`, { id, src, part: "main" });
    }
  }

  private push(raw: string, did: LogEntry["did"], kind: LogEntry["kind"]) {
    const list = this.log.value;
    const top = list[0];
    const sameLine = top && top.raw === raw && top.did.key === did.key && top.did.ctl === did.ctl;
    // a fader sweep is one line that counts up, not nine lines of the same control
    const sweep = top && top.did.ctl && top.did.ctl === did.ctl && top.did.key === did.key && top.kind === kind;
    const next: LogEntry = { raw, did, kind, count: sameLine ? top.count + 1 : 1 };
    this.log.value = sweep || sameLine ? [next, ...list.slice(1)] : [next, ...list].slice(0, LOG_MAX);
  }
}

export const midi = new MidiController();
