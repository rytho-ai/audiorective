// Words on notes, planned on the main thread as gestures of the singer's mouth, throat and breath.
//
// A port to plain JavaScript of CHIMERA's phonetics/inventory.rs, the sung branch of phonetics/planner.rs and
// plan_song of phonetics/sing.rs, for the sounds the English, Mandarin and Japanese front ends write (lyrics/).
//
// MIT License
//
// Copyright (c) 2026 Jameson Hodge
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
// documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
// rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
// permit persons to whom the Software is furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all copies or substantial portions of
// the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
// THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
// TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
//
import { CONSONANT_CAL, VOWELS } from "./data.js";
import { diction, shapeBreath } from "./diction.js";
import { K, midiToHz } from "./singer.js";

// ---------------------------------------------------------------- phonemes (phonetics/inventory.rs)

const BILABIAL = { lipAp: -0.25 };
const ALV = { ttX: 6.25, ttY: 9.68 };
const DENT = { ttX: 6.85, ttY: 9.0 };
const POSTALV = { ttX: 5.75, ttY: 10.0 };
const VEL = { tbX: 2.3, tbY: 8.35, jaw: 0.7 };
const SIB = { ttX: 6.6, ttY: 8.8, jaw: 0.3 };
const HUSH = { ttX: 5.7, ttY: 9.5, jaw: 0.35, lipProt: 0.75, lipWidth: 0.2 };
const TIP = ["ttX", "ttY"];
const BODY = ["tbX", "tbY"];
const LIPS = ["lipAp"];

const P = (manner, voiced, place, targets, dominant, dur, extra) => ({ manner, voiced, place, targets, dominant, dur, ...extra });
const LAB = ["labiodental", "lipAp"];
const PAL = { tbX: 3.75, tbY: 8.45 };
const RETRO = { ttX: 5.45, ttY: 10.05, ttCurl: 0.95 };
const CURL = ["ttX", "ttY", "ttCurl"];
// Mandarin's and Japanese's alveolo-palatals: the blade and the front of the body behind the ridge, lips spread
const ALVPAL_FRIC = { ttX: 5.85, ttY: 9.5, tbX: 3.6, tbY: 7.75, jaw: 0.3, lipProt: 0, lipWidth: 0.7 };
const ALVPAL_STOP = { ttX: 5.85, ttY: 10, tbX: 3.6, tbY: 8.1, lipProt: 0, lipWidth: 0.7 };
const ALVPAL = ["ttX", "ttY", "tbX", "tbY", "jaw", "lipProt", "lipWidth"];
const ALVPAL_CLOSE = ["ttX", "ttY", "tbX", "tbY", "lipProt", "lipWidth"];
const HUSHED = ["ttX", "ttY", "jaw", "lipProt", "lipWidth"];
export const CONSONANTS = {
  p: P("stop", false, "bilabial", BILABIAL, LIPS, 0.085),
  b: P("stop", true, "bilabial", BILABIAL, LIPS, 0.07),
  t: P("stop", false, "alveolar", ALV, TIP, 0.075),
  d: P("stop", true, "alveolar", ALV, TIP, 0.06),
  k: P("stop", false, "velar", VEL, ["tbY"], 0.08),
  g: P("stop", true, "velar", VEL, ["tbY"], 0.07),
  m: P("nasal", true, "bilabial", BILABIAL, LIPS, 0.075),
  n: P("nasal", true, "alveolar", ALV, TIP, 0.07),
  ŋ: P("nasal", true, "velar", VEL, ["tbY"], 0.08),
  f: P("fricative", false, "labiodental", { labiodental: 1, lipAp: 0.05 }, LAB, 0.11),
  v: P("fricative", true, "labiodental", { labiodental: 1, lipAp: 0.06 }, LAB, 0.08),
  θ: P("fricative", false, "dental", { ttX: 6.85, ttY: 8.5 }, TIP, 0.11),
  ð: P("fricative", true, "dental", { ttX: 6.85, ttY: 8.5 }, TIP, 0.07),
  s: P("fricative", false, "alveolar", SIB, ["ttX", "ttY", "jaw"], 0.12),
  z: P("fricative", true, "alveolar", SIB, ["ttX", "ttY", "jaw"], 0.09),
  ʃ: P("fricative", false, "postalveolar", HUSH, HUSHED, 0.12),
  ʒ: P("fricative", true, "postalveolar", HUSH, HUSHED, 0.09),
  h: P("glottal", false, "glottal", {}, [], 0.09, { glottal: "open" }),
  ɦ: P("glottal", true, "glottal", {}, [], 0.08, { glottal: "breathy" }),
  ʔ: P("glottal", false, "glottal", {}, [], 0.06, { glottal: "stop" }),
  ts: P("affricate", false, "alveolar", ALV, TIP, 0.14, { release: "s" }),
  dz: P("affricate", true, "alveolar", ALV, TIP, 0.12, { release: "z" }),
  tʃ: P("affricate", false, "postalveolar", { ...POSTALV, lipProt: 0.75, lipWidth: 0.2 }, ["ttX", "ttY", "lipProt", "lipWidth"], 0.15, {
    release: "ʃ",
  }),
  dʒ: P("affricate", true, "postalveolar", { ...POSTALV, lipProt: 0.75, lipWidth: 0.2 }, ["ttX", "ttY", "lipProt", "lipWidth"], 0.13, {
    release: "ʒ",
  }),
  w: P(
    "approximant",
    true,
    "labial-velar",
    { lipAp: 0.28, lipProt: 1, lipWidth: 0.05, tbX: 2.45, tbY: 7.45 },
    ["lipAp", "lipProt", "lipWidth", "tbX", "tbY"],
    0.06,
  ),
  ɹ: P(
    "approximant",
    true,
    "postalveolar",
    { ttX: 5.35, ttY: 9.35, ttCurl: 0.85, lipProt: 0.5, lipWidth: 0.3, root: -0.6, tbX: 2.3, tbY: 7.1 },
    ["ttX", "ttY", "ttCurl", "lipProt", "lipWidth", "root"],
    0.065,
  ),
  j: P("approximant", true, "palatal", { tbX: 3.8, tbY: 7.95, jaw: 0.25 }, BODY, 0.055),
  l: P("lateral", true, "alveolar", { ...ALV, lateral: 1 }, ["ttX", "ttY", "lateral"], 0.065),
  ɾ: P("tap", true, "alveolar", ALV, TIP, 0.025),
  ɲ: P("nasal", true, "palatal", PAL, BODY, 0.075),
  ɸ: P("fricative", false, "bilabial", { lipAp: 0.08 }, LIPS, 0.11),
  ç: P("fricative", false, "palatal", { tbX: 3.75, tbY: 8.25 }, BODY, 0.12),
  ɕ: P("fricative", false, "alveolo-palatal", ALVPAL_FRIC, ALVPAL, 0.12),
  ʑ: P("fricative", true, "alveolo-palatal", ALVPAL_FRIC, ALVPAL, 0.09),
  ʂ: P("fricative", false, "retroflex", { ttX: 5.45, ttY: 9.7, ttCurl: 0.9 }, CURL, 0.12),
  tɕ: P("affricate", false, "alveolo-palatal", ALVPAL_STOP, ALVPAL_CLOSE, 0.14, { release: "ɕ" }),
  dʑ: P("affricate", true, "alveolo-palatal", ALVPAL_STOP, ALVPAL_CLOSE, 0.12, { release: "ʑ" }),
  tʂ: P("affricate", false, "retroflex", RETRO, CURL, 0.14, { release: "ʂ" }),
  ɻ: P("approximant", true, "retroflex", { ttX: 5.4, ttY: 9.55, ttCurl: 1 }, CURL, 0.065),
  ɥ: P(
    "approximant",
    true,
    "labial-palatal",
    { tbX: 3.8, tbY: 7.95, jaw: 0.25, lipAp: 0.28, lipProt: 1, lipWidth: 0.05 },
    ["tbX", "tbY", "jaw", "lipAp", "lipProt", "lipWidth"],
    0.055,
  ),
  ɫ: P("lateral", true, "alveolar", { ...ALV, lateral: 1, tbX: 1.9, tbY: 6.8 }, ["ttX", "ttY", "lateral", "tbX", "tbY"], 0.075),
};
CONSONANTS["ɡ"] = CONSONANTS.g;
CONSONANTS.r = CONSONANTS["ɹ"];

