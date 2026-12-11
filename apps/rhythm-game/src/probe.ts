// Dev-only (?probe): exposes the engine and the shell, plus measurement helpers, for the browser checks.
// Not part of the game. Everything here only reads, or renders offline on its own context.
import { Clock, renderTimeline } from "@audiorective/clock";
import { MidiClip } from "@audiorective/midi";
import type { GameEngine } from "./engine/engine";
import { Kit, createSamplers, type Samplers } from "./engine/kit";
import { SPB, buildSong, CH, DRUM } from "./engine/song";
import type { Shell } from "./shell";
import { AudioRecorder } from "@audiorective/recorder";

type Name = keyof Samplers;

/** Offline render of the song through the same Kit, with only the named samplers connected. */
async function renderStem(names: Name[], seconds = 52, fastRelease = true) {
  const buf = await renderTimeline({ seconds, channels: 1, sampleRate: 48000 }, (ctx, tickSource) => {
    const samplers = createSamplers(ctx as unknown as AudioContext);
    for (const n of names) {
      if (fastRelease) samplers[n].params.release.value = 0.001; // tails would hide the next onset; the onset itself is unaffected
      samplers[n].connect(ctx.destination);
    }
    const kit = new Kit(ctx, samplers);
    const clip = new MidiClip(buildSong(), { instrument: kit });
    const clock = new Clock({ context: ctx, tickSource, bpm: 120, lookAhead: 0.3 });
    clock.attach(clip);
    clock.start();
  });
  return { sr: buf.sampleRate, data: buf.getChannelData(0) };
}

/** The start of the sound near t: the first sample in [t-1 ms, t+20 ms] that rises 1e-3 above what was already
 *  sounding (the largest magnitude in [t-1.5 ms, t-1 ms], i.e. the tail of the previous note). Returns its time. */
function onsetAt(data: Float32Array, sr: number, t: number): number | null {
  const lo = Math.floor((t - 0.001) * sr);
  const hi = Math.min(data.length, Math.floor((t + 0.02) * sr));
  let base = 0;
  for (let i = Math.max(0, lo - Math.ceil(0.0005 * sr)); i < lo; i++) base = Math.max(base, Math.abs(data[i]));
  let peak = 0;
  for (let i = lo; i < hi; i++) peak = Math.max(peak, Math.abs(data[i]));
  if (peak < 0.02) return null;
  for (let i = Math.max(0, lo); i < hi; i++) if (Math.abs(data[i]) >= base + 1e-3) return i / sr;
  return null;
}

