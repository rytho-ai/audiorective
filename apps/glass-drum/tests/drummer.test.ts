// @ts-expect-error the app has no Node types; this runs in vitest only
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { LOOKS } from "../../glass-kit/src/glass";
import { Human } from "../../glass-kit/src/human";
import { createDrummer } from "../src/drummer";
import { createKit } from "../src/kit";
import { createPlayer } from "../src/player";
import { SONGS, songHits, songSeconds } from "../src/songs";

const file = readFileSync(new URL("../../glass-kit/assets/man.bin", import.meta.url));
function setup(song: (typeof SONGS)[number]) {
  const human = new Human(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), { url: "", look: LOOKS.ice });
  const kit = createKit(),
    player = createPlayer(kit),
    drummer = createDrummer(human, kit, player);
  player.load(songHits(song));
  drummer.score(song.bpm, songSeconds(song));
  return { human, kit, player, drummer };
}

describe("the drummer reaches", () => {
  for (const song of SONGS)
    it(`${song.name}: hands and feet within 5 mm at 120 Hz`, () => {
      const { player, drummer } = setup(song);
      const worst = { R: 0, L: 0, RF: 0, LF: 0 },
        when = { R: 0, L: 0, RF: 0, LF: 0 };
      for (let t = -0.5; t < songSeconds(song); t += 1 / 120) {
        player.perform(t);
        const short = drummer.perform(t, 1 / 120);
        for (const limb of ["R", "L", "RF", "LF"] as const) if (short[limb] > worst[limb]) [worst[limb], when[limb]] = [short[limb], t];
      }
      console.log(
        `${song.name} shortfall mm: ${Object.entries(worst)
          .map(([k, v]) => `${k} ${(v * 1000).toFixed(2)} @${when[k as "R"].toFixed(2)}`)
          .join(", ")}`,
      );
      for (const v of Object.values(worst)) expect(v).toBeLessThan(0.005);
    });
});

const V = () => new THREE.Vector3();
/** Solid parts of the kit: a flat-ended cylinder from `top` down along `-axis`. */
interface Solid {
  name: string;
  top: THREE.Vector3;
  axis: THREE.Vector3;
  radius: number;
  depth: number;
}
function solids(kit: ReturnType<typeof createKit>): Solid[] {
  const disc = (name: keyof typeof kit.pieces, depth: number, axis: THREE.Vector3, lift = 0, radius = kit.pieces[name].radius): Solid => ({
    name,
    top: kit.pieces[name].centre.clone().addScaledVector(axis, lift),
    axis,
    radius,
    depth,
  });
  const up = (name: keyof typeof kit.pieces) => kit.pieces[name].normal.clone();
  const tilt = (x: number, z: number) => new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(x, 0, z));
  return [
    disc("snare", 0.14, up("snare")),
    disc("tomHi", 0.19, up("tomHi")),
    disc("tomLo", 0.21, up("tomLo")),
    disc("floor", 0.37, up("floor")),
    disc("kick", 0.4, new THREE.Vector3(0, 0, -1)),
    // cymbals are thin: the bow of the metal lies within 30 mm below the centre
    disc("hat", 0.045, tilt(0, 0), 0.012),
    disc("crash", 0.035, tilt(-0.28, 0.2), 0.005),
    disc("ride", 0.04, tilt(-0.24, -0.16), 0.005),
  ];
}
/** How far a ball of radius `r` at `p` is inside the solid, in metres (negative: clear). */
function inside(s: Solid, p: THREE.Vector3, r: number): number {
  const d = p.clone().sub(s.top),
    along = d.dot(s.axis),
    side = d.addScaledVector(s.axis, -along).length();
  const out = Math.max(side - s.radius, along, -along - s.depth);
  if (out <= 0) return r - out;
  return r - Math.hypot(Math.max(0, side - s.radius), Math.max(0, along, -along - s.depth));
}
/** Balls along the arms, hands and legs: [name, where, radius]. */
function balls(human: Human) {
  const out: [string, THREE.Vector3, number][] = [];
  const line = (name: string, a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, from = 0, n = 8) => {
    for (let i = 0; i <= n; i++) {
      const u = from + ((1 - from) * i) / n;
      out.push([name, a.clone().lerp(b, u), r0 + (r1 - r0) * u]);
    }
  };
  for (const s of ["R", "L"] as const) {
    line(`forearm ${s}`, human.at(`lowerarm01.${s}`), human.at(`wrist.${s}`), 0.042, 0.026);
    line(`hand ${s}`, human.at(`wrist.${s}`), human.at(`finger3-1.${s}`), 0.024, 0.018, 0, 4);
    for (const f of ["thumb", "index", "middle", "pinky"] as const) out.push([`finger ${s}`, human.pad(s, f), 0.008]);
    line(`thigh ${s}`, human.at(`upperleg01.${s}`), human.at(`lowerleg01.${s}`), 0.08, 0.052, 0.3);
    line(`shin ${s}`, human.at(`lowerleg01.${s}`), human.at(`foot.${s}`), 0.052, 0.038);
  }
  return out;
}

