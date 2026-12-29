// Let stressed vowels carry rapid English lines. Keep the closure of the next
// stop, but bring the vocal folds back together sooner after its release.
function articulate(s, seconds) {
  const fast = seconds < 0.24;
  const attack = s.onset[0];
  if (fast) {
    s.onsetShare = 0.54;
    s.offglideShare = 0.29;
    for (const c of s.coda) {
      c.dur = { t: 0.034, p: 0.038, z: 0.044, n: 0.043, d: 0.03, l: 0.041 }[c.ipa] ?? 0.05;
    }
  }
  if (attack && ["t", "p", "k"].includes(attack.ipa) && s.onset.length === 1) {
    attack.dur = fast ? 0.052 : 0.072;
    attack.vot = fast ? 0.032 : 0.044;
    s.voiceLag = fast ? 0.009 : 0.015;
  }
  if (attack?.ipa === "h") attack.dur = fast ? 0.045 : 0.063;
  if (s.nucleus.ipa === "ɔɪ") s.offglideShare = 0.39;
  // Leave enough time for a cluster without borrowing the whole vowel.
  if (s.onset.length >= 3)
    s.onset.forEach((c, i) => {
      c.dur = [0.057, 0.04, 0.034][i] ?? 0.034;
    });
  if (s.coda.length >= 2)
    s.coda.forEach((c, i) => {
      c.dur = i === s.coda.length - 1 ? 0.028 : 0.039;
    });
}

export function shapeBreath(plan) {
  const sonorants = new Set(["vowel", "nasal", "approximant", "lateral"]);
  const voiced = new Set(plan.segments.filter((s) => sonorants.has(s.kind)).map((s) => s.t0));
  for (const [i, phrase] of plan.phrases.entries()) {
    const gap = (plan.phrases[i + 1]?.start ?? Infinity) - phrase.end;
    const final = i === plan.phrases.length - 1;
    let previous;
    for (const g of phrase.gestures) {
      // Spread the pitch change across connected voiced segments only.
      if (g.label === "pitch") {
        if (previous && voiced.has(previous.t0) && voiced.has(g.t0) && previous.to[1] !== g.to[1] && Math.abs(g.t0 - previous.t1) < 0.001) {
          const span = Math.min(0.082, 0.8 * (previous.t1 - previous.t0), 0.8 * (g.t1 - g.t0));
          previous.rampOut = Math.max(previous.rampOut, span);
          g.rampIn = Math.max(g.rampIn, span);
        }
        previous = g;
      }
      if (g.label === "exhale") {
        // Don't open the glottis across another onset in a quick exchange.
        g.strength *= Math.min(1, Math.max(0, gap / 0.16));
      }
      if (g.label === "breath" && gap > 0.18) g.rampOut = 0.085;
      // Ease the voice out at the end of the last phrase.
      if (final && g.t1 - g.t0 > 0.17 && g.label === "vibrato" && g.t1 >= phrase.end - 0.01) {
        g.t1 -= 0.17;
        g.rampOut = 0.17;
      }
      if (final && g.t1 - g.t0 > 0.075 && g.label === "breath") {
        g.t1 -= 0.035;
        g.rampOut = 0.12;
      }
      // Mandarin keeps the release and aspiration timing from its own planner.
      if (!phrase.english) continue;
      if (g.label === "h") g.rampOut = 0.021;
      if (g.label === "aspiration" && g.t1 - g.t0 < 0.07) g.rampOut = Math.min(0.024, g.rampOut);
    }
  }
}

// Consecutive identical stops share one closure and a single release.
function connect(notes) {
  for (let i = 1; i < notes.length; ++i) {
    const left = notes[i - 1].syllable,
      right = notes[i].syllable;
    const tail = left?.coda?.at(-1),
      head = right?.onset?.[0];
    if (left?.phraseEnd || !english(left) || !english(right) || !tail || !head || !["p", "t", "k", "b", "d", "g"].includes(tail.ipa)) continue;
    if (tail.ipa === head.ipa && left.coda.length === 1 && right.onset.length === 1) {
      left.coda.pop();
      head.dur = 0.066;
    }
  }
}

// The English reader marks every vowel with stress, including zero.
// Other readers and explicitly timed IPA keep their own consonant timing.
const english = (s) => s?.nucleus?.stress !== undefined;
export function diction(group) {
  let allEnglish = true;
  for (const note of group) {
    const s = note.syllable;
    if (!s || s.melisma) continue;
    if (!english(s)) {
      allEnglish = false;
      continue;
    }
    // A part can be planned again for another tempo or singer.
    const copy = (c) => (typeof c === "string" ? { ipa: c } : { ...c });
    note.syllable = { ...s, onset: (s.onset ?? []).map(copy), coda: (s.coda ?? []).map(copy) };
    articulate(note.syllable, note.dur);
  }
  connect(group);
  return allEnglish;
}
