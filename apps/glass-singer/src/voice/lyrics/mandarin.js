// Han characters and toned pinyin to sounds: a port of CHIMERA's phonetics/mandarin.rs (the sung reading).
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
// Readings come from a lexicon (public/data/mandarin.txt.gz): each character's most common reading, and the phrases that read otherwise.
// Tones are read (they decide sandhi and the neutral tone's vowel) and not sung: a song follows its melody.
import { heldVowel, isRising, offglide, onglide } from "../plan.js";
import WORDS from "./mandarin-words.json" with { type: "json" };

export const isHan = (c) => /^[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]$/.test(c);

/** 字\tzhong1 and 银行\tyin2 hang2 lines. */
export function parseLexicon(text) {
  const chars = new Map(),
    phrases = new Map();
  let longest = 0;
  for (const line of text.split(/\r?\n/)) {
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const w = line.slice(0, tab),
      syllables = line.slice(tab + 1).split(" ").filter(Boolean), // prettier-ignore
      cs = [...w];
    if (cs.length === 1 && syllables.length === 1) chars.set(w, syllables[0]);
    else if (cs.length === syllables.length && cs.length > 1) {
      longest = Math.max(longest, cs.length);
      phrases.set(w, syllables);
    }
  }
  return { chars, phrases, longest };
}

/**
 * The lexicon, reading traditional characters too: its phrases are written in simplified ones, so on its own it reads 銀行 yín xíng and 看著
 * kàn zhù. `text` has a traditional character and its simplified one a line (public/data/traditional.txt.gz). Not in CHIMERA.
 */
export function withTraditional(lexicon, text) {
  const simplified = new Map(text.split(/\r?\n/).flatMap((line) => ([...line].length === 2 ? [[...line]] : [])));
  const folded = new Map();
  for (const [w, py] of lexicon.phrases) {
    const key = [...w].map((c) => simplified.get(c) ?? c).join("");
    // a phrase written in simplified characters comes before one that only folds to it
    if (key === w || !folded.has(key)) folded.set(key, py);
  }
  return { ...lexicon, simplified, folded };
}

/** After a degree word these are adjectives, where the common reading is not. */
const AFTER_DEGREE = WORDS.afterDegree;
const DEGREE_WORDS = WORDS.degreeWords.split(" ");
/** Traditional characters whose own listed reading is the rarer one: they read as their simplified forms, except in these words. */
const AS_SIMPLIFIED = WORDS.asSimplified;
const AS_WRITTEN = WORDS.asWritten.split(" ");

const tone = (py) => (/[0-9]$/.test(py) ? Number(py.at(-1)) : 5);
const setTone = (py, t) => (/[0-9]$/.test(py) ? py.slice(0, -1) + t : py);

/** A run of third tones keeps the last and turns the others second (你好 ni2 hao3). */
function thirdTones(py) {
  for (let i = 0; i < py.length; ) {
    let j = i;
    while (j < py.length && py[j] && tone(py[j]) === 3) j++;
    for (let k = i; k < j - 1; k++) py[k] = setTone(py[k], 2);
    i = Math.max(j, i + 1);
  }
}

/** One numbered pinyin syllable per character ("" where unknown), with whether a phrase gave it. */
function readRun(cs, lexicon) {
  const py = [],
    fromPhrase = [];
  // the run in simplified characters, where the lexicon knows them
  const plain = lexicon.simplified ? cs.map((c) => lexicon.simplified.get(c) ?? c) : cs;
  const phrase = (from, to) => lexicon.phrases.get(cs.slice(from, to).join("")) ?? lexicon.folded?.get(plain.slice(from, to).join(""));
  // 著 is mostly 着 (愛著), 乾 mostly 干 (乾杯), but not in 著名 and 乾坤
  const own = (i) => {
    const asWritten =
      !AS_SIMPLIFIED.includes(cs[i]) || AS_WRITTEN.some((w) => [i - 1, i].some((at) => at >= 0 && cs.slice(at, at + 2).join("") === w));
    return lexicon.chars.get(asWritten ? cs[i] : plain[i]);
  };
  for (let i = 0; i < cs.length; ) {
    let n = Math.min(lexicon.longest, cs.length - i);
    while (n >= 2 && !phrase(i, i + n)) n--;
    if (n >= 2) {
      py.push(...phrase(i, i + n));
      for (let k = 0; k < n; k++) fromPhrase.push(true);
      i += n;
    } else {
      py.push(own(i) ?? "");
      fromPhrase.push(false);
      i++;
    }
  }
  for (let i = 1; i < cs.length; i++) {
    const before = plain.slice(Math.max(0, i - 2), i).join("");
    if (Object.hasOwn(AFTER_DEGREE, plain[i]) && !fromPhrase[i] && DEGREE_WORDS.some((w) => before.endsWith(w))) py[i] = AFTER_DEGREE[plain[i]];
  }
  // 不 before a fourth tone is second; 一 before a fourth is second and before the others fourth
  for (let i = 0; i < py.length - 1; i++) {
    const next = tone(py[i + 1]);
    if ((cs[i] === WORDS.bu || cs[i] === WORDS.yi) && next === 4) py[i] = setTone(py[i], 2);
    else if (cs[i] === WORDS.yi && next >= 1 && next <= 3) py[i] = setTone(py[i], 4);
  }
  thirdTones(py);
  return py.map((p, i) => [p, fromPhrase[i]]);
}