function phoneme(ipa, body) {
  const p = CONSONANTS[ipa];
  if (!p) throw new Error(`glass singer: no consonant "${ipa}"`);
  const cal = CONSONANT_CAL[body][ipa];
  return { ...p, ipa, targets: cal ? { ...p.targets, ...cal } : p.targets };
}

/**
 * Diphthongs and r-coloured vowels, as the vowels they move through. Mandarin's own: u̠ and ʊ̠ are its back u and ong, əɝ aɝ its er, and a
 * medial glide is part of a rising nucleus (u̠a, iaʊ̠).
 */
const EXPAND = {
  aɪ: ["a", "ɪ"],
  aʊ: ["a", "ʊ"],
  ɔɪ: ["ɔ", "ɪ"],
  eɪ: ["e", "i"],
  oʊ: ["o", "u"],
  ɚ: ["ɝ"],
  ia: ["i", "a"],
  iɛ: ["i", "ɛ"],
  iɑ: ["i", "ɑ"],
  iʊ: ["i", "ʊ"],
  ua: ["u", "a"],
  uo: ["u", "o"],
  uɑ: ["u", "ɑ"],
  uə: ["u", "ə"],
  yɛ: ["y", "ɛ"],
  əɝ: ["ə", "ɝ"],
  aɝ: ["a", "ɝ"],
  uɔ: ["u", "ɔ"],
  u̠a: ["u̠", "a"],
  u̠ɔ: ["u̠", "ɔ"],
  u̠ɑ: ["u̠", "ɑ"],
  u̠ə: ["u̠", "ə"],
  u̠aɪ: ["u̠", "a", "ɪ"],
  u̠eɪ: ["u̠", "e", "i"],
  iʊ̠: ["i", "ʊ̠"],
  aʊ̠: ["a", "ʊ̠"],
  əʊ̠: ["ə", "ʊ̠"],
  iaʊ̠: ["i", "a", "ʊ̠"],
  iəʊ̠: ["i", "ə", "ʊ̠"],
  əʊ: ["ə", "ʊ"],
  iaʊ: ["i", "a", "ʊ"],
  iəʊ: ["i", "ə", "ʊ"],
  uaɪ: ["u", "a", "ɪ"],
  ueɪ: ["u", "e", "i"],
};
const RISING = new Set("ia iɛ iɑ iʊ ua uo uɑ uə yɛ uɔ əɝ aɝ iaʊ iəʊ uaɪ ueɪ u̠a u̠ɔ u̠ɑ u̠ə u̠aɪ u̠eɪ iʊ̠ iaʊ̠ iəʊ̠".split(" "));
const expand = (ipa) => (Object.hasOwn(EXPAND, ipa) ? EXPAND[ipa] : null);
/** A rising nucleus: its first part is a short glide. */
export const isRising = (ipa) => RISING.has(ipa);
/** A rising nucleus's on-glide, sung short before the beat. */
export const onglide = (ipa) => (isRising(ipa) ? expand(ipa)[0] : null);
/** The vowel a sung note holds: a falling diphthong's first part, a rising nucleus's second, else the vowel itself. */
export function heldVowel(ipa) {
  const p = expand(ipa);
  return p && p.length >= 2 ? p[isRising(ipa) ? 1 : 0] : ipa;
}
/** What a held note glides off to at its end. */
export function offglide(ipa) {
  const p = expand(ipa);
  return p && (p.length === 3 || (p.length === 2 && !isRising(ipa))) ? p[p.length - 1] : null;
}

