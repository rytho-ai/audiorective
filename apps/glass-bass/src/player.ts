/**
 * Where the two hands are, from the plan alone (a pure function of song time): a finger leaves for its fret before the note
 * and is there when it sounds. The glass bassist takes `state`, in the bass group's local space, and reaches for it.
 */
import * as THREE from "three";
import { fretPoint, pluckPoint, stringY, stringZ, PLUCK_X, type Bass } from "./bass";
import { departs, EARLY, SLIDE_LEAD, type Plan, type Planned } from "./score";
import type { Bassist } from "./bassist";

export interface FretState {
  /** Fingertip contact point, bass-local. */
  point: THREE.Vector3;
  /** 1 index .. 4 little; 0 hovering over an open string. */
  finger: number;
  string: number;
  /** Fractions while sliding. */
  fret: number;
  /** The fret under the index finger. */
  handFret: number;
  down: boolean;
}
export interface PluckState {
  point: THREE.Vector3;
  /** 0 index, 1 middle. */
  finger: 0 | 1;
  string: number;
  touching: boolean;
  /** The index and the middle pad, each on its own path; the plucking one is at `point` at the note. */
  pads: [THREE.Vector3, THREE.Vector3];
}
export interface PlayerState {
  fretting: FretState;
  plucking: PluckState;
}

