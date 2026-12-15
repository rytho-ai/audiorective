// The game's MCP tools (opt-in with ?mcp). Each tool returns its facts as JSON text in `content`: that is the only thing
// the agent receives (`data` is dropped by the server), so `data` repeats the same object for in-page callers.
import { audioBlockedResult, type McpTool, type McpToolResult } from "@audiorective/mcp/page";
import type { GameEngine } from "../engine/engine";
import type { Play, PlayStats } from "../engine/play";
import type { AutoPlayer } from "../engine/autoplayer";
import { BPM, LEAD_IN_BEATS, SONG_SECONDS, SPB } from "../engine/song";
import type { DrumNote, HighwayNote, Layout, Shell, Theme } from "../shell";
import { runSyntheticCalibration, type CalibrationAttempt } from "./measure";

type Args = Record<string, unknown>;
const ok = (o: unknown): McpToolResult => ({ content: JSON.stringify(o), data: o });
const fail = (message: string, extra: Record<string, unknown> = {}): McpToolResult => ({
  content: JSON.stringify({ error: message, ...extra }),
  isError: true,
  data: { error: message, ...extra },
});
const r1 = (x: number) => (Number.isFinite(x) ? +x.toFixed(2) : null);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const schema = (properties: Record<string, unknown> = {}, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const num = (v: unknown, name: string, lo: number, hi: number): number | string => {
  if (typeof v !== "number" || !Number.isFinite(v)) return `${name} must be a finite number`;
  if (v < lo || v > hi) return `${name} must be between ${lo} and ${hi}`;
  return v;
};

export function gameTools(engine: GameEngine, shell: Shell, play: Play, player: AutoPlayer): McpTool[] {
  // ---- helpers ------------------------------------------------------------------------------------------------------
  const click = (label: string) => {
    const norm = (s: string | null) => (s ?? "").replace(/\s+/g, "");
    const visible = [...document.querySelectorAll("button")].filter((x) => x.getClientRects().length > 0);
    const b = visible.find((x) => norm(x.textContent) === norm(label)) ?? visible.find((x) => norm(x.textContent).includes(norm(label)));
    b?.click();
    return !!b;
  };
  async function until(cond: () => boolean, ms: number) {
    const t0 = performance.now();
    while (!cond()) {
      if (performance.now() - t0 > ms) return false;
      await sleep(25);
    }
    return true;
  }
  const state = () => {
    const s = shell.getState();
    return {
      enginePhase: engine.phase,
      shellPhase: s.phase,
      layout: s.layout,
      theme: s.theme,
      songSeconds: r1(engine.heardSongTime()),
      audioContext: engine.ctx.state,
      calibration: { audioMs: engine.offsets.audioMs, visualMs: engine.offsets.visualMs },
      autoplayerRunning: player.running,
    };
  };

  /** Starts a fresh game from whatever screen the shell is on, by pressing the shell's own buttons. */
  async function begin(): Promise<string | null> {
    const sp = shell.getState().phase;
    if (sp === "calibrate") return "the calibration card is open: nothing to start from (the person has to close it)";
    if (sp === "start") click("Start");
    else if (sp === "results") click("Play again");
    else if (sp === "play") {
      click("Pause");
      await sleep(250);
      click("Restart");
    } else if (sp === "paused") click("Restart");
    // a new run is "playing" with the clock back at the start
    const started = await until(() => engine.phase === "playing" && engine.heardBeat() < 0.5 && shell.getState().phase === "play", 4000);
    return started ? null : `the game did not start (engine ${engine.phase}, shell ${shell.getState().phase}, audio ${engine.ctx.state})`;
  }

  // ---- stats ----------------------------------------------------------------------------------------------------------
  const BIN_MS = 10;
  const BINS = 20; // -100 .. +100, same as the results card; outside values go into the end bins
  function judging(r: PlayStats) {
    const o = r.offsetsMs;
    const sorted = [...o].sort((a, b) => a - b);
    const hist = new Array<number>(BINS).fill(0);
    for (const x of o) hist[Math.max(0, Math.min(BINS - 1, Math.floor((x + 100) / BIN_MS)))]++;
    const layout = shell.getState().layout;
    const chart = layout === "drum" ? engine.charts.drum : engine.charts.highway;
    return {
      layout,
      theme: shell.getState().theme,
      chartNotes: chart.length,
      counts: { perfect: r.perfect, good: r.good, miss: r.miss, wrong: r.wrong, stray: r.stray, skipped: r.skipped },
      judgedNotes: r.perfect + r.good + r.miss,
      score: r.score,
      maxCombo: r.maxCombo,
      offsetsMs: {
        n: o.length,
        mean: r1(r.meanMs),
        spread: r1(r.spreadMs), // population standard deviation
        meanAbs: r1(o.reduce((a, b) => a + Math.abs(b), 0) / (o.length || NaN)),
        median: o.length ? r1(sorted[sorted.length >> 1]) : null,
        p25: o.length ? r1(sorted[sorted.length >> 2]) : null,
        p75: o.length ? r1(sorted[(sorted.length * 3) >> 2]) : null,
        min: o.length ? r1(sorted[0]) : null,
        max: o.length ? r1(sorted[sorted.length - 1]) : null,
        note: "negative = early, positive = late; the audio calibration offset is already subtracted",
      },
      histogram: { fromMs: -100, binMs: BIN_MS, counts: hist, note: "20 bins, -100..+100 ms, values outside are clamped into the end bins" },
      holds: { inChart: engine.charts.highway.filter((n) => n.duration).length, completed: r.holdsCompleted, dropped: r.holdsDropped },
      bigNotes: { inChart: engine.charts.drum.filter((n) => n.big).length, paired: r.bigPaired, lone: r.bigLone },
    };
  }

  // ---- the autoplayer run -----------------------------------------------------------------------------------------------
  let run: {
    shiftMs: number;
    startedAt: number;
    finished: boolean;
    error?: string;
    result?: ReturnType<typeof judging> & Record<string, unknown>;
  } | null = null;

  async function finishedStats(shiftMs: number) {
    const stats = play.stats();
    const j = judging(stats);
    return { ...j, run: runInfo(shiftMs) };
  }
  /** how exactly the player itself pressed: a press the player sent late is judged late, whatever the game does */
  function runInfo(shiftMs: number) {
    const late = player.log.filter((x) => x.type === "keydown").map((x) => x.fired - x.at);
    return {
      playerShiftMs: shiftMs,
      playerKeydowns: late.length,
      playerLateOver2ms: late.filter((x) => x > 2).length,
      playerMaxLateMs: r1(Math.max(0, ...late)),
      playerNote:
        "the player's own timer can fire late when a frame runs long; such presses are judged late by the game, correctly. playerLateOver2ms > 0 widens the spread",
      audioCalibrationMs: engine.offsets.audioMs,
      expectedMeanOffsetMs: r1(shiftMs - engine.offsets.audioMs),
      meaning:
        "an on-time player (shift 0) with calibration 0 should read a median near 0; a shifted player reads shift minus the applied audio calibration",
    };
  }

  const tools: McpTool[] = [
    {
      name: "describe_game",
      description:
        "The song and both charts: tempo, length, lead-in, and for the drum line (counts of centre, rim and big notes) and the highway (notes per lane, holds). Pass list: 'drum' or 'highway' to get every note too (compact rows). Reads only.",
      inputSchema: schema({ list: { type: "string", enum: ["drum", "highway"], description: "also return the whole chart of that layout" } }),
      call: async (args: Args) => {
        const d = engine.charts.drum as DrumNote[];
        const h = engine.charts.highway as HighwayNote[];
        const holds = h.filter((n) => n.duration);
        const lanes = [0, 0, 0, 0, 0];
        for (const n of h) lanes[n.lane]++;
        const out: Record<string, unknown> = {
          song: {
            bpm: BPM,
            beatSeconds: SPB,
            songSeconds: SONG_SECONDS,
            leadInSeconds: LEAD_IN_BEATS * SPB,
            fullRunSeconds: +(LEAD_IN_BEATS * SPB + SONG_SECONDS + 0.5).toFixed(1),
            source: "one synthesized note list played by the clock; both charts are derived from it",
          },
          drum: {
            notes: d.length,
            centre: d.filter((n) => n.type === "centre").length,
            rim: d.filter((n) => n.type === "rim").length,
            big: d.filter((n) => n.big).length,
            keys: "centre F/J, rim D/K, a big note needs both keys of its type",
            firstS: d[0]?.time,
            lastS: d[d.length - 1]?.time,
          },
          highway: {
            notes: h.length,
            lanes: { D: lanes[0], F: lanes[1], J: lanes[2], K: lanes[3], L: lanes[4] },
            holds: holds.length,
            holdSecondsTotal: r1(holds.reduce((a, n) => a + (n.duration ?? 0), 0)),
            holdSecondsLongest: r1(Math.max(0, ...holds.map((n) => n.duration ?? 0))),
            firstS: h[0]?.time,
            lastS: h[h.length - 1]?.time,
          },
          judging:
            "Perfect within 40 ms, Good within 90 ms of the note, a note 140 ms late is a Miss. A press goes to the earliest unjudged note of its lane or type whose 90 ms window holds the press",
        };
        if (args.list === "drum") out.drumNotes = d.map((n) => [r1(n.time), n.type, n.big ? "big" : ""]);
        if (args.list === "highway") out.highwayNotes = h.map((n) => [r1(n.time), n.lane, n.duration ? r1(n.duration) : 0]);
        return ok(out);
      },
    },
    {
      name: "get_state",
      description:
        "Where the game is: engine and screen phase, layout, theme, song position, audio context state, calibration offsets, and whether the automated player runs.",
      inputSchema: schema(),
      call: async () => ok(state()),
    },
    {
      name: "get_calibration",
      description:
        "The two calibration offsets in ms: audio (how late the player's presses are against what is heard) and visual (the drawn picture against what is heard). Positive audio = the player is late, so the game shifts judging earlier.",
      inputSchema: schema(),
      call: async () => ok({ audioMs: engine.offsets.audioMs, visualMs: engine.offsets.visualMs }),
    },
    {
      name: "set_calibration",
      description:
        "Set the audio and/or visual calibration offset in ms (-500..500). It is remembered in the browser like a calibration the person applied. Returns the offsets now in force.",
      inputSchema: schema({ audioMs: { type: "number" }, visualMs: { type: "number" } }),
      call: async (args: Args) => {
        const set: ["audio" | "visual", number][] = [];
        for (const [k, kind] of [
          ["audioMs", "audio"],
          ["visualMs", "visual"],
        ] as const) {
          if (args[k] === undefined) continue;
          const v = num(args[k], k, -500, 500);
          if (typeof v === "string") return fail(v);
          set.push([kind, v]);
        }
        if (!set.length) return fail("give audioMs and/or visualMs");
        for (const [kind, v] of set) engine.applyCalibration(kind, v);
        return ok({ audioMs: engine.offsets.audioMs, visualMs: engine.offsets.visualMs });
      },
    },
    {
      name: "set_view",
      description:
        "Switch the layout ('drum' or 'highway') and/or the theme ('night' or 'paper'). Allowed at any time, also mid-song (the music and score do not depend on it; the judged chart follows the layout). A switch mid-song drops the notes in flight at that moment, on both layouts: they are neither judged nor counted (they show up as `skipped`), and a hold in progress ends without a Miss or the hold bonus.",
      inputSchema: schema({ layout: { type: "string", enum: ["drum", "highway"] }, theme: { type: "string", enum: ["night", "paper"] } }),
      call: async (args: Args) => {
        if (args.layout !== undefined && args.layout !== "drum" && args.layout !== "highway") return fail("layout must be 'drum' or 'highway'");
        if (args.theme !== undefined && args.theme !== "night" && args.theme !== "paper") return fail("theme must be 'night' or 'paper'");
        if (args.layout) shell.setLayout(args.layout as Layout);
        if (args.theme) shell.setTheme(args.theme as Theme);
        return ok(state());
      },
    },
    {
      name: "game_control",
      description:
        "Press the game's own transport buttons. action: 'start' (from the start screen), 'pause', 'resume', 'restart' (from playing, paused or the results screen) or 'menu' (back to the start screen). Starting makes sound, so the page's audio must already be allowed (the person clicked the page once).",
      inputSchema: schema({ action: { type: "string", enum: ["start", "pause", "resume", "restart", "menu"] } }, ["action"]),
      call: async (args: Args) => {
        const a = args.action;
        const sp = shell.getState().phase;
        if (a === "start" || a === "restart") {
          const blocked = await audioBlockedResult(engine.ctx);
          if (blocked) return blocked;
          if (a === "start" && sp !== "start")
            return fail(`'start' needs the start screen; the screen is '${sp}'. Use 'restart' to begin again.`, state());
          player.stop();
          const err = await begin();
          return err ? fail(err, state()) : ok(state());
        }
        if (a === "pause") {
          if (sp !== "play") return fail(`nothing to pause: the screen is '${sp}'`, state());
          click("Pause");
          await until(() => engine.phase === "paused", 2000);
        } else if (a === "resume") {
          if (sp !== "paused") return fail(`nothing to resume: the screen is '${sp}'`, state());
          click("Resume");
          await until(() => engine.phase === "playing", 2000);
        } else if (a === "menu") {
          if (sp !== "paused" && sp !== "results") return fail(`'menu' needs the pause or results card; the screen is '${sp}'`, state());
          player.stop();
          click("Main menu");
          await until(() => engine.phase === "idle", 2000);
        } else return fail("action must be start, pause, resume, restart or menu");
        return ok(state());
      },
    },
    {
      name: "run_autoplayer",
      description:
        "Run the automated player through a full song on the active layout (or the one given) from a fresh start, and return the judging stats: Perfect/Good/Miss counts, mean and spread (sigma) of the press offsets in ms, a 20-bin histogram, holds and big notes. offsetMs shifts every press (positive = late): 0 is an on-time player; the median and quartiles stay true when a few presses were sent late by the player itself (see run.playerLateOver2ms), the mean does not; a shifted one is the judge-fairness test (the mean should read offsetMs minus the audio calibration). A run takes about the song length (~55 s); with wait:false it returns at once and get_stats gives the result when 'finished' is true. Needs audio allowed.",
      inputSchema: schema({
        offsetMs: { type: "number", description: "shift of every press in ms, -150..150 (default 0)" },
        layout: { type: "string", enum: ["drum", "highway"] },
        theme: { type: "string", enum: ["night", "paper"] },
        wait: { type: "boolean", description: "wait for the end of the song (default true)" },
      }),
      call: async (args: Args) => {
        const shiftMs = args.offsetMs === undefined ? 0 : num(args.offsetMs, "offsetMs", -150, 150);
        if (typeof shiftMs === "string") return fail(shiftMs);
        if (args.layout !== undefined && args.layout !== "drum" && args.layout !== "highway") return fail("layout must be 'drum' or 'highway'");
        if (args.theme !== undefined && args.theme !== "night" && args.theme !== "paper") return fail("theme must be 'night' or 'paper'");
        const blocked = await audioBlockedResult(engine.ctx);
        if (blocked) return blocked;
        if (run && !run.finished) return fail("an autoplayer run is already in progress; wait for it or call game_control menu", state());
        engine.stopCalibration();
        if (args.layout) shell.setLayout(args.layout as Layout);
        if (args.theme) shell.setTheme(args.theme as Theme);
        player.stop();
        const err = await begin();
        if (err) return fail(err, state());
        const mine = { shiftMs, startedAt: Date.now(), finished: false } as NonNullable<typeof run>;
        run = mine;
        player.start({ shiftMs });
        const finish = (async () => {
          const ended = await until(() => engine.phase === "ended", (SONG_SECONDS + LEAD_IN_BEATS * SPB + 25) * 1000);
          player.stop();
          if (!ended) mine.error = `the song did not end (engine ${engine.phase}); stats are partial`;
          mine.result = await finishedStats(shiftMs);
          mine.finished = true;
          return mine;
        })();
        if (args.wait === false)
          return ok({ started: true, shiftMs, layout: shell.getState().layout, note: "call get_stats until finished is true" });
        await finish;
        return mine.error ? fail(mine.error, { partial: mine.result }) : ok({ finished: true, ...mine.result });
      },
    },
    {
      name: "get_stats",
      description:
        "Judging stats of the current or last run (same shape as run_autoplayer returns): counts, offsets mean/spread, histogram, holds, big notes. 'finished' is true once the song ended.",
      inputSchema: schema(),
      call: async () => {
        const j = judging(play.stats());
        return ok({
          finished: run?.finished ?? engine.phase === "ended",
          phase: engine.phase,
          ...j,
          run: run ? runInfo(run.shiftMs) : null,
          runError: run?.error ?? null,
        });
      },
    },
    {
      name: "read_timing",
      description:
        "The timing readout: platform latencies (base, output, graph), the output-timestamp lead of the audio clock, scheduler margin and misses, and the measured input-to-sound delay (only after key presses this page; run the autoplayer first). Also says whether the platform timestamp was steady over the last stabilityMs (default 600; engine.time.watch({ since }): false if it stepped or slewed in that window), with the library's reason and numbers: an unstable timestamp makes calibration unreliable.",
      inputSchema: schema({ stabilityMs: { type: "number", description: "look-back window in ms, 200..5000 (default 600)" } }),
      call: async (args: Args) => {
        const win = args.stabilityMs === undefined ? 600 : num(args.stabilityMs, "stabilityMs", 200, 5000);
        if (typeof win === "string") return fail(win);
        const watch = engine.time.watch({ since: performance.now() - win }); // the map has been sampling by itself
        const { stable, reason, stats } = watch;
        watch.dispose();
        const p = engine.platform();
        const lat = play.latency();
        const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
        const sr = p.sampleRate;
        return ok({
          audio: {
            state: p.state,
            sampleRateHz: sr,
            baseLatencyMs: p.baseLatency === null ? null : r1(p.baseLatency * 1000),
            outputLatencyMs: p.outputLatency === null ? "not reported" : r1(p.outputLatency * 1000),
            outputLatencyNote: p.outputLatency === 0 ? "the platform reports 0 (also what it reports before the stream runs)" : undefined,
            graphLatencyMs: r1((p.graphLatencySamples / sr) * 1000),
          },
          outputTimestamp: p.outputTimestamp
            ? { contextTime: r1(p.outputTimestamp.contextTime), currentTimeLeadMs: r1((p.currentTime - p.outputTimestamp.contextTime) * 1000) }
            : "not reported",
          heardMinusOutputLatencyMs: p.outputLatency === null ? null : r1((p.heard - (p.currentTime - p.outputLatency)) * 1000),
          scheduler: {
            marginMinMs: engine.margin.count ? r1(engine.margin.min * 1000) : null,
            marginMeanMs: engine.margin.count ? r1(engine.margin.mean * 1000) : null,
            notesScheduled: engine.margin.count,
            misses: engine.clock.misses.value,
          },
          inputToSound: lat.n
            ? {
                presses: lat.n,
                meanMs: r1(lat.meanTotal),
                handlerMeanMs: r1(mean(lat.handlerMs)),
                graphAheadOfHeardMeanMs: r1(mean(lat.aheadMs)),
                note: "estimate: event to handler plus how far the graph time runs ahead of the heard time; nothing is measured at a speaker",
              }
            : "no key presses yet this page",
          timestampStable: stable,
          timestampReason: reason,
          timestampStats: stats,
          calibration: { audioMs: engine.offsets.audioMs, visualMs: engine.offsets.visualMs },
        });
      },
    },
    {
      name: "run_calibration",
      description:
        "Run the audio calibration with synthetic Space taps tapOffsetMs after each click (positive = late) and return the measured median and spread (8 taps), the error against the requested offset, and whether the platform output timestamp was stable from the first counted tap to the last, with the library's reason and numbers. An unstable run (right after the audio stream restarted) can read wildly wrong values: it is repeated up to attempts times and the answer says 'trust: false' if no attempt was stable. Takes about 7 s per attempt. Not while a game is running. apply:true applies the median only when the run was stable. Needs audio allowed.",
      inputSchema: schema({
        tapOffsetMs: { type: "number", description: "how late the synthetic taps are, -150..150 ms (default 0)" },
        attempts: { type: "number", description: "max runs while the timestamp is unstable, 1..4 (default 3)" },
        apply: { type: "boolean", description: "apply the median as the audio calibration when stable (default false)" },
      }),
      call: async (args: Args) => {
        const tap = args.tapOffsetMs === undefined ? 0 : num(args.tapOffsetMs, "tapOffsetMs", -150, 150);
        if (typeof tap === "string") return fail(tap);
        const maxAttempts = args.attempts === undefined ? 3 : num(args.attempts, "attempts", 1, 4);
        if (typeof maxAttempts === "string") return fail(maxAttempts);
        if (engine.phase === "playing" || engine.phase === "paused") return fail("a game is running: use game_control menu first", state());
        if (shell.getState().phase === "calibrate") return fail("the calibration card is open on screen: close it first", state());
        const blocked = await audioBlockedResult(engine.ctx);
        if (blocked) return blocked;
        const attempts: CalibrationAttempt[] = [];
        for (let i = 0; i < Math.floor(maxAttempts); i++) {
          try {
            attempts.push(await runSyntheticCalibration(engine, tap));
          } catch (e) {
            return fail((e as Error).message, { attempts });
          }
          if (attempts[attempts.length - 1].stable) break;
          engine.stopCalibration();
          await sleep(1500); // let the platform mapping settle before the next run
        }
        engine.stopCalibration();
        const stableOne = attempts.find((a) => a.stable);
        const final = stableOne ?? attempts[attempts.length - 1];
        let applied = false;
        if (args.apply === true && stableOne) {
          engine.applyCalibration("audio", stableOne.medianMs);
          applied = true;
        }
        return ok({
          trust: !!stableOne,
          verdict: stableOne
            ? `stable: median ${final.medianMs} ms, spread ${final.spreadMs} ms for taps ${tap} ms late`
            : `NOT stable in ${attempts.length} attempt(s): the platform timestamp stepped or slewed during the counted taps (${final.reason}). The numbers below are not a calibration; try again in a few seconds.`,
          tapOffsetMs: tap,
          final,
          attempts: attempts.length,
          earlierAttempts: attempts
            .slice(0, attempts.indexOf(final))
            .map((a) => ({ medianMs: a.medianMs, spreadMs: a.spreadMs, stable: a.stable, reason: a.reason })),
          applied,
          audioCalibrationNowMs: engine.offsets.audioMs,
        });
      },
    },
  ];
  return tools;
}
