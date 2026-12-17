import { describe, expect, test } from "vitest";
import { AudioProcessor, effect } from "@audiorective/core";
import { LivePitch, type LivePitchReading } from "../src/live";
import { dspPitchAnalyzer } from "../src/pitch";
import { centsBetween, pcm, pluck, sine } from "./pitch-audio";

const RATE = 48_000;

/** Plays `samples` through a tuner on an offline context (output left unconnected: a dead-end tap) and returns the readings seen and the last one. */
async function render(samples: Float32Array, options?: ConstructorParameters<typeof LivePitch>[1], connectOutput = false) {
  const context = new OfflineAudioContext(1, samples.length, RATE);
  const tuner = new LivePitch(context, options);
  await tuner.ready;
  const buffer = context.createBuffer(1, samples.length, RATE);
  buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
  const source = new AudioBufferSourceNode(context, { buffer });
  source.connect(tuner.input);
  if (connectOutput) tuner.output.connect(context.destination);
  source.start();
  const seen: LivePitchReading[] = [];
  const stop = effect(() => void seen.push(tuner.cells.reading.value));
  const rendered = await context.startRendering();
  await new Promise((resolve) => setTimeout(resolve, 300)); // the last messages of the render thread arrive after it ends
  stop();
  const last = tuner.cells.reading.value;
  tuner.dispose();
  return { seen, last, rendered };
}

