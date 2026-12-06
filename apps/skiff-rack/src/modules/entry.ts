import { SEQ_SCALE, NOTE_NAMES, type ParamDef } from "./specs";
import { V } from "../engine/signal";

/**
 * Typed value entry for a knob (the knob menu of AppEdit.dc.html): a number, a sum such as `440*2`, a note name such as `C4`.
 * Numbers are in the unit the field shows (`entryUnit`); the result is in the knob's own unit, clamped to its range.
 */
export type Entry = { ok: true; value: number; note?: string } | { ok: false; why: string };

/** the unit label of the entry field and how a knob value maps to the number shown in it */
export function entryUnit(def: ParamDef): { label: string; toField: (v: number) => number; fromField: (x: number) => number } {
  switch (def.unit) {
    case "pct":
      return { label: "%", toField: (v) => v * 100, fromField: (x) => x / 100 };
    case "sec":
      return { label: "ms", toField: (v) => v * 1000, fromField: (x) => x / 1000 };
    case "volt":
      return { label: "V", toField: (v) => v / V, fromField: (x) => x * V };
    case "hz":
      return { label: "Hz", toField: (v) => v, fromField: (x) => x };
    case "ms":
      return { label: "ms", toField: (v) => v, fromField: (x) => x };
    case "bpm":
      return { label: "BPM", toField: (v) => v, fromField: (x) => x };
    case "cent":
      return { label: "cent", toField: (v) => v, fromField: (x) => x };
    case "deg":
      return { label: "°", toField: (v) => v, fromField: (x) => x };
    case "semi":
      return { label: "st", toField: (v) => v, fromField: (x) => x };
    case "note":
      return { label: "note", toField: (v) => v, fromField: (x) => x };
    default:
      return { label: "", toField: (v) => v, fromField: (x) => x };
  }
}

/** the text the field starts with: the current value, in the field's unit, without trailing zeros */
export function entryText(def: ParamDef, v: number): string {
  if (def.unit === "note") {
    const semi = SEQ_SCALE[Math.round(v)] ?? 0;
    return `${NOTE_NAMES[semi % 12]}${3 + Math.floor(semi / 12)}`;
  }
  const x = entryUnit(def).toField(v);
  return String(+x.toFixed(Math.abs(x) >= 100 ? 1 : 3));
}

/** MIDI note number of a name such as C4, F#3, Bb2 (C4 = 60, the rack's 0 V), or null when it is not a note name */
export function noteNumber(name: string): number | null {
  const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(name);
  if (!m) return null;
  const base = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1]!.toLowerCase() as "c"]!;
  return (Number(m[3]) + 1) * 12 + base + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
}

type Tok = { t: "num"; v: number } | { t: "op"; v: string };

