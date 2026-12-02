/**
 * The one MIDI service of the studio. It owns the Web MIDI permission, lists the inputs and outputs (updating on
 * hot-plug), applies the settings (enabled ports, channel filter, velocity curve), runs MIDI Learn, and re-emits what is
 * left as a single virtual input. The live keyboard (views/session/keyboard.ts) listens to that virtual input, so notes
 * play through the target track and are what MIDI recording records; nothing else in the app talks to Web MIDI.
 */
import { cell, effect, untracked, type Cell } from "@audiorective/core";
import type { App } from "../app";
import { settings, type MidiBinding, type VelocityCurve } from "../settings";
import { toast } from "../io/toast";
import { language, t, translate, type MsgId, type Params } from "../i18n";
import { ccToValue, resolveTarget, valueToFraction, type MidiTarget } from "./targets";

export type MidiStatus = "idle" | "requesting" | "granted" | "denied" | "unsupported" | "error";

export interface MidiPortInfo {
  id: string;
  name: string;
  manufacturer: string;
  kind: "input" | "output";
}

export interface MidiActivity {
  /** "C4 · velocity 96" / "CC7 = 64" */
  text: string;
  /** performance.now() of the message. */
  at: number;
  /** Dropped by the channel filter. */
  filtered: boolean;
}

export interface LearnTarget {
  key: string;
  label: string;
}

export interface MidiService {
  status: Cell<MidiStatus>;
  /** One line that says what the status means and what to do next (an id, so it follows the language). */
  note: Cell<NoteMsg>;
  ports: Cell<MidiPortInfo[]>;
  /** Number of enabled, connected inputs. */
  inputCount: Cell<number>;
  /** inputId -> last message. */
  activity: Cell<Record<string, MidiActivity>>;
  learning: Cell<LearnTarget | null>;
  /** Ask the browser for access (needs a click for the prompt). Resolves when it settled. */
  request(): Promise<void>;
  isEnabled(portId: string): boolean;
  setEnabled(portId: string, on: boolean): void;
  learn(target: LearnTarget): Promise<void>;
  cancelLearn(): void;
  removeBinding(b: MidiBinding): void;
  /** The shim the live keyboard opens: one input that carries the filtered messages. */
  readonly access: MIDIAccess;
}

export interface NoteMsg {
  id: MsgId;
  params?: Params;
}

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const noteName = (n: number) => `${NAMES[n % 12]}${Math.floor(n / 12) - 1}`;

const CURVE_EXP: Record<VelocityCurve, number> = { linear: 1, soft: 0.6, hard: 1.7 };
/** Velocity 1-127 through the chosen curve (soft: light touches already play loud; hard: it takes a firm touch). */
export function curveVelocity(v: number, curve: VelocityCurve): number {
  if (curve === "linear") return v;
  return Math.min(127, Math.max(1, Math.round(127 * Math.pow(v / 127, CURVE_EXP[curve]))));
}

const instances = new WeakMap<App, MidiService>();
export const midiService = (app: App): MidiService => {
  let s = instances.get(app);
  if (!s) instances.set(app, (s = createService(app)));
  return s;
};

/** How long a quiet knob keeps one Undo step open. */
const GESTURE_IDLE_MS = 350;

const activityText = (text: string, filtered: boolean) => (filtered ? t("midi.activity.filtered", { text }) : text);