const VOWEL_KEYS = ["tbX", "tbY", "jaw", "lipAp", "lipProt", "lipWidth", "root", "larynx", "ttCurl"];
export const isVowel = (ipa) => Object.hasOwn(VOWELS.man, ipa) || Object.hasOwn(EXPAND, ipa);
function vowelArtic(ipa, body) {
  const v = VOWELS[body][ipa];
  if (!v) return null;
  const out = {};
  for (const k of VOWEL_KEYS) if (k in v) out[k] = v[k];
  // a rhotic's tongue tip is part of the vowel, and so is the tip of Mandarin's apical ɿ
  if ((v.ttCurl ?? 0) > 0.05 || ipa === "ɿ") {
    out.ttX = v.ttX;
    out.ttY = v.ttY;
  }
  return out;
}

// ---------------------------------------------------------------- the planner (phonetics/planner.rs, sung branch)

const LET_GO_OPEN_AT = 0.06;
const LET_GO_OPENING = 0.15;
const LET_GO_BREATH = 0.015;
const LET_GO_ROOM = 2 * (LET_GO_OPENING - LET_GO_OPEN_AT);
const VOICED_FRICATIVE_OPENING = 0.09;
const DH_OPENING = 0.035;
const AFFRICATE_CLOSURE = 0.45;
const DEFAULT_VOT = 0.05;
/** How long after a voiceless fricative's constriction opens the voice returns (s), and how much later its folds open when told. */
const FRICATIVE_VOICE_LAG = 0.027;
const FRICATIVE_OPEN_DELAY = 0.045;
const PALATAL_STRENGTH = 3;
const PALATAL_RAMP = 0.04;

/** The tongue body's posture for a palatalized consonant: /j/'s, on the coordinates the consonant does not use. */
function palatalBody(def, body) {
  if (def.place === "palatal" || def.manner === "glottal") return null;
  const j = phoneme("j", body).targets;
  const free = BODY.filter((k) => !def.dominant.includes(k));
  return free.length ? Object.fromEntries(free.map((k) => [k, j[k]])) : null;
}

const flat = (targets) => {
  const to = [];
  for (const k in targets) to.push(K[k], targets[k]);
  return to;
};

function gesture(out, t0, t1, rampIn, rampOut, strength, targets, label, extra) {
  const g = { t0, t1, rampIn, rampOut, strength, to: flat(targets), label, ...extra };
  out.push(g);
  return g;
}

/** A dominant gesture on the consonant's own articulators and a weak one on the rest, latencies compensated. */
function oralGestures(out, def, tg, a, b, speed, label) {
  const dom = {},
    sec = {};
  let nDom = 0,
    nSec = 0;
  for (const k in tg) {
    if (def.dominant.includes(k)) ((dom[k] = tg[k]), nDom++);
    else ((sec[k] = tg[k]), nSec++);
  }
  const bodyOnly = def.dominant.every((k) => k === "tbX" || k === "tbY" || k === "root");
  const sp = bodyOnly ? 1 + (speed - 1) * 0.35 : speed;
  const closing = def.manner === "stop" || def.manner === "nasal" || def.manner === "affricate";
  const lipsOnly = def.dominant.every((k) => k === "lipAp" || k === "labiodental");
  const lead = closing ? (bodyOnly ? 0.034 : lipsOnly ? 0.019 : 0.02) : 0;
  const early = closing ? (bodyOnly ? 0.024 : lipsOnly ? 0.022 : 0.031) : 0.008;
  if (nDom) gesture(out, a - early, Math.max(a + 0.01, b - lead), 0.03, bodyOnly ? 0.03 : 0.018, 40, dom, label, { speed: sp, hold: 0.045 });
  const alveolar = def.place === "alveolar" && !("tbX" in tg) && ["stop", "nasal", "fricative", "affricate", "tap"].includes(def.manner);
  if (alveolar) gesture(out, a, b, 0.05, 0.05, 1.2, { tbX: 3.2, tbY: 7.4 }, label);
  if (nSec) {
    const place = bodyOnly ? sec.tbX : undefined;
    if (place !== undefined) {
      delete sec.tbX;
      nSec--;
    }
    if (nSec) gesture(out, a, b, 0.05, 0.05, 2.2, sec, label);
    if (place !== undefined) gesture(out, a, b, 0.05, 0.05, 0.25, { tbX: place }, label);
  }
}

