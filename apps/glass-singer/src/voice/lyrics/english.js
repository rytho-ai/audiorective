// English words to sounds: a port of CHIMERA's phonetics/english.rs (the sung reading) and the syllable splitting of syllables.rs.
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
import { isVowel } from "../plan.js";

const ARPA = Object.fromEntries(
  "AA:ɑ AE:æ AH:ʌ AO:ɔ AW:aʊ AY:aɪ EH:ɛ ER:ɝ EY:eɪ IH:ɪ IY:i OW:oʊ OY:ɔɪ UH:ʊ UW:u B:b CH:tʃ D:d DH:ð F:f G:g HH:h JH:dʒ K:k L:l M:m N:n NG:ŋ P:p R:ɹ S:s SH:ʃ T:t TH:θ V:v W:w Y:j Z:z ZH:ʒ" // prettier-ignore
    .split(" ")
    .map((p) => p.split(":")),
);
const VOWELS = new Set("ɑ æ ʌ ə ɔ aʊ aɪ ɛ ɝ ɚ eɪ ɪ i oʊ ɔɪ ʊ u".split(" "));
/** The dictionary keeps one reading per word; for these it kept the rarer one. */
const HOMOGRAPHS = new Map(Object.entries({ wind: "W IH1 N D", read: "R IY1 D", live: "L IH1 V", lead: "L IY1 D", close: "K L OW1 Z", wound: "W UW1 N D" })); // prettier-ignore

/** `word\tPHONES` lines (public/data/cmudict.txt.gz, unpacked). */
export function parseDictionary(text) {
  const dict = new Map();
  for (const line of text.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab > 0) dict.set(line.slice(0, tab), line.slice(tab + 1));
  }
  return dict;
}

function arpabet(phones) {
  const out = [];
  for (const phone of phones.split(/\s+/)) {
    const m = /^([A-Z]+)([012])?$/.exec(phone);
    if (!m) continue;
    const [, base, digit] = m;
    const stress = digit === "1" ? 1 : digit === "2" ? 2 : 0;
    let ipa = ARPA[base];
    if (!ipa) continue;
    if (base === "AH" && stress === 0) ipa = "ə";
    if (base === "ER" && stress === 0) ipa = "ɚ";
    out.push({ ipa, stress: VOWELS.has(ipa) ? stress : 0 });
  }
  return out;
}

/** The possessive 's after a stem of the dictionary. */
function appendS(segs) {
  const last = segs.at(-1)?.ipa;
  if (last === undefined) return;
  const add = (ipa) => segs.push({ ipa, stress: 0 });
  const sibilant = ["s", "z", "ʃ", "ʒ", "tʃ", "dʒ"].includes(last);
  if (sibilant) add("ɪ");
  add(!sibilant && ["p", "t", "k", "f", "θ"].includes(last) ? "s" : "z");
}

function possessive(dict, lower, clean) {
  if (!dict) return null;
  let stem = null;
  if (clean.endsWith("'s")) stem = clean.slice(0, -2);
  else if (!lower.startsWith("'") && lower.endsWith("s'") && !clean.endsWith("ss") && clean.endsWith("s")) stem = clean.slice(0, -1);
  if (stem === null || stem.length < 2) return null;
  const entry = HOMOGRAPHS.get(stem) ?? dict.get(stem);
  if (!entry) return null;
  const segs = arpabet(entry);
  appendS(segs);
  return segs;
}

/** One word to its sounds: the dictionary when there is one, else (and for words it lacks) the spelling rules. */
export function word(w, dict) {
  const lower = w.replaceAll("’", "'").toLowerCase();
  const clean = lower.replace(/^['‘]+|['‘]+$/g, "");
  const entry = HOMOGRAPHS.get(clean) ?? dict?.get(clean);
  if (entry) return arpabet(entry);
  if (clean.includes("-")) {
    const source = !lower.startsWith("'") && lower.endsWith("s'") ? lower : clean;
    return source.split("-").flatMap((part) => word(part, dict));
  }
  return possessive(dict, lower, clean) ?? letterToSound(clean);
}

// ---------------------------------------------------------------- letter-to-sound fallback