// ---------------------------------------------------------------- pinyin to sounds

const NASAL_LEAD = 0.6;
const CLOSING = 0.2;
const CODA_DUR = { ŋ: 0.08, n: 0.07 };
const F_VOT = 0.01;
const MANDARIN_VOT = 0.09;
const ONSET_SHARE = 0.55;

function onsetDur(ipa, aspirated) {
  if ((ipa === "tɕ" || ipa === "tʂ" || ipa === "ts") && aspirated === false) return 0.08;
  if (ipa === "n" || ipa === "m") return 0.09;
  if (ipa === "f") return 0.13;
}
/** How long after an initial's own segment the voice starts (s). */
function voiceLag(ipa, aspirated) {
  if (aspirated) return MANDARIN_VOT;
  if (aspirated === false && (ipa === "p" || ipa === "t" || ipa === "k")) return 0.015;
  if (aspirated === false && (ipa === "tɕ" || ipa === "tʂ" || ipa === "ts")) return 0.018;
  if (ipa === "f") return F_VOT;
  if (ipa === "h" || ipa === "ʂ") return 0.027;
  if (ipa === "s") return 0.034;
}

const INITIALS = {
  b: ["p", false], p: ["p", true], m: ["m"], f: ["f"], d: ["t", false], t: ["t", true], n: ["n"], l: ["l"], g: ["k", false], k: ["k", true],
  h: ["h"], j: ["tɕ", false], q: ["tɕ", true], x: ["ɕ"], zh: ["tʂ", false], ch: ["tʂ", true], sh: ["ʂ"], r: ["ɻ"], z: ["ts", false],
  c: ["ts", true], s: ["s"],
}; // prettier-ignore

/** A final (after its initial, y and w spellings undone): glide, nucleus, coda. */
const FINALS = {
  a: "|a|", o: "w|ɔ|", e: "|ɤ|", i: "|i|", u: "|u̠|", v: "|y|", er: "|ɝ|", ai: "|aɪ|", ei: "|eɪ|", ao: "|aʊ̠|", ou: "|əʊ̠|", an: "|a|n",
  en: "|ə|n", ang: "|ɑ|ŋ", eng: "|ɤ|ŋ", ong: "|ʊ̠|ŋ", ia: "j|a|", io: "j|ɔ|", ie: "j|ɛ|", iao: "j|aʊ̠|", iu: "j|əʊ̠|", iou: "j|əʊ̠|",
  ian: "j|ɛ|n", in: "|i|n", iang: "j|ɑ|ŋ", ing: "|i|ŋ", iong: "j|ʊ̠|ŋ", ua: "w|a|", uo: "w|ɔ|", uai: "w|aɪ|", ui: "w|eɪ|", uei: "w|eɪ|",
  uan: "w|a|n", un: "w|ə|n", uen: "w|ə|n", uang: "w|ɑ|ŋ", ueng: "w|ə|ŋ", ve: "ɥ|ɛ|", ue: "ɥ|ɛ|", van: "ɥ|ɛ|n", vn: "|y|n", n: "|ə|n",
  ng: "|ə|n", m: "|ə|n", hm: "|ə|n", hng: "|ə|n",
}; // prettier-ignore

