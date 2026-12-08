import { afterEach, describe, expect, test } from "vitest";
import { PadBank } from "../src/PadBank";

const RATE = 48000;
const disposers: Array<() => void | Promise<unknown>> = [];
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose();
});
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const at = (data: Float32Array, seconds: number) => data[Math.round(seconds * RATE)]!;

/** A buffer of `seconds` whose first half is `first` and second half is `second`. */
function halves(context: BaseAudioContext, seconds: number, first: number, second = first): AudioBuffer {
  const buffer = context.createBuffer(1, Math.round(seconds * context.sampleRate), context.sampleRate);
  const data = buffer.getChannelData(0);
  data.fill(first);
  data.fill(second, data.length >> 1);
  return buffer;
}

/** Renders `seconds` of a bank built by `build`; `act` runs at `t = 0` and may trigger and schedule. */
async function render(
  seconds: number,
  build: (context: OfflineAudioContext) => ConstructorParameters<typeof PadBank>,
  act: (bank: PadBank) => void,
  release = 0.1,
) {
  const context = new OfflineAudioContext(1, Math.round(seconds * RATE), RATE);
  const [, pads] = build(context);
  const bank = new PadBank(context, pads, { release });
  bank.output.connect(context.destination);
  act(bank);
  try {
    return (await context.startRendering()).getChannelData(0);
  } finally {
    bank.dispose();
  }
}
const pads = (make: (context: BaseAudioContext) => ConstructorParameters<typeof PadBank>[1]) => (context: OfflineAudioContext) =>
  [context, make(context)] as ConstructorParameters<typeof PadBank>;

const silence = (ctx: BaseAudioContext) => new ConstantSourceNode(ctx, { offset: 0 });

describe("a looping pad", () => {
  test("a pad with loop plays past the end of its buffer, a pad without it ends", async () => {
    const data = await render(
      1,
      pads((c) => [
        { id: "once", sound: halves(c, 0.1, 0.5) },
        { id: "loop", sound: halves(c, 0.1, 0.25), loop: true },
      ]),
      (bank) => {
        bank.trigger("once", { when: 0 });
        bank.trigger("loop", { when: 0 });
      },
    );
    expect(at(data, 0.05)).toBeCloseTo(0.75, 5);
    expect(at(data, 0.5)).toBeCloseTo(0.25, 5); // only the looping pad is left
    expect(at(data, 0.95)).toBeCloseTo(0.25, 5);
  });

  test("loopStart and loopEnd on the pad pick the repeated region", async () => {
    const data = await render(
      1,
      pads((c) => [{ id: "pad", sound: halves(c, 0.2, 0.2, 0.6), loop: true, loopStart: 0.1, loopEnd: 0.2 }]),
      (bank) => void bank.trigger("pad"),
    );
    expect(at(data, 0.05)).toBeCloseTo(0.2, 5);
    expect(at(data, 0.6)).toBeCloseTo(0.6, 5);
  });

  test("the hit's own loop options override the pad's", async () => {
    const data = await render(
      2,
      pads((c) => [
        { id: "plain", sound: halves(c, 0.1, 0.5) },
        { id: "looper", sound: halves(c, 0.1, 0.5), loop: true },
      ]),
      (bank) => {
        bank.trigger("plain", { when: 0, loop: true })!.stop(0.8);
        bank.trigger("looper", { when: 1, loop: false });
      },
    );
    expect(at(data, 0.7)).toBeCloseTo(0.5, 5); // plain, looped by the hit
    expect(at(data, 1.5)).toBe(0); // looper, held to one shot by the hit
  });

  test("a stop fades it over the bank's release and ends it", async () => {
    const data = await render(
      1,
      pads((c) => [{ id: "pad", sound: halves(c, 0.05, 0.5), loop: true }]),
      (bank) => void bank.trigger("pad")!.stop(0.4),
      0.2,
    );
    expect(at(data, 0.39)).toBeCloseTo(0.5, 5);
    expect(at(data, 0.5)).toBeCloseTo(0.25, 2);
    expect(at(data, 0.75)).toBe(0);
  });

  test("a finite duration holds the loop for that long, then releases", async () => {
    const data = await render(
      1,
      pads((c) => [{ id: "pad", sound: halves(c, 0.05, 0.5), loop: true }]),
      (bank) => void bank.trigger("pad", { duration: 0.3 }),
      0.1,
    );
    expect(at(data, 0.25)).toBeCloseTo(0.5, 5);
    expect(at(data, 0.35)).toBeCloseTo(0.25, 2);
    expect(at(data, 0.6)).toBe(0);
  });

  test("a hit in the same choke group cuts a looping pad over the release, and the looper never comes back", async () => {
    const data = await render(
      1.5,
      pads((c) => [
        { id: "loop", sound: halves(c, 0.05, 0.5), loop: true, group: "g" },
        { id: "other", sound: silence, group: "g" },
      ]),
      (bank) => {
        bank.trigger("loop", { when: 0 });
        bank.trigger("other", { when: 0.4 });
      },
      0.2,
    );
    expect(at(data, 0.39)).toBeCloseTo(0.5, 5);
    expect(at(data, 0.5)).toBeCloseTo(0.25, 2); // halfway down the 0.2 s fade that starts at 0.4
    expect(at(data, 0.7)).toBe(0);
    expect(at(data, 1.4)).toBe(0);
  });

  test("a looping pad retriggered in its own group is cut by the new hit", async () => {
    const data = await render(
      1,
      pads((c) => [{ id: "pad", sound: halves(c, 0.05, 0.5), loop: true, group: "g" }]),
      (bank) => {
        bank.trigger("pad", { when: 0 });
        bank.trigger("pad", { when: 0.4 });
      },
      0.1,
    );
    // the old loop fades out while the new one comes in at full level: 0.5 settles after the fade, never 1.0 for long
    expect(at(data, 0.39)).toBeCloseTo(0.5, 5);
    expect(at(data, 0.6)).toBeCloseTo(0.5, 5);
  });

  test("stopAll ends every looping voice", async () => {
    const data = await render(
      1,
      pads((c) => [
        { id: "a", sound: halves(c, 0.05, 0.2), loop: true },
        { id: "b", sound: halves(c, 0.05, 0.3), loop: true },
      ]),
      (bank) => {
        bank.trigger("a");
        bank.trigger("b");
        bank.stopAll(0.3);
      },
      0.05,
    );
    expect(at(data, 0.25)).toBeCloseTo(0.5, 5);
    expect(at(data, 0.5)).toBe(0);
  });

  test("a loop point that is not a finite number of seconds from 0 throws on trigger", async () => {
    const context = new OfflineAudioContext(1, RATE, RATE);
    const bank = new PadBank(context, [{ id: "pad", sound: halves(context, 0.1, 0.5), loop: true, loopStart: -1 }]);
    expect(() => bank.trigger("pad")).toThrow("Sound hit needs finite seconds from 0 for loopStart and loopEnd.");
    bank.dispose();
  });
});