/** (before, letters, after, sounds), longest first; `#` a word's edge, `V` a vowel letter, `C` a consonant letter. */
const RULES = [
  ["", "tion", "", "ʃ ə n"], ["", "sion", "", "ʒ ə n"], ["", "ture", "", "tʃ ɚ"], ["", "ough", "#", "oʊ"], ["", "augh", "", "ɔ"],
  ["", "igh", "", "aɪ"], ["", "eigh", "", "eɪ"], ["", "tch", "", "tʃ"], ["", "dge", "", "dʒ"], ["", "sch", "", "s k"],
  ["", "ch", "", "tʃ"], ["", "sh", "", "ʃ"], ["", "th", "", "θ"], ["", "ph", "", "f"], ["", "wh", "", "w"], ["", "ck", "", "k"],
  ["", "ng", "#", "ŋ"], ["", "ng", "", "ŋ g"], ["", "qu", "", "k w"], ["#", "kn", "", "n"], ["#", "wr", "", "ɹ"], ["", "gh", "", ""],
  ["", "ee", "", "i"], ["", "ea", "", "i"], ["", "oo", "", "u"], ["", "ou", "", "aʊ"], ["", "ow", "#", "oʊ"], ["", "ow", "", "aʊ"],
  ["", "oi", "", "ɔɪ"], ["", "oy", "", "ɔɪ"], ["", "ai", "", "eɪ"], ["", "ay", "", "eɪ"], ["", "au", "", "ɔ"], ["", "aw", "", "ɔ"],
  ["", "ie", "#", "aɪ"], ["", "ie", "", "i"], ["", "ei", "", "eɪ"], ["", "ey", "#", "i"], ["", "oa", "", "oʊ"], ["", "ue", "#", "u"],
  ["", "er", "#", "ɚ"], ["", "er", "C", "ɝ"], ["", "ir", "", "ɝ"], ["", "ur", "", "ɝ"], ["", "or", "", "ɔ ɹ"], ["", "ar", "", "ɑ ɹ"],
  ["", "le", "#", "ə ɫ"], ["", "ed", "#", "d"], ["", "es", "#", "z"], ["C", "s", "#", "s"], ["V", "s", "#", "z"], ["", "y", "#", "i"],
  ["#", "y", "", "j"], ["C", "y", "", "aɪ"], ["", "e", "#", ""],
  ["", "a", "CV", "eɪ"], ["", "a", "", "æ"], ["", "e", "", "ɛ"], ["", "i", "CV", "aɪ"], ["", "i", "", "ɪ"], ["", "o", "CV", "oʊ"],
  ["", "o", "", "ɑ"], ["", "u", "CV", "u"], ["", "u", "", "ʌ"], ["", "y", "", "ɪ"],
  ["", "c", "e", "s"], ["", "c", "i", "s"], ["", "c", "y", "s"], ["", "c", "", "k"], ["", "g", "e", "dʒ"], ["", "g", "i", "dʒ"], ["", "g", "", "g"],
  ["", "x", "", "k s"], ["", "j", "", "dʒ"], ["", "q", "", "k"], ["", "b", "", "b"], ["", "d", "", "d"], ["", "f", "", "f"], ["", "h", "", "h"],
  ["", "k", "", "k"], ["", "l", "", "l"], ["", "m", "", "m"], ["", "n", "", "n"], ["", "p", "", "p"], ["", "r", "", "ɹ"], ["", "s", "", "s"],
  ["", "t", "", "t"], ["", "v", "", "v"], ["", "w", "", "w"], ["", "z", "", "z"],
]; // prettier-ignore

const vowelLetter = (c) => c !== undefined && "aeiouy".includes(c);
function matches(w, at, context, direction) {
  for (let k = 0, pos = at; k < context.length; k++, pos += direction) {
    const c = direction === 1 ? context[k] : context[context.length - 1 - k];
    const ch = w[pos];
    if (c === "#" ? ch !== undefined : c === "V" ? !vowelLetter(ch) : c === "C" ? ch === undefined || vowelLetter(ch) : ch !== c) return false;
  }
  return true;
}

