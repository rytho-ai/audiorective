// What the piano and the pianist do at any moment, without a browser: the page draws it, the tests measure it. A piece is read from its
// score, so an instant can be drawn on its own (`dt` 0); playing by hand, and every change between the two, is eased.
import { createCarry, createFree, createPlan, ease, flat, smooth, unflat } from "./motion.js";
import { compose } from "./score.js";

/** The last score step of a piece. */
export const END = 128;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const bump = (x) => (Math.abs(x) >= 1 ? 0 : Math.cos((x * Math.PI) / 2) ** 2);

/**
 * Where the whole hands go for the keys their fingers cannot reach, over a piece. What the hand needs comes and goes from one moment to the
 * next, so it is looked at on a fixed grid of the score and evened out: a function of the step alone, whatever was drawn before.
 */
const GRID = 0.06,
  AROUND = 0.2;
function createReach(pianist, plan, perStep) {
  const known = new Map();
  const need = (k) => {
    if (!known.has(k)) {
      const t = clamp(k * GRID, 0, END);
      known.set(
        k,
        plan.hands(t, plan.depths(t, perStep)).map((hand, i) => pianist.stretch(hand, i).toArray()),
      );
    }
    return known.get(k);
  };
  return (t) => {
    const sum = [[0, 0, 0], [0, 0, 0]]; // prettier-ignore
    let all = 0;
    for (let k = Math.ceil((t - AROUND) / GRID); k * GRID < t + AROUND; k++) {
      const w = bump((k * GRID - t) / AROUND);
      all += w;
      need(k).forEach((v, i) => v.forEach((x, c) => (sum[i][c] += w * x)));
    }
    return sum.map((v) => v.map((x) => x / all));
  };
}

export function createPlayer(pianist) {
  // A jump (another place in the piece, or a change between the piece and playing by hand) is carried over: the hands glide there, the body
  // follows more slowly.
  const handsCarry = createCarry(13),
    bodyCarry = createCarry(5.5);
  let score, plan, free_, reach, tempo;
  // the same for the keys played by hand, eased as it comes
  const pull = [0, 1].map(() => ({ x: 0, y: 0, z: 0, speed: {} }));
  let shown = null,
    from = "",
    lastPos = 0,
    calmed = 1,
    middle = 0,
    foot = 0;

  const player = {
    get score() {
      return score;
    },
    get plan() {
      return plan;
    },
    /** The hands of the last picture. */
    get hands() {
      return shown;
    },
    get foot() {
      return foot;
    },
    setSong(song) {
      score = compose(song);
      plan = createPlan(score, pianist.rest);
      reach = null;
      free_ = createFree(pianist.rest);
    },
    /**
     * One moment. `t` is the step of the score and `dt` the seconds since the last picture (0 draws the instant on its own). `free`: the
     * hands follow `pressed` and `down` holds how far each key is, and is eased here. `life` is how long he has sat, in seconds; `clock`
     * and `touched` say when a key was last played. `pedal` is whether it is held.
     */
    pose({ t, dt, bpm, free = false, pressed, down, pedal = false, life, clock = 0, touched = -9, visible = true }) {
      const perStep = (48 * 30) / bpm;
      let hands,
        depths,
        jumped = false;
      if (free) {
        if (from !== "free") {
          free_.take(shown ?? plan.hands(t, new Map()));
          pull.forEach((p, i) =>
            Object.assign(p, { x: shown?.[i].moved[0] ?? 0, y: shown?.[i].moved[1] ?? 0, z: shown?.[i].moved[2] ?? 0, speed: {} }),
          );
          jumped = true;
        }
        from = "free";
        for (const [n, d] of down) down.set(n, d - d * (1 - Math.exp(-dt * 48)));
        for (const n of pressed.keys()) down.set(n, (down.get(n) ?? 0) + (1 - (down.get(n) ?? 0)) * (1 - Math.exp(-dt * 48)));
        depths = down;
        hands = free_.update(dt, pressed, depths);
        hands.forEach((hand, i) => {
          const need = visible ? pianist.stretch(hand, i) : pull[i];
          for (const k of ["x", "y", "z"]) ease(pull[i], k, need[k], 34, dt);
          hand.moved = [pull[i].x, pull[i].y, pull[i].z];
        });
      } else {
        if (!reach || tempo !== bpm) reach = createReach(pianist, plan, perStep);
        tempo = bpm;
        depths = plan.depths(t, perStep);
        hands = plan.hands(t, depths);
        reach(t).forEach((moved, i) => (hands[i].moved = moved));
        jumped = from === "free" || from !== plan || Math.abs(t - lastPos) > 1;
        from = plan;
        lastPos = t;
        down?.clear();
        for (const [n, d] of depths) down?.set(n, d);
      }
      if (!dt) {
        handsCarry.clear();
        bodyCarry.clear();
      }
      hands = unflat(hands, handsCarry.next(flat(hands), dt, jumped));
      shown = hands;

      foot = dt > 0 ? foot + ((pedal ? 1 : 0) - foot) * (1 - Math.exp(-dt * 13)) : pedal ? 1 : 0;
      const between = (hands[0].place + hands[1].place) / 2 + 0.035;
      // playing by hand he follows his hands without haste, and looks up only when they have been still for a while
      middle = free ? middle + (between - middle) * (1 - Math.exp(-dt * 5)) : between;
      calmed = clamp(calmed + (clock - touched > 1.5 ? dt : -dt * 2));
      const mood = bodyCarry.next(
        pianist.mood({
          life,
          beat: free ? Math.sin(life * 1.6) * 0.3 : Math.cos(Math.PI * t),
          // he leans into the middle of each four bars
          phrase: free ? Math.sin(life * 0.45) * 0.4 : -Math.cos((t / 32) * 2 * Math.PI),
          // and looks up at the end of each eight
          up: free ? bump(((clock % 9) - 7.5) / 1.2) * smooth(calmed) : Math.max(bump((((t + 35) % 64) - 32) / 5), smooth((t - 124) / 3)),
          middle,
        }),
        dt,
        jumped,
      );
      const report = visible ? pianist.perform({ hands, mood, pedal: foot, follow: dt > 0 }) : null;
      return { hands, depths, foot, report };
    },
  };
  return player;
}
