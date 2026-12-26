/**
 * What the player does over time, as the `Frame` of `trumpeter.js`. `songFrame` is a pure function of song time: fingers leave
 * before a note and are down when it sounds, and she breathes in before each phrase. `handFrame` follows live playing.
 */
import { restingFrame } from "./trumpeter.js";

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const smooth = (u) => {
  const v = clamp(u);
  return v * v * v * (v * (6 * v - 15) + 10);
};
/** 0 before `from`, 1 between `up` and `down`, 0 after `to`, smoothly. */
const bump = (t, from, up, down, to) => smooth((t - from) / (up - from)) * (1 - smooth((t - down) / (to - down)));

/** Seconds a valve takes; it is at the bottom when the note starts. */
const TRAVEL = 0.055;
/** Seconds she takes to fill up before a phrase. */
const INHALE = 0.55;

/** A melody of `[written note, beats]` pairs (note 0 is a rest) with the fingering of each note. */
export function plan(melody, maskOf) {
  let beat = 0;
  const notes = [],
    phrases = [];
  let phrase;
  for (const [n, length] of melody) {
    const at = beat;
    beat += length;
    if (!n) {
      phrase = undefined;
      continue;
    }
    const note = { n, at, length, off: at + length * (length < 1 ? 0.81 : 0.9), mask: maskOf(n) };
    notes.push(note);
    if (!phrase) phrases.push((phrase = { at, end: note.off }));
    phrase.end = note.off;
  }
  return { notes, phrases, beats: beat };
}

/**
 * The frame at `t` seconds into the piece at `bpm`. `life` drives what goes on whatever is played, such as blinking and drifting:
 * live it is a clock of its own, so that a new piece or tempo does not throw her somewhere else.
 */
export function songFrame(song, t, bpm, life = t, out = restingFrame()) {
  const spb = 60 / bpm;
  const { notes, phrases } = song;
  const first = notes[0].at * spb,
    end = notes[notes.length - 1].off * spb;

  // valves: each change starts early enough to be complete on the beat
  for (let i = 0; i < 3; i++) {
    let d = 0;
    for (const note of notes) {
      const at = note.at * spb;
      if (t <= at - TRAVEL) break;
      d += ((note.mask.includes(String(i + 1)) ? 1 : 0) - d) * smooth((t - at + TRAVEL) / TRAVEL);
    }
    out.depth[i] = d;
  }

  // lungs: full just as the phrase begins, emptying while she blows, at ease in between
  let chest = 0.45 + 0.04 * Math.sin(life * 1.5),
    sip = 0;
  for (const p of phrases) {
    const a = p.at * spb,
      b = p.end * spb,
      long = clamp((b - a) / 5, 0.35, 1);
    if (t < a - INHALE) break;
    sip = Math.max(sip, bump(t, a - INHALE, a - INHALE + 0.14, a - 0.13, a - 0.04));
    const full = 0.55 + 0.45 * long,
      spent = full - (0.25 + 0.65 * long);
    if (t <= a) chest += (full - chest) * smooth((t - a + INHALE) / INHALE);
    else if (t <= b) chest = full + (spent - full) * ((t - a) / (b - a)) ** 0.85;
    else chest = spent + (chest - spent) * smooth((t - b) / 0.8);
  }
  out.chest = chest;
  out.sip = sip;

  // the blowing itself: cheeks, brow, eyes
  let blow = 0,
    high = 0,
    lids = 0,
    lift = 0;
  for (const note of notes) {
    const a = note.at * spb,
      b = note.off * spb,
      up = clamp((note.n - 60) / 19);
    const on = bump(t, a - 0.04, a + 0.03, b - 0.03, b + 0.09);
    blow = Math.max(blow, on);
    high = Math.max(high, on * up);
    if (b - a > 0.7) {
      lids = Math.max(lids, bump(t, a + 0.12, a + 0.5, b - 0.15, b + 0.2) * 0.48);
      lift = Math.max(lift, bump(t, a - 0.25, a + 0.3, b - 0.3, b + 0.3));
    }
  }
  out.puff = blow * (0.76 + 0.24 * high);
  out.brow = 0.05 + 0.3 * high;
  out.lids = lids;

  // the body keeps time
  const going = bump(t, first - 1, first, end, end + 1.2);
  const beat = t / spb;
  const phase = beat - Math.floor(beat);
  out.nod = going * Math.exp(-((Math.min(phase, 1 - phase) / 0.24) ** 2));
  out.sway = going * Math.sin((Math.PI * beat) / 4) + 0.18 * (1 - going) * Math.sin(life * 0.7);
  // the bell dips on the beat and comes up into a long note
  out.head = 0.016 * out.nod - 0.05 * lift;
  out.lean = -0.015 * lift;
  out.life = life;
  return out;
}

