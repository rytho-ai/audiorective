import { afterEach, expect, test } from "vitest";
import { PadBank, type PadSpec } from "../src/PadBank";

const RATE = 48_000;
const disposers: Array<() => void | Promise<unknown>> = [];
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose();
});
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const at = (seconds: number) => Math.round(seconds * RATE);

/** An offline bank whose pads each play a buffer of constant 1 for 2 s (loop pads: 0.1 s); `velocity` sets the level a hit adds. */
function offline(
  pads: ReadonlyArray<Omit<PadSpec, "sound"> & { seconds?: number }>,
  options: ConstructorParameters<typeof PadBank>[2] = {},
  seconds = 1,
) {
  const context = new OfflineAudioContext(1, RATE * seconds, RATE);
  const sound = (length: number) => {
    const buffer = context.createBuffer(1, Math.round(RATE * length), RATE);
    buffer.getChannelData(0).fill(1);
    return buffer;
  };
  const bank = new PadBank(
    context,
    pads.map(({ seconds: length = 2, ...pad }) => ({ ...pad, sound: sound(length) })),
    options,
  );
  bank.output.connect(context.destination);
  disposers.push(() => bank.dispose());
  return { context, bank };
}

test("configure moves a pad into a group for later hits only, and a hit keeps its trigger-time group", async () => {
  const { context, bank } = offline([{ id: "a", group: "g" }, { id: "b" }]);
  bank.trigger("a", { when: 0, velocity: 0.1 });
  bank.trigger("b", { when: 0.1, velocity: 0.2 }); // no group when triggered
  bank.configure("b", { group: "g" });
  expect(bank.cells.pads.value.find((pad) => pad.id === "b")?.group).toBe("g");
  bank.trigger("b", { when: 0.3, velocity: 0.2 }); // in group g: cuts a, not the first b
  const data = (await context.startRendering()).getChannelData(0);
  expect(data[at(0.05)]).toBeCloseTo(0.1, 5);
  expect(data[at(0.25)]).toBeCloseTo(0.3, 5); // a + first b, nothing choked yet
  expect(data[at(0.5)]).toBeCloseTo(0.4, 5); // a cut after the fade, both b hits sound
  expect(data[at(0.9)]).toBeCloseTo(0.4, 5);
});

test("a hit triggered in a group is still choked after its pad leaves the group", async () => {
  const { context, bank } = offline([
    { id: "c", group: "g" },
    { id: "d", group: "g" },
  ]);
  bank.trigger("c", { when: 0, velocity: 0.1 });
  bank.configure("c", { group: null });
  expect(bank.cells.pads.value.find((pad) => pad.id === "c")?.group).toBeUndefined();
  bank.trigger("d", { when: 0.3, velocity: 0.2 }); // cuts the first c hit: it keeps group g
  bank.trigger("c", { when: 0.5, velocity: 0.1 }); // no group now: layers over d
  bank.trigger("d", { when: 0.8, velocity: 0.4 }); // cuts the first d, leaves the second c
  const data = (await context.startRendering()).getChannelData(0);
  expect(data[at(0.2)]).toBeCloseTo(0.1, 5);
  expect(data[at(0.4)]).toBeCloseTo(0.2, 5);
  expect(data[at(0.7)]).toBeCloseTo(0.3, 5);
  expect(data[at(0.95)]).toBeCloseTo(0.5, 5);
});

test("configure changes the loop settings for later hits and validates its input", async () => {
  const { context, bank } = offline([{ id: "p", seconds: 0.1 }], {}, 0.6);
  expect(() => bank.configure("nope", { group: "g" })).toThrow(new RangeError("Unknown pad."));
  expect(() => bank.configure("p", { group: "" })).toThrow(TypeError);
  bank.trigger("p", { when: 0 }); // one-shot: ends at 0.1
  bank.configure("p", { loop: true });
  bank.trigger("p", { when: 0.2, duration: 0.2 }); // loops for 0.2 s, then fades
  const data = (await context.startRendering()).getChannelData(0);
  expect(data[at(0.05)]).toBeCloseTo(1, 5);
  expect(data[at(0.15)]).toBeCloseTo(0, 5);
  expect(data[at(0.35)]).toBeCloseTo(1, 5); // past the 0.1 s buffer: it looped
  expect(data[at(0.5)]).toBeCloseTo(0, 5);
  bank.configure("p", { loop: undefined });
  expect(bank.cells.pads.value[0]).not.toHaveProperty("loop");
  expect(() => bank.configure("p", { loopStart: -1 })).not.toThrow(); // validated by the hit, like a PadSpec
});

