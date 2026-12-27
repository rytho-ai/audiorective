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
/** The quickest a valve ever goes, ways per second: a little over what `smooth` asks in that time. */
const QUICKEST = 32.5;
/** Seconds she takes to fill up before a phrase, when the rest leaves her that long. */
const INHALE = 0.55;
/** Seconds from the end of a note until her lips part, and from her lips closing until the next note. */
const PART = 0.03,
  SEAL = 0.02;
/** Seconds before a note by which her fingers are back on their buttons after a rest. */
const BACK = 0.07;

/** How far her hand has let go in a rest that begins at `from` and ends with the note at `to`: a short rest, a little. */
const letGo = (t, from, to) =>
  to - from < 0.2
    ? 0
    : bump(t, from + 0.02, from + 0.02 + Math.min(0.2, (to - from) * 0.45), to - BACK - Math.min(0.2, (to - from) * 0.45), to - BACK) *
      Math.min(1, (to - from) / 0.4);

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

  // between phrases the right hand loosens, the eyes come up and she often blinks; before the first note and after the last too
  let loose = Math.max(1 - smooth((t - first + 0.6) / 0.4), smooth((t - end - 0.1) / 0.5)),
    shut = 0;
  phrases.forEach((p, i) => {
    const b = p.end * spb;
    if (phrases[i + 1]) loose = Math.max(loose, letGo(t, b, phrases[i + 1].at * spb));
    shut = Math.max(shut, bump(t, b + 0.02, b + 0.09, b + 0.11, b + 0.2));
  });
  out.loose = loose;

  // lungs: full as the phrase begins, emptying while she blows, at ease in between. The mouth opens only once the last note is over and is
  // closed again before the next; shoulders, head and horn come up with the breath and settle on the first note, as a cue
  let chest = 0.45 + 0.04 * Math.sin(life * 1.5),
    sip = 0,
    rise = 0,
    before = -Infinity;
  for (const p of phrases) {
    const a = p.at * spb,
      b = p.end * spb,
      long = clamp((b - a) / 5, 0.35, 1),
      from = Math.max(a - INHALE, before + PART),
      room = a - SEAL - from;
    before = b;
    if (t < from) break;
    sip = Math.max(sip, bump(t, from, from + Math.min(0.16, room * 0.4), a - SEAL - Math.min(0.12, room * 0.35), a - SEAL));
    const top = Math.max(a - 0.04, from + 0.3); // a body does not hurry: after a short rest it goes on rising into the note
    rise = Math.max(rise, bump(t, from, top, top, top + 0.3) * Math.min(1, room / 0.4));
    const full = 0.55 + 0.45 * long,
      spent = full - (0.25 + 0.65 * long);
    if (t <= b) {
      const air = t < a ? full : full + (spent - full) * ((t - a) / (b - a)) ** 0.85;
      chest += (air - chest) * smooth((t - from) / (top + 0.1 - from));
    } else chest = spent + (chest - spent) * smooth((t - b) / 0.8);
  }
  out.chest = chest;
  out.sip = sip;
  out.rise = rise;

  // the blowing itself: cheeks, brow, eyes
  let blow = 0,
    high = 0,
    lids = 0,
    lift = 0;
  for (const note of notes) {
    const a = note.at * spb,
      b = note.off * spb,
      up = clamp((note.n - 60) / 19);
    const on = bump(t, a - 0.04, a + 0.03, b - 0.04, b + PART);
    blow = Math.max(blow, on);
    high = Math.max(high, on * up);
    if (b - a > 0.7) {
      // at the end of a phrase the half closed eyes go into the blink and open with it, once
      const last = phrases.some((p) => p.end === note.off);
      lids = Math.max(lids, (last ? bump(t, a + 0.12, a + 0.5, b + 0.11, b + 0.2) : bump(t, a + 0.12, a + 0.5, b - 0.15, b + 0.2)) * 0.48);
      lift = Math.max(lift, bump(t, a - 0.25, a + 0.3, b - 0.3, b + 0.3));
    }
  }
  out.puff = blow * (0.76 + 0.24 * high);
  out.brow = 0.05 + 0.3 * high + 0.16 * sip;
  out.lids = Math.max(lids, shut);

  // the body keeps time, less while it takes a breath
  const going = bump(t, first - 1, first, end, end + 1.2);
  const beat = t / spb;
  const phase = beat - Math.floor(beat);
  out.nod = going * Math.exp(-((Math.min(phase, 1 - phase) / 0.24) ** 2)) * (1 - 0.6 * rise);
  out.sway = going * Math.sin((Math.PI * beat) / 4) + 0.18 * (1 - going) * Math.sin(life * 0.7);
  // the bell dips on the beat and comes up into a long note
  out.head = 0.016 * out.nod - 0.02 * lift;
  out.lean = -0.008 * lift;
  out.life = life;
  return out;
}