describe("nothing is entered", () => {
  for (const song of SONGS)
    it(`${song.name}: arms, hands and legs stay out of the kit, each other and the body`, () => {
      const { human, kit, player, drummer } = setup(song);
      const kitSolids = solids(kit);
      const worst = new Map<string, [number, number]>();
      const note = (key: string, depth: number, t: number) => {
        if (depth > (worst.get(key)?.[0] ?? -Infinity)) worst.set(key, [depth, t]);
      };
      for (let t = 0; t < songSeconds(song); t += 1 / 40) {
        player.perform(t);
        drummer.perform(t, 1 / 40);
        const all = balls(human);
        for (const [name, p, r] of all) for (const s of kitSolids) note(`${name} in ${s.name}`, inside(s, p, r), t);
        // the other arm, and the chest and belly as a capsule around the back
        const chest = new THREE.Line3(human.at("spine04"), human.at("spine01"));
        const R = all.filter(([n]) => /^(forearm|hand) R/.test(n)),
          L = all.filter(([n]) => /^(forearm|hand) L/.test(n));
        for (const [, a, ra] of R) for (const [, b, rb] of L) note("arm in arm", ra + rb - a.distanceTo(b), t);
        // hands and forearms over the player's own thighs
        for (const side of ["R", "L"] as const) {
          const thigh = new THREE.Line3(human.at(`upperleg01.${side}`), human.at(`lowerleg01.${side}`));
          for (const [name, p, r] of [...R, ...L])
            note(`${name} in thigh ${side}`, 0.066 + r - p.distanceTo(thigh.closestPointToPoint(p, true, V())), t);
        }
        for (const [name, p, r] of [...R, ...L]) note(`${name} in chest`, 0.105 + r - p.distanceTo(chest.closestPointToPoint(p, true, V())), t);
      }
      const bad = [...worst].filter(([, [d]]) => d > 0).sort((a, b) => b[1][0] - a[1][0]);
      console.log(`${song.name} deepest: ${bad.map(([k, [d, t]]) => `${k} ${(d * 1000).toFixed(0)} mm @${t.toFixed(2)}`).join("; ") || "nothing"}`);
      for (const [key, [depth]] of worst) expect(depth, key).toBeLessThan(0.005);
    });
});

describe("nothing jumps", () => {
  for (const song of SONGS)
    it(`${song.name}: wrists, head and elbows at 240 Hz`, () => {
      const { human, player, drummer } = setup(song);
      const last: Record<string, THREE.Vector3> = {},
        bend: Record<string, number> = {},
        worst: Record<string, [number, number]> = {};
      const note = (key: string, value: number, t: number) => {
        if (value > (worst[key]?.[0] ?? 0)) worst[key] = [value, t];
      };
      for (let t = -0.5; t < songSeconds(song); t += 1 / 240) {
        player.perform(t);
        drummer.perform(t, 1 / 240);
        for (const [key, bone] of [
          ["wristR", "wrist.R"],
          ["wristL", "wrist.L"],
          ["elbowR", "lowerarm01.R"],
          ["elbowL", "lowerarm01.L"],
          ["knuckleR", "finger3-1.R"],
          ["knuckleL", "finger3-1.L"],
          ["head", "head"],
          ["kneeR", "lowerleg01.R"],
          ["kneeL", "lowerleg01.L"],
        ] as const) {
          const p = human.at(bone);
          if (last[key]) note(key, p.distanceTo(last[key]!) * 1000, t);
          last[key] = p;
        }
        for (const s of ["R", "L"] as const) {
          const e = human.at(`lowerarm01.${s}`),
            angle = human
              .at(`upperarm01.${s}`)
              .sub(e)
              .angleTo(human.at(`wrist.${s}`).sub(e));
          if (s in bend) note(`bend${s} deg/s`, (Math.abs(angle - bend[s]!) * 240 * 180) / Math.PI, t);
          bend[s] = angle;
        }
      }
      console.log(
        `${song.name} largest step: ${Object.entries(worst)
          .map(([k, [v, t]]) => `${k} ${v.toFixed(1)}${k.startsWith("bend") ? "" : " mm"} @${t.toFixed(2)}`)
          .join("; ")}`,
      );
      // a fast stroke moves the grip itself about 30 mm in 1/240 s; a flipped elbow is a step of 100 mm or more
      for (const key of ["wristR", "wristL", "elbowR", "elbowL"]) expect(worst[key]![0], key).toBeLessThan(45);
      expect(worst.head![0]).toBeLessThan(4);
    });
});

