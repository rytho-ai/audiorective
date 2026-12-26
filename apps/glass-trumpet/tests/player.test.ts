/** The trumpeter through both pieces: what her fingers and lips touch, how her arms hang, that nothing jumps, and her breath at a start. */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { person, rig } from "./rig";
import { createPerformer, createSniff, plan, songFrame } from "../src/motion.js";
import { restingFrame } from "../src/trumpeter.js";
import { RING } from "../src/horn.js";
import { combos, melodies } from "../src/score.js";

const pieces = melodies.map((melody) => plan(melody, (n: number) => combos[n - 60]));
const mm = (x: number) => (x * 1000).toFixed(2);
const deg = (r: number) => (r * 180) / Math.PI;
const seconds = (p: (typeof pieces)[number], bpm: number) => (p.beats * 60) / bpm;
const r = rig();
const hang = (s: "L" | "R") => {
  const upper = r.human.at(`lowerarm01.${s}`).sub(r.human.at(`upperarm01.${s}`));
  return deg(Math.asin(-upper.y / upper.length()));
};
const JOINTS = ["head", "jaw", "wrist.L", "wrist.R", "lowerarm01.L", "lowerarm01.R", "clavicle.R"];
const PADS = (["L", "R"] as const).flatMap((s) => (["thumb", "index", "middle", "ring", "pinky"] as const).map((f) => [s, f] as const));
const where = () => [...JOINTS.map((n) => r.human.at(n)), ...PADS.map(([s, f]) => r.human.pad(s, f))];
/** Points of the shirt all over: they show how the trunk moves. */
const shirt = r.human.meshes.shirt!;
const cloth = Array.from({ length: 120 }, (_, k) => Math.floor((k * shirt.geometry.attributes.position!.count) / 120));
const trunk = () => cloth.map((i) => shirt.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(shirt.matrixWorld));
const furthest = (a: THREE.Vector3[], b: THREE.Vector3[]) => Math.max(...a.map((p, i) => p.distanceTo(b[i]!)));

describe("fingering", () => {
  // written pitch, the valves a three-valve B-flat trumpet takes for it
  const chart: Record<number, string> = { 60: "", 63: "23", 64: "12", 65: "1", 67: "", 69: "12", 70: "1", 72: "", 74: "1", 76: "", 79: "" };
  it("takes the usual valves for every note of both pieces, and has them down as the note starts", () => {
    for (const piece of pieces)
      for (const bpm of [60, 94, 145])
        for (const note of piece.notes) {
          expect(note.mask, `note ${note.n}`).toBe(chart[note.n]);
          const depth = songFrame(piece, (note.at * 60) / bpm, bpm).depth;
          depth.forEach((d, i) => expect(d, `valve ${i + 1} at beat ${note.at}`).toBeCloseTo(note.mask.includes(String(i + 1)) ? 1 : 0, 6));
        }
  });
});

