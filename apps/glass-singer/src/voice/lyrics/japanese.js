// Kana to sounds, one mora a note: a port of CHIMERA's phonetics/japanese.rs.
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
// し [ɕ], ち [tɕ], つ [ts], ふ [ɸ], ひ [ç], the ら行 a tap, わ [w], う unrounded [ɯ]. ん is a hum for its whole note, っ a held consonant.
// No kanji: a Han character is read as Mandarin, so Japanese lyrics are written in kana.
import { CONSONANTS } from "../plan.js";

const VOWELS = ["a", "i", "ɯ", "e", "o"];
const isKana = (c) => /^[\u3041-\u3096\u30A1-\u30FA\uFF66-\uFF9D]$/.test(c);
/** Marks that only continue a word. */
const isMark = (c) => /^[-\u30FC\uFF70\u301C\uFF5E\u3099-\u309E\u30FD\u30FE\uFF9E\uFF9F]$/.test(c);
const HALFWIDTH = "ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン";

const code = (c) => c.codePointAt(0);
const char = (u) => String.fromCodePoint(u);
function voiced(c) {
  const u = code(c);
  if (u >= 0x304b && u <= 0x3062 && (u - 0x304b) % 2 === 0) return char(u + 1);
  if (u >= 0x3064 && u <= 0x3069 && (u - 0x3064) % 2 === 0) return char(u + 1);
  if (u >= 0x306f && u <= 0x307d && (u - 0x306f) % 3 === 0) return char(u + 1);
  return u === 0x3046 ? "ゔ" : null;
}
const semivoiced = (c) => (code(c) >= 0x306f && code(c) <= 0x307d && (code(c) - 0x306f) % 3 === 0 ? char(code(c) + 2) : null);
const VOICED_W = { わ: "ぁ", ゐ: "ぃ", ゑ: "ぇ", を: "ぉ" };
const voicedW = (c) => VOICED_W[c] ?? null;

/** The word as hiragana [kana, typed]: katakana folded, voicing and iteration marks applied. */
function normalise(word) {
  const out = [];
  for (const ch of word) {
    const full = code(ch) >= 0xff66 && code(ch) <= 0xff9d ? (HALFWIDTH[code(ch) - 0xff66] ?? ch) : ch;
    const u = code(full);
    const semi = "\u309A\u309C\uFF9F".includes(ch);
    if (semi || "\u3099\u309B\uFF9E".includes(ch)) {
      let small = null;
      const last = out.at(-1);
      if (last) {
        const v = semi ? semivoiced(last[0]) : voiced(last[0]);
        if (v) last[0] = v;
        else if (!semi && voicedW(last[0])) {
          small = voicedW(last[0]);
          last[0] = "ゔ";
        }
        last[1] += ch;
      }
      if (small) out.push([small, ""]);
    } else if ("\u309D\u30FD\u309E\u30FE".includes(ch)) {
      const prev = out.at(-1)?.[0];
      if (prev === undefined || !base(prev)) continue;
      const voicing = ch === "\u309E" || ch === "\u30FE";
      if (voicing && !voiced(prev) && voicedW(prev)) out.push(["ゔ", ch], [voicedW(prev), ""]);
      else out.push([voicing && voiced(prev) ? voiced(prev) : prev, ch]);
    } else if (u >= 0x30f7 && u <= 0x30fa) out.push(["ゔ", ch], [voicedW("わゐゑを"[u - 0x30f7]), ""]);
    else if (ch === "\u301C" || ch === "\uFF5E") out.push(["ー", ch]);
    else out.push([u >= 0x30a1 && u <= 0x30f6 ? char(u - 0x60) : full, ch]);
  }
  return out;
}

