import { describe, expect, it } from "vitest";
import { type Change, KeySchedule, OUTPUTS, type Rewrite } from "../src/KeySchedule";

/** Keeps what the rewrites leave written, as the outputs of a `MidiToCv` do. */
class Paper {
  readonly lanes = new Map<string, Change[]>();
  take(rewrites: readonly Rewrite[]): void {
    for (const { voice, output, from, changes } of rewrites) {
      const kept = (this.lanes.get(`${output}${voice}`) ?? []).filter((c) => c.time < from);
      this.lanes.set(`${output}${voice}`, [...kept, ...changes]);
    }
  }
  /** Per output, what it is at `time`. */
  at(time: number): Record<string, number> {
    return Object.fromEntries([...this.lanes].map(([name, changes]) => [name, changes.filter((c) => c.time <= time).at(-1)?.value ?? 0]));
  }
}
const random = (seed: number) => {
  let s = seed * 7919 + 13;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
};

describe("KeySchedule", () => {
  it("writes only what a change touches", () => {
    const s = new KeySchedule(4);
    for (let i = 0; i < 4; i++) {
      s.on(i, 60 + i, 1, 0);
      s.off(i + 0.5, 60 + i, 0);
    }
    const { rewrites } = s.on(10, 72, 1, 0);
    expect(rewrites.map((r) => [r.voice, r.output, r.from]).sort()).toEqual(
      [
        [0, "pitch", 10],
        [0, "gate", 10],
        [0, "trig", 10],
        [0, "strike", 10],
      ].sort(),
    );
    expect(s.off(20, 40, 0)).toEqual([]); // nothing of that key sounds
  });
  it("comes to the same whether it is played on or begun anew after every ask", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = random(seed);
      const voices = 1 + (seed % 4);
      const [on, anew] = [new KeySchedule(voices), new KeySchedule(voices)];
      const [a, b] = [new Paper(), new Paper()];
      const strikes: [ReturnType<KeySchedule["on"]>["strike"], ReturnType<KeySchedule["on"]>["strike"]][] = [];
      for (let i = 0; i < 60; i++) {
        const [x, time, key] = [r(), Math.round(r() * 400) / 100, 60 + Math.floor(r() * 5)];
        const both = (ask: (s: KeySchedule) => Rewrite[]) => {
          a.take(ask(on));
          // no kept state to go on from: everything is played from the beginning
          for (const old of (anew as unknown as { asks: { after?: Float64Array }[] }).asks) old.after = undefined;
          b.take(ask(anew));
        };
        if (x < 0.5) {
          const pair = [] as unknown as (typeof strikes)[number];
          both((s) => {
            const { strike, rewrites } = s.on(time, key, 0.5, 0.1);
            pair.push(strike);
            return rewrites;
          });
          strikes.push(pair);
        } else if (x < 0.8) both((s) => s.off(time, key, 0));
        else if (x < 0.9) both((s) => s.pedal(time, x < 0.85));
        else if (strikes.length) {
          const [p, q] = strikes.splice(Math.floor(r() * strikes.length), 1)[0]!;
          a.take(on.retract(p));
          for (const old of (anew as unknown as { asks: { after?: Float64Array }[] }).asks) old.after = undefined;
          b.take(anew.retract(q));
        }
        expect(on.notes).toEqual(anew.notes);
      }
      for (let t = 0; t < 5; t += 0.0371) expect(a.at(t), `seed ${seed} at ${t}`).toEqual(b.at(t));
    }
  });
  it("forgets what is over and still answers a release of a key held since", () => {
    const s = new KeySchedule(8);
    const paper = new Paper();
    paper.take(s.on(0, 40, 1, 0).rewrites);
    for (let i = 1; i < 5000; i++) {
      s.forget(i * 0.1);
      paper.take(s.on(i * 0.1, 60 + (i % 12), 1, 0).rewrites);
      paper.take(s.off(i * 0.1 + 0.05, 60 + (i % 12), 0));
    }
    expect(s.size).toBeLessThan(80);
    expect(s.notes[0]).toBe(40);
    paper.take(s.off(500, 40, 0));
    expect([paper.at(499.99).gate0, paper.at(500).gate0]).toEqual([1, 0]);
  });
  it("names its outputs in the order of its lanes", () => {
    const s = new KeySchedule(2);
    s.on(0, 60, 1, 0);
    const { rewrites } = s.on(1, 72, 0.5, 0);
    for (const { voice, output, changes } of rewrites) for (const c of changes) expect(c.lane).toBe(voice * OUTPUTS.length + OUTPUTS.indexOf(output));
  });
});