describe.each([0, 1])("piece %i", (i) => {
  it("keeps lips and fingers on the horn, both upper arms hanging, and nothing sunk into it", { timeout: 30000 }, () => {
    const piece = pieces[i]!;
    let worst = 0,
      name = "",
      right = 90,
      left = 90,
      sunk = 0;
    for (const bpm of [94, 145]) {
      let k = 0;
      for (let t = 0; t < seconds(piece, bpm); t += 1 / 12) {
        const f = songFrame(piece, t, bpm);
        r.trumpeter.pose(f);
        // while a breath comes in, "lips" is the upper lip alone
        for (const [part, off] of Object.entries(r.trumpeter.contacts(f)) as [string, number][])
          if (off > worst) {
            worst = off;
            name = `${part} at ${t.toFixed(2)} s, ${bpm} BPM`;
          }
        right = Math.min(right, hang("R"));
        left = Math.min(left, hang("L"));
        if (k++ % 60 === 0) sunk = Math.max(sunk, r.trumpeter.sunk("R", f.depth, 3).depth, r.trumpeter.sunk("L", f.depth, 3).depth);
      }
    }
    console.log(
      `piece ${i}: worst contact ${mm(worst)} mm (${name}), upper arms at least ${right.toFixed(1)} and ${left.toFixed(1)} degrees under level, sunk ${mm(sunk)} mm`,
    );
    expect(worst).toBeLessThan(0.0015);
    expect(right).toBeGreaterThan(35);
    expect(left).toBeGreaterThan(35);
    expect(sunk).toBeLessThan(0.0015);
  });

  it("never jumps between pictures 1/60 s apart, at the quickest tempo", () => {
    const piece = pieces[i]!;
    let last: THREE.Vector3[] | undefined,
      body: THREE.Vector3[] | undefined,
      fastest = 0,
      when = 0,
      sway = 0;
    for (let t = -0.6; t < seconds(piece, 145) + 1; t += 1 / 60) {
      r.trumpeter.pose(songFrame(piece, t, 145));
      const now = where();
      if (last && furthest(now, last) > fastest) {
        fastest = furthest(now, last);
        when = t;
      }
      last = now;
      const cloth = trunk();
      if (body) sway = Math.max(sway, furthest(cloth, body));
      body = cloth;
    }
    console.log(`piece ${i}: at most ${mm(fastest)} mm in 1/60 s, at ${when.toFixed(2)} s; the shirt ${mm(sway)} mm`);
    // a valve goes 20 mm in the 55 ms before its note: 11 mm from one picture to the next at its quickest, plus the hand
    expect(fastest).toBeLessThan(0.014);
    expect(sway).toBeLessThan(0.0025);
  });
});

describe("a breath", () => {
  it("comes only while no note sounds, at any tempo, and its mouth is closed for the next one", () => {
    for (const piece of pieces)
      for (const bpm of [60, 94, 145])
        for (let t = -1; t < seconds(piece, bpm); t += 1 / 240) {
          const sounds = piece.notes.some((n) => t >= (n.at * 60) / bpm && t <= (n.off * 60) / bpm);
          if (sounds) expect(songFrame(piece, t, bpm).sip, `at ${t.toFixed(3)} s, ${bpm} BPM`).toBe(0);
        }
    for (const [i, piece] of pieces.entries())
      for (const bpm of [94, 145]) {
        const deepest = piece.phrases.map((p, k) => {
          let most = 0;
          const to = (p.at * 60) / bpm,
            from = k ? (piece.phrases[k - 1]!.end * 60) / bpm : -0.6;
          for (let t = from; t < to; t += 1 / 60) most = Math.max(most, songFrame(piece, t, bpm).sip);
          return most;
        });
        console.log(`piece ${i} at ${bpm} BPM: the mouth opens ${deepest.map((d) => d.toFixed(2)).join(", ")} before its phrases`);
        expect(Math.min(...deepest)).toBeGreaterThan(0.9);
      }
  });

  it("can be seen: jaw, shoulders and bell move, and the rim stays on the upper lip", () => {
    const look = (t: number) => {
      const f = songFrame(pieces[0]!, t, 94);
      r.trumpeter.pose(f);
      return { chin: r.human.carry("jaw", r.human.restTail.jaw!).sub(r.human.carry("head", r.human.mouth.center)).length(), shoulder: r.human.at("upperarm01.R").y, bell: new THREE.Vector3(4, 0.55, -0.2).applyMatrix4(r.horn.group.matrixWorld).y, lip: r.trumpeter.contacts(f).lips }; // prettier-ignore
    };
    const before = look(-0.6),
      deep = look(-0.17);
    console.log(
      `a breath: chin ${mm(deep.chin - before.chin)} mm, shoulder ${mm(deep.shoulder - before.shoulder)} mm, bell ${mm(deep.bell - before.bell)} mm, upper lip ${mm(deep.lip)} mm off the rim`,
    );
    expect(deep.chin - before.chin).toBeGreaterThan(0.004);
    expect(deep.shoulder - before.shoulder).toBeGreaterThan(0.01);
    expect(deep.bell - before.bell).toBeGreaterThan(0.012);
    expect(deep.lip).toBeLessThan(0.0015);
  });
});

