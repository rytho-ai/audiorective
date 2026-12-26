/**
 * One singer on stage. `perform(t)` places the whole person for song time `t` from the song's plan alone, so a breath is taken before the
 * phrase and a hand rises before the long note. The mouth is not animated: jaw, lips and tongue are the ones the simulated voice uses.
 */
import * as THREE from "three";
import { Human, type Side } from "../../glass-kit/src/human";
import type { GlassLook } from "../../glass-kit/src/glass";
import { Air } from "./air";
import { Mouth, STATIONS, type FaceCurves, type MouthNow } from "./voice/face.js";
import type { SongPlan } from "./voice/plan.js";
import type { Body, Vowel } from "./voice/singer.js";
import type { Song } from "./songs";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp, mix = THREE.MathUtils.lerp, smooth = (x: number) => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x)); // prettier-ignore
/** 0 outside, 1 inside a..b, rising over `rise` seconds before a and falling over `fall` after b. */
const swell = (t: number, a: number, b: number, rise: number, fall: number) => smooth((t - a) / rise + 1) * (1 - smooth((t - b) / fall));

/** Everything the picture needs to know about one singer's part. */
export interface Part {
  song: Song;
  plan: SongPlan;
  face: FaceCurves;
  /** Loudness of the finished sound, 100 values a second, 0 to 1; before it is computed the plan's own estimate is used. */
  level?: Float32Array;
}
interface Pose {
  time: number;
  /** Seconds per beat, and how lively the song is. */
  beat: number;
  spirit: number;
  volume: number;
  singing: number;
  level: number;
  /** How high the voice lies, about -1 to 1. */
  height: number;
  partner: number;
  /** How far each hand has risen. */
  hands: Record<Side, number>;
  eyes: number;
  mouth: MouthNow;
}
const CLOSED: MouthNow = { jaw: 0.25, lipOpening: 0, lipWidth: 3.6, lipProtrusion: 0, tongueBodyX: 2.4, tongueBodyY: 6.8, tongueTipY: 6.8, tongueCurl: 0, pitch: 0, voiced: 0, loudness: 0 }; // prettier-ignore

export class Performer {
  readonly air: Air;
  part?: Part;
  other?: Performer;
  private readonly mouth: Mouth;
  private readonly sign: number;
  private readonly center: number;
  private readonly live = { volume: 0.5, singing: 0, level: 0, height: 0, hand: 0, held: false, time: 0 };

  static async load(body: Body, url: string, look: GlassLook, light: THREE.ColorRepresentation): Promise<Performer> {
    return new Performer(body, await Human.load({ url, look }), light);
  }
  private constructor(
    readonly body: Body,
    readonly human: Human,
    light: THREE.ColorRepresentation,
  ) {
    this.sign = body === "man" ? -1 : 1; // he stands on the left of the picture
    this.center = body === "man" ? 56 : 68;
    human.group.position.set(this.sign * 0.45, 0, 0);
    human.group.rotation.y = -this.sign * 0.3;
    this.mouth = new Mouth(body);
    this.air = new Air(human, light);
    if (body === "woman") this.air.tractLips.set(6.05, 6.7);
  }

  private breath(t: number, plan: SongPlan): number {
    const { phrases } = plan;
    let end = -9, left = 0.35; // prettier-ignore
    for (const p of phrases) {
      const long = p.end - p.start, take = Math.min(0.75, Math.max(0.2, (p.start - end) * 0.9)); // prettier-ignore
      if (t < p.start) {
        const rest = mix(left, 0.36, smooth((t - end) / 1.1)) + 0.035 * Math.sin(t * 1.5) * smooth((t - end) / 1.5);
        return mix(rest, clamp(0.62 + long * 0.09, 0, 1), smooth((t - p.start) / take + 1));
      }
      const full = clamp(0.62 + long * 0.09, 0, 1);
      left = full - (full - 0.12) * clamp(long / 7, 0.35, 1);
      if (t < p.end) return mix(full, left, ((t - p.start) / long) ** 0.92);
      end = p.end;
    }
    return mix(left, 0.36, smooth((t - end) / 1.1)) + 0.035 * Math.sin(t * 1.5) * smooth((t - end) / 1.5);
  }
  private singingAt(t: number): number {
    return this.part ? Math.max(0, ...this.part.plan.phrases.map((p) => swell(t, p.start, p.end, 0.4, 0.6))) : 0;
  }

