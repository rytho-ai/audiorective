// The controls a MIDI mapping can point at (the 17 of the MIDI design) and what each one does in the app. A control is a *kind* (button, fader,
// knob, jog) plus how to drive it: buttons press a command, absolute controls set a 0..1 value through a command with `args` and can read
// the on-screen value back (soft takeover), a jog sends relative steps. Everything goes through `app.commands`; nothing here touches the engine.
import type { App } from "../../core/app";
import type { DeckCtl } from "../../state/deckctl";
import { faderPos } from "../../ui/fader-taper";

export type ControlKind = "button" | "fader" | "knob" | "jog";
export type ControlGroup = "A" | "M" | "B";

export interface ControlDef {
  /** "A.play", "M.xf", "B.jog" ... the key of a mapping */
  id: string;
  group: ControlGroup;
  /** i18n key of the short name ("Play / pause") */
  label: string;
  kind: ControlKind;
}

const deckControls = (g: "A" | "B"): ControlDef[] => [
  { id: `${g}.play`, group: g, label: "midi.ctl.play", kind: "button" },
  { id: `${g}.cue`, group: g, label: "midi.ctl.cue", kind: "button" },
  { id: `${g}.sync`, group: g, label: "midi.ctl.sync", kind: "button" },
  { id: `${g}.tempo`, group: g, label: "midi.ctl.tempo", kind: "fader" },
  { id: `${g}.jog`, group: g, label: "midi.ctl.jog", kind: "jog" },
  { id: `${g}.pad1`, group: g, label: "midi.ctl.pad1", kind: "button" },
];

export const CONTROLS: readonly ControlDef[] = [
  ...deckControls("A"),
  { id: "M.eqA", group: "M", label: "midi.ctl.eqA", kind: "knob" },
  { id: "M.volA", group: "M", label: "midi.ctl.volA", kind: "fader" },
  { id: "M.xf", group: "M", label: "midi.ctl.xf", kind: "fader" },
  { id: "M.volB", group: "M", label: "midi.ctl.volB", kind: "fader" },
  { id: "M.eqB", group: "M", label: "midi.ctl.eqB", kind: "knob" },
  ...deckControls("B"),
];

export const controlById = (id: string) => CONTROLS.find((c) => c.id === id);

/** What a control does. Exactly the members that fit its kind are present. */
export interface Action {
  /** button: the command pressed (down) and released (up, if it has a release) */
  command?: string;
  /** absolute: set from 0..1, and read the on-screen value as 0..1 */
  set?: (n: number) => void;
  get?: () => number;
  /** jog: relative steps */
  jog?: (steps: number) => void;
  /** button light: lit or not */
  lit?: () => boolean;
}

const EQ_MIN = -26;
const EQ_MAX = 6;

export function actionFor(app: App, c: ControlDef): Action {
  const run = (id: string, args?: Record<string, unknown>) => app.commands.run(id, "down", args);
  if (c.id === "M.xf") {
    return { set: (n) => run("xfader.set", { position: n }), get: () => app.engine.xf.pos };
  }
  if (c.id === "M.volA" || c.id === "M.volB") {
    const ctl = c.id === "M.volA" ? app.A : app.B;
    return { set: (n) => run(`deck.${ctl.id}.fader.set`, { level: n }), get: () => faderPos(ctl.strip.channel.params.gain.value) };
  }
  if (c.id === "M.eqA" || c.id === "M.eqB") {
    const ctl = c.id === "M.eqA" ? app.A : app.B;
    return {
      set: (n) => run(`deck.${ctl.id}.eq`, { band: "low", db: EQ_MIN + n * (EQ_MAX - EQ_MIN) }),
      get: () => (ctl.strip.params.low.value - EQ_MIN) / (EQ_MAX - EQ_MIN),
    };
  }
  const ctl: DeckCtl = c.group === "A" ? app.A : app.B;
  const what = c.id.slice(2);
  switch (what) {
    case "play":
      return { command: `deck.${ctl.id}.play`, lit: () => ctl.deck.cells.playing.value };
    case "cue":
      return {
        command: `deck.${ctl.id}.cue`,
        // lit when parked on the cue point, or while previewing from it
        lit: () => !ctl.deck.cells.playing.value && !!ctl.track.value && Math.abs(ctl.deck.positionAt() - ctl.cuePoint.value) < 0.03,
      };
    case "sync":
      return { command: `deck.${ctl.id}.sync`, lit: () => ctl.sync.value };
    case "pad1":
      return { command: `deck.${ctl.id}.hotcue.1`, lit: () => ctl.hotcues.value[0] !== null && ctl.hotcues.value[0] !== undefined };
    case "tempo":
      // up = faster; the fader value is -1..1 over the tempo range
      return {
        set: (n) => run(`deck.${ctl.id}.tempo.set`, { percent: (n * 2 - 1) * app.settings.tempoRange.value * 100 }),
        get: () => (ctl.fader.value + 1) / 2,
      };
    default:
      return { jog: (steps) => run(`deck.${ctl.id}.jog`, { steps }) };
  }
}
