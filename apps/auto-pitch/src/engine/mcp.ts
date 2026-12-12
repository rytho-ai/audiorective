// Agent tools (v1): the MCP surface of auto-pitch, served over @audiorective/mcp's page bridge. Opt-in with `?mcp` (see main.ts, MCP.md).
// It drives the same app object the shell drives and measures with the same recording helpers as the in-page exam: rendered/captured audio.
import { audioBlockedResult, connectMcpBridge, type McpTool, type McpToolResult } from "@audiorective/mcp/page";
import type { Scale, Shell, Source } from "../shell/types";
import type { AutoPitchApp } from "./app";
import { CLICK_EXCESS, CLICK_SUSPECT } from "./click-meter";
import type { installExam } from "./exam";
import { median, percentile } from "./pitch-math";

type Exam = ReturnType<typeof installExam>;

const SCALES: readonly Scale[] = ["chromatic", "major", "minor"];
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const NOTE_INDEX: Record<string, number> = {
  C: 0,
  "C#": 1,
  DB: 1,
  D: 2,
  "D#": 3,
  EB: 3,
  E: 4,
  F: 5,
  "F#": 6,
  GB: 6,
  G: 7,
  "G#": 8,
  AB: 8,
  A: 9,
  "A#": 10,
  BB: 10,
  B: 11,
};
/** A blocking `measure` call must come back well inside a host's request timeout (hosts commonly allow 60 s; the bridge itself 120 s). */
const MAX_BLOCKING_SECONDS = 25;
const MAX_RUN_SECONDS = 120;
// Distance to the nearest scale note reaches 50 cents in a chromatic scale and 100 across a whole-tone gap of major or minor.
const HIST_EDGES = [0, 5, 10, 20, 30, 40, 50, 75, 100.0001];

const round = (x: number | null, d = 2): number | null => (x === null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
/** JSON text for the agent: objects one level per line, arrays on one line (a histogram stays readable and short). */
const toText = (v: unknown): string =>
  JSON.stringify(v, null, 1).replace(/\[\s+([^[\]{}]*?)\s+\]/g, (_, inner: string) => `[${inner.replace(/\s*\n\s*/g, " ")}]`);
const result = (value: unknown, isError = false): McpToolResult => ({ content: toText(value), data: value, ...(isError ? { isError } : {}) });
const fail = (message: string): McpToolResult => ({ content: message, isError: true, data: { error: message } });

interface Controls {
  key?: number;
  scale?: Scale;
  speedMs?: number;
  mix?: number;
  bypass?: boolean;
  blockMs?: number;
}

/** Read the control fields of a tool call. Returns the parsed controls or the sentence that tells the agent what is allowed. Nothing is clamped. */
function parseControls(a: Record<string, unknown>): { controls: Controls } | { error: string } {
  const c: Controls = {};
  const bad: string[] = [];
  if (a.key !== undefined) {
    const k = a.key;
    if (typeof k === "number" && Number.isInteger(k) && k >= 0 && k <= 11) c.key = k;
    else if (typeof k === "string" && NOTE_INDEX[k.trim().toUpperCase().replace("♯", "#").replace("♭", "B")] !== undefined)
      c.key = NOTE_INDEX[k.trim().toUpperCase().replace("♯", "#").replace("♭", "B")];
    else bad.push(`key must be an integer 0..11 (0 = C ... 11 = B) or a note name such as "C", "F#", "Bb"; got ${JSON.stringify(k)}`);
  }
  if (a.scale !== undefined) {
    if (typeof a.scale === "string" && (SCALES as readonly string[]).includes(a.scale)) c.scale = a.scale as Scale;
    else bad.push(`scale must be one of ${SCALES.join(", ")}; got ${JSON.stringify(a.scale)}`);
  }
  if (a.speed_ms !== undefined) {
    const v = a.speed_ms;
    if (typeof v === "number" && Number.isFinite(v) && (v === 0 || (v >= 13 && v <= 480))) c.speedMs = v;
    else bad.push(`speed_ms must be 0 (instant, robotic) or 13..480 (the knob's range); got ${JSON.stringify(v)}`);
  }
  if (a.mix !== undefined) {
    const v = a.mix;
    if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1) c.mix = v;
    else bad.push(`mix must be a number 0..1 (0 = all dry, 1 = all corrected); got ${JSON.stringify(v)}`);
  }
  if (a.bypass !== undefined) {
    if (typeof a.bypass === "boolean") c.bypass = a.bypass;
    else bad.push(`bypass must be true or false; got ${JSON.stringify(a.bypass)}`);
  }
  if (a.block_ms !== undefined) {
    const v = a.block_ms;
    if (typeof v === "number" && Number.isFinite(v) && v >= 20 && v <= 160) c.blockMs = Math.round(v);
    else
      bad.push(
        `block_ms must be a number 20..160 (the stretch shifter's block, which is also its latency; 40 and 80 are the measured ones); got ${JSON.stringify(v)}`,
      );
  }
  return bad.length ? { error: `Nothing was changed. ${bad.join("; ")}.` } : { controls: c };
}