test("voices rejects anything but a positive integer", () => {
  const context = new OfflineAudioContext(1, 128, RATE);
  for (const voices of [0, 1.5, -2, NaN]) expect(() => new PadBank(context, [], { voices })).toThrow("Pad Bank voices must be a positive integer.");
});

test("a hit over the cap takes the oldest voice at its own start time, over the release fade", async () => {
  const { context, bank } = offline([{ id: "k" }], { voices: 2, release: 0.1 });
  bank.trigger("k", { when: 0, velocity: 0.1 });
  bank.trigger("k", { when: 0.1, velocity: 0.2 });
  bank.trigger("k", { when: 0.2, velocity: 0.4 }); // third: takes the first at 0.2
  const data = (await context.startRendering()).getChannelData(0);
  expect(data[at(0.15)]).toBeCloseTo(0.3, 5);
  expect(data[at(0.199)]).toBeCloseTo(0.3, 5); // nothing is taken before the incoming hit starts
  expect(data[at(0.25)]).toBeCloseTo(0.1 * 0.5 + 0.2 + 0.4, 3); // halfway down the 0.1 s fade
  expect(data[at(0.3)]).toBeCloseTo(0.6, 5);
  expect(data[at(0.9)]).toBeCloseTo(0.6, 5);
  bank.stopAll();
  expect(bank.cells.stolen.value).toBe(1);
});

test("the oldest is the one that starts first, not the first triggered", async () => {
  const { context, bank } = offline([{ id: "k" }], { voices: 2 });
  bank.trigger("k", { when: 0.3, velocity: 0.1 });
  bank.trigger("k", { when: 0.1, velocity: 0.2 });
  bank.trigger("k", { when: 0.2, velocity: 0.4 });
  const data = (await context.startRendering()).getChannelData(0);
  expect(data[at(0.25)]).toBeCloseTo(0.6, 5); // 0.2 and 0.4
  expect(data[at(0.4)]).toBeCloseTo(0.5, 5); // the 0.2 hit was taken at 0.3 by the 0.1 hit
});

test("stopping the incoming hit before it starts gives the voice back", async () => {
  async function render(cancel: boolean) {
    const { context, bank } = offline([{ id: "k" }], { voices: 2 });
    bank.trigger("k", { when: 0, velocity: 0.1 });
    bank.trigger("k", { when: 0.1, velocity: 0.2 });
    const incoming = bank.trigger("k", { when: 0.3, velocity: 0.4 })!;
    if (cancel) incoming.stop();
    const data = (await context.startRendering()).getChannelData(0);
    bank.stopAll();
    return { data, stolen: bank.cells.stolen.value };
  }
  const kept = await render(true);
  expect(kept.data[at(0.5)]).toBeCloseTo(0.3, 5);
  expect(kept.stolen).toBe(0);
  const stolen = await render(false);
  expect(stolen.data[at(0.5)]).toBeCloseTo(0.6, 5);
  expect(stolen.stolen).toBe(1);
});