describe("eyes", () => {
  it("go from half closed into one blink at the end of a phrase and then open once", () => {
    for (const piece of pieces)
      for (const phrase of piece.phrases) {
        const end = (phrase.end * 60) / 94;
        const lids = Array.from({ length: 50 }, (_, k) => songFrame(piece, end - 0.2 + k / 100, 94).lids);
        const top = lids.indexOf(Math.max(...lids));
        lids.forEach(
          (v, k) => k && (k <= top ? expect(v).toBeGreaterThanOrEqual(lids[k - 1]! - 1e-6) : expect(v).toBeLessThanOrEqual(lids[k - 1]! + 1e-6)),
        );
      }
  });
});

describe("hands", () => {
  it("curls the index finger as its neighbours", () => {
    for (const d of [0, 1]) {
      r.trumpeter.pose({ ...restingFrame(), depth: [d, d, d] });
      const bend = (n: number) => deg(2 * Math.acos(Math.min(1, Math.abs(r.human.bones[`finger${n}-2.R`]!.quaternion.w))));
      console.log(
        `valves ${d ? "down" : "up"}: middle joints of index ${bend(2).toFixed(0)}, middle ${bend(3).toFixed(0)}, ring ${bend(4).toFixed(0)} degrees`,
      );
      expect(bend(2)).toBeGreaterThan(0.85 * Math.min(bend(3), bend(4)));
    }
  });

  it("has the left ring finger through the ring of the third slide", () => {
    r.trumpeter.pose(restingFrame());
    const inHorn = (p: THREE.Vector3) => r.horn.group.worldToLocal(p);
    const [knuckle, tip] = [inHorn(r.human.at("finger4-2.L")), inHorn(r.human.pad("L", "ring"))];
    const joint = inHorn(r.human.at("finger4-3.L"));
    const side = (p: THREE.Vector3) => p.clone().sub(RING.at).dot(RING.out);
    // where the bones go through the plane of the ring
    const [a, b] = side(knuckle) * side(joint) < 0 ? [knuckle, joint] : [joint, tip];
    expect(side(a) * side(b)).toBeLessThan(0);
    const through = a.clone().lerp(b, side(a) / (side(a) - side(b)));
    expect(through.distanceTo(RING.at)).toBeLessThan(RING.radius / 2);
  });

  it("lets go a little in a rest, and is back before the next note", () => {
    for (const piece of pieces)
      for (const bpm of [60, 94]) {
        let most = 0;
        for (let t = 0; t < seconds(piece, bpm); t += 1 / 60) most = Math.max(most, songFrame(piece, t, bpm).loose);
        expect(most).toBeGreaterThan(0.6);
        for (const note of piece.notes) expect(songFrame(piece, (note.at * 60) / bpm - 0.06, bpm).loose).toBeLessThan(0.01);
      }
  });
});