const nasalDelay = (place) =>
  place === "bilabial" || place === "labiodental" ? 0.01 : place === "velar" || place === "uvular" || place === "palatal" ? 0.02 : 0.015;

function stopDelay(place, prev) {
  if (!prev) return 0;
  let d;
  if (prev.vowel) d = [0.005, 0.019, 0.015];
  else if (["s", "z", "ʃ", "ʒ"].includes(prev.ipa)) d = [0.02, 0.03, 0.02];
  else return 0;
  return place === "bilabial" || place === "labiodental" ? d[0] : place === "velar" || place === "uvular" || place === "palatal" ? d[2] : d[1];
}

const PLACE_RANK = { bilabial: 0, labiodental: 1, dental: 2, alveolar: 3, postalveolar: 4, retroflex: 5, palatal: 6, velar: 7, uvular: 8 };
/** A stop that closes behind another stop's closure with its articulator already placed. */
function prePlaced(segs, i) {
  const def = segs[i].def,
    prev = segs[i - 1]?.def;
  if (!def || !prev || i < 2 || def.manner !== "stop" || prev.manner !== "stop" || !(PLACE_RANK[prev.place] < PLACE_RANK[def.place])) return false;
  const before = segs[i - 2];
  const tg = before.def?.targets ?? (before.vowel?.ttCurl > 0.05 ? before.vowel : null);
  return !!tg && def.dominant.every((k) => k in tg);
}

/** The end of everything a gesture does. */
const gestureEnd = (g) => g.t1 + g.rampOut + (g.hold ?? 0);
const pitchRamp = (dur) => Math.min(0.06, Math.max(0.008, 0.5 * dur));
const affricateFolds = (out, open, t1, label) => {
  const [hold, closing] = t1 - open > 0.03 ? [t1 - 0.03, 0.03] : [open, t1 - open];
  return gesture(out, open, hold, 0.035, closing, 6, { abduction: 0.36 }, label);
};

/**
 * Sung segments {ipa, dur, f0, aspirated?, vot?, palatalized?, glide?} to gestures. The first segment starts 60 ms after `t0`. A segment with
 * `glide` is reached over that long while the vowel before lets go: one movement.
 */
