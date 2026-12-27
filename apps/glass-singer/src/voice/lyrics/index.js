// Lyrics to sung syllables: CHIMERA's router (phonetics/syllables.rs) over the English, pinyin, kana and Mandarin front ends.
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
// Each word goes to the front end whose script it is in, so a line can mix them. A lone "~" or "-" holds the vowel before on one more note,
// punctuation ends a phrase (a breath). The dictionaries are fetched only when the lyrics need them.
import { english, parseDictionary } from "./english.js";
import { japanese } from "./japanese.js";
import { isHan, mandarin, parseLexicon, pinyin, withTraditional } from "./mandarin.js";

/** ASCII, the full-width forms Chinese and Japanese lyrics use, and the half-width ones typed with half-width katakana. */
const PUNCT = new Set([".", ",", ";", ":", "!", "?", "\n", "，", "。", "！", "？", "；", "：", "、", "\uFF64", "\uFF61"]);
const SPACE = /^[\t\n\v\f\r \u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]$/;

const characters = (text) => [...text.replaceAll("’", "'")];

/**
 * Words, holds and phrase punctuation in order. A front end that declines a word (pinyin shares the Latin alphabet) claims no piece of it.
 * `skipped` collects the indices of the characters no front end claimed.
 */
function tokens(s, frontEnds, skipped) {
  const out = [];
  const barred = frontEnds.map(() => 0);
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    let found = null;
    for (const [k, f] of frontEnds.entries()) {
      if (!f.starts(c) || barred[k] > i) continue;
      let j = i + 1;
      while (j < s.length && f.continues(s[j])) j++;
      const word = s.slice(i, j).join("");
      if (f.claims(word)) {
        found = { front: f, word, from: i, to: j };
        break;
      }
      barred[k] = j;
    }
    if (found) {
      out.push(found);
      i = found.to;
      continue;
    }
    const hold = (c === "~" || c === "-") && (i === 0 || SPACE.test(s[i - 1])) && (i + 1 === s.length || SPACE.test(s[i + 1]) || PUNCT.has(s[i + 1])); // prettier-ignore
    if (hold || PUNCT.has(c)) out.push({ mark: c, from: i });
    else skipped?.push(i);
    i++;
  }
  return out;
}

/**
 * Lyrics to sung syllables, one per sounding note: {text, onset, nucleus, coda, melisma?, wordEnd, phraseEnd, and the front end's timing}.
 * `data`: {dictionary?, lexicon?} from `loadData` or the parsers; without them English falls back to spelling rules and Han characters are
 * skipped. `report` (optional) is filled with `unread`, the letters, digits and spoken signs nothing sang: [{index, char}].
 */
export function readLyrics(text, data = {}, report) {
  const frontEnds = [pinyin, english(data.dictionary), japanese, mandarin(data.lexicon ?? { chars: new Map(), phrases: new Map(), longest: 0 })];
  const chars = characters(text);
  const skipped = [];
  const out = [];
  for (const token of tokens(chars, frontEnds, skipped)) {
    if (token.mark !== undefined) {
      const last = out.at(-1);
      if (PUNCT.has(token.mark)) {
        if (last) last.phraseEnd = true;
      } else if (last) {
        out.push({ text: "~", onset: [], nucleus: { ...last.nucleus }, coda: [], melisma: true, wordEnd: last.wordEnd, phraseEnd: false });
      }
      continue;
    }
    const syllables = token.front.word(token.word).map((s) => ({ ...s, wordEnd: false, phraseEnd: false }));
    if (syllables.length) syllables.at(-1).wordEnd = true;
    // a word that gave no syllable was not read
    else for (let i = token.from; i < token.to; i++) skipped.push(i);
    out.push(...syllables);
  }
  if (report) {
    const han = data.lexicon ?? null;
    // a character the lexicon lacks leaves its run a syllable short
    for (let i = 0; i < chars.length; i++) if (han && isHan(chars[i]) && !han.chars.has(chars[i])) skipped.push(i);
    report.unread = [...new Set(skipped)].sort((a, b) => a - b).flatMap((i) => (/[\p{L}\p{N}\p{Sc}&%@]/u.test(chars[i]) ? [{ index: i, char: chars[i] }] : [])); // prettier-ignore
  }
  return out;
}

const LOAD = {
  dictionary: async (file) => parseDictionary(await file("cmudict.txt.gz")),
  lexicon: async (file) => withTraditional(...(await Promise.all([file("mandarin.txt.gz").then(parseLexicon), file("traditional.txt.gz")]))),
};
const loaded = {};

/** The bytes of a data file, unpacked unless the server already did. */
async function fetchText(url) {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`glass singer: could not load ${url} (${answer.status})`);
  const bytes = new Uint8Array(await answer.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}

/** Which data files these lyrics need. */
export function needs(text) {
  const out = [];
  if ([...text].some(isHan)) out.push("lexicon");
  // a probe: does any word reach the English front end?
  let asked = false;
  const probe = { ...english(), word: () => ((asked = true), []) };
  for (const t of tokens(characters(text), [pinyin, probe, japanese], null)) if (t.front === probe) t.front.word(t.word);
  if (asked) out.push("dictionary");
  return out;
}

/** Fetches (once) what `text` needs from `base`, the folder the data files are served from. */
export async function loadData(text, base = "./data/", read = fetchText) {
  const data = {};
  for (const name of needs(text)) {
    loaded[name] ??= LOAD[name]((file) => read(base + file)).catch((error) => {
      delete loaded[name];
      throw error;
    });
    data[name] = await loaded[name];
  }
  return data;
}