const controlProps = {
  key: {
    description: 'Key of the scale: an integer 0..11 (0 = C ... 11 = B) or a note name such as "C", "F#", "Bb".',
    anyOf: [{ type: "integer" }, { type: "string" }],
  },
  scale: { type: "string", enum: [...SCALES], description: "chromatic (every semitone; the key is ignored), major or minor." },
  speed_ms: {
    type: "number",
    description:
      "Correction speed: 0 = instant (the shift snaps to the note on every reading, robotic). Otherwise 13..480 ms, roughly the time the correction takes to cover 95 percent of the gap to the note; larger is more natural and lands the notes less.",
  },
  mix: { type: "number", description: "Dry/wet, 0..1 (0 = all dry, delayed by the shifter latency; 1 = all corrected)." },
  bypass: {
    type: "boolean",
    description: "true takes the shifter out of the path: the output is bit-identical to the input and has no shifter delay (not the same as mix 0).",
  },
  block_ms: {
    type: "number",
    description:
      "Block length of the stretch pitch shifter in ms, 20..160. It IS the shifter latency (40 = 40 ms, the default). A larger block lands notes better on a real voice and sounds smoother but is heard later: on vox.mp3 at instant speed 40 ms improves the median about 3x, 80 ms about 12x. Rebuilds the shifter (about a second).",
  },
} as const;

interface RunRecord {
  id: string;
  status: "running" | "done" | "error";
  source: "test" | "vox";
  seconds: number;
  startedAtMs: number;
  result?: unknown;
  error?: string;
}

export interface McpHandle {
  tools: McpTool[];
  close(): void;
  url: string;
}

/** Where the MCP server is: `?mcp` = ws://127.0.0.1:7777, `?mcp=7790` = that port, `?mcp=ws://host:port` = as given. */
export function mcpUrlFromSearch(search: string): string | null {
  const q = new URLSearchParams(search);
  if (!q.has("mcp")) return null;
  const v = (q.get("mcp") ?? "").trim();
  if (v === "") return "ws://127.0.0.1:7777";
  if (/^\d+$/.test(v)) return `ws://127.0.0.1:${v}`;
  return v;
}