function planTimed(input, body, t0Plan, gestures, timeline) {
  const segs = [];
  for (const s of input) {
    const parts = expand(s.ipa);
    if (parts) {
      const shares = parts.length === 3 ? [0.25, 0.45, 0.3] : parts.length === 1 ? [1] : isRising(s.ipa) ? [0.3, 0.7] : [0.55, 0.45];
      parts.forEach((ipa, i) => segs.push({ ipa, dur: s.dur * shares[i], f0: s.f0 }));
    } else segs.push({ ...s });
  }
  for (const s of segs) {
    s.vowel = vowelArtic(s.ipa, body);
    s.def = s.vowel ? null : phoneme(s.ipa, body);
  }
  for (let i = 0; i < segs.length; i++) {
    // /ð/ after a pause or an obstruent is a dental closure and a weak burst
    const after = i === 0 || ["stop", "affricate", "fricative"].includes(segs[i - 1].def?.manner);
    if (segs[i].ipa === "ð" && after) segs[i].def = { ...segs[i].def, manner: "stop", targets: DENT };
  }
  let t = t0Plan + 0.06;
  for (const s of segs) {
    s.t0 = t;
    s.t1 = t += s.dur;
  }
  const end = t;
  const vowels = segs.filter((s) => s.vowel);
  // vowel gestures overlap their neighbours so the tongue travels vowel to vowel through the consonants
  vowels.forEach((s, n) => {
    const prev = n > 0 ? vowels[n - 1].t1 : s.t0 - 0.08;
    const next = n < vowels.length - 1 ? vowels[n + 1].t0 : s.t1 + 0.08;
    let rIn = Math.max(0.03, 0.75 * (s.t0 - prev)) + 0.01;
    let rOut = Math.max(0.03, 0.4 * (next - s.t1)) + 0.01;
    const i = segs.indexOf(s);
    if (s.glide > 0 && segs[i - 1]?.vowel) rIn = Math.max(0.01, s.glide);
    const after = segs[i + 1];
    if (after?.vowel && after.glide > 0) rOut = Math.max(0.01, after.t1 - after.t0);
    gesture(gestures, s.t0, s.t1, rIn, rOut, 1, s.vowel, s.ipa);
  });
  segs.forEach((s, i) => {
    const { t0, t1 } = s;
    const dur = t1 - t0;
    timeline.push({ ipa: s.ipa, t0, t1, kind: s.vowel ? "vowel" : s.def.manner });
    const def = s.def;
    if (!def) return;
    const nextVowel = !!segs[i + 1]?.vowel;
    const prevSeg = segs[i - 1];
    const tg = def.targets;
    const closeAt = (d) => t0 + Math.min(d, Math.max(0, dur - 0.03));
    if (def.manner === "stop") oralGestures(gestures, def, tg, closeAt(prePlaced(segs, i) ? 0.025 : stopDelay(def.place, prevSeg)), t1, 1.55, s.ipa);
    else if (def.manner === "nasal") oralGestures(gestures, def, tg, closeAt(nasalDelay(def.place)), t1, 1.55, s.ipa);
    else if (def.manner === "tap") oralGestures(gestures, def, tg, t0, t1, 2.8, s.ipa);
    else if (def.manner === "affricate") {
      const split = t0 + dur * AFFRICATE_CLOSURE;
      oralGestures(gestures, def, tg, t0, split, 2.0, s.ipa);
      const rel = phoneme(def.release, body);
      oralGestures(gestures, rel, rel.targets, Math.max(t0, split - 0.015), t1, 1.4, s.ipa);
    } else if (def.manner === "fricative" || def.manner === "approximant" || def.manner === "lateral")
      oralGestures(gestures, def, tg, t0, t1, 1.3, s.ipa);
    if (def.manner === "nasal") {
      const next = segs[i + 1]?.def;
      const seal = next && next.manner === "stop" && next.voiced ? t1 - 0.005 : t1 - 0.02;
      gesture(gestures, t0 - 0.02, seal, 0.05, 0.03, 4, { velum: 0.45 }, "velum");
    }
    // phonation
    let voicedAgain = t1; // when the folds are back, after an aspirated release
    if (def.glottal === "open") gesture(gestures, t0 - 0.01, t1 - 0.01, 0.03, 0.035, 5, { abduction: 0.33 }, "h");
    else if (def.glottal === "breathy") gesture(gestures, t0, t1, 0.03, 0.03, 5, { abduction: 0.1 }, "ɦ");
    else if (def.glottal === "stop") gesture(gestures, t0, t1, 0.012, 0.015, 8, { closure: 1 }, "ʔ");
    else if (!def.voiced) {
      const told = s.aspirated !== undefined || s.vot !== undefined;
      if (def.manner === "affricate" && !told) voicedAgain = gestureEnd(affricateFolds(gestures, t0 + 0.15 * dur, t1, "aspiration"));
      else if (def.manner === "stop" || def.manner === "affricate") {
        const aspirated = s.aspirated ?? (nextVowel && prevSeg?.ipa !== "s");
        // the folds stay apart past the release by 40% of the default 50 ms; a front end's `vot` moves that by the whole difference
        const past = !aspirated ? 0.012 * 0.4 : s.vot === undefined ? DEFAULT_VOT * 0.4 : Math.max(0, 0.4 * DEFAULT_VOT + s.vot - DEFAULT_VOT);
        const g = gesture(gestures, t0 + 0.25 * dur, t1 + past, 0.035, aspirated ? 0.045 : 0.02, 6, { abduction: aspirated ? 0.36 : 0.22 }, "aspiration"); // prettier-ignore
        voicedAgain = gestureEnd(g);
      } else {
        const early = t0 - 0.015;
        const last = t1 + 0.005 + (s.vot === undefined ? 0 : s.vot - FRICATIVE_VOICE_LAG);
        const on = s.vot === undefined ? early : Math.min(early + FRICATIVE_OPEN_DELAY, t1);
        gesture(gestures, on, Math.max(t0 + 0.01, on + 0.01, last), 0.03, 0.03, 6, { abduction: 0.3 }, "voiceless");
      }
    } else if (s.ipa === "ð" && def.manner === "stop")
      gesture(gestures, t0 - 0.015, t1, 0.03, 0.03, 6, { abduction: VOICED_FRICATIVE_OPENING }, "stop-like ð");
    else if (def.manner === "fricative") {
      const opening = s.ipa === "ð" && prevSeg?.def?.manner === "nasal" ? DH_OPENING : VOICED_FRICATIVE_OPENING;
      gesture(gestures, t0 - 0.015, t1, 0.03, 0.03, 3, { abduction: opening }, "voiced frication");
    } else if (def.manner === "affricate") affricateFolds(gestures, t0 + dur * AFFRICATE_CLOSURE, t1, "voiced affricate");
    // palatalization: the tongue body goes toward /j/ under the consonant and lets go into the vowel
    const palatal = s.palatalized && palatalBody(def, body);
    if (palatal) gesture(gestures, t0, voicedAgain, PALATAL_RAMP, PALATAL_RAMP, PALATAL_STRENGTH, palatal, "palatalized");
  });
  // breath, and the folds' way of ending a phrase
  const sonorantDef = (d) => d && ["nasal", "approximant", "lateral", "tap"].includes(d.manner);
  const last = segs[segs.length - 1];
  const sonorant = !!last.vowel || sonorantDef(last.def);
  let from = segs.length;
  while (from > 0 && !segs[from - 1].vowel && sonorantDef(segs[from - 1].def)) from--;
  if (from > 0 && segs[from - 1].vowel) {
    const pitch = segs[--from].f0;
    while (from > 0 && segs[from - 1].vowel && segs[from - 1].f0 === pitch) from--;
  }
  const room = from < segs.length ? end - segs[from].t0 : 0;
  const letGo = sonorant && room >= LET_GO_ROOM;
  gesture(gestures, t0Plan + 0.06, letGo ? end + LET_GO_BREATH : end, 0.04, 0.05, 1, { breath: 1 }, "breath");
  if (letGo) gesture(gestures, end + LET_GO_OPEN_AT, end + 0.1, LET_GO_OPENING, 0.06, 2, { abduction: 0.22 }, "exhale");
  else gesture(gestures, end + (sonorant ? 0.045 : 0.015), end + 0.1, 0.03, 0.06, 6, { abduction: 0.22 }, "exhale");
  // pitch: each vowel holds its note, and a consonant given a pitch moves it before the vowel
  for (const s of segs) {
    const r = pitchRamp(s.t1 - s.t0);
    if (s.f0) gesture(gestures, s.t0, s.t1, r, r, 6, { f0: s.f0 }, "pitch");
  }
  return end;
}