/** A medial glide belongs to the rhyme: glide and vowel as one rising nucleus. */
const RISING = {
  "j a": "ia", "j ɛ": "iɛ", "j ɑ": "iɑ", "j ʊ̠": "iʊ̠", "w a": "u̠a", "w ɔ": "u̠ɔ", "w ɑ": "u̠ɑ", "w ə": "u̠ə", "ɥ ɛ": "yɛ",
  "j aʊ̠": "iaʊ̠", "j əʊ̠": "iəʊ̠", "w aɪ": "u̠aɪ", "w eɪ": "u̠eɪ",
}; // prettier-ignore

/** Erhua: the syllable ends rhotic instead (哪儿 nǎr). */
function rhotacize(s) {
  const nucleus = s.nucleus.ipa;
  if (offglide(nucleus)) {
    const held = heldVowel(nucleus),
      glide = onglide(nucleus);
    if (glide && isRising(glide + held)) s.nucleus = { ipa: glide + held };
    else {
      if (glide) s.onset.push({ ipa: glide === "i" ? "j" : glide === "y" ? "ɥ" : "w" });
      s.nucleus = { ipa: held };
    }
  }
  s.coda = [{ ipa: "ɻ" }];
  delete s.nasalLead;
}

/** One numbered pinyin syllable ("zhong1") as a sung syllable spelled `text`; null when it is not pinyin. */
export function pinyinSyllable(py, text) {
  const t = tone(py);
  const body = py.replace(/[0-9]+$/, "");
  // erhua spelled in pinyin: a trailing r on any syllable but er itself
  if (body.length > 1 && body.endsWith("r") && body !== "er") {
    const s = pinyinSyllable(`${body.slice(0, -1)}${t}`, text);
    if (s) rhotacize(s);
    return s;
  }
  let ini = ["zh", "ch", "sh"].find((i) => body.startsWith(i));
  if (!ini && body) ini = Object.hasOwn(INITIALS, body[0]) || body[0] === "y" || body[0] === "w" ? body[0] : undefined;
  let fin = body;
  if (ini && body.length > ini.length) fin = body.slice(ini.length);
  else ini = "";
  // y and w stand for glides; u after j q x (and y) is ü
  if (ini === "y") {
    if (!["i", "in", "ing"].includes(fin)) fin = fin.startsWith("u") ? "v" + fin.slice(1) : fin.startsWith("i") ? fin : "i" + fin;
  } else if (ini === "w") {
    if (fin !== "u") fin = fin === "o" ? "uo" : "u" + fin;
  } else if ((ini === "j" || ini === "q" || ini === "x") && fin.startsWith("u")) fin = "v" + fin.slice(1);
  let glide = "",
    nucleus,
    coda = "";
  // the apical vowels: the consonant's tongue held open
  if (fin === "i" && ["z", "c", "s"].includes(ini)) nucleus = "ɿ";
  else if (fin === "i" && ["zh", "ch", "sh", "r"].includes(ini)) nucleus = "ʅ";
  else if (Object.hasOwn(FINALS, fin)) [glide, nucleus, coda] = FINALS[fin].split("|");
  else return null;
  if (fin === "er") nucleus = t === 4 ? "aɝ" : "əɝ";
  if (t === 5 && nucleus === "ɤ") nucleus = "ə";
  const rising = RISING[`${glide} ${nucleus}`];
  if (rising) {
    nucleus = rising;
    glide = "";
  }
  const onset = [];
  // no initial: a soft glottal catch, so it does not run into the vowel before
  if (!ini && !["n", "ng", "m", "hm", "hng"].includes(fin)) onset.push({ ipa: "ʔ" });
  const [ipa, aspirated] = INITIALS[ini] ?? [];
  if (ipa) {
    const vot = aspirated ? MANDARIN_VOT : ipa === "f" ? F_VOT : undefined;
    onset.push(mark({ ipa }, { dur: onsetDur(ipa, aspirated), aspirated, vot }));
  }
  if (glide) onset.push({ ipa: glide });
  const s = {
    text,
    onset,
    nucleus: { ipa: nucleus },
    coda: coda ? [mark({ ipa: coda }, { dur: CODA_DUR[coda] })] : [],
    closing: CLOSING,
    onsetShare: ONSET_SHARE,
  };
  return mark(s, { nasalLead: coda ? NASAL_LEAD : undefined, voiceLag: ipa ? voiceLag(ipa, aspirated) : undefined });
}
/** Sets the values that are there. */
function mark(to, values) {
  for (const [k, v] of Object.entries(values)) if (v !== undefined) to[k] = v;
  return to;
}