describe("the sticks are held", () => {
  for (const song of SONGS)
    it(`${song.name}: thumb and fingers on the wood, none inside it, the wrist not broken`, () => {
      const { human, player, drummer } = setup(song);
      const far = { thumb: 0, finger: 0 },
        bends: number[] = [];
      let inside = Infinity,
        where = "";
      for (let t = 0; t < songSeconds(song); t += 1 / 30) {
        player.perform(t);
        drummer.perform(t, 1 / 30);
        for (const s of ["R", "L"] as const) {
          const stick = player.sticks[s];
          const dir = stick.tip.clone().sub(stick.grip).normalize();
          const axis = new THREE.Line3(stick.grip.clone().addScaledVector(dir, -0.12), stick.tip);
          const off = (p: THREE.Vector3) => p.distanceTo(axis.closestPointToPoint(p, true, V()));
          far.thumb = Math.max(far.thumb, off(human.pad(s, "thumb")));
          for (const f of ["index", "middle", "ring", "pinky"] as const) far.finger = Math.max(far.finger, off(human.pad(s, f)));
          for (let f = 2; f <= 5; f++)
            for (let k = 1; k <= 3; k++) {
              const d = off(human.at(`finger${f}-${k}.${s}`));
              if (d < inside) ((inside = d), (where = `${s} finger${f}-${k} @${t.toFixed(2)}`));
            }
          const wrist = human.at(`wrist.${s}`),
            hand = human.at(`finger3-1.${s}`).sub(wrist),
            fore = wrist.clone().sub(human.at(`lowerarm01.${s}`));
          bends.push((hand.angleTo(fore) * 180) / Math.PI);
        }
      }
      bends.sort((a, b) => a - b);
      const median = bends[bends.length >> 1]!,
        most = bends[Math.floor(bends.length * 0.95)]!;
      console.log(
        `${song.name} grip mm: thumb pad ${(far.thumb * 1000).toFixed(0)}, finger pads ${(far.finger * 1000).toFixed(0)}, nearest joint ${(inside * 1000).toFixed(0)} (${where}); wrist bend deg: median ${median.toFixed(0)}, 95% ${most.toFixed(0)}, max ${bends[bends.length - 1]!.toFixed(0)}`,
      );
      // the stick is 7 mm in radius: no joint may be in the wood, and the pads open a little on the wind-up
      expect(far.thumb).toBeLessThan(0.02);
      expect(far.finger).toBeLessThan(0.045);
      expect(inside).toBeGreaterThan(0.0075);
      expect(median).toBeLessThan(45);
      expect(most).toBeLessThan(75);
    });
});

describe("playing by hand", () => {
  it("never leaves a stick behind", () => {
    const { human } = setup(SONGS[0]!);
    const kit = createKit(),
      player = createPlayer(kit),
      drummer = createDrummer(human, kit, player);
    const pieces = ["hat", "snare", "crash", "floor", "ride", "tomHi", "tomLo", "bell", "sidestick", "open", "kick"] as const;
    let short = 0;
    for (const every of [0.6, 0.12])
      for (const piece of pieces) {
        player.play({ piece, velocity: 0.8 });
        for (let i = 0; i < every * 120; i++) {
          player.update(1 / 120);
          player.perform(null);
          const s = drummer.perform(null, 1 / 120);
          short = Math.max(short, s.R, s.L);
        }
      }
    expect(short).toBeLessThan(0.005);
  });
});