// ---------------------------------------------------------------- songs (phonetics/sing.rs, plan_song)

const MIN_VOWEL = 0.05;
const MIN_CONSONANT = 0.012;
/** A phrase's first movement begins this long before its first segment (s). */
const PHRASE_LEAD = 0.062;
/** A falling diphthong glides off over this share of its held part, unless its rhyme is closing. */
const OFFGLIDE = 0.2;
/** A rising nucleus's medial glide, sung before the beat (s). */
const MEDIAL_GLIDE = 0.05;
/** A closing rhyme (Mandarin's) ends in one movement over at most this share of the vowel. */
const CLOSING_SHARE = 0.6;
/** How strongly the tongue body heads for a closing rhyme's coda before it closes, and over how long at most (s). */
const CLOSING_VELAR = 1.2;
const CLOSING_ALVEOLAR = 0.6;
const CLOSING_APPROACH_MAX = 0.15;
const NASALS = ["m", "n", "ŋ"];

const total = (segs) => segs.reduce((s, c) => s + c.dur, 0);
const sound = (c) => (typeof c === "string" ? { ipa: c } : c);
/** Sung consonants at their note's pitch: the front end's duration, or the spoken one a little shorter. */
const consonantsAt = (list, hz) =>
  (list ?? []).map((c) => {
    const { ipa, dur, aspirated, vot, palatalized } = sound(c);
    return { ipa, dur: dur ?? phoneme(ipa, "man").dur * 0.8, aspirated, vot, palatalized, f0: hz };
  });

/** Shrink the consonants between two vowels so the next vowel still lands on its beat. */
function fit(a, b, span) {
  const cons = total(a) + total(b);
  const room = span - MIN_VOWEL;
  if (cons <= room || cons <= 0) return;
  const scale = Math.max(0, room) / cons;
  for (const c of [...a, ...b]) c.dur = Math.max(MIN_CONSONANT, c.dur * scale);
}

/** Consonants shortened by `f`, their aspiration with them. */
function shorten(segs, f) {
  for (const c of segs) {
    c.dur = Math.max(MIN_CONSONANT, c.dur * f);
    if (c.vot !== undefined) c.vot *= f;
  }
}

/** Where the tongue body heads in a closing rhyme's vowel before its nasal coda closes. */
function codaApproach(coda, vowel, body) {
  if (coda === "n") return [CLOSING_ALVEOLAR, { tbX: 3.2, tbY: 7.4 }];
  if (coda !== "ŋ") return null;
  const v = vowelArtic(vowel, body);
  const to = {};
  // up toward the velum unless the vowel is close under it already, and back from a front vowel
  const rise = v?.tbY === undefined || v.tbY < 6.95,
    back = v?.tbX > 3;
  if (rise) to.tbY = 7.95;
  if (back) to.tbX = 2.83;
  return rise || back ? [CLOSING_VELAR, to] : null;
}

/** A consonant's own closure: the targets of the articulators that make it. */
function closure(ipa, body) {
  const def = phoneme(ipa, body);
  return Object.fromEntries(Object.entries(def.targets).filter(([k]) => def.dominant.includes(k)));
}

/**
 * The notes of one stretch between rests: sung phrase by phrase as their syllables' `phraseEnd` says, on one voice. `notes`: [{midi, beats,
 * t, dur, syllable}]; a note with no syllable carries the vowel before it on (melisma).
 */