// ---------------------------------------------------------------- the two front ends

/** 儿 after these is always erhua; after those it is its own syllable. */
const ERHUA_AFTER = WORDS.erhuaAfter;
const ER_SYLLABLE_AFTER = WORDS.erSyllableAfter;

export const mandarin = (lexicon) => ({
  starts: isHan,
  continues: isHan,
  claims: () => true,
  word(run) {
    const cs = [...run],
      out = [];
    readRun(cs, lexicon).forEach(([py, phrase], i) => {
      const prev = cs[i - 1];
      if (
        cs[i] === WORDS.er &&
        prev &&
        (ERHUA_AFTER.includes(prev) || (!ER_SYLLABLE_AFTER.includes(prev) && (py === "er5" || !phrase))) &&
        out.length
      ) {
        rhotacize(out.at(-1));
        out.at(-1).text += WORDS.er;
        return;
      }
      const s = pinyinSyllable(py, cs[i]);
      if (s) out.push(s);
    });
    return out;
  },
});

const MARKS = [["āáǎà", "a"], ["ēéěè", "e"], ["īíǐì", "i"], ["ōóǒò", "o"], ["ūúǔù", "u"], ["ǖǘǚǜ", "v"]]; // prettier-ignore
function toneMark(c) {
  for (const [marked, letter] of MARKS) if (marked.includes(c)) return [letter, marked.indexOf(c) + 1];
  return null;
}

/** Every Mandarin syllable (toneless, ü as v), as in the lexicon. */
const SYLLABLES = new Set(
  ("a ai an ang ao ba bai ban bang bao bei ben beng bi bian biao bie bin bing bo bu ca cai can cang cao ce cen ceng cha chai chan chang chao " +
    "che chen cheng chi chong chou chu chua chuai chuan chuang chui chun chuo ci cong cou cu cuan cui cun cuo da dai dan dang dao de dei den " +
    "deng di dia dian diao die ding diu dong dou du duan dui dun duo e ei en eng er fa fan fang fei fen feng fiao fo fou fu ga gai gan gang " +
    "gao ge gei gen geng gong gou gu gua guai guan guang gui gun guo ha hai han hang hao he hei hen heng hong hou hu hua huai huan huang hui " +
    "hun huo ji jia jian jiang jiao jie jin jing jiong jiu ju juan jue jun ka kai kan kang kao ke ken keng kong kou ku kua kuai kuan kuang " +
    "kui kun kuo la lai lan lang lao le lei leng li lia lian liang liao lie lin ling liu long lou lu luan lun luo lv lve m ma mai man mang " +
    "mao me mei men meng mi mian miao mie min ming miu mo mou mu n na nai nan nang nao ne nei nen neng ni nian niang niao nie nin ning niu " +
    "nong nou nu nuan nun nuo nv nve o ou pa pai pan pang pao pei pen peng pi pian piao pie pin ping po pou pu qi qia qian qiang qiao qie " +
    "qin qing qiong qiu qu quan que qun ran rang rao re ren reng ri rong rou ru rua ruan rui run ruo sa sai san sang sao se sen seng sha " +
    "shai shan shang shao she shei shen sheng shi shou shu shua shuai shuan shuang shui shun shuo si song sou su suan sui sun suo ta tai " +
    "tan tang tao te teng ti tian tiao tie ting tong tou tu tuan tui tun tuo wa wai wan wang wei wen weng wo wu xi xia xian xiang xiao xie " +
    "xin xing xiong xiu xu xuan xue xun ya yan yang yao ye yi yin ying yo yong you yu yuan yue yun za zai zan zang zao ze zei zen zeng zha " +
    "zhai zhan zhang zhao zhe zhen zheng zhi zhong zhou zhu zhua zhuai zhuan zhuang zhui zhun zhuo zi zong zou zu zuan zui zun zuo").split(" "), // prettier-ignore
);

function validSyllable(base) {
  const erhua = base.length > 1 && base !== "er" && base.endsWith("r") && SYLLABLES.has(base.slice(0, -1));
  return (SYLLABLES.has(base) || erhua) && pinyinSyllable(`${base}1`, "") !== null;
}