const ROWS = [
  ["かきくけこ", "k k k k k"], ["がぎぐげご", "g g g g g"], ["さしすせそ", "s ɕ s s s"], ["ざじずぜぞ", "z dʑ z z z"], ["たちつてと", "t tɕ ts t t"],
  ["だぢづでど", "d dʑ z d d"], ["なにぬねの", "n ɲ n n n"], ["はひふへほ", "h ç ɸ h h"], ["ばびぶべぼ", "b b b b b"], ["ぱぴぷぺぽ", "p p p p p"],
  ["まみむめも", "m m m m m"], ["らりるれろ", "ɾ ɾ ɾ ɾ ɾ"],
]; // prettier-ignore
const OTHERS = {
  あ: "|a", い: "|i", ゐ: "|i", う: "|ɯ", え: "|e", ゑ: "|e", お: "|o", を: "|o", や: "j|a", ゆ: "j|ɯ", よ: "j|o", わ: "w|a", ゎ: "w|a", ゔ: "v|ɯ",
  ゕ: "k|a", ゖ: "k|e",
}; // prettier-ignore
/** A base kana's [consonant, vowel]. */
function base(c) {
  for (const [kana, consonants] of ROWS) {
    const i = kana.indexOf(c);
    if (i >= 0) return [consonants.split(" ")[i], VOWELS[i]];
  }
  return Object.hasOwn(OTHERS, c) ? OTHERS[c].split("|") : null;
}
const smallVowel = (c) => "ぁぃぅぇぉ".indexOf(c);
const smallY = (c) => ({ ゃ: "a", ゅ: "ɯ", ょ: "o" })[c];
const isPalatal = (c) => ["ɕ", "tɕ", "dʑ", "ɲ", "ç"].includes(c);

/** The morae of a word: syllables, ん, っ, ー and the hyphen that starts a note of its own. */
function morae(kana) {
  const out = [];
  for (let i = 0; i < kana.length; ) {
    const [c, typed] = kana[i++];
    let src = typed;
    if (c === "ん") out.push({ type: "n", src });
    else if (c === "っ") out.push({ type: "q", src });
    else if (c === "ー") out.push({ type: "long", src });
    else if (c === "-") out.push({ type: "break" });
    else if (smallY(c)) out.push({ type: "syl", onset: ["j"], vowel: smallY(c), src, plain: null });
    else if (smallVowel(c) >= 0) out.push({ type: "syl", onset: [], vowel: VOWELS[smallVowel(c)], src, plain: smallVowel(c) });
    else {
      const found = base(c);
      if (!found) continue;
      const [cons, plainVowel] = found;
      let onset = cons ? [cons] : [],
        vowel = plainVowel;
      let plain = !cons && c !== "を" ? VOWELS.indexOf(vowel) : null;
      const next = kana[i];
      if (next) {
        const k = smallVowel(next[0]),
          y = smallY(next[0]);
        let joined = null,
          to;
        if (k >= 0) {
          if (c === "う" && k !== 2) joined = ["w"];
          else if (c === "い" && k === 3) joined = ["j"];
          else if (c === "く" || c === "ぐ") joined = [cons, "w"];
          else if (!"あいうえおをゐゑ".includes(c) && cons) joined = onset;
          to = VOWELS[k];
        } else if (y) {
          if (!cons && c === "い") joined = ["j"];
          else if (!cons || cons === "j") joined = null;
          else if (cons === "ç") joined = ["h", "j"];
          else joined = isPalatal(cons) ? [cons] : [cons, "j"];
          to = y;
        }
        if (joined) {
          onset = joined;
          vowel = to;
          src += next[1];
          i++;
        }
      }
      out.push({ type: "syl", onset, vowel, src, plain: onset.length ? null : plain });
    }
  }
  return out;
}

/** How much longer than a single one the consonant after っ is held (s). */
const GEMINATE_HOLD = 0.25;
const N_CODA = 0.08;
const N_CLOSING = 0.2;
const N_LEAD = 0.6;
const SUNG_CONSONANT = 0.8;
const YOON_GLIDE_AFTER_G = 0.03;