  /** Draws song time `t` (seconds). The same `t` always gives the same picture. */
  perform(t: number): void {
    const { plan, face, song, level } = this.part!;
    const x = clamp(t * face.rate, 0, face.frames - 1.001), i = Math.floor(x), u = x - i; // prettier-ignore
    const read = (k: "jaw" | "lipOpening" | "lipWidth" | "lipProtrusion" | "tongueBodyX" | "tongueBodyY" | "tongueTipY" | "tongueCurl" | "pitch" | "voiced" | "loudness") => mix(face[k][i]!, face[k][i + 1]!, u); // prettier-ignore
    const mouth = Object.fromEntries((Object.keys(CLOSED) as (keyof MouthNow)[]).map((k) => [k, read(k)])) as unknown as MouthNow;
    // the figure's lower lip hangs on its jaw, so where the lips shut (m, b, p, and an ん hummed for a whole note) the jaw comes up with them
    const shut = [-0.06, -0.03, 0, 0.03, 0.06].reduce((sum, d) => sum + clamp(1 - face.lipOpening[Math.round(clamp((t + d) * face.rate, 0, face.frames - 1))]! / 0.12, 0, 1) / 5, 0); // prettier-ignore
    mouth.jaw = mix(mouth.jaw, Math.min(mouth.jaw, 0), shut);
    const loud = level ? level[Math.min(level.length - 1, Math.max(0, Math.round(t * 100)))]! : mouth.loudness * mouth.voiced;
    // how high the voice lies, smoothed over the neighbouring notes
    let height = 0, w = 0; // prettier-ignore
    for (const n of plan.notes) if (n.midi) { const k = swell(t, n.t, n.t + n.dur, 0.5, 0.5); height += (k * (n.midi - this.center)) / 7; w += k; } // prettier-ignore
    const long = (side: 0 | 1 | 2) => plan.notes.reduce((m, n, k) => (n.midi && n.dur > 1.15 && (side === 2 || k % 2 === side || k === plan.notes.length - 1) ? Math.max(m, swell(t, n.t, n.t + n.dur * 0.8, 0.65, 0.8)) : m), 0); // prettier-ignore
    const singing = this.singingAt(t), out: Side = this.sign < 0 ? "R" : "L", inner: Side = out === "R" ? "L" : "R"; // prettier-ignore
    const beat = 60 / plan.bpm;
    this.pose({
      time: t,
      beat,
      spirit: song.spirit,
      volume: this.breath(t, plan),
      singing,
      level: loud,
      height: w ? height / w : 0,
      partner: this.other?.singingAt(t) ?? 0,
      hands: { [out]: 0.42 * singing + 0.58 * long(2) * singing, [inner]: 0.2 * singing + 0.75 * long(1) * singing } as Record<Side, number>,
      eyes: song.spirit < 0.6 ? 0.75 * long(2) : 0.12 * long(1),
      mouth: singing > 0.02 ? mouth : CLOSED,
    });
    this.air.update(this.breath(t, plan), loud, face.airway, i);
  }

  /** Where the mouth is and how it stands now, for tests. */
  state(): { lips: number[]; jaw: number; volume: number } {
    return { lips: this.human.at("jaw").toArray(), jaw: this.human.jaw, volume: this.volume };
  }
  private volume = 0;
  /** What someone at the keys does to this singer. */
  note(midi: number, vowel: Vowel, velocity = 0.8): void {
    this.mouth.singer.noteOn({ midi, velocity, vowel });
    this.live.held = true;
    this.live.height = (midi - this.center) / 7;
  }
  vowel(vowel: Vowel): void {
    this.mouth.singer.vowel(vowel);
  }
  release(): void {
    this.mouth.singer.noteOff();
    this.live.held = false;
  }
  /** Between songs: breathes, waits, and sings what is played. `dt` in seconds. */
  idle(dt: number): void {
    const s = this.live, mouth = this.mouth.step(dt), ease = (k: number) => 1 - Math.exp(-dt * k); // prettier-ignore
    s.time += dt;
    s.singing += ((s.held ? 1 : 0) - s.singing) * ease(s.held ? 12 : 3);
    s.level += (mouth.loudness * mouth.voiced - s.level) * ease(18);
    s.hand += ((s.held ? 1 : 0) - s.hand) * ease(2.2);
    s.volume += ((s.held ? 0.12 : 0.45 + 0.1 * Math.sin(s.time * 1.5)) - s.volume) * ease(s.held ? 0.28 : 2.4);
    this.pose({ time: s.time, beat: 0.8, spirit: 0.25, volume: s.volume, singing: s.singing, level: s.level, height: s.height * s.singing, partner: this.other?.live.singing ?? 0, hands: this.sign < 0 ? { R: s.hand * 0.8, L: s.hand * 0.35 } : { L: s.hand * 0.8, R: s.hand * 0.35 }, eyes: 0, mouth: s.singing > 0.03 ? mouth : CLOSED }); // prettier-ignore
    this.air.update(s.volume, s.level, this.mouth.airway);
  }

