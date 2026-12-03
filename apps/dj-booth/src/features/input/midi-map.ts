// MIDI mapping data: where a control's message comes from, the built-in generic 2-deck preset, what is saved in the browser, and the
// decoding that has no home in MidiInputs (the library hands over raw bytes): the type of a message a control can learn from.
import { defineSetting } from "../../core/settings";
import { CONTROLS, controlById, type ControlKind } from "./midi-controls";

/**
 * A message source, channel 0-15.
 * - `note`: a button (note on = down, note off or velocity 0 = up)
 * - `cc`: a 7-bit knob or fader
 * - `cc14`: a 14-bit fader: CC `n` (MSB) and CC `n + 32` (LSB), the MIDI pairing rule
 * - `rel`: a relative jog on CC `n`, two's complement steps (1..63 forward, 127..65 back)
 */
export type Source = { t: "note" | "cc" | "cc14" | "rel"; ch: number; n: number };
export type MidiMap = Record<string, Source>;

const note = (ch: number, n: number): Source => ({ t: "note", ch, n });
const cc = (ch: number, n: number): Source => ({ t: "cc", ch, n });

/** Built-in generic 2-deck preset (the MIDI design's raw addresses): deck A on channel 1, deck B on channel 2, the crossfader on channel 7. */
export const PRESET: MidiMap = {
  "A.play": note(0, 0x0b),
  "A.cue": note(0, 0x0c),
  "A.sync": note(0, 0x0d),
  "A.tempo": { t: "cc14", ch: 0, n: 0x00 },
  "A.jog": { t: "rel", ch: 0, n: 0x21 },
  "M.volA": cc(0, 0x13),
  "M.xf": cc(6, 0x1f),
  "M.volB": cc(1, 0x13),
  "B.play": note(1, 0x0b),
  "B.cue": note(1, 0x0c),
  "B.sync": note(1, 0x0d),
  "B.tempo": { t: "cc14", ch: 1, n: 0x00 },
  "B.jog": { t: "rel", ch: 1, n: 0x21 },
};

const validSource = (s: unknown): s is Source => {
  const x = s as Source;
  return (
    !!x &&
    ["note", "cc", "cc14", "rel"].includes(x.t) &&
    Number.isInteger(x.ch) &&
    x.ch >= 0 &&
    x.ch < 16 &&
    Number.isInteger(x.n) &&
    x.n >= 0 &&
    x.n < 128
  );
};
const validMap = (v: unknown) =>
  v === null || (typeof v === "object" && !Array.isArray(v) && Object.entries(v as object).every(([k, s]) => !!controlById(k) && validSource(s)));

/** "My mapping": the user's table, or null until they change anything */
export const mineSetting = defineSetting<MidiMap | null>("midi.map", null, validMap);
export const useSetting = defineSetting<"generic" | "mine">("midi.use", "generic", (v) => v === "generic" || v === "mine");
/** names of inputs the user told us to ignore */
export const ignoredSetting = defineSetting<string[]>("midi.ignored", [], (v) => Array.isArray(v) && v.every((x) => typeof x === "string"));
/** MIDI was turned on in this browser: it reconnects at start when the browser still allows it */
export const enabledSetting = defineSetting("midi.enabled", false);

// choosing "My mapping" the first time starts from the generic preset
useSetting.subscribe((v) => {
  if (v === "mine" && !mineSetting.value) mineSetting.value = { ...PRESET };
});

export const activeMap = (): MidiMap => (useSetting.value === "mine" ? (mineSetting.value ?? {}) : PRESET);

/** change the mapping: edits always land in "My mapping", started from the generic preset */
export function editMap(change: (map: MidiMap) => void) {
  const map = { ...(useSetting.value === "mine" ? (mineSetting.value ?? {}) : PRESET) };
  change(map);
  mineSetting.value = map;
  useSetting.value = "mine";
}

const hex = (n: number) => `0x${n.toString(16).toUpperCase().padStart(2, "0")}`;
/** "ch1 note 0x0B", "ch1 CC 0x00 (14-bit)", "ch1 CC 0x21 (relative)" */
export function sourceText(s: Source): string {
  if (s.t === "note") return `ch${s.ch + 1} note ${hex(s.n)}`;
  return `ch${s.ch + 1} CC ${hex(s.n)}${s.t === "cc14" ? " (14-bit)" : s.t === "rel" ? " (relative)" : ""}`;
}

export const MAPPABLE = CONTROLS.length;

// ---------- what kind of message did the user just send? (for Learn's type check)

/** What a message turned out to be: `abs14` is a 14-bit pair. */
export type Got = "button" | "abs" | "abs14" | "rel";

/** the kinds of message each control kind accepts */
export const accepts: Record<ControlKind, readonly Got[]> = { button: ["button"], fader: ["abs", "abs14"], knob: ["abs", "abs14"], jog: ["rel"] };

/** relative steps in two's complement: 1..63 forward, 65..127 = -63..-1, 0 / 64 nothing */
export const relSteps = (v: number) => (v < 64 ? v : v - 128);

/**
 * One CC message cannot say whether it is an absolute knob or a relative jog; the bytes look the same. After the user starts moving a
 * control, the messages that arrive within a short window are classified:
 * - a CC `n` below 32 together with CC `n + 32` is a 14-bit pair;
 * - values that are all small steps (1..15 or 113..127) and repeat, or include a backward step, are a relative jog;
 * - anything else is an absolute 7-bit value.
 * `hint` is the control being learned: a lone small step is accepted as a jog when a jog is the target.
 */
export function classifyCc(ch: number, msgs: { n: number; v: number }[], hint: ControlKind): { got: Got; source: Source } {
  const nums = new Set(msgs.map((m) => m.n));
  for (const n of nums) if (n < 32 && nums.has(n + 32)) return { got: "abs14", source: { t: "cc14", ch, n } };
  const n = msgs[0]!.n;
  const vals = msgs.filter((m) => m.n === n).map((m) => m.v);
  const steps = vals.every((v) => v >= 1 && (v <= 15 || v >= 113));
  const repeats = new Set(vals).size < vals.length;
  const backward = vals.some((v) => v >= 113);
  const looksRelative = steps && (repeats || backward || (hint === "jog" && vals.length >= 1));
  return looksRelative ? { got: "rel", source: { t: "rel", ch, n } } : { got: "abs", source: { t: "cc", ch, n } };
}