/** Live playing: eases `state` toward what the player's hands and breath were just asked to do. `about`: she is about to start. */
export function createHand() {
  const out = restingFrame();
  let blown = 0,
    rested = 0;
  return function handFrame(active, note, force, dt, life, about = false) {
    const ease = (rate) => 1 - Math.exp(-dt * rate);
    blown = note ? blown + dt : 0;
    rested = note || active || about ? 0 : rested + dt;
    out.loose += ((rested > 0.8 ? 1 : 0) - out.loose) * ease(rested ? 5 : 30);
    for (let i = 0; i < 3; i++) out.depth[i] += ((active.includes(String(i + 1)) ? 1 : 0) - out.depth[i]) * ease(40);
    const up = clamp((note - 60) / 19);
    const idle = 0.5 + 0.2 * Math.sin((life * Math.PI * 2) / 4.2);
    const chest = note ? Math.max(0.2, 1 - blown / 5) : about ? 0.88 : active ? 0.85 : idle;
    out.chest += (chest - out.chest) * ease(note ? 3 : about ? 8 : 5);
    out.sip += ((!note && about && out.chest < 0.82 ? 1 : 0) - out.sip) * ease(14);
    out.puff += ((note ? (0.72 + (0.28 * force) / 100) * (0.76 + 0.24 * up) : 0) - out.puff) * ease(18);
    out.rise += (0.6 * out.sip - out.rise) * ease(6);
    out.brow += (0.05 + (note ? 0.3 * up : 0) + 0.16 * out.sip - out.brow) * ease(7);
    out.lids += ((blown > 0.8 ? 0.45 : 0) - out.lids) * ease(5);
    const lift = blown > 0.3 ? 1 : 0;
    out.head += (-0.018 * lift - out.head) * ease(3);
    out.lean += (-0.007 * lift - out.lean) * ease(3);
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
      if (key !== "life" && key !== "depth")
        visit(shown, left, key, key === "puff" || key === "sip" ? SETTLE.mouth : key === "loose" ? SETTLE.fingers * 2 : SETTLE.body);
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
    // what has faded faster than the difference to it must not turn a breath inside out
    shown.sip = Math.max(0, shown.sip);
    shown.rise = Math.max(0, shown.rise);
    shown.life = next.life;
    return shown;
  };
}

/** The longest she takes to open her mouth for a sniff, and to close it again, seconds. */
const SNIFF = 0.07;
/** Seconds her ribs and shoulders go on rising, into the first note if it comes sooner. */
const SWELL = 0.22;

/**
 * The breath at a start. It begins when Play is pressed, and her mouth is closed again when the first note is heard, however little time
 * lies between: the sound does not wait for her. Her body takes longer, as a body does. `press()` as Play goes down, `due(seconds)` once it
 * is known how long until the note is heard, `drop()` when nothing will sound after all. `step` moves it on and returns how far she is into
 * it, the mouth and the body, each 0 to 1.
 */
export function createSniff() {
  let level = 0,
    on = false,
    left = Infinity,
    rise = SNIFF,
    fall = SNIFF,
    swell = 0,
    body = 0,
    speed = 0;
  return {
    press() {
      if (on) return;
      on = true;
      left = Infinity;
      rise = SNIFF;
      swell = SWELL;
    },
    due(seconds) {
      if (!on) this.press();
      left = seconds;
      fall = Math.min(SNIFF, seconds * 0.55);
      rise = Math.min(rise, Math.max(1 / 60, seconds - fall));
    },
    drop() {
      on = false;
      swell = 0;
    },
    step(dt) {
      if (!on) level = Math.max(0, level - dt / SNIFF);
      else {
        left -= dt;
        level = Math.min(1, level + dt / rise);
        if (left < fall) level = Math.min(level, Math.max(0, left / fall));
        if (left <= 0) {
          on = false;
          level = 0;
        }
      }
      // the body is a weight on a spring without swing, solved exactly, so that it moves the same at any frame rate; the air leaves as she blows
      const goal = on || swell > 0 ? 1 : 0,
        stiff = goal ? 13 : 4.5,
        off = body - goal,
        push = speed + stiff * off,
        fade = Math.exp(-stiff * dt);
      swell -= dt;
      body = goal + (off + push * dt) * fade;
      speed = (push - stiff * (off + push * dt)) * fade;
      return { mouth: smooth(level), body: clamp(body) };
    },
  };
}

/** `frame` with a breath of that depth: her mouth opens, her ribs, shoulders and brows rise, and head and horn come up a little. */
export function inhale(frame, { mouth, body }, out = { ...frame }) {
  Object.assign(out, frame);
  out.sip = Math.min(1, Math.max(frame.sip, mouth));
  out.chest = frame.chest + (1 - frame.chest) * body;
  out.rise = frame.rise + (1 - frame.rise) * body;
  out.brow = frame.brow + 0.16 * mouth * (1 - frame.sip);
  return out;
}

/**
 * Her from picture to picture: the piece while one sounds, her own hands otherwise, the breath at a start, and nothing jumps in
 * between. `now`: `song` (the plan of the piece sounding, or null), `seconds` into it, `bpm`, `piece`, `active` valves, `note`, `force`
 * and `about` (she is expected to start soon).
 */
export function createPerformer() {
  const hand = createHand(),
    join = createJoin(),
    sniff = createSniff(),
    out = restingFrame(),
    pressed = [0, 0, 0];
  let life = 0,
    was = { song: false, piece: 0, bpm: 0, seconds: 0 };
  return {
    sniff,
    step(now, dt, passed = dt) {
      life += dt;
      const { song, seconds, bpm, piece } = now;
      const live = hand(now.active, now.note, now.force, dt, life, now.about);
      const jumped = !!song !== was.song || (!!song && (piece !== was.piece || bpm !== was.bpm || Math.abs(seconds - was.seconds - passed) > 0.15));
      was = { song: !!song, piece, bpm, seconds };
      const next = song ? songFrame(song, seconds, bpm, life) : live;
      // the breath before the first note is the sniff's: the piece has no time for its own
      if (song && seconds < (song.notes[0].at * 60) / bpm + 0.3) next.sip = next.rise = 0;
      const shown = join(next, jumped, dt);
      // right after a change of tempo, what is heard still runs at the old one, and the piece would hurry a finger along
      shown.depth.forEach((d, i) => (pressed[i] += clamp(d - pressed[i], -QUICKEST * passed, QUICKEST * passed)));
      inhale(shown, sniff.step(dt), out);
      out.depth = pressed;
      return out;
    },
  };
}
