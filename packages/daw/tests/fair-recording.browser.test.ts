import { expect, test, vi } from "vitest";
import { LEAD_MS, fairly, type PageWatch } from "./helpers/fair-recording";
import { sleep } from "./helpers/live-capture";

const stop = (ms: number) => {
  for (const end = performance.now() + ms; performance.now() < end; );
};
/** On a loaded machine these tests are stopped too, so a run that must be fair gets more to spare than any such stop. */
const AMPLE = 2000;
const edits = [
  { name: "first", from: 1000, to: 2000 },
  { name: "second", from: 3000, to: 4000 },
];

/** Records `edits` with `run`, and notes which edits are judged in which recording. */
function setUp(run: (watch: PageWatch, attempt: number) => Promise<void> | void, lost: (attempt: number) => number[] = () => []) {
  let attempt = 0;
  const judged: Array<[number, string[]]> = [];
  const steps = {
    record: vi.fn(async (watch: PageWatch) => {
      attempt++;
      await run(watch, attempt);
      await sleep(100); // page time: no audio plays here; this outlasts the watched span
      return { sound: attempt, dropouts: lost(attempt).map((startFrame) => ({ startFrame, endFrame: startFrame + 128 })), judged: edits };
    }),
    judge: vi.fn((sound: number, names: ReadonlySet<string>) => void judged.push([sound, [...names]])),
    release: vi.fn(async () => {}),
  };
  return { steps, judged };
}

test.each<[string, (watch: PageWatch) => Promise<void>]>([
  ["during", (watch) => watch.during("first", LEAD_MS, () => stop(LEAD_MS + 20))],
  [
    "just after",
    async (watch) => {
      await watch.during("first", LEAD_MS, () => {});
      await sleep(10);
      stop(LEAD_MS + 20);
    },
  ],
  [
    "besides a planned one in",
    (watch) =>
      watch.during("first", LEAD_MS, () => {
        watch.hold(70);
        stop(LEAD_MS + 20);
      }),
  ],
])("a stop %s one edit: only that edit waits for a new recording", async (_, run) => {
  const { steps, judged } = setUp((watch, attempt) => (attempt === 1 ? run(watch) : undefined));
  await fairly("stop", steps);
  expect(judged).toEqual([
    [1, ["second"]],
    [2, ["first"]],
  ]);
  expect(steps.release).toHaveBeenCalledTimes(1);
});

test("audio lost in the judged span of an edit gives it a new recording, and elsewhere it does not", async () => {
  const { steps, judged } = setUp(
    () => {},
    (attempt) => (attempt === 1 ? [2500, 3500] : [0, 5000]),
  );
  await fairly("lost", steps);
  expect(judged).toEqual([
    [1, ["first"]],
    [2, ["second"]],
  ]);
});

test("a planned stop, and a stop away from any edit, are fair", async () => {
  const { steps } = setUp(async (watch) => {
    await watch.during("first", AMPLE, () => watch.hold(AMPLE + 100));
    await sleep(200); // page time: the stop has to fall after the watched span
    stop(AMPLE + 100);
  });
  await fairly("fair", steps);
  expect(steps.record).toHaveBeenCalledTimes(1);
}, 15_000);

test("a page that always stops fails with the numbers", async () => {
  const { steps, judged } = setUp((watch) => watch.during("first", LEAD_MS, () => stop(LEAD_MS + 20)));
  await expect(fairly("slow", steps)).rejects.toThrow(/too slow[^]*recording 3 of 3, "first": the page stopped for \d+ ms/);
  expect(steps.record).toHaveBeenCalledTimes(3);
  expect(judged).toEqual([[1, ["second"]]]);
});

test("a wrong sound in a fair run fails at once, also beside an edit that had none", async () => {
  const { steps } = setUp((watch) => watch.during("first", LEAD_MS, () => stop(LEAD_MS + 20)));
  steps.judge.mockImplementation((_, names) => expect([...names]).not.toContain("second"));
  await expect(fairly("wrong", steps)).rejects.toThrow("second");
  expect(steps.record).toHaveBeenCalledTimes(1);
});

test("an error while recording is not recorded again", async () => {
  const { steps } = setUp(() => {
    throw new Error("broken");
  });
  await expect(fairly("error", steps)).rejects.toThrow("broken");
  expect(steps.record).toHaveBeenCalledTimes(1);
});