describe("a start", () => {
  /** A session: hovering, Play, a piece, Stop, the other piece by the keyboard, a new tempo, another piece while playing, Stop. */
  it("breathes before the first note however soon it comes, and nothing jumps at Play, Stop or a change of piece", { timeout: 30000 }, () => {
    for (const lead of [0.05, 0.1, 0.3]) {
      const performer = createPerformer();
      let last: THREE.Vector3[] | undefined,
        body: THREE.Vector3[] | undefined,
        fastest = 0,
        sway = 0,
        shoulder = 0,
        low = 0,
        opened = 0,
        atNote = 0,
        piece = 0,
        bpm = 94,
        song = false,
        at = 0,
        heard = lead;
      for (let k = 0; k < 8 * 60; k++) {
        const t = k / 60;
        const play = (which: number) => ((piece = which), (song = true), (at = t), performer.sniff.due(lead), (heard = lead));
        if (k === 30) performer.sniff.press(); // the mouse or the finger goes down
        if (k === 36) play(0);
        if (k === 150) {
          song = false;
          performer.sniff.drop();
        }
        if (k === 240) play(1); // Enter: nothing before the click
        if (k === 300) bpm = 120;
        if (k === 360) play(0);
        if (k === 440) {
          song = false;
          performer.sniff.drop();
        }
        const now = song ? t - at - heard : 0;
        const note = song && now >= 0 ? 60 : 0;
        const f = performer.step(
          { song: song ? pieces[piece] : null, seconds: now, bpm, piece, active: "", note, force: 17, about: !song && k < 36 },
          1 / 60,
        );
        if (k >= 240 && k < 240 + Math.ceil(lead * 60)) opened = Math.max(opened, f.sip);
        if (k === 240 + Math.ceil(lead * 60) + 1) atNote = f.sip;
        r.trumpeter.pose(f);
        const pose = where();
        if (last) fastest = Math.max(fastest, furthest(pose, last));
        last = pose;
        const cloth = trunk();
        if (body) sway = Math.max(sway, furthest(cloth, body));
        body = cloth;
        expect(f.sip).toBeLessThanOrEqual(1);
        const high = r.human.at("upperarm01.R").y;
        if (k === 239) low = high;
        if (k >= 240 && k < 270) shoulder = Math.max(shoulder, high - low);
      }
      console.log(
        `lead ${lead * 1000} ms: mouth opens ${opened.toFixed(2)} for the breath, ${atNote.toFixed(2)} as the note is heard; shoulder up ${mm(shoulder)} mm; at most ${mm(fastest)} mm in 1/60 s, the shirt ${mm(sway)} mm`,
      );
      expect(sway).toBeLessThan(0.0025);
      expect(shoulder).toBeGreaterThan(0.008);
      expect(opened).toBeGreaterThan(0.8);
      expect(atNote).toBeLessThan(0.1);
      expect(fastest).toBeLessThan(0.014);
    }
  });

  it("takes a change of tempo without hurrying a finger, though the old tempo is still heard for a moment", { timeout: 30000 }, () => {
    const tips = () => (["index", "middle", "ring"] as const).map((f) => r.human.pad("R", f));
    let fastest = 0;
    for (const [from, to] of [
      [145, 60],
      [94, 145],
    ] as const)
      for (let beat = 1; beat < 13; beat += 0.37) {
        const performer = createPerformer();
        let last: THREE.Vector3[] | undefined;
        for (let k = -12; k < 20; k++) {
          // 50 ms on the way to the ear at the old tempo
          const now = beat + (Math.min(k, 3) * from + Math.max(0, k - 3) * to) / 3600;
          const bpm = k < 0 ? from : to;
          r.trumpeter.pose(
            performer.step({ song: pieces[0], seconds: (now * 60) / bpm, bpm, piece: 0, active: "", note: 60, force: 17, about: false }, 1 / 60),
          );
          const pose = tips();
          if (last && k >= 0) fastest = Math.max(fastest, furthest(pose, last));
          last = pose;
        }
      }
    console.log(`a change of tempo: at most ${mm(fastest)} mm in 1/60 s`);
    expect(fastest).toBeLessThan(0.014);
  });

  it("is over when nothing is to sound after all", () => {
    const sniff = createSniff();
    sniff.press();
    for (let k = 0; k < 30; k++) sniff.step(1 / 60);
    sniff.drop();
    let got = sniff.step(1 / 60);
    for (let k = 0; k < 200; k++) got = sniff.step(1 / 60);
    expect(got.mouth).toBe(0);
    expect(got.body).toBeLessThan(0.01);
  });
});

it("leaves her face as the kit made it, but for the lips under the rim", () => {
  const plain = person().meshes.skin!,
    hers = r.human.meshes.skin!;
  const bones = hers.skeleton.bones.map((b) => b.name),
    { position, skinIndex } = plain.geometry.attributes;
  const [a, b] = [new THREE.Vector3(), new THREE.Vector3()];
  let checked = 0;
  for (let i = 0; i < position!.count; i++) {
    if (!/^(head|jaw|eye)/.test(bones[skinIndex!.getX(i)]!)) continue;
    a.fromBufferAttribute(position as THREE.BufferAttribute, i);
    if (a.distanceTo(r.human.mouth.center) < 0.03) continue;
    checked++;
    expect(a.distanceTo(b.fromBufferAttribute(hers.geometry.attributes.position as THREE.BufferAttribute, i))).toBeLessThan(1e-6);
  }
  expect(checked).toBeGreaterThan(1000);
});

it("shows the same pose whenever it is asked", () => {
  const pose = (t: number) => {
    r.trumpeter.pose(songFrame(pieces[0]!, t, 94));
    return where().flatMap((p) => p.toArray());
  };
  const first = pose(7.3);
  pose(19);
  pose(0.2);
  expect(pose(7.3)).toEqual(first);
});