export function installMcp(app: AutoPitchApp, shell: Shell, exam: Exam, url: string, token?: string): McpHandle {
  const runs = new Map<string, RunRecord>();
  let active: RunRecord | null = null;
  let nextRun = 1;
  const keyName = (k: number) => NOTE_NAMES[k]!;

  const controlsView = () => {
    const s = app.settings;
    return { key: s.key, key_name: keyName(s.key), scale: s.scale, speed_ms: s.speedMs, mix: s.mix, bypass: s.bypass };
  };

  const state = () => {
    const audio = app.engine;
    const sh = audio?.shifterOptions;
    return {
      audio: audio ? audio.ctx.state : "not-created",
      source: app.currentSource,
      running: shell.getState().running,
      controls: controlsView(),
      shifter: sh
        ? { engine: sh.engine, block_ms: sh.engine === "stretch" ? (sh.blockMs ?? 40) : null, latency_samples: audio!.shifter?.latency.value ?? null }
        : null,
      sample_rate: audio?.ctx.sampleRate ?? null,
      run: active
        ? { id: active.id, source: active.source, seconds: active.seconds, elapsed_s: round((performance.now() - active.startedAtMs) / 1000, 1) }
        : null,
    };
  };

  /** Context must run before a tool makes sound; one try to resume, then the standard "ask the person to click" error. */
  async function soundGuard(): Promise<McpToolResult | null> {
    const audio = await app.prepare();
    return audioBlockedResult(audio.ctx);
  }

  const busy = (): McpToolResult | null =>
    active
      ? fail(
          `A measurement run is capturing (${active.id}, ${active.source}, ${active.seconds} s). Changing the setup now would corrupt it. Poll measure_result with run_id "${active.id}" and try again when it is done.`,
        )
      : null;

  const getState: McpTool = {
    name: "get_state",
    description:
      "Read the auto-pitch state: audio context state, current input (test, vox, mic or null), running, key, scale, speed_ms, mix, bypass, the shifter block and any measurement run in progress. Call it first; it never changes anything.",
    inputSchema: { type: "object", properties: {} },
    call: async () => result(state()),
  };

  const setInput: McpTool = {
    name: "set_input",
    description:
      'Switch the input the app corrects: "test" (a deterministic, slightly out-of-tune synthesized sung phrase, 8.16 s loop), "vox" (the real recorded voice vox.mp3, 27 s loop) or "mic" (the computer\'s microphone, voice processing off; needs the person to allow it and returns the plain failure message if denied or missing, the other inputs keep working). "off" stops. Waits until the switch has finished. Makes sound: if the browser still holds audio paused, it returns an error asking the person to click the page.',
    inputSchema: { type: "object", properties: { source: { type: "string", enum: ["test", "vox", "mic", "off"] } }, required: ["source"] },
    call: async (args) => {
      const src = (args as { source?: unknown } | undefined)?.source;
      if (src !== "test" && src !== "vox" && src !== "mic" && src !== "off")
        return fail(`source must be "test", "vox", "mic" or "off"; got ${JSON.stringify(src)}.`);
      const b = busy();
      if (b) return b;
      if (src === "off") {
        await app.requestStop();
        return result({ ok: true, ...state() });
      }
      const blocked = await soundGuard();
      if (blocked) return blocked;
      const r = await app.requestSource(src as Source);
      if (!r.ok) return result({ ok: false, failure: { kind: r.kind, message: r.text }, ...state() }, true);
      return result({ ok: true, ...state() });
    },
  };

  /** Apply parsed controls through the shell's own state (display and engine agree), the shifter block last because it rebuilds the shifter. */
  async function applyControls(c: Controls): Promise<void> {
    const { blockMs, ...rest } = c;
    if (Object.keys(rest).length) app.set(rest);
    if (blockMs !== undefined) {
      const cur = app.engine?.shifterOptions;
      if (!(cur?.engine === "stretch" && (cur.blockMs ?? 40) === blockMs)) await app.changeShifter({ engine: "stretch", blockMs });
    }
  }

  const setControls: McpTool = {
    name: "set_controls",
    description:
      "Set any of key, scale, speed_ms, mix, bypass and block_ms in one call (all checked first; if one is out of range nothing is changed and the message names the allowed range). The shell shows the new values exactly as if the person had set them. Returns the state. Refused while a measurement run is capturing.",
    inputSchema: { type: "object", properties: { ...controlProps } },
    call: async (args) => {
      const a = (args ?? {}) as Record<string, unknown>;
      const p = parseControls(a);
      if ("error" in p) return fail(p.error);
      const b = busy();
      if (b) return b;
      if (Object.keys(p.controls).length === 0) return fail("Give at least one of key, scale, speed_ms, mix, bypass, block_ms.");
      await applyControls(p.controls);
      return result({ ok: true, ...state() });
    },
  };

  // ---- measurement ----------------------------------------------------------------------------------------

  const histogram = (xs: number[]) => {
    const counts = new Array<number>(HIST_EDGES.length - 1).fill(0);
    for (const x of xs) {
      const i = HIST_EDGES.findIndex((e, j) => j < HIST_EDGES.length - 1 && x >= e && x < HIST_EDGES[j + 1]!);
      if (i >= 0) counts[i]!++;
    }
    const bins = HIST_EDGES.slice(0, -1).map((lo, i) => `${lo}-${Math.round(HIST_EDGES[i + 1]!)}`);
    return {
      bins_cents: bins,
      percent: counts.map((n) => (xs.length ? round((100 * n) / xs.length, 1) : null)),
      frames: counts,
    };
  };
  const stats = (xs: number[]) => ({
    voiced_frames: xs.length,
    median_cents: round(median(xs)),
    p90_cents: round(percentile(xs, 0.9)),
    histogram_of_distance_to_nearest_scale_note: histogram(xs),
  });

  async function runMeasurement(rec: RunRecord, controls: Controls): Promise<void> {
    try {
      await applyControls(controls);
      if (app.currentSource !== rec.source || !shell.getState().running) {
        const r = await app.requestSource(rec.source);
        if (!r.ok) throw new Error(`could not start the ${rec.source} input: ${r.text}`);
      }
      await app.engine!.resume();
      const cap = await exam.runSource(rec.source, rec.seconds, {});
      const { key, scale } = app.settings;
      const skip = 0.3; // the detector and the glide settle
      const [inp, out] = await Promise.all([
        exam.centsOffScale(cap.dry, cap.sr, key, scale, skip),
        exam.centsOffScale(cap.out, cap.sr, key, scale, skip),
      ]);
      const before = stats(inp.abs);
      const after = stats(out.abs);
      const click = exam.click(cap);
      const lat = app.latencyReport();
      rec.result = {
        run_id: rec.id,
        status: "done",
        source: rec.source,
        seconds_captured: round(cap.dry.length / cap.sr, 2),
        settings: { ...controlsView(), shifter_block_ms: app.engine!.shifterOptions?.blockMs ?? null },
        before,
        after,
        improvement_ratio: round(before.median_cents! / Math.max(after.median_cents!, 1e-9), 2),
        improvement_ratio_p90: round(before.p90_cents! / Math.max(after.p90_cents!, 1e-9), 2),
        clicks: {
          verdict: click.verdict,
          excess: round(click.excess, 3),
          at_s: round(click.at_s, 2),
          frames_over_threshold: click.frames_over,
          frames: click.frames,
          threshold: CLICK_EXCESS,
          suspect_from: CLICK_SUSPECT,
          blind_share: round(click.blind_share, 3),
          meaning: `Orphan-edge excess (click-meter.ts): every 128-sample frame of the corrected output is compared with the dry input around the moment it was made; the voice repeats its edges once per pitch period, so an edge with no twin one period away is not the voice. excess is the largest orphan edge beyond what the dry input has there (1.0 = full scale). verdict "click" above ${CLICK_EXCESS}, "suspect" above ${CLICK_SUSPECT} (inside the natural variation of a real recording: clean vox.mp3 renders read up to 0.16, the synthetic test voice up to 0.05), otherwise "none". blind_share is the share of frames where the dry input is so edgy that a smaller click would not show. A step or spike below about 0.3 is often not caught on vox.mp3 (see MCP.md for the detection rates).`,
        },
        latency_ms: lat && { audio_path: round(lat.audioPathMs, 1), shifter: round(lat.shifter.ms, 1), detection: round(lat.detection.ms, 1) },
        how_measured:
          "the dry input and the corrected output were both recorded sample-exactly (mono recorders: a stereo source such as vox.mp3 is measured on its left channel); the pitch of each recording was found offline with dspPitchAnalyzer (70-1000 Hz) and each voiced frame, after the first 0.3 s, was compared with the nearest note of the key and scale. Cents are the absolute distance to that note (0 = on it; at most 50 in chromatic, up to 100 in the middle of a whole-tone gap of major or minor).",
        caveats: [
          "The stretch shifter lands notes less exactly on a steady near-pure tone and at a small block; check improvement_ratio on vox as well as test.",
          "Distances are to the nearest scale note, so a voice that is more than half way to the next note is counted against that one.",
        ],
      };
      rec.status = "done";
    } catch (e) {
      rec.status = "error";
      rec.error = e instanceof Error ? e.message : String(e);
    } finally {
      if (active === rec) active = null;
    }
  }

  const measure: McpTool = {
    name: "measure",
    description:
      `Run the test voice or vox.mp3 through the correction for N seconds and return before/after cents statistics from recorded audio: for the dry input and for the corrected output, the median and 90th percentile of the distance to the nearest scale note (cents), a histogram of that distance, the improvement ratio (before median / after median), a click report (orphan-edge excess against the dry input, with a verdict) and the latency. ` +
      `Optional key/scale/speed_ms/mix/bypass/block_ms are applied first and stay set afterwards. Defaults: test 9 s (one full 8.16 s phrase), vox 20 s. ` +
      `wait=true (default for seconds <= ${MAX_BLOCKING_SECONDS}) returns the result in this call. For a longer run set wait=false: it returns a run_id at once and you poll measure_result (a blocking call longer than ${MAX_BLOCKING_SECONDS} s is refused so it cannot hit a host's request timeout). Only one run at a time; the input is switched to the chosen source (a microphone in use is released). Makes sound.`,
    inputSchema: {
      type: "object",
      properties: {
        source: { type: "string", enum: ["test", "vox"] },
        seconds: { type: "number", description: `Length to record, 3..${MAX_RUN_SECONDS}.` },
        wait: {
          type: "boolean",
          description: `true: return the result in this call; false: return a run_id and poll measure_result. Default true when seconds <= ${MAX_BLOCKING_SECONDS}, else false.`,
        },
        ...controlProps,
      },
      required: ["source"],
    },
    call: async (args) => {
      const a = (args ?? {}) as Record<string, unknown>;
      if (a.source !== "test" && a.source !== "vox") return fail(`source must be "test" or "vox"; got ${JSON.stringify(a.source)}.`);
      const source = a.source;
      const seconds = a.seconds === undefined ? (source === "test" ? 9 : 20) : a.seconds;
      if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 3 || seconds > MAX_RUN_SECONDS)
        return fail(`seconds must be a number 3..${MAX_RUN_SECONDS}; got ${JSON.stringify(seconds)}.`);
      const wait = a.wait === undefined ? seconds <= MAX_BLOCKING_SECONDS : a.wait === true;
      if (a.wait !== undefined && typeof a.wait !== "boolean") return fail(`wait must be true or false; got ${JSON.stringify(a.wait)}.`);
      if (wait && seconds > MAX_BLOCKING_SECONDS)
        return fail(
          `A blocking run of ${seconds} s could outlast the host's request timeout (limit for wait=true is ${MAX_BLOCKING_SECONDS} s). Call again with wait=false and poll measure_result.`,
        );
      const p = parseControls(a);
      if ("error" in p) return fail(p.error);
      const b = busy();
      if (b) return b;
      const blocked = await soundGuard();
      if (blocked) return blocked;
      const rec: RunRecord = { id: `run-${nextRun++}`, status: "running", source, seconds, startedAtMs: performance.now() };
      runs.set(rec.id, rec);
      active = rec;
      const done = runMeasurement(rec, p.controls);
      if (!wait) {
        return result({
          run_id: rec.id,
          status: "running",
          source,
          seconds,
          eta_s: round(seconds + 4, 0),
          next: `poll measure_result with run_id "${rec.id}"`,
        });
      }
      await done;
      return rec.status === "done" ? result(rec.result) : fail(`Run ${rec.id} failed: ${rec.error}`);
    },
  };

  const measureResult: McpTool = {
    name: "measure_result",
    description:
      'Poll a run started with measure(wait=false). Returns {status:"running", elapsed_s, seconds} while it records, then the same statistics measure returns (status "done"), or the error. Without run_id it reports the latest run. Never blocks.',
    inputSchema: { type: "object", properties: { run_id: { type: "string" } } },
    call: async (args) => {
      const id = (args as { run_id?: unknown } | undefined)?.run_id;
      const rec = typeof id === "string" ? runs.get(id) : [...runs.values()].at(-1);
      if (!rec)
        return fail(
          typeof id === "string"
            ? `No run "${id}". Known runs: ${[...runs.keys()].join(", ") || "none"}.`
            : "No run has been started yet. Call measure first.",
        );
      if (rec.status === "running")
        return result({
          run_id: rec.id,
          status: "running",
          source: rec.source,
          seconds: rec.seconds,
          elapsed_s: round((performance.now() - rec.startedAtMs) / 1000, 1),
        });
      if (rec.status === "error") return fail(`Run ${rec.id} failed: ${rec.error}`);
      return result(rec.result);
    },
  };

  const readLatency: McpTool = {
    name: "read_latency",
    description:
      'Read the latency readout, each part labelled: "measured" (the app measured it: an impulse through the same shifter path, to the sample), "reported" (the browser, device or library said so: AudioContext base/output latency, the microphone track\'s latency, the pitch detector\'s declared window plus hop) or "not-applicable"/"unknown" (the test voice and vox.mp3 have no capture device; some platforms do not tell). audio_path_ms (input + shifter + output) is how late the singer hears their own voice; detection delays when the correction starts. Start an input first.',
    inputSchema: { type: "object", properties: {} },
    call: async () => {
      const r = app.latencyReport();
      if (!r) return fail("No audio engine yet. Call set_input first.");
      const part = (p: typeof r.input) => ({ ms: round(p.ms, 1), label: p.label, basis: p.basis });
      return result({
        source: r.source,
        bypass: r.bypass,
        shifter_block_ms: r.blockMs,
        parts: { input: part(r.input), shifter: part(r.shifter), detection: part(r.detection), output: part(r.output) },
        audio_path_ms: round(r.audioPathMs, 1),
        shell_total_ms: round(r.shellTotalMs, 1),
        note: "audio_path_ms = input + shifter + output. shell_total_ms (the number on the screen) also adds detection. Null means a part is unknown.",
      });
    },
  };

  const tools: McpTool[] = [getState, setInput, setControls, measure, measureResult, readLatency];

  // A browser keeps the context suspended until a gesture; resume it on the first one anywhere on the page (the tools also try once themselves).
  const resumeOnGesture = () => {
    void app.engine?.resume();
  };
  const gestureEvents = ["pointerdown", "keydown", "touchend"] as const;
  gestureEvents.forEach((e) => window.addEventListener(e, resumeOnGesture, { capture: true }));

  const bridge = connectMcpBridge(tools, url, { audio: () => app.engine?.ctx, ...(token ? { token } : {}) });
  return {
    tools,
    url,
    close() {
      bridge.close();
      gestureEvents.forEach((e) => window.removeEventListener(e, resumeOnGesture, { capture: true }));
    },
  };
}