describe("LivePitch", () => {
  test("is an AudioProcessor with input, output and a reading cell that starts unvoiced", async () => {
    const context = new OfflineAudioContext(1, 128, RATE);
    const tuner = new LivePitch(context);
    expect(tuner).toBeInstanceOf(AudioProcessor);
    expect(tuner.cells.reading.value).toEqual({ voiced: false, hz: null, midi: null, note: null, cents: null, clarity: 0, time: 0 });
    await tuner.ready;
    tuner.dispose();
    tuner.dispose();
  });

  test("a held A2 string, as a dead-end tap: ends on A2 within 1 cent of the offline analyzer and reads the note, midi and cents", async () => {
    const samples = pluck(110, 1.5, RATE, 5);
    const { last, seen } = await render(samples);
    const offline = await dspPitchAnalyzer()(pcm(samples, RATE));
    const expected = offline.frames.find((f) => f.time >= 1.3 && f.hz !== null)!.hz!;
    console.info(
      `LivePitch on 110 Hz: last reading ${last.hz!.toFixed(3)} Hz ${last.note} ${last.cents!.toFixed(2)} c, offline ${expected.toFixed(3)} Hz, ${seen.length} cell updates in 1.5 s`,
    );
    expect(last).toMatchObject({ voiced: true, note: "A2", midi: 45 });
    expect(Math.abs(centsBetween(last.hz!, 110))).toBeLessThan(1);
    expect(Math.abs(centsBetween(last.hz!, expected))).toBeLessThan(1);
    expect(Math.abs(last.cents!)).toBeLessThan(1);
    expect(last.clarity).toBeGreaterThan(0.9);
  }, 30_000);

  test("silence reads unvoiced; a tone and then silence ends unvoiced; the readings in between never show a wrong note", async () => {
    const quiet = await render(new Float32Array(RATE));
    expect(quiet.last.voiced).toBe(false);
    const samples = new Float32Array(RATE * 2);
    samples.set(sine(329.628, 0.8, RATE), RATE / 2);
    const { last, seen } = await render(samples);
    const heard = seen.filter((r) => r.voiced);
    expect(heard.length).toBeGreaterThan(5);
    expect(new Set(heard.map((r) => r.note))).toEqual(new Set(["E4"]));
    expect(last.voiced).toBe(false);
    expect(last.hz).toBeNull();
  }, 30_000);

  test("the audio passes through unchanged when the output is connected", async () => {
    const samples = sine(220, 0.5, RATE);
    const { rendered } = await render(samples, undefined, true);
    expect(rendered.getChannelData(0)[10_000]).toBeCloseTo(samples[10_000], 6);
  }, 30_000);

  test("options set the range, the tuning and the settings are checked", async () => {
    const tuned = await render(sine(440, 1, RATE), { a4: 432, minHz: 70 });
    expect(tuned.last.note).toBe("A4"); // 440 Hz is 31.77 cents above an A4 of 432 Hz
    expect(tuned.last.cents).toBeCloseTo(1200 * Math.log2(440 / 432), 1);
    const context = new OfflineAudioContext(1, 128, RATE);
    expect(() => new LivePitch(context, { minHz: 0 })).toThrow(RangeError);
    expect(() => new LivePitch(context, { maxHz: 20_000 })).toThrow(RangeError);
    expect(() => new LivePitch(context, { hop: 0 })).toThrow(RangeError);
    expect(() => new LivePitch(context, { a4: -1 })).toThrow(RangeError);
    expect(() => new LivePitch(context, { hold: -1 })).toThrow(RangeError);
    expect(() => new LivePitch(context, { hold: NaN })).toThrow(RangeError);
  }, 30_000);

  test("hold keeps the note after the sound stops: with 1 s a tone that ended 0.95 s before the end still reads, with the default it does not", async () => {
    const samples = new Float32Array(RATE * 2);
    samples.set(sine(329.628, 0.8, RATE), RATE / 4); // 0.25 s to 1.05 s
    const short = await render(samples);
    const long = await render(samples, { hold: 1 });
    expect(short.last.voiced).toBe(false);
    expect(long.last).toMatchObject({ voiced: true, note: "E4" }); // the render ends 0.95 s after the tone
  }, 30_000);

  test("built in an offline graph and rendered at once, without awaiting `ready`, it passes the audio through and reads nothing", async () => {
    // A rig builder constructs the graph and starts the render in one go: the worklet is not in the graph yet, which is harmless.
    const samples = sine(220, 0.5, RATE);
    const context = new OfflineAudioContext(1, samples.length, RATE);
    const tuner = new LivePitch(context);
    const buffer = context.createBuffer(1, samples.length, RATE);
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    const source = new AudioBufferSourceNode(context, { buffer });
    source.connect(tuner.input);
    tuner.output.connect(context.destination);
    source.start();
    const rendered = await context.startRendering();
    expect(rendered.getChannelData(0)[10_000]).toBeCloseTo(samples[10_000], 6);
    await expect(tuner.ready).resolves.toBeUndefined(); // the module still loads, after the render
    expect(tuner.cells.reading.value.voiced).toBe(false);
    tuner.dispose();
  }, 30_000);

  describe("time and declared latency", () => {
    /** A voice-like buffer: silence, three notes with a 60 ms gap between, silence. */
    function melody(): Float32Array {
      const out = new Float32Array(Math.round(2.4 * RATE));
      let at = Math.round(0.3 * RATE);
      for (const [hz, seconds] of [
        [196, 0.6],
        [247, 0.5],
        [165, 0.5],
      ] as const) {
        out.set(pluck(hz, seconds, RATE, 3, -3).subarray(0, Math.round(seconds * RATE)), at);
        at += Math.round((seconds + 0.06) * RATE);
      }
      return out;
    }

    test("declares the window, the hop and a worst-case detection latency of one window plus one hop, derived from the options", () => {
      const context = new OfflineAudioContext(1, 128, RATE);
      const tuner = new LivePitch(context, { minHz: 70, hop: 0.01 });
      expect(tuner.window).toBeCloseTo(2.25 / 70, 3);
      expect(tuner.hop).toBeCloseTo(0.01, 4);
      expect(tuner.detectionLatency).toBeCloseTo(tuner.window + tuner.hop, 9);
      const slow = new LivePitch(context, { minHz: 30, hop: 0.02 });
      expect(slow.detectionLatency).toBeGreaterThan(tuner.detectionLatency);
      expect(slow.latency.value).toBe(0); // the tap adds no delay to the audio; the detection latency is a different thing
      tuner.dispose();
      slow.dispose();
    });

    test("readings carry the context time of the window centre: increasing, never past the audio, and aligned to dspPitchAnalyzer on the same buffer within one hop with no fitted lag", async () => {
      const samples = melody();
      const options = { minHz: 70, hold: 0, minLevelDb: -60 } as const;
      const { seen } = await render(samples, options);
      const offline = await dspPitchAnalyzer({ minHz: 70, minLevelDb: -60 })(pcm(samples, RATE));
      const hop = offline.hop;
      const live = seen.filter((reading) => reading.time > 0);
      expect(live.length).toBeGreaterThan(100);
      for (let i = 1; i < live.length; i++) expect(live[i].time).toBeGreaterThan(live[i - 1].time);
      expect(live[live.length - 1].time).toBeLessThanOrEqual(samples.length / RATE);
      // A reading is published only when a field changed, so two are a whole number of hops apart (1 when the clarity moved every hop).
      for (let i = 1; i < live.length; i++)
        expect(Math.abs((live[i].time - live[i - 1].time) / hop - Math.round((live[i].time - live[i - 1].time) / hop))).toBeLessThan(0.01);

      // Alignment 1: the edges of every voiced stretch. A live reading holds until the next one, so a run is [first voiced time, first unvoiced time).
      const runs = (frames: { time: number; voiced: boolean }[]) => {
        const out: { start: number; end: number }[] = [];
        for (const frame of frames) {
          if (frame.voiced && (out.length === 0 || out[out.length - 1].end !== -1)) out.push({ start: frame.time, end: -1 });
          else if (!frame.voiced && out.length > 0 && out[out.length - 1].end === -1) out[out.length - 1].end = frame.time;
        }
        return out;
      };
      const liveRuns = runs(live.map((reading) => ({ time: reading.time, voiced: reading.voiced })));
      const offRuns = runs(offline.frames.map((frame) => ({ time: frame.time, voiced: frame.hz !== null })));
      expect(liveRuns.length).toBe(offRuns.length);
      const edgeErrors = liveRuns.flatMap((run, i) => [run.start - offRuns[i].start, run.end - offRuns[i].end]);
      console.info(`LivePitch vs dspPitchAnalyzer, run edges (ms): ${edgeErrors.map((e) => (e * 1000).toFixed(1)).join(", ")}`);
      for (const error of edgeErrors) expect(Math.abs(error)).toBeLessThanOrEqual(hop + 1e-6);

      // Alignment 2: the pitch at the same time. Compare each live reading with the offline frame at its own `time`, skipping the frames next to an edge.
      let compared = 0;
      let worst = 0;
      for (const reading of live) {
        if (!reading.voiced) continue;
        const frame = offline.frames[Math.round(reading.time / hop)];
        if (frame.hz === null) continue;
        compared++;
        worst = Math.max(worst, Math.abs(centsBetween(reading.hz, frame.hz)));
      }
      console.info(`LivePitch vs dspPitchAnalyzer at the same time: ${compared} readings, worst ${worst.toFixed(2)} cents`);
      expect(compared).toBeGreaterThan(100);
      expect(worst).toBeLessThan(10);
    }, 30_000);

    test("on a live context a reading is never newer than the audio clock allows: its window had ended when it was published", async () => {
      const context = new AudioContext({ sampleRate: RATE });
      const tuner = new LivePitch(context, { minHz: 70, hold: 0 });
      await tuner.ready;
      const oscillator = new OscillatorNode(context, { frequency: 220 });
      oscillator.connect(tuner.input);
      const ages: number[] = [];
      const stop = effect(() => {
        const reading = tuner.cells.reading.value;
        if (reading.voiced) ages.push(context.currentTime - reading.time);
      });
      await context.resume();
      oscillator.start();
      await new Promise((resolve) => setTimeout(resolve, 600));
      stop();
      oscillator.stop();
      expect(ages.length).toBeGreaterThan(3);
      // `currentTime` is read on the page after the window ended, so the age is at least half a window (less one render block of clock granularity).
      // The bound is a difference of two frame counts divided by the rate, and the age is read from a clock in seconds: they can differ by a rounding error of about 1e-17 s.
      for (const age of ages) expect(age).toBeGreaterThanOrEqual(tuner.window / 2 - 128 / RATE - 1e-9);
      console.info(
        `LivePitch live context: ${ages.length} readings, age of a reading when seen ${(Math.min(...ages) * 1000).toFixed(1)} to ${(Math.max(...ages) * 1000).toFixed(1)} ms (window ${(tuner.window * 1000).toFixed(1)} ms)`,
      );
      tuner.dispose();
      await context.close();
    }, 30_000);

    test("the declared detection latency bounds the measured delay from the onset to the first reading, and is tight for a note near minHz", async () => {
      const rows: { hz: number; measured: number; declared: number; window: number; hop: number }[] = [];
      for (const hz of [440, 220, 110, 72]) {
        const onset = 0.5;
        const samples = new Float32Array(Math.round(1.5 * RATE));
        samples.set(sine(hz, 1, RATE), Math.round(onset * RATE));
        const { seen, last } = await render(samples, { minHz: 70, hold: 0 });
        const first = seen.find((reading) => reading.voiced)!;
        const probe = new OfflineAudioContext(1, 128, RATE);
        const tuner = new LivePitch(probe, { minHz: 70, hold: 0 });
        // The first reading's window ends half a window after its centre: the moment all the audio it analysed had arrived.
        rows.push({ hz, measured: first.time + tuner.window / 2 - onset, declared: tuner.detectionLatency, window: tuner.window, hop: tuner.hop });
        tuner.dispose();
        expect(last.voiced).toBe(true);
      }
      console.info(
        `LivePitch onset to first reading, measured / declared (ms): ${rows.map((r) => `${r.hz} Hz ${(r.measured * 1000).toFixed(1)} / ${(r.declared * 1000).toFixed(1)}`).join("; ")}`,
      );
      for (const row of rows) {
        expect(row.measured).toBeGreaterThan(0);
        expect(row.measured).toBeLessThanOrEqual(row.declared + 1e-6);
      }
      const low = rows[rows.length - 1];
      expect(low.declared - low.measured).toBeLessThanOrEqual(low.hop * 2 + 1e-6); // near minHz the bound is tight: within two hops
    }, 60_000);
  });
});
