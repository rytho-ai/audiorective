import { expect, test } from "vitest";
import { StretchEngine } from "../src/stretch";

// The launcher plays a stretch clip by repitch when no stretch engine is there; the one sentence that says so is the only trace of it, so it must come once per launcher, with its code.
test("without a stretch engine the launcher warns once, with a code, however many clips ask", async () => {
  const warnings: Array<[string, string]> = [];
  const engine = new StretchEngine({ currentTime: 0, sampleRate: 48_000 } as BaseAudioContext, false, (message, code) =>
    warnings.push([message, code]),
  );
  const buffer = {} as AudioBuffer;
  const [a, b] = [{}, {}];
  expect(engine.settled(a, buffer), "the first ask waits for the engine to resolve").toBe(false);
  await engine.prepare(a, buffer);
  await engine.prepare(b, buffer);
  expect(engine.missing).toBe(true);
  expect(engine.settled(a, buffer)).toBe(true);
  expect(engine.usable(a, buffer)).toBe(false);
  engine.warnMissing();
  expect(warnings.map(([, code]) => code)).toEqual(["warp.stretch-unavailable"]);
  expect(warnings[0]![0]).toContain("signalsmith-stretch");
});