function planPhrase(notes, body, vibrato, timeline) {
  const n = notes.length;
  const syl = [];
  for (let i = 0; i < n; i++) {
    const s = notes[i].syllable;
    if (!s && i === 0) throw new Error("glass singer: a phrase cannot start on a note without a syllable");
    const held = s ?? { ...syl[i - 1], melisma: true, phraseEnd: false, voiceLag: undefined, onsetShare: undefined };
    syl.push({ ...held, nucleus: sound(held.nucleus) });
  }
  const melisma = (i) => i < n && (!notes[i].syllable || !!syl[i].melisma);
  /** The syllable whose rhyme ends a melisma that reaches note k. */
  const chain = (k) => {
    while (k > 0 && melisma(k)) k--;
    return syl[k];
  };
  const voiceLag = (k) => (melisma(k) || !syl[k].onset?.length ? 0 : Math.max(0, syl[k].voiceLag ?? 0));
  const times = notes.map((note) => note.t);
  // where each note's vowel starts: on its beat, or ahead of it by what the voice lags the onset
  const starts = times.map((t, k) => t - (onglide(syl[k].nucleus.ipa) ? 0 : voiceLag(k)));
  const hzOf = (k) => midiToHz(notes[k].midi);
  const onsetFor = (k) => {
    if (melisma(k)) return [];
    const on = consonantsAt(syl[k].onset, hzOf(k));
    // a rising nucleus's medial glide ends the onset, so it is done by the beat
    const glide = onglide(syl[k].nucleus.ipa);
    if (glide) on.push({ ipa: glide, dur: MEDIAL_GLIDE + voiceLag(k), f0: hzOf(k) });
    return on;
  };
  const gestures = [];
  let end = 0;
  for (let i = 0, j; i < n; i = j + 1) {
    j = i;
    while (j < n - 1 && !syl[j].phraseEnd) j++;
    const onsets = [];
    const codas = [];
    for (let k = i; k <= j; k++) {
      onsets.push(onsetFor(k));
      codas.push(k < j && melisma(k + 1) ? [] : consonantsAt(chain(k).coda, hzOf(k)));
    }
    const nextOnset = j + 1 < n ? starts[j + 1] - total(onsetFor(j + 1)) : null;
    // a short breath before the next phrase; before a rest the breath comes from the rest
    const reserve = j === n - 1 ? 0.05 : 0.12;
    const lastEnd = times[j] + notes[j].dur - Math.min(reserve, 0.3 * notes[j].dur);
    // how long past the phrase's end a nasal coda may be held while the voice fades
    const fade = nextOnset === null ? 0.15 : Math.min(0.15, Math.max(0, nextOnset - 0.05 - lastEnd));
    // a syllable with `onsetShare` shortens what comes before its vowel on a fast note
    for (let k = i; k < j; k++) {
      const share = syl[k + 1].onsetShare;
      if (!(share > 0)) continue;
      const lead = times[k + 1] - starts[k + 1];
      const cons = total(codas[k - i]) + total(onsets[k + 1 - i]) + lead;
      const room = share * (times[k + 1] - times[k]);
      if (cons > room && cons > 0) {
        const f = room / cons;
        shorten(codas[k - i], f);
        shorten(onsets[k + 1 - i], f);
        starts[k + 1] = times[k + 1] - lead * f;
      }
    }
    // the first syllable has only the time before its first beat
    if (i === 0 && voiceLag(0) > 0) {
      const lead = times[0] - starts[0];
      const cons = total(onsets[0]) + lead;
      const room = times[0] - PHRASE_LEAD;
      if (cons > room && room > 0) {
        const f = room / cons;
        shorten(onsets[0], f);
        starts[0] = times[0] - lead * f;
      }
    }
    for (let k = i; k <= j; k++) fit(codas[k - i], k < j ? onsets[k + 1 - i] : [], k < j ? starts[k + 1] - starts[k] : lastEnd - starts[k]);
    const firstOnset = total(onsets[0]);
    const segs = [];
    const spans = [];
    const closingSpans = [];
    let finalCoda = null;
    for (let k = i; k <= j; k++) {
      const hz = hzOf(k);
      const coda = codas[k - i];
      const noteEnd = k < j ? starts[k + 1] - total(onsets[k + 1 - i]) : lastEnd;
      const vdur = Math.max(0.02, noteEnd - starts[k] - total(coda));
      const nucleus = syl[k].nucleus.ipa;
      if (!isVowel(nucleus) && !Object.hasOwn(CONSONANTS, nucleus)) throw new Error(`glass singer: no vowel "${nucleus}"`);
      const held = heldVowel(nucleus);
      const rule = chain(k);
      const closing = rule.closing > 0 ? rule.closing : null;
      const off = k < j && melisma(k + 1) ? null : offglide(nucleus);
      segs.push(...onsets[k - i]);
      if (off && closing) {
        // the vowel moves into the off-glide over the note's end, and the glide is not held
        const half = 0.5 * Math.min(closing, CLOSING_SHARE * vdur);
        segs.push({ ipa: held, dur: vdur - half, f0: hz }, { ipa: off, dur: half, f0: hz, glide: half });
      } else if (off) {
        const share = Math.min(0.95, Math.max(0.05, rule.offglideShare ?? OFFGLIDE));
        segs.push({ ipa: held, dur: vdur * (1 - share), f0: hz }, { ipa: off, dur: vdur * share, f0: hz });
      } else segs.push({ ipa: held, dur: vdur, f0: hz });
      const first = coda[0]?.ipa;
      if (closing && NASALS.includes(first)) {
        closingSpans.push([starts[k], starts[k] + vdur, rule.nasalLead ?? 0, codaApproach(first, held, body)]);
        if (k === j && coda.length === 1) finalCoda = [starts[k] + vdur + total(coda), closure(first, body)];
      }
      segs.push(...coda);
      spans.push([starts[k], starts[k] + vdur]);
      notes[k].vowelEnd = starts[k] + vdur;
    }
    const sung = [];
    const planned = planTimed(segs, body, starts[i] - firstOnset - 0.06, sung, timeline);
    for (const g of sung) {
      // let the folds part only when they can open and close before the next phrase's first sound
      if (nextOnset !== null && g.label === "exhale" && gestureEnd(g) > nextOnset) {
        if (g.t0 >= nextOnset) continue;
        const close = Math.min(g.rampOut, nextOnset - g.t0);
        g.strength *= close / g.rampOut;
        g.t1 = nextOnset - close;
        g.rampOut = close;
      }
      gestures.push(g);
    }
    // a closing rhyme's nasal coda: the velum comes down gradually, the tongue body is on its way
    for (const [a, b, lead, approach] of closingSpans) {
      const len = Math.min(lead * (b - a), 0.25);
      if (len > 0) gesture(gestures, b - 0.06, b + 0.02, len, 0.03, 2, { velum: 0.3 }, "nasal vowel");
      if (approach) gesture(gestures, b - 0.01, b + 0.02, Math.min(CLOSING_APPROACH_MAX, 0.5 * (b - a)), 0.03, approach[0], approach[1], "coda approach"); // prettier-ignore
    }
    // and at the end of a phrase it stays closed until the voice has faded
    if (finalCoda) {
      const [t, hold] = finalCoda;
      const alone = j + 1 >= n;
      const [held, release, velum] = alone ? [0.1, 0.12, 0.25] : [Math.min(0.1, fade), 0.05, Math.min(0.1, fade)];
      gesture(gestures, t - 0.03, t + held, 0.02, release, 40, hold, "coda held");
      gesture(gestures, t - 0.03, t + velum, 0.02, 0.05, 4, { velum: 0.45 }, "velum");
    }
    for (const [a, b] of spans) if (b - a > 0.3) gesture(gestures, a + 0.22, b, 0.3, 0.06, 4, { vibrato }, "vibrato");
    end = Math.max(end, planned);
  }
  return { gestures, end };
}