test("a choked hit is not taken again, and a hit taken before its choke is taken once", async () => {
  const pads = [{ id: "g1", group: "g" }, { id: "g2", group: "g" }, { id: "free" }];
  // Choked first: x is cut at 0.1 by z, so at 0.2 only z sounds and v fits under the cap of 2.
  const choked = offline(pads, { voices: 2 });
  choked.bank.trigger("g1", { when: 0, velocity: 0.1 });
  choked.bank.trigger("g2", { when: 0.1, velocity: 0.2 });
  choked.bank.trigger("free", { when: 0.2, velocity: 0.4 });
  const a = (await choked.context.startRendering()).getChannelData(0);
  expect(a[at(0.3)]).toBeCloseTo(0.6, 5);
  choked.bank.stopAll();
  expect(choked.bank.cells.stolen.value).toBe(0);
  // Taken first: w takes g1's hit at 0.15, so the choke at 0.2 finds it already fading; g2's hit then takes `free`'s.
  const both = offline(pads, { voices: 2 });
  both.bank.trigger("g1", { when: 0, velocity: 0.1 });
  both.bank.trigger("free", { when: 0.1, velocity: 0.2 });
  both.bank.trigger("free", { when: 0.15, velocity: 0.4 });
  both.bank.trigger("g2", { when: 0.2, velocity: 0.8 });
  const b = (await both.context.startRendering()).getChannelData(0);
  expect(b[at(0.12)]).toBeCloseTo(0.3, 5);
  expect(b[at(0.18)]).toBeCloseTo(0.6, 5); // g1 gone at 0.15 + 5 ms, not at 0.2
  expect(b[at(0.3)]).toBeCloseTo(1.2, 5); // 0.4 + 0.8
  both.bank.stopAll();
  expect(both.bank.cells.stolen.value).toBe(2);
});

test("lowering params.voices while hits sound fades the oldest at once", async () => {
  const { context, bank } = offline([{ id: "k" }], { voices: 3, release: 0.1 });
  bank.trigger("k", { when: 0, velocity: 0.1 });
  bank.trigger("k", { when: 0.1, velocity: 0.2 });
  bank.trigger("k", { when: 0.2, velocity: 0.4 });
  let changedAt = 0;
  const lowered = context.suspend(0.5).then(() => {
    changedAt = context.currentTime; // the suspend lands on a render quantum, just after 0.5
    bank.params.voices.value = 1;
    return context.resume();
  });
  const data = (await context.startRendering()).getChannelData(0);
  await lowered;
  expect(data[at(0.45)]).toBeCloseTo(0.7, 5);
  expect(data[at(0.55)]).toBeCloseTo(0.3 * (1 - (0.55 - changedAt) / 0.1) + 0.4, 3); // the two oldest fade from the moment of the change
  expect(data[at(0.7)]).toBeCloseTo(0.4, 5);
  bank.stopAll();
  expect(bank.cells.stolen.value).toBe(2);
});

async function live(voices?: number) {
  const context = new AudioContext();
  await context.resume();
  const buffer = context.createBuffer(1, context.sampleRate * 3, context.sampleRate);
  buffer.getChannelData(0).fill(0.01);
  const bank = new PadBank(context, [{ id: "k", sound: buffer }], { voices });
  bank.connect(context.destination);
  disposers.push(
    () => bank.dispose(),
    () => context.close(),
  );
  const seen: number[] = [];
  bank.cells.activeVoices.subscribe((count) => seen.push(count));
  return { context, bank, seen };
}

test("cells.activeVoices never exceeds the cap, for hits now and scheduled ahead, and cells.stolen counts the takes", async () => {
  const { context, bank, seen } = await live(4);
  const start = context.currentTime;
  for (let index = 0; index < 20; index++) bank.trigger("k", index < 10 ? {} : { when: start + 0.02 * (index - 9) });
  await delay(500);
  expect(Math.max(...seen)).toBeLessThanOrEqual(4);
  expect(bank.cells.activeVoices.value).toBe(4);
  expect(bank.cells.stolen.value).toBe(16);
  expect(bank.cells.playing.value).toEqual(["k"]);
  bank.params.voices.value = 2; // takes effect on the sounding voices
  await delay(100);
  expect(bank.cells.activeVoices.value).toBe(2);
  expect(bank.cells.stolen.value).toBe(18);
  expect(Math.max(...seen)).toBeLessThanOrEqual(4);
});

test("without a cap nothing is taken", async () => {
  const { bank } = await live();
  for (let index = 0; index < 20; index++) bank.trigger("k");
  expect(bank.cells.activeVoices.value).toBe(20);
  expect(bank.cells.stolen.value).toBe(0);
});