/** evaluate `text` in the field's unit; a note name is a frequency on a Hz knob and a step on a SEQ pitch knob */
export function parseEntry(text: string, def: ParamDef): Entry {
  const unit = entryUnit(def);
  const src = text.trim().replace(/,/g, ".").replace(/×/g, "*").replace(/÷/g, "/");
  if (!src) return { ok: false, why: "Type a number, a sum like 440*2, or a note like C4." };
  const toks: Tok[] = [];
  let i = 0;
  let usedNote = false;
  while (i < src.length) {
    const rest = src.slice(i);
    let m: RegExpExecArray | null;
    if ((m = /^\s+/.exec(rest))) {
      i += m[0].length;
    } else if ((m = /^([A-Ga-g][#b]?-?\d)(?![\w.])/.exec(rest))) {
      const n = noteNumber(m[1]!)!;
      if (def.unit === "hz") toks.push({ t: "num", v: 440 * Math.pow(2, (n - 69) / 12) });
      else if (def.unit === "note") toks.push({ t: "num", v: n });
      else return { ok: false, why: `Note names ("${m[1]}") only work on pitch knobs.` };
      usedNote = true;
      i += m[0].length;
    } else if ((m = /^(\d+\.?\d*|\.\d+)\s*(khz|hz|k|ms|s|%|v|bpm|cent|st|°)?(?![A-Za-z])/i.exec(rest))) {
      let v = Number(m[1]);
      const suf = (m[2] ?? "").toLowerCase();
      if (suf === "k" || suf === "khz") {
        if (def.unit !== "hz") return { ok: false, why: `"${m[2]}" only works on a frequency.` };
        v *= 1000;
      } else if (suf === "s") {
        if (unit.label !== "ms") return { ok: false, why: `"s" only works on a time.` };
        v *= 1000;
      } else if (suf && !["hz", "ms", "%", "v", "bpm", "cent", "st", "°"].includes(suf)) return { ok: false, why: `Unknown unit "${m[2]}".` };
      toks.push({ t: "num", v });
      i += m[0].length;
    } else if ((m = /^[-+*/()^]/.exec(rest))) {
      toks.push({ t: "op", v: m[0] });
      i += 1;
    } else return { ok: false, why: `Cannot read "${rest.slice(0, 8)}". Type a number, a sum like 440*2, or a note like C4.` };
  }
  // grammar: sum = term (('+'|'-') term)*; term = unary (('*'|'/') unary)*; unary = '-' unary | pow; pow = atom ('^' unary)?; atom = num | '(' sum ')'
  let k = 0;
  let err = "";
  const sum = (): number => {
    let x = term();
    while (toks[k]?.t === "op" && (toks[k]!.v === "+" || toks[k]!.v === "-")) {
      const op = (toks[k++] as { v: string }).v;
      const y = term();
      x = op === "+" ? x + y : x - y;
    }
    return x;
  };
  const term = (): number => {
    let x = unary();
    while (toks[k]?.t === "op" && (toks[k]!.v === "*" || toks[k]!.v === "/")) {
      const op = (toks[k++] as { v: string }).v;
      const y = unary();
      if (op === "/" && y === 0) err = "Division by zero.";
      x = op === "*" ? x * y : x / y;
    }
    return x;
  };
  const unary = (): number => {
    const t = toks[k];
    if (t?.t === "op" && (t.v === "-" || t.v === "+")) {
      k++;
      const x = unary();
      return t.v === "-" ? -x : x;
    }
    return pow();
  };
  const pow = (): number => {
    const x = atom();
    if (toks[k]?.t === "op" && toks[k]!.v === "^") {
      k++;
      return Math.pow(x, unary());
    }
    return x;
  };
  const atom = (): number => {
    const t = toks[k++];
    if (t?.t === "num") return t.v;
    if (t?.t === "op" && t.v === "(") {
      const x = sum();
      if (toks[k]?.t === "op" && toks[k]!.v === ")") k++;
      else err = err || "A bracket is not closed.";
      return x;
    }
    err = err || "That sum is not finished.";
    return NaN;
  };
  const x = sum();
  if (!err && k < toks.length) err = "That sum has something left over.";
  if (err) return { ok: false, why: err };
  if (!Number.isFinite(x)) return { ok: false, why: "That is not a number." };
  // a SEQ pitch knob holds a step of the scale: a note name picks the nearest step, a plain number is the step itself
  if (def.unit === "note") {
    let step = Math.round(x);
    if (usedNote) {
      const semi = x - 48; // C3 = scale degree 0, the rack's lowest sequencer note
      step = SEQ_SCALE.reduce((best, s, n) => (Math.abs(s - semi) < Math.abs(SEQ_SCALE[best]! - semi) ? n : best), 0);
    }
    const c = Math.min(def.max, Math.max(def.min, step));
    return {
      ok: true,
      value: c,
      note: c !== step ? `Out of range: set to step ${c}.` : usedNote ? `Nearest step of the scale: ${entryText(def, c)}.` : undefined,
    };
  }
  let v = unit.fromField(x);
  if (def.step) v = Math.round(v / def.step) * def.step;
  const c = Math.min(def.max, Math.max(def.min, v));
  const fmt = (n: number) => `${+unit.toField(n).toFixed(2)} ${unit.label}`.trim();
  return { ok: true, value: c, note: c !== v ? `Out of range: set to ${fmt(c)}, the knob's ${c === def.max ? "top" : "bottom"}.` : undefined };
}