/**
 * Plan a song. `notes`: [{midi, beats, syllable}], a syllable being {onset, nucleus, coda} in IPA, each sound a string or an object with the
 * marks of its front end (lyrics/); midi 0 is a rest and ends the breath; a sounding note without a syllable continues the vowel. Every
 * note's vowel lands on its beat, its onset consonants come before it (a syllable with `voiceLag` leads the beat, so its voice is on it). `body`: "man" | "woman". `t0`: the first beat, seconds.
 * Returns plain JSON.
 */
export function planSong(notes, { bpm, body = "man", t0 = 0.3, vibrato = 32 }) {
  const beat = 60 / bpm;
  const phrases = [];
  const sung = [];
  const segments = [];
  let group = [];
  let t = t0;
  const flush = () => {
    if (!group.length) return;
    const english = diction(group);
    const { gestures, end } = planPhrase(group, body, vibrato, segments);
    let start = Infinity;
    for (const g of gestures) start = Math.min(start, g.t0 - g.rampIn);
    phrases.push({
      english,
      start: Math.max(0, start - 0.02),
      end,
      gestures,
      f0: midiToHz(group[0].midi),
      from: sung.length - group.length,
      to: sung.length,
    });
    group = [];
  };
  for (const n of notes) {
    if (n.midi > 0) {
      const note = { midi: n.midi, beats: n.beats, t, dur: n.beats * beat, syllable: n.syllable ?? null };
      group.push(note);
      sung.push(note);
    } else flush();
    t += n.beats * beat;
  }
  flush();
  shapeBreath({ phrases, segments });
  const gestures = phrases.flatMap((p) => p.gestures);
  return {
    bpm,
    body,
    t0,
    duration: t,
    end: phrases.length ? phrases[phrases.length - 1].end : t0,
    f0: phrases[0]?.f0 ?? 110,
    pressure: 9,
    tension: 0.55,
    notes: sung,
    phrases,
    segments,
    gestures,
  };
}

/** One breath of a plan, to be rendered on its own: gesture times count from the phrase's `start`. */
export function phrasePlan(plan, i) {
  const p = plan.phrases[i];
  return {
    body: plan.body,
    origin: p.start,
    start: p.start,
    seconds: p.end + 0.45 - p.start,
    f0: p.f0,
    pressure: plan.pressure,
    tension: plan.tension,
    gestures: p.gestures,
  };
}