/** Syllables often neutral inside a word: written without a tone there, they are neutral. */
const NEUTRAL_INSIDE = new Set("ba bian bu de fu ge guo hou huan lai le li ma me men mian ne qu shang shi tou xi xia yi you zhe zi".split(" "));
const MAX_PINYIN_WORD = 64;

/** The longest valid syllable first, backing off when the rest cannot be split. */
function splitSyllables(base) {
  const out = [],
    failed = new Set();
  const go = (at) => {
    if (at === base.length) return true;
    if (failed.has(at)) return false;
    for (let end = Math.min(base.length, at + 6); end > at; end--) {
      const s = base.slice(at, end);
      // a syllable starting with a, o or e after another needs an apostrophe; syllabic nasals are whole words; an erhua r ends a word
      if (at > 0 && "aoe".includes(s[0])) continue;
      if (/^(n|ng|m|hm|hng)$/.test(s.replace(/r+$/, "")) && !(at === 0 && end === base.length)) continue;
      if (s.length > 1 && s !== "er" && s.endsWith("r") && end !== base.length) continue;
      if (!validSyllable(s)) continue;
      out.push(end);
      if (go(end)) return true;
      out.pop();
    }
    failed.add(at);
    return false;
  };
  return go(0) ? out : null;
}

/** A word as [spelling, numbered pinyin] per syllable; null when it carries no tone or is not pinyin. */
export function parsePinyin(word) {
  const letters = [...word];
  if (letters.length > MAX_PINYIN_WORD) return null;
  // pieces end at a tone number or an apostrophe; each letter keeps its spelling and its mark
  const pieces = [{ letters: [], digit: null }];
  let toned = false;
  for (const shown of letters) {
    const c = [...shown.toLowerCase()][0] ?? shown;
    const last = pieces.at(-1);
    const marked = toneMark(c);
    if (c >= "0" && c <= "9") {
      const d = Number(c);
      if (d > 5 || !last.letters.length) return null;
      last.digit = d || 5;
      toned = true;
      pieces.push({ letters: [], digit: null });
    } else if (c === "'") pieces.push({ letters: [], digit: null });
    else if (marked) {
      last.letters.push([shown, ...marked]);
      toned = true;
    } else if (c === "ü" || (c >= "a" && c <= "z")) last.letters.push([shown, c === "ü" ? "v" : c, 0]);
    else return null;
  }
  if (!toned) return null;
  const out = [],
    written = [];
  for (const piece of pieces.filter((p) => p.letters.length)) {
    const base = piece.letters.map((l) => l[1]).join("");
    const cuts = splitSyllables(base);
    if (!cuts) return null;
    let start = 0;
    for (const [n, end] of cuts.entries()) {
      const span = piece.letters.slice(start, end);
      const marks = span.map((l) => l[2]).filter((t) => t > 0);
      if (marks.length > 1) return null;
      const number = n + 1 === cuts.length ? piece.digit : null;
      written.push([marks.length > 0 || number !== null, base.slice(start, end)]);
      const t = marks[0] ?? number ?? 5;
      let text = span.map((l) => l[0]).join("");
      if (n + 1 === cuts.length && piece.digit !== null && !marks.length) text += t;
      out.push([text, `${base.slice(start, end)}${t}`]);
      start = end;
    }
  }
  // a toned word starts with a written tone, and an unwritten one later is neutral: at the end, or a syllable that is often neutral
  const last = written.length - 1;
  if (!written[0]?.[0] || written.some(([w, b], i) => !w && i > 0 && i < last && !NEUTRAL_INSIDE.has(b))) return null;
  return out;
}

/** Pinyin claims only a word written as pinyin is, so plain Latin words stay English. */
export const pinyin = {
  starts: (c) => /^[A-Za-z]$/.test(c) || [...c.toLowerCase()].some((l) => toneMark(l) !== null || l === "ü"),
  continues: (c) => pinyin.starts(c) || /^[0-9']$/.test(c),
  claims: (w) => [...w].filter((c) => /\p{Alphabetic}/u.test(c)).length >= 2 && parsePinyin(w) !== null,
  word(w) {
    const parsed = parsePinyin(w);
    if (!parsed) return [];
    const py = parsed.map((s) => s[1]);
    thirdTones(py);
    return parsed.flatMap(([text], i) => pinyinSyllable(py[i], text) ?? []);
  },
};