describe("a looping pad's state, on a live context", () => {
  async function live() {
    const context = new AudioContext();
    await context.resume();
    const bank = new PadBank(
      context,
      [
        { id: "loop", sound: halves(context, 0.05, 0.4), loop: true, group: "g" },
        { id: "cut", sound: halves(context, 0.05, 0.1), group: "g" },
        { id: "free", sound: halves(context, 0.05, 0.4), loop: true },
      ],
      { release: 0.02 },
    );
    bank.output.connect(context.destination);
    disposers.push(
      () => bank.dispose(),
      () => context.close(),
    );
    return { context, bank };
  }

  test("cells.playing and activeVoices keep a looping pad long after its buffer's length, and drop it on stop", async () => {
    const { bank } = await live();
    const voice = bank.trigger("loop")!;
    await delay(350); // seven buffer lengths
    expect(bank.cells.playing.value).toEqual(["loop"]);
    expect(bank.cells.activeVoices.value).toBe(1);
    expect(voice.playing.value).toBe(true);
    voice.stop();
    await expect.poll(() => bank.cells.activeVoices.value).toBe(0);
    expect(bank.cells.playing.value).toEqual([]);
    expect(voice.playing.value).toBe(false);
  });

  test("voices count per hit: two loops of one pad and one of another make three, a choke takes its group's away", async () => {
    const { bank } = await live();
    bank.trigger("free");
    bank.trigger("free");
    bank.trigger("loop");
    await delay(100);
    expect(bank.cells.activeVoices.value).toBe(3);
    bank.trigger("cut"); // chokes `loop` (the group) but the two `free` loops layer on
    await expect.poll(() => bank.cells.playing.value.includes("loop")).toBe(false);
    expect(bank.cells.playing.value).toEqual(["cut", "free"].filter((id) => bank.cells.playing.value.includes(id)));
    expect(bank.cells.playing.value).toContain("free");
    bank.stopAll();
    await expect.poll(() => bank.cells.activeVoices.value).toBe(0);
  });

  test("a future looping hit counts from its start time and a stop before it drops it", async () => {
    const { context, bank } = await live();
    const later = bank.trigger("free", { when: context.currentTime + 0.3 })!;
    expect(bank.cells.activeVoices.value).toBe(0);
    await expect.poll(() => bank.cells.activeVoices.value, { timeout: 2000 }).toBe(1);
    later.stop();
    await expect.poll(() => bank.cells.activeVoices.value).toBe(0);
  });
});