export async function installProbe(engine: GameEngine, shell: Shell) {
  const notes = engine.clip.notes.value;
  const byId = new Map(notes.map((n) => [String(n.id), n]));

  async function chartVsMusic() {
    const stems: Record<string, { names: Name[]; test: (ch: number, p: number) => boolean }> = {
      kick: { names: ["kick"], test: (ch, p) => ch === CH.drums && (p === DRUM.kick || p === DRUM.bigKick) },
      snare: { names: ["snare"], test: (ch, p) => ch === CH.drums && (p === DRUM.snare || p === DRUM.bigSnare) },
      bass: { names: ["bass"], test: (ch) => ch === CH.bass },
      lead: { names: ["lead"], test: (ch) => ch === CH.lead },
    };
    const rendered: Record<string, { sr: number; data: Float32Array }> = {};
    for (const [k, v] of Object.entries(stems)) rendered[k] = await renderStem(v.names);
    const chartNotes = [
      ...engine.charts.drum.map((n) => ({ ...n, layout: "drum" })),
      ...engine.charts.highway.map((n) => ({ ...n, layout: "highway" })),
    ];
    const out: Record<string, number[]> = {};
    let missingNote = 0;
    let undetected = 0;
    let timeMismatch = 0;
    for (const c of chartNotes) {
      const n = byId.get(String(c.id));
      if (!n) {
        missingNote++;
        continue;
      }
      if (Math.abs(n.start * SPB - c.time) > 1e-9) timeMismatch++;
      const stem = Object.entries(stems).find(([, v]) => v.test(n.channel, n.pitch));
      if (!stem) {
        missingNote++;
        continue;
      }
      const r = rendered[stem[0]];
      const on = onsetAt(r.data, r.sr, c.time);
      if (on === null) undetected++;
      else (out[`${c.layout}/${stem[0]}`] ??= []).push((on - c.time) * 1000);
    }
    const summary: Record<string, unknown> = {};
    let worst = 0;
    for (const [k, xs] of Object.entries(out)) {
      const abs = xs.map(Math.abs);
      worst = Math.max(worst, ...abs);
      summary[k] = {
        n: xs.length,
        minMs: +Math.min(...xs).toFixed(3),
        maxMs: +Math.max(...xs).toFixed(3),
        meanMs: +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(3),
      };
    }
    return { chartNotes: chartNotes.length, missingNote, undetected, timeMismatch, worstAbsMs: +worst.toFixed(3), summary };
  }

  // ---- frame log: every shell.draw call, with the heard context time at that moment ----------------------
  type Frame = { perf: number; hc: number; now: number };
  const frames: Frame[] = [];
  let capture = false;
  const origDraw = shell.draw.bind(shell);
  shell.draw = (now: number) => {
    if (capture) frames.push({ perf: performance.now(), hc: engine.heardContextTime(), now });
    origDraw(now);
  };
  const interp = (hc: number): number | null => {
    // binary search the frame pair around hc (hc is increasing); draw `now` is linear between frames only
    // while playing, so skip pairs where `now` did not move with hc (paused)
    let lo = 0;
    let hi = frames.length - 1;
    if (!frames.length || hc < frames[0].hc || hc > frames[hi].hc) return null;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].hc <= hc) lo = mid;
      else hi = mid;
    }
    const a = frames[lo];
    const b = frames[hi];
    const dn = b.now - a.now;
    const dh = b.hc - a.hc;
    if (dh <= 0 || Math.abs(dn - dh) > 0.004) return null; // paused/frozen pair, or a clamp: not a playing interval
    return a.now + ((hc - a.hc) / dh) * dn;
  };

  /** drawn position of every chart note at the instant its sound is heard, in both layouts */
  function drawCheck(fromSeq = 0) {
    const entries = engine.kit.log.filter((e) => e.seq >= fromSeq && !e.cancelled);
    const key = (ch: number, p: number) => `${ch}:${p}`;
    const notesBy = new Map<string, typeof notes>();
    for (const n of notes) notesBy.set(key(n.channel, n.pitch), [...(notesBy.get(key(n.channel, n.pitch)) ?? []), n]);
    for (const [k, l] of notesBy)
      notesBy.set(
        k,
        [...l].sort((a, b) => a.start - b.start),
      );
    const ranks = new Map<string, number>();
    const chartIds = { drum: new Set(engine.charts.drum.map((n) => String(n.id))), highway: new Set(engine.charts.highway.map((n) => String(n.id))) };
    const err: Record<"drum" | "highway", number[]> = { drum: [], highway: [] };
    const dtMs: number[] = [];
    let skipped = 0;
    let overrun = 0;
    const dbg: unknown[] = [];
    for (const e of entries.sort((a, b) => a.when - b.when)) {
      const k = key(e.channel, e.pitch);
      const r = ranks.get(k) ?? 0;
      ranks.set(k, r + 1);
      const n = notesBy.get(k)?.[r];
      if (!n) {
        overrun++;
        continue;
      }
      const D = interp(e.when);
      if (D === null) {
        skipped++;
        continue;
      }
      dtMs.push((D - n.start * SPB) * 1000);
      if (Math.abs(D - n.start * SPB) > 0.01 && dbg.length < 14)
        dbg.push({ seq: e.seq, k, when: +e.when.toFixed(3), noteStartS: n.start * SPB, D: +D.toFixed(3) });
      for (const layout of ["drum", "highway"] as const) {
        if (!chartIds[layout].has(String(n.id))) continue;
        const pos = shell.debugNoteScreenPos(n.id, D, layout);
        if (pos) err[layout].push(pos.errPx);
      }
    }
    const st = (xs: number[]) =>
      xs.length ? { n: xs.length, maxPx: +Math.max(...xs).toFixed(3), meanPx: +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(3) } : { n: 0 };
    const dt = dtMs.map(Math.abs);
    return {
      entries: entries.length,
      dbg,
      skipped,
      overrun,
      drum: st(err.drum),
      highway: st(err.highway),
      drawnMinusNoteMs: dtMs.length
        ? { n: dtMs.length, maxAbs: +Math.max(...dt).toFixed(3), mean: +(dtMs.reduce((a, b) => a + b, 0) / dtMs.length).toFixed(3) }
        : null,
    };
  }

  /** note counts per (channel,pitch): scheduled-and-not-cancelled vs in the song (loss / duplicate check) */
  function noteAccounting(fromSeq = 0) {
    const counts = new Map<string, number>();
    for (const e of engine.kit.log)
      if (e.seq >= fromSeq && !e.cancelled) counts.set(`${e.channel}:${e.pitch}`, (counts.get(`${e.channel}:${e.pitch}`) ?? 0) + 1);
    const want = new Map<string, number>();
    for (const n of notes) want.set(`${n.channel}:${n.pitch}`, (want.get(`${n.channel}:${n.pitch}`) ?? 0) + 1);
    let off = 0;
    for (const [k, v] of want) off += Math.abs((counts.get(k) ?? 0) - v);
    return { scheduled: [...counts.values()].reduce((a, b) => a + b, 0), inSong: notes.length, absDifference: off };
  }

  /** entries whose rank-matched note start disagrees with the timeline's beat for their `when` (loss or duplicate) */
  function diag(fromSeq = 0) {
    const out: unknown[] = [];
    const ranks = new Map<string, number>();
    const by = new Map<string, (typeof notes)[number][]>();
    for (const n of notes) by.set(`${n.channel}:${n.pitch}`, [...(by.get(`${n.channel}:${n.pitch}`) ?? []), n]);
    for (const [k, l] of by)
      by.set(
        k,
        [...l].sort((a, b) => a.start - b.start),
      );
    for (const e of [...engine.kit.log].filter((e) => e.seq >= fromSeq && !e.cancelled).sort((a, b) => a.when - b.when)) {
      const k = `${e.channel}:${e.pitch}`;
      const r = ranks.get(k) ?? 0;
      ranks.set(k, r + 1);
      const n = by.get(k)?.[r];
      const beatOfWhen = engine.songTimeAtContextTime(e.when) / SPB;
      if (!n || Math.abs(beatOfWhen - n.start) > 0.01)
        out.push({ seq: e.seq, k, when: +e.when.toFixed(3), rankNoteStart: n?.start, beatOfWhen: +beatOfWhen.toFixed(3) });
    }
    return out.slice(0, 12);
  }

  // ---- a live run: capture the output while the game plays, optionally stall the main thread ------------------
  const live: { state: string; result?: unknown; t0?: number; stall?: unknown; log: string[] } = { state: "idle", log: [] };
  async function armLive(opts: { stallAtBeat?: number; stallMs?: number } = {}) {
    const names = Object.keys(engine.samplers) as Name[];
    const rec = new AudioRecorder(engine.ctx, { channels: 1 });
    await rec.ready;
    for (const n of names) engine.samplers[n].connect(rec.input);
    const take = rec.record();
    frames.length = 0;
    capture = true;
    live.state = "armed";
    const fromSeq = engine.kit.log.length;
    engine.margin.reset();
    const missesAt = engine.clock.misses.value;
    let stallDone = false;
    const stallInfo: Record<string, unknown> = {};
    const off = engine.on("ended", async () => {
      off();
      capture = false;
      live.state = "analysing";
      const t = await rec.stop().catch(() => take);
      const done = await take.catch(() => t);
      live.result = await analyse(done, fromSeq, missesAt);
      live.state = "done";
    });
    const loop = () => {
      if (live.state === "armed" && engine.phase === "playing" && live.t0 === undefined) live.t0 = engine.clock.timeline.beatToTime(0);
      if (opts.stallAtBeat !== undefined && !stallDone && engine.phase === "playing" && engine.heardBeat() >= opts.stallAtBeat) {
        stallDone = true;
        engine.stallMargin.reset();
        const before = frames.length;
        const hc0 = engine.heardContextTime();
        const p0 = performance.now();
        while (performance.now() - p0 < (opts.stallMs ?? 200));
        stallInfo.startedAtHeardCtx = hc0;
        stallInfo.durationMs = performance.now() - p0;
        stallInfo.framesBefore = before;
        stallInfo.misses = engine.clock.misses.value - missesAt;
        // next frame check is made after a few frames have been logged
        setTimeout(() => {
          const post = frames.slice(before, before + 3);
          stallInfo.afterFrames = post.map((f, i) => ({
            i,
            gapMs: i === 0 && before > 0 ? +(f.perf - frames[before - 1].perf).toFixed(1) : null,
            drawnMinusExpectedMs: +((f.now - engine.songTimeAtContextTime(f.hc)) * 1000).toFixed(3),
            drawnMinusLibraryPerceivedMs: +(
              (f.now - engine.songTimeAtContextTime(f.hc - (engine.heardContextTime() - engine.perceivedTime()))) *
              1000
            ).toFixed(3),
          }));
          stallInfo.marginDuringAndAfter = { min: engine.stallMargin.min, mean: engine.stallMargin.mean, count: engine.stallMargin.count };
          live.stall = stallInfo;
        }, 1500);
      }
      if (live.state === "armed") requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    return "armed";
  }

  async function analyse(take: { channels: readonly Float32Array[]; sampleRate: number; startTime: number }, fromSeq: number, missesAt: number) {
    const rec = take.channels[0];
    const sr = take.sampleRate;
    const t0 = live.t0 ?? 0;
    const ref = await renderStem(Object.keys(engine.samplers) as Name[], 52, false);
    const bin = Math.round(0.005 * sr);
    let worstRel = 0;
    const rels: number[] = [];
    let gapBins = 0;
    let longestGapMs = 0;
    let run = 0;
    for (let s = 0; s < 50; s += 0.005) {
      const ri = Math.round(s * ref.sr);
      const ci = Math.round((t0 + s - take.startTime) * sr);
      if (ci < 0 || ci + bin > rec.length) continue;
      let er = 0;
      let ec = 0;
      for (let i = 0; i < bin; i++) {
        er += ref.data[ri + i] ** 2;
        ec += rec[ci + i] ** 2;
      }
      const rr = Math.sqrt(er / bin);
      const rc = Math.sqrt(ec / bin);
      if (rr > 0.02) {
        const rel = Math.abs(rc - rr) / rr;
        rels.push(rel);
        worstRel = Math.max(worstRel, rel);
        if (rc < 0.2 * rr) {
          gapBins++;
          run += 5;
          longestGapMs = Math.max(longestGapMs, run);
        } else run = 0;
      } else run = 0;
    }
    rels.sort((a, b) => a - b);
    return {
      recordedSeconds: +(rec.length / sr).toFixed(2),
      binsCompared: rels.length,
      relRmsErrorMedian: +rels[rels.length >> 1]?.toFixed(4),
      relRmsErrorP99: +rels[Math.floor(rels.length * 0.99)]?.toFixed(4),
      relRmsErrorMax: +worstRel.toFixed(4),
      gapBins,
      longestGapMs,
      margin: { minMs: +(engine.margin.min * 1000).toFixed(2), meanMs: +(engine.margin.mean * 1000).toFixed(2), count: engine.margin.count },
      misses: engine.clock.misses.value - missesAt,
      draw: drawCheck(fromSeq),
      accounting: noteAccounting(fromSeq),
    };
  }

  /** Taps Space `lateMs` after each click / flash of the running calibration (synthetic events, timed by spinning to the target). */
  function autoTap(lateMs: number, count = 12) {
    const scheduled = new Set<number>();
    const taps: { target: number; fired: number }[] = [];
    const iv = setInterval(() => {
      if (!engine.calibrating) return;
      const times = engine.calibrationTimes();
      times.forEach((c, i) => {
        if (i < 4 || scheduled.size >= count || scheduled.has(i)) return;
        scheduled.add(i);
        const target = (c + lateMs / 1000 - engine.heardContextTime(0)) * 1000; // performance.now() timebase
        const fire = () => {
          while (performance.now() < target);
          const ev = new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true, cancelable: true });
          taps.push({ target, fired: ev.timeStamp });
          window.dispatchEvent(ev);
        };
        setTimeout(fire, Math.max(0, target - performance.now() - 14));
      });
      if (scheduled.size >= count) clearInterval(iv);
    }, 40);
    return taps;
  }

  (window as unknown as { __rg: unknown }).__rg = {
    autoTap,
    diag,
    engine,
    shell,
    chartVsMusic,
    renderStem,
    armLive,
    live,
    drawCheck,
    noteAccounting,
    frames,
    interp,
  };
}