export function letterToSound(w) {
  const phones = [];
  for (let i = 0; i < w.length; ) {
    const rule = RULES.find(([pre, g, post]) => w.startsWith(g, i) && matches(w, i - 1, pre, -1) && matches(w, i + g.length, post, 1));
    if (!rule) {
      i++;
      continue;
    }
    if (rule[3]) phones.push(...rule[3].split(" "));
    i += rule[1].length;
  }
  let stressed = false;
  return phones.map((ipa) => {
    const vowel = VOWELS.has(ipa);
    const stress = vowel && !stressed ? 1 : 0;
    stressed ||= vowel;
    return { ipa, stress };
  });
}

// ---------------------------------------------------------------- syllables and spelling

const ONSETS = new Set(
  "p b t d k g f v θ ð s z ʃ ʒ h m n l ɹ w j tʃ dʒ pl bl kl gl fl sl pɹ bɹ tɹ dɹ kɹ gɹ fɹ θɹ ʃɹ sp st sk sm sn sw sf tw kw dw gw θw pj bj kj gj mj nj fj vj hj lj spl spɹ stɹ skɹ skw skj spj".split(" "), // prettier-ignore
);

/** Onset, nucleus and coda per syllable: the longest English onset between two vowels goes to the right. */
function syllabify(segs) {
  const at = segs.flatMap((s, i) => (isVowel(s.ipa) ? [i] : []));
  const out = [];
  let start = 0;
  for (let n = 0; n < at.length; n++) {
    const v = at[n],
      next = at[n + 1];
    let end = segs.length;
    if (next !== undefined) {
      const between = segs.slice(v + 1, next);
      let k = between.length;
      while (k > 0 && !ONSETS.has(between.slice(-k).map((s) => s.ipa).join(""))) k--; // prettier-ignore
      end = next - k;
    }
    out.push({ onset: segs.slice(start, v), nucleus: segs[v], coda: segs.slice(v + 1, end) });
    start = end;
  }
  return out;
}

const DIGRAPHS = ["th", "sh", "ch", "ph", "wh", "ck", "gh"];

/** The written word in `n` pieces at its vowel groups ("twin-kle"). */
function splitSpelling(w, n) {
  if (n <= 1) return [w];
  const lower = w.toLowerCase();
  const groups = [...lower.matchAll(/[aeiouy]+/g)].map((m) => [m.index, m.index + m[0].length]);
  const len = w.length;
  const silent = len >= 2 && /[^aeiouy]e$/i.test(w);
  const le = silent && len >= 3 && /[^aeiouyl]le$/i.test(w);
  // a final silent e ("like") is not a syllable, but consonant + "le" is ("lit-tle")
  if (groups.length > 1 && silent && !le && groups.at(-1)[0] + 1 === len) groups.pop();
  if (groups.length < n) return [w, ...Array(n - 1).fill("~")];
  while (groups.length > n) {
    const last = groups.pop();
    groups.at(-1)[1] = last[1];
  }
  const cuts = [0];
  for (let i = 0; i < groups.length - 1; i++) {
    const a = groups[i][1],
      b = groups[i + 1][0],
      gap = b - a;
    const digraph = gap >= 2 && DIGRAPHS.includes(w.slice(b - 2, b).toLowerCase());
    cuts.push(digraph ? b - 2 : a + (gap <= 1 ? 0 : Math.floor(gap / 2)));
  }
  cuts.push(len);
  return cuts.slice(1).map((end, i) => w.slice(cuts[i], end));
}

/** The front end for Latin script: typed hyphens split syllables, else the dictionary decides. */
export const english = (dict) => ({
  starts: (c) => /^[A-Za-z']$/.test(c),
  continues: (c) => /^[A-Za-z'-]$/.test(c),
  claims: () => true,
  word(token) {
    const parts = token.split("-").filter(Boolean);
    return parts.flatMap((part) => {
      const syllables = syllabify(word(part.toLowerCase(), dict));
      const spelled = parts.length > 1 ? [part, ...Array(Math.max(0, syllables.length - 1)).fill("~")] : splitSpelling(part, syllables.length);
      return syllables.map((s, i) => ({ text: spelled[i] ?? "~", ...s }));
    });
  },
});