const smooth = (u: number) => {
  const v = THREE.MathUtils.clamp(u, 0, 1);
  return v * v * (3 - 2 * v);
};
export function createPlayer(bass: Bass, bassist?: Bassist) {
  const state: PlayerState = {
    fretting: { point: new THREE.Vector3(), finger: 1, string: 1, fret: 3, handFret: 1, down: false },
    plucking: { point: new THREE.Vector3(), finger: 0, string: 1, touching: false, pads: [new THREE.Vector3(), new THREE.Vector3()] },
  };
  let plan: Plan | undefined;
  let plucks: Planned[] = [];

  const target = (n: Planned, out: THREE.Vector3) => {
    if (n.fret) return fretPoint(n.string, n.fret, out);
    // an open string: the hand stays where it is, just above the board
    fretPoint(n.string, n.position + 1, out);
    out.z = stringZ(out.x) + 0.012;
    return out;
  };
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3();

  function fretting(t: number) {
    const notes = plan!.notes;
    let i = 0;
    while (i + 1 < notes.length && t >= departs(notes, i + 1)) i++;
    const n = notes[i]!;
    const f = state.fretting;
    f.finger = n.finger;
    f.string = n.string;
    f.handFret = n.position;
    f.fret = n.fret;
    if (i === 0) {
      target(n, f.point);
      f.down = n.fret > 0 && t >= n.at - EARLY && t < n.end;
      if (t < n.at - EARLY) f.point.z += 0.012 * smooth((n.at - EARLY - t) / 0.3);
      return;
    }
    const prev = notes[i - 1]!;
    const u = (t - departs(notes, i)) / Math.max(0.01, n.at - EARLY - departs(notes, i));
    target(prev, a);
    target(n, b);
    // the finger leaves from where it eased to after the note before
    if (prev.fret && !n.slide) a.z += 0.0035 * smooth((departs(notes, i) - prev.end) / 0.15);
    const k = smooth(u);
    f.point.lerpVectors(a, b, k);
    if (n.slide) {
      // along the string, pressed all the way
      f.fret = THREE.MathUtils.lerp(prev.fret, n.fret, k);
      f.handFret = THREE.MathUtils.lerp(prev.position, n.position, k);
      f.down = true;
    } else {
      const moved = prev.string !== n.string || prev.fret !== n.fret;
      if (moved && u < 1) f.point.z += (prev.position !== n.position ? 0.011 : 0.006) * Math.sin(Math.PI * THREE.MathUtils.clamp(u, 0, 1));
      f.handFret = THREE.MathUtils.lerp(prev.position, n.position, k);
      f.down = u >= 1 && n.fret > 0 && t < n.end;
      // a hammering finger hovers a hair above and drops on the beat
      if (n.hammer && u >= 1 && t < n.at) {
        f.point.z += 0.0028 * Math.min(1, (n.at - t) / EARLY);
        f.down = false;
      }
      // after the last note of a phrase the finger eases off the string but stays on it
      if (u >= 1 && t > n.end && n.fret) f.point.z += 0.0035 * smooth((t - n.end) / 0.15);
    }
  }

  function plucking(t: number) {
    const p = state.plucking;
    let i = plucks.findIndex((n) => n.at >= t - 1e-9);
    if (i < 0) i = plucks.length;
    const next = plucks[i];
    const prev = plucks[i - 1];
    const gap = next ? next.at - (prev ? prev.at : next.at - 1) : 1;
    const reach = Math.min(0.11, gap * 0.55);
    const touch = Math.min(0.03, reach * 0.5);
    // rest: hovering over the string that comes next
    const restString = next?.string ?? prev?.string ?? 1;
    pluckPoint(restString, b);
    b.z += 0.012 + 0.0012 * Math.sin(t * 2.1);
    b.y += 0.004;
    // the rest stroke: through the string and on to the thicker neighbour (+y)
    if (prev) a.set(PLUCK_X, stringY(prev.string, PLUCK_X) + 0.015, stringZ(PLUCK_X) + 0.0004);
    p.touching = false;
    if (next && t >= next.at - touch) {
      // on the string, drawing it aside until it slips off exactly on the note
      const u = smooth((t - (next.at - touch)) / touch);
      pluckPoint(next.string, p.point);
      p.point.y += 0.003 * u;
      p.point.z += 0.0004;
      p.finger = next.pluck!;
      p.string = next.string;
      p.touching = true;
      return;
    }
    const follow = Math.min(0.05, gap * 0.3);
    if (prev && t < prev.at + follow) {
      const u = (t - prev.at) / follow;
      pluckPoint(prev.string, p.point);
      p.point.y += 0.003 + 0.012 * Math.sqrt(Math.max(0, u));
      p.point.z += 0.0004 + 0.004 * Math.sin(Math.PI * Math.min(1, u));
      p.finger = prev.pluck!;
      p.string = prev.string;
      return;
    }
    const from = prev ? prev.at + follow : -Infinity;
    const arrive = next ? next.at - touch : Infinity;
    const lead = Math.max(from, arrive - reach);
    pluckPoint(next?.string ?? restString, p.point);
    p.string = next?.string ?? restString;
    p.finger = next?.pluck ?? prev?.pluck ?? 0;
    // where the finger is while it drifts back from the last stroke, then the way from there onto the next string
    const drift = (at: number) => {
      if (prev) c.lerpVectors(a, b, smooth((at - from) / 0.14));
      else c.copy(b);
      return c;
    };
    if (next && t >= lead) p.point.lerpVectors(drift(lead), p.point, smooth((t - lead) / Math.max(0.005, arrive - lead)));
    else p.point.copy(drift(t));
  }

  /**
   * Each plucking finger alone: it comes to its string, lies on it, pulls through, comes to rest against the next thicker string
   * and swings back, while the other one swings the opposite way.
   */
  function pads(t: number) {
    for (const k of [0, 1] as const) {
      const out = state.plucking.pads[k];
      let prev: Planned | undefined, next: Planned | undefined;
      for (const n of plucks) {
        if (n.pluck !== k) continue;
        if (n.at >= t - 1e-9) {
          next = n;
          break;
        }
        prev = n;
      }
      const side = k ? -0.011 : 0.011;
      const hover = (string: number, into: THREE.Vector3) => {
        pluckPoint(string, into);
        into.x += side;
        into.y += 0.003;
        into.z += 0.009;
        return into;
      };
      const span = next && prev ? next.at - prev.at : 1;
      const reach = Math.min(0.14, span * 0.45);
      const touch = Math.min(0.03, reach * 0.5);
      const follow = Math.min(0.06, span * 0.25);
      const through = (n: Planned, u: number, into: THREE.Vector3) => {
        // from the slip to rest against the thicker neighbour (+y)
        pluckPoint(n.string, into);
        const e = smooth(u);
        into.y += 0.003 + 0.012 * e;
        into.z += 0.0004 + 0.004 * Math.sin(Math.PI * THREE.MathUtils.clamp(u, 0, 1));
        return into;
      };
      // where it hovers, on the way from the last string to the next
      const move = smooth((t - (prev ? prev.at + follow : -1)) / 0.3);
      hover(prev?.string ?? next?.string ?? 1, a);
      hover(next?.string ?? prev?.string ?? 1, b);
      out.lerpVectors(a, b, move);
      out.z += 0.0012 * Math.sin(t * 2.3 + k * 2);
      if (prev) {
        const back = (t - prev.at - follow) / Math.max(0.04, Math.min(0.16, span * 0.4));
        if (back < 1) out.lerp(through(prev, 1, c), 1 - smooth(back));
        if (t < prev.at + follow) through(prev, (t - prev.at) / follow, out);
      }
      if (next) {
        const u = (t - (next.at - touch - reach)) / reach;
        if (u > 0) {
          pluckPoint(next.string, c);
          c.z += 0.0004;
          out.lerp(c, smooth(u));
          out.z += 0.006 * Math.sin(Math.PI * THREE.MathUtils.clamp(u, 0, 1));
        }
        if (t >= next.at - touch) {
          pluckPoint(next.string, out);
          out.y += 0.003 * smooth((t - (next.at - touch)) / touch);
          out.z += 0.0004;
        }
      }
      // while the other finger pulls, this one opens a little
      for (const n of plucks) if (n.pluck !== k && Math.abs(n.at - t) < 0.09) out.z += 0.007 * (1 - smooth(Math.abs(n.at - t) / 0.09));
    }
  }

  function strings(t: number) {
    for (let s = 0; s < 4; s++) {
      // the latest note on this string that has begun, and the pluck that set it ringing
      let note: Planned | undefined;
      let struck: Planned | undefined;
      let sliding: Planned | undefined;
      for (const n of plan!.notes) {
        if (n.string !== s) continue;
        if (n.slide && t >= n.on && t < n.at) sliding = n;
        if (n.at > t) break;
        note = n;
        if (n.pluck !== null) struck = n;
      }
      if (!note || !struck) {
        bass.setString(s, 0, 0, 0);
        continue;
      }
      let fret = note.fret;
      if (sliding) fret = THREE.MathUtils.lerp(note.fret, sliding.fret, smooth((t - sliding.on) / (SLIDE_LEAD - EARLY)));
      const age = t - struck.at;
      const amp = bass.swingOf(s, struck.velocity, age, struck.off - struck.at);
      bass.setString(s, fret, amp < 0.0002 ? 0 : amp, bass.phaseOf(s, age));
    }
  }

  // hand play cannot be foreseen: a short quick move to where the sound already is
  const goal = { fret: new THREE.Vector3(), pluck: new THREE.Vector3(), flick: 9 };
  let lastPluck: 0 | 1 = 1;

  return {
    state,
    setSong(next: Plan) {
      plan = next;
      plucks = next.notes.filter((n) => n.pluck !== null);
    },
    /** Place the hands, the strings and the player for song time `t` seconds. `life` keeps the breathing going while paused. */
    perform(t: number, life = t): PlayerState {
      if (!plan) return state;
      fretting(t);
      plucking(t);
      strings(t);
      pads(t);
      bassist?.song(plan, t, state, life);
      goal.fret.copy(state.fretting.point);
      goal.pluck.copy(state.plucking.point);
      goal.flick = 9;
      return state;
    },
    /** A note played by hand, right now. `plucked` is false for a hammer-on or slide. */
    live(string: number, fret: number, handFret: number, plucked: boolean) {
      const f = state.fretting;
      f.string = string;
      f.fret = fret;
      f.handFret = handFret;
      f.finger = fret ? THREE.MathUtils.clamp(Math.round(fret - handFret + 1), 1, 4) : 0;
      f.down = fret > 0;
      if (fret) fretPoint(string, fret, goal.fret);
      else {
        fretPoint(string, handFret + 1, goal.fret);
        goal.fret.z += 0.014;
      }
      if (!plucked) return;
      lastPluck = lastPluck ? 0 : 1;
      state.plucking.finger = lastPluck;
      state.plucking.string = string;
      goal.flick = 0;
    },
    /** Between live notes nobody freezes: ease toward the last goal and breathe. */
    idle(dt: number, time: number) {
      const k = 1 - Math.exp(-dt / 0.03);
      state.fretting.point.lerp(goal.fret, k);
      if (!state.fretting.down) state.fretting.point.z += 0.0003 * Math.sin(time * 1.7);
      goal.flick += dt;
      const p = state.plucking;
      if (goal.flick < 0.12) {
        pluckPoint(p.string, p.point);
        p.point.y += 0.003 + 0.012 * smooth(goal.flick / 0.05);
        p.point.z += 0.004 * Math.sin((Math.PI * goal.flick) / 0.12);
        p.touching = goal.flick < 0.02;
      } else {
        pluckPoint(p.string, goal.pluck);
        goal.pluck.z += 0.012 + 0.0015 * Math.sin(time * 2.1);
        p.point.lerp(goal.pluck, 1 - Math.exp(-dt / 0.08));
        p.touching = false;
      }
      for (const k of [0, 1] as const) {
        const want = pluckPoint(p.string, a);
        want.x += k ? -0.011 : 0.011;
        want.y += 0.003;
        want.z += 0.009;
        if (k === p.finger) p.pads[k].lerp(p.point, 1 - Math.exp(-dt / 0.015));
        else p.pads[k].lerp(want, 1 - Math.exp(-dt / 0.08));
      }
      bassist?.live(state, goal.flick, dt, time);
    },
  };
}
export type Player = ReturnType<typeof createPlayer>;