/** Japanese voiceless stops say their aspiration: k 70 ms, p and t 50. */
function consonant(ipa) {
  const vot = ipa === "k" ? 0.07 : ipa === "p" || ipa === "t" ? 0.05 : undefined;
  return vot === undefined ? { ipa } : { ipa, aspirated: true, vot };
}
/** The nasal ん hums before this mora. */
function nasalBefore(next) {
  const first = next?.type === "syl" ? next.onset[0] : undefined;
  if (["p", "b", "m"].includes(first)) return "m";
  return ["t", "d", "n", "ts", "z", "dz", "ɾ", "tɕ", "dʑ", "ɲ"].includes(first) ? "n" : "ŋ";
}
const canGeminate = (next) => next?.type === "syl" && next.onset.length > 0 && !["j", "w", "ɾ"].includes(next.onset[0]);

/** One word of kana to its sung syllables. */
export function kanaSyllables(word) {
  const kana = normalise(word);
  const hira = kana.map((k) => k[0]).join("");
  if (hira === "こんにちは" || hira === "こんばんは") kana.at(-1)[0] = "わ";
  const all = morae(kana);
  const out = [];
  const melisma = (text, nucleus) => out.push({ text, onset: [], nucleus: { ...nucleus }, coda: [], melisma: true });
  // the chain's first note, the vowel last sung, and what ん or っ left to do
  let head = null,
    lastVowel = null,
    geminate = false,
    afterNasal = false,
    singsVowel = false;
  all.forEach((m, k) => {
    const next = all[k + 1];
    if (m.type === "syl") {
      const continues = m.plain !== null && lastVowel !== null && (lastVowel === m.vowel || (m.plain === 2 && lastVowel === "o"));
      if (continues) melisma(m.src, out.at(-1).nucleus);
      else {
        // ざ行 is an affricate at the start of a word and after ん
        const affricate = afterNasal || !out.length;
        const onset = m.onset.map((c) => consonant(affricate && c === "z" ? "dz" : c));
        // a yōon's consonant is palatalised, but not ぎゃ's g, whose glide is short instead
        if (onset.length === 2 && onset[1].ipa === "j") {
          if (onset[0].ipa === "g") onset[1].dur = YOON_GLIDE_AFTER_G;
          else onset[0].palatalized = true;
        }
        if (geminate && onset.length) onset[0].dur = (CONSONANTS[onset[0].ipa]?.dur ?? 0.07) * SUNG_CONSONANT + GEMINATE_HOLD;
        out.push({ text: m.src, onset, nucleus: { ipa: m.vowel }, coda: [] });
        head = out.length - 1;
        lastVowel = m.vowel;
        singsVowel = true;
      }
      geminate = afterNasal = false;
    } else if (m.type === "long") {
      if (out.length) melisma(m.src, out.at(-1).nucleus);
      geminate = afterNasal = false;
    } else if (m.type === "n") {
      const hum = nasalBefore(next);
      if (["m", "n", "ŋ"].includes(out.at(-1)?.nucleus.ipa)) melisma(m.src, out.at(-1).nucleus);
      else {
        // the note before closes into the hum
        if (head !== null && singsVowel) Object.assign(out[head], { coda: [{ ipa: hum, dur: N_CODA }], closing: N_CLOSING, nasalLead: N_LEAD });
        out.push({ text: m.src, onset: [], nucleus: { ipa: hum }, coda: [] });
        head = out.length - 1;
        singsVowel = false;
      }
      lastVowel = null;
      geminate = false;
      afterNasal = true;
    } else if (m.type === "q") {
      if (head !== null && out.length) {
        if (canGeminate(next)) {
          melisma(m.src, out.at(-1).nucleus);
          geminate = true;
        } else {
          // nothing to hold: a glottal stop cuts the voice
          if (!out[head].coda.length) out[head].coda.push({ ipa: "ʔ" });
          out.push({ text: m.src, onset: [], nucleus: { ipa: "ʔ" }, coda: [] });
          head = out.length - 1;
          singsVowel = false;
        }
      }
      lastVowel = null;
      afterNasal = false;
    } else {
      lastVowel = null;
      geminate = afterNasal = false;
    }
  });
  return out;
}

export const japanese = {
  // the half-width long mark only continues a word
  starts: (c) => isKana(c) && c !== "\uFF70",
  continues: (c) => isKana(c) || isMark(c),
  claims: () => true,
  word: kanaSyllables,
};