  private pose(p: Pose): void {
    const h = this.human, { time: t, beat, spirit, singing } = p, side = this.sign, man = this.body === "man", k = man ? 1 : 0.94; // prettier-ignore
    const world = (x: number, y: number, z: number) => h.group.localToWorld(V(x, y, z)), way = (x: number, y: number, z: number) => V(x, y, z).applyQuaternion(h.group.quaternion); // prettier-ignore
    h.group.updateMatrixWorld(true);
    const phase = (t / beat) * Math.PI, lag = man ? 0 : 0.35; // prettier-ignore
    const sway = Math.sin(phase / 2 + lag) * (0.008 + 0.02 * spirit) + 0.004 * Math.sin(t * 0.43 + side);
    const bounce = (0.5 - 0.5 * Math.cos(phase * 2)) * 0.011 * spirit;
    this.volume = p.volume;
    h.reset();
    h.hips(V(sway, -0.014 - bounce, 0.004 * Math.sin(t * 0.7)), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, sway * 1.6, -sway * 1.5)));
    h.spine(
      -0.03 - 0.05 * p.volume - 0.05 * singing * Math.max(0, p.height) + 0.012 * Math.sin(t * 0.9),
      -sway * 2 - side * 0.06 * p.partner * (1 - singing),
      sway * 2.6,
    );
    // shoulders rise a little with a deep breath
    for (const s of ["L", "R"] as const) h.turn(`clavicle.${s}`, 0, 0, (s === "L" ? 1 : -1) * (0.05 * p.volume - 0.03));
    // the listener turns to the one who sings; both look at each other now and then, and out over the footlights on high notes
    const to = clamp(p.partner * (1 - singing) * 0.95 + 0.3 * singing * p.partner * (0.5 + 0.5 * Math.sin(t * 0.55 + side)), 0, 1);
    const nod = Math.sin(phase * 2 - 0.5) * 0.022 * spirit;
    h.head(-0.03 - 0.10 * singing * p.height - 0.05 * p.level + nod + 0.02 * Math.sin(t * 0.8 + side), -side * (0.52 * to - 0.12 * singing * (1 - to)) + 0.05 * Math.sin(t * 0.37 + side * 2), side * (0.05 * to - 0.05 * singing) + sway * 0.8); // prettier-ignore
    for (const s of ["L", "R"] as const) {
      const g = s === "R" ? -1 : 1, foot = h.rest[`foot.${s}`]!; // prettier-ignore
      h.leg(s, world(foot.x * 0.92, foot.y, foot.z + (g === side ? 0.03 : -0.02)), world(foot.x * 1.3, 0.5, 1.2), way(g * (man ? 0.24 : 0.16), 0, 1));
    }
    for (const s of ["L", "R"] as const) {
      const g = s === "R" ? -1 : 1, up = smooth(p.hands[s]), drift = 0.008 * Math.sin(t * 1.1 + g * 1.4 + side); // prettier-ignore
      // at rest: his hang loosely, hers are folded before the waist; singing: open, palm up, reaching to the audience
      const wait = man ? V(g * 0.295, 0.885, 0.07) : V(g * 0.052, 1.0 + (g > 0 ? 0.018 : 0), 0.215 + (g > 0 ? 0.03 : 0));
      const inside = g !== side; // the hand toward the partner stays nearer
      const open = V(g * (inside ? 0.27 : man ? 0.4 : 0.37), (man ? 1.1 : 1.05) + 0.07 * p.height - (inside ? 0.04 : 0), inside ? 0.37 : 0.34);
      const at = wait.clone().lerp(open, up);
      at.y += 0.035 * Math.sin(Math.PI * up) + drift + sway * g * 0.4;
      at.z += 0.05 * Math.sin(Math.PI * up);
      at.x += sway * 1.3;
      const fingers = (man ? V(-g * 0.05, -1, 0.22) : V(-g * 0.95, -0.35, 0.35)).lerp(V(g * (inside ? 0.12 : 0.42), 0.16, 1), up).normalize();
      const palm = (man ? V(-g, 0, -0.15) : V(0, -0.35, -1)).lerp(V(-g * 0.35, 1, 0.05), up).normalize();
      h.arm(s, world(at.x, at.y * k ** (man ? 1 : 0.4), at.z), world(g * 0.85, 0.75, -0.45), h.handFrame(s, way(fingers.x, fingers.y, fingers.z), way(palm.x, palm.y, palm.z))); // prettier-ignore
      const curl = mix(man ? 0.32 : 0.24, 0.10, up); // prettier-ignore
      (["index", "middle", "ring", "pinky"] as const).forEach((f, i) => h.finger(s, f, { mcp: curl * (0.7 + 0.16 * i) - 0.08 * up, pip: curl * (0.9 + 0.2 * i), side: 0.05 * up * (1.5 - i) })); // prettier-ignore
      h.finger(s, "thumb", { mcp: 0.18 * (1 - up), pip: 0.2 });
    }
    // ---- the face
    const blinkAt = (n: number) => n * 3.1 + 1.6 * Math.abs(Math.sin(n * 12.9898 + side * 4.1)), n = Math.floor(t / 3.1); // prettier-ignore
    const blink = Math.max(...[n - 1, n, n + 1].map((j) => { const d = (t - blinkAt(j)) / 0.085; return Math.exp(-d * d * 1.4); }), 0.12 + 0.1 * singing, p.eyes); // prettier-ignore
    const m = p.mouth, wideMost = man ? 4.52 : 3.89, narrow = clamp((0.86 - m.lipWidth / wideMost) / 0.52, 0, 1), teeth = clamp(m.lipOpening - m.jaw * 0.95, 0, 1.2); // prettier-ignore
    const partner = this.other ? this.other.human.at("eye.L").lerp(this.other.human.at("eye.R"), 0.5) : V(0, 1.5, 3);
    const audience = V(0.7 * Math.sin(t * 0.21 + side), 1.45 + 0.5 * singing * Math.max(0, p.height), 4.5);
    h.face(
      {
        blinkL: blink, blinkR: blink,
        open: clamp(m.lipOpening * 0.22 * (1 - 0.6 * narrow), 0, 0.6),
        part: clamp(teeth * 0.75 + (m.lipOpening > 0.05 ? 0.12 : 0), 0, 0.8) * (1 - narrow),
        round: narrow * 0.85, pout: clamp(m.lipProtrusion * 0.55, 0, 0.8) * narrow,
        wide: clamp(1 - m.jaw / 1.1, 0, 1) * (1 - narrow) * 0.4 * singing,
        smile: mix(0.34, 0.16, singing) * (0.5 + 0.5 * spirit),
        brow: clamp(0.03 + 0.10 * singing + 0.30 * singing * p.height + 0.06 * p.level, 0, 0.7), worry: (1 - spirit) * 0.35 * singing,
      }, // prettier-ignore
      (m.jaw / 9.2) * 1.3 + (singing > 0.02 ? 0 : -0.02),
      partner.lerp(audience, 1 - to),
    );
    // a curled tip stands up behind the teeth and turns back
    h.tongue(clamp((m.tongueBodyY - 6.4) * 0.16, -0.2, 0.3), clamp((m.tongueTipY - m.tongueBodyY + 0.3) * 0.18, -0.2, 0.35) + m.tongueCurl * 0.55);
    h.breath(p.volume);
    h.finish();
  }
}
export { STATIONS };