function createService(app: App): MidiService {
  const status = cell<MidiStatus>("idle");
  const note = cell<NoteMsg>({ id: "midi.note.idle" });
  const ports = cell<MidiPortInfo[]>([]);
  const inputCount = cell(0);
  const activity = cell<Record<string, MidiActivity>>({});
  const learning = cell<LearnTarget | null>(null);

  // ---- the virtual input the live keyboard listens to
  const busInput = Object.assign(new EventTarget(), { id: "studio-midi-bus", name: "Studio MIDI", state: "connected", type: "input" });
  const none = {
    forEach() {},
    get size() {
      return 0;
    },
  };
  const access = {
    inputs: {
      forEach: (visit: (input: unknown, key: string) => void) => visit(busInput, busInput.id),
      get size() {
        return 1;
      },
    },
    outputs: none,
    addEventListener() {},
    removeEventListener() {},
  } as unknown as MIDIAccess;

  const attached = new Map<string, { port: MIDIInput; listener: (e: Event) => void }>();
  let real: MIDIAccess | null = null;

  const isEnabled = (id: string) => !untracked(() => settings.midiDisabledPorts.value).includes(id);

  function refresh() {
    if (!real) return;
    const list: MidiPortInfo[] = [];
    const seen = new Set<string>();
    real.inputs.forEach((p) => {
      if (p.state === "disconnected") return;
      seen.add(p.id);
      list.push({ id: p.id, name: p.name || t("midi.portInput"), manufacturer: p.manufacturer ?? "", kind: "input" });
      const have = attached.get(p.id);
      if (have?.port === p) return;
      if (have) have.port.removeEventListener("midimessage", have.listener);
      const listener = (e: Event) => onHardware(p.id, e as MIDIMessageEvent);
      p.addEventListener("midimessage", listener);
      void (p as { open?: () => Promise<unknown> }).open?.()?.catch?.(() => undefined);
      attached.set(p.id, { port: p, listener });
    });
    for (const [id, a] of [...attached])
      if (!seen.has(id)) {
        a.port.removeEventListener("midimessage", a.listener);
        attached.delete(id);
      }
    real.outputs.forEach((p) => {
      if (p.state === "disconnected") return;
      list.push({ id: p.id, name: p.name || t("midi.portOutput"), manufacturer: p.manufacturer ?? "", kind: "output" });
    });
    ports.value = list;
  }

  effect(() => {
    const off = new Set(settings.midiDisabledPorts.value);
    inputCount.value = ports.value.filter((p) => p.kind === "input" && !off.has(p.id)).length;
  });

  // ---- permission
  async function request() {
    if (status.value === "granted" || status.value === "requesting") return;
    if (typeof navigator === "undefined" || typeof navigator.requestMIDIAccess !== "function") {
      status.value = "unsupported";
      note.value = { id: "midi.note.unsupportedSafari" };
      return;
    }
    status.value = "requesting";
    note.value = { id: "midi.note.requesting" };
    try {
      real = await navigator.requestMIDIAccess();
    } catch (err) {
      const name = err instanceof DOMException || err instanceof Error ? err.name : "Error";
      if (name === "NotAllowedError" || name === "SecurityError") {
        status.value = "denied";
        note.value = { id: "midi.note.denied" };
      } else if (name === "NotSupportedError") {
        status.value = "unsupported";
        note.value = { id: "midi.note.unsupported" };
      } else {
        status.value = "error";
        note.value = { id: "midi.note.error", params: { error: err instanceof Error ? err.message : String(err) } };
      }
      return;
    }
    real.addEventListener("statechange", refresh);
    status.value = "granted";
    settings.midiAllowed.value = true;
    refresh();
    note.value = { id: "midi.note.granted" };
  }

  /** At boot: a person who allowed MIDI before gets it back silently when the browser still remembers the permission. */
  void (async () => {
    try {
      if (!settings.midiAllowed.value || typeof navigator.requestMIDIAccess !== "function") return;
      const p = await navigator.permissions?.query({ name: "midi" as PermissionName });
      if (p?.state === "granted") await request();
    } catch {
      /* permissions API without "midi": the person presses the button */
    }
  })();

  // ---- messages
  const gestures = new Map<string, { from: number; timer: number; target: MidiTarget }>();
  /** Soft takeover per control: caught = the hardware has met the control's value; side = which side of it the hardware was last on. */
  const pickups = new Map<string, { caught: boolean; side: number; set: number }>();
  const ONE_STEP = 1 / 127 + 1e-9;

  /** In pickup mode: does this CC take the control over? It does once the hardware is within a step of the value or has crossed it. */
  function takesOver(key: string, target: MidiTarget, cc: number): boolean {
    if (settings.midiPickup.value === "jump") return true;
    const cur = valueToFraction(target, target.get());
    let st = pickups.get(key);
    if (!st) pickups.set(key, (st = { caught: false, side: 0, set: cur }));
    // the control was moved by something else (on screen, Undo, another song): the hardware has to find it again
    if (st.caught && Math.abs(cur - st.set) > 0.01) st.caught = false;
    if (st.caught) return true;
    const diff = Math.min(1, Math.max(0, cc / 127)) - cur;
    const side = Math.abs(diff) <= ONE_STEP ? 0 : Math.sign(diff);
    if (side === 0 || (st.side !== 0 && side !== st.side)) st.caught = true;
    else st.side = side;
    return st.caught;
  }

  function applyBinding(b: MidiBinding, cc: number) {
    const target = resolveTarget(app, b.key);
    if (!target) return;
    if (!takesOver(b.key, target, cc)) return;
    let g = gestures.get(b.key);
    if (!g) {
      g = { from: target.get(), timer: 0, target };
      gestures.set(b.key, g);
    }
    g.target = target;
    target.set(ccToValue(target, cc));
    const st = pickups.get(b.key);
    if (st) st.set = valueToFraction(target, target.get());
    clearTimeout(g.timer);
    g.timer = window.setTimeout(() => finishGesture(b.key), GESTURE_IDLE_MS);
  }

  /** One Undo step per gesture: put the start value back directly, then record the move as one edit. */
  function finishGesture(key: string) {
    const g = gestures.get(key);
    if (!g) return;
    gestures.delete(key);
    const to = g.target.get();
    if (to === g.from) return;
    g.target.set(g.from);
    app.project.edit(g.target.undoLabel, () => g.target.set(to), { author: app.author });
  }

  const setActivity = (portId: string, a: MidiActivity) => void (activity.value = { ...activity.value, [portId]: a });

  function onHardware(portId: string, ev: MIDIMessageEvent) {
    const data = ev.data;
    if (!data || data.length < 2) return;
    handle(portId, data, ev.timeStamp);
  }

  function handle(portId: string, data: ArrayLike<number>, timeStamp: number) {
    if (!isEnabled(portId)) return;
    const status = data[0]!;
    if (status < 0x80 || status >= 0xf0) return; // system messages (clock, sysex) are not for the keyboard
    const kind = status & 0xf0;
    const channel = status & 0x0f;
    const a = data[1] ?? 0;
    const b = data.length > 2 ? data[2]! : 0;
    const want = settings.midiChannel.value;
    const filtered = want > 0 && channel !== want - 1;
    if (kind === 0x90 && b > 0)
      setActivity(portId, {
        text: activityText(t("midi.activity.note", { note: noteName(a), velocity: b }), filtered),
        at: performance.now(),
        filtered,
      });
    else if (kind === 0xb0)
      setActivity(portId, { text: activityText(t("midi.activity.cc", { cc: a, value: b }), filtered), at: performance.now(), filtered });
    else if (kind === 0x80 || kind === 0x90) {
      /* note-off: the light stays on the last note */
    } else return;

    // MIDI Learn takes the next CC from any enabled input (the filter does not apply while learning)
    if (kind === 0xb0 && learning.value) return void bind(learning.value, a, channel);
    if (filtered) return;
    if (kind === 0xb0) {
      const bound = settings.midiBindings.value.find((x) => x.cc === a && x.channel === channel);
      if (bound) return void applyBinding(bound, b);
    }
    const out = Uint8Array.from(Array.from(data).slice(0, 3));
    if (kind === 0x90 && b > 0) out[2] = curveVelocity(b, settings.velocityCurve.value);
    const event = new Event("midimessage");
    Object.defineProperties(event, { data: { value: out }, timeStamp: { value: timeStamp } });
    busInput.dispatchEvent(event);
  }

  // ---- MIDI Learn
  let dismissToast: (() => void) | null = null;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && learning.value) {
      e.stopPropagation();
      cancelLearn();
    }
  };
  function endLearn() {
    learning.value = null;
    dismissToast?.();
    dismissToast = null;
    window.removeEventListener("keydown", onKey, true);
  }
  function cancelLearn() {
    if (learning.value) endLearn();
  }
  function bind(target: LearnTarget, cc: number, channel: number) {
    pickups.delete(target.key);
    const rest = settings.midiBindings.value.filter((x) => x.key !== target.key && !(x.cc === cc && x.channel === channel));
    settings.midiBindings.value = [...rest, { cc, channel, key: target.key, label: target.label }];
    endLearn();
    toast(t("midi.bound", { cc, channel: channel + 1, label: target.label }), "ok");
  }
  async function learn(target: LearnTarget) {
    if (status.value !== "granted") {
      await request();
      if ((status.value as MidiStatus) !== "granted") {
        toast(translate(language(), note.value.id, note.value.params), "warn", 5000);
        return;
      }
    }
    endLearn();
    learning.value = target;
    window.addEventListener("keydown", onKey, true);
    dismissToast = toast(t("midi.learnToast", { label: target.label }), "info", 0, { label: t("midi.learnCancel"), run: () => cancelLearn() });
  }

  return {
    status,
    note,
    ports,
    inputCount,
    activity,
    learning,
    request,
    isEnabled,
    setEnabled(id, on) {
      const off = new Set(settings.midiDisabledPorts.value);
      if (on) off.delete(id);
      else off.add(id);
      settings.midiDisabledPorts.value = [...off];
    },
    learn,
    cancelLearn,
    removeBinding(b) {
      pickups.delete(b.key);
      settings.midiBindings.value = settings.midiBindings.value.filter((x) => x !== b);
    },
    access,
  };
}