/** Live playing: eases `state` toward what the player's hands and breath were just asked to do. `about`: she is about to start. */
export function createHand() {
  const out = restingFrame();
  let blown = 0;
  return function handFrame(active, note, force, dt, life, about = false) {
    const ease = (rate) => 1 - Math.exp(-dt * rate);
    blown = note ? blown + dt : 0;
    for (let i = 0; i < 3; i++) out.depth[i] += ((active.includes(String(i + 1)) ? 1 : 0) - out.depth[i]) * ease(40);
    const up = clamp((note - 60) / 19);
    const idle = 0.5 + 0.2 * Math.sin((life * Math.PI * 2) / 4.2);
    const chest = note ? Math.max(0.2, 1 - blown / 5) : about ? 0.88 : active ? 0.85 : idle;
    out.chest += (chest - out.chest) * ease(note ? 3 : about ? 8 : 5);
    out.sip += ((!note && about && out.chest < 0.82 ? 1 : 0) - out.sip) * ease(14);
    out.puff += ((note ? (0.72 + (0.28 * force) / 100) * (0.76 + 0.24 * up) : 0) - out.puff) * ease(18);
    out.brow += (0.05 + (note ? 0.3 * up : 0) - out.brow) * ease(7);
    out.lids += ((blown > 0.8 ? 0.45 : 0) - out.lids) * ease(5);
    const lift = blown > 0.3 ? 1 : 0;
    out.head += (-0.04 * lift - out.head) * ease(3);
    out.lean += (-0.012 * lift - out.lean) * ease(3);
    out.sway = 0.4 * Math.sin(life * 0.75);
    out.nod += ((note ? 0.6 * Math.exp(-blown / 0.12) : 0) - out.nod) * ease(14);
    out.life = life;
    return out;
  };
}

/** How long a change takes to fade, in seconds: her body, her mouth, and the fingers, which must be down for the next note. */
const SETTLE = { body: 0.5, mouth: 0.14, fingers: 0.07 };

/**
 * Carries her through a jump in what is asked of her (play, stop, another piece, another tempo): she goes on from where she is, and the
 * difference fades. Without a jump the frames pass unchanged.
 */
export function createJoin() {
  const shown = restingFrame(),
    left = restingFrame();
  let since = Infinity,
    first = true;
  const each = (visit) => {
    for (const key of Object.keys(shown))
      if (key !== "life" && key !== "depth") visit(shown, left, key, key === "puff" || key === "sip" ? SETTLE.mouth : SETTLE.body);
    for (let i = 0; i < 3; i++) visit(shown.depth, left.depth, i, SETTLE.fingers);
  };
  return function join(next, jumped, dt) {
    const from = (key) => (typeof key === "number" ? next.depth[key] : next[key]);
    if (jumped && !first) {
      each((now, rest, key) => (rest[key] = now[key] - from(key)));
      since = 0;
    }
    first = false;
    since += dt;
    each((now, rest, key, time) => (now[key] = from(key) + (since < time ? rest[key] * (1 - smooth(since / time)) : 0)));
    shown.life = next.life;
    return shown;
  };
}
