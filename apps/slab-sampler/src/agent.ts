import { audioBlockedResult, connectMcpBridge, type McpTool, type McpToolResult } from "@audiorective/mcp/page";
import { measureLoudness } from "@audiorective/analysis/loudness";
import type { createCaptureUi } from "./capture-ui";
import type { createProjectUi } from "./project-ui";
import { takeToBuffer } from "./engine/capture";
import { detectOnsets } from "./engine/chop";
import type { Slab } from "./engine/engine";
import { BAR, MAX_BARS, PATTERNS, type PatternPlayer } from "./engine/patterns";
import type { Performer } from "./engine/performer";
import { renderProject, snapshot } from "./engine/project";
import { BANKS, type Pad, type PadMode } from "./engine/types";
import type { BusNo, Where } from "./engine/buses";

type Capture = ReturnType<typeof createCaptureUi>;
type ProjectUi = ReturnType<typeof createProjectUi>;
type Args = Record<string, unknown>;

const FX_NAMES = ["filter", "resonator", "delay", "isolator", "stutter", "reverb"] as const;
const WHERE = ["dry", "bus1", "bus2"] as const;
const MODES: PadMode[] = ["oneshot", "gate", "loop"];
const dbOf = (v: number) => (v > 1e-9 ? Math.round(20 * Math.log10(v) * 100) / 100 : null);
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const ok = (data: unknown): McpToolResult => ({ content: JSON.stringify(data), data });
const bad = (message: string): McpToolResult => ({ content: message, isError: true });
const schema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const PAD_ID = { type: "string", description: 'Pad id "A-1" .. "J-16" (bank letter, pad number 1-16).' };

/** Run a tool body; a thrown error comes back as an isError result (bad input is a string the agent can read, never a rejection). */
const tool = (
  name: string,
  description: string,
  inputSchema: Record<string, unknown>,
  run: (a: Args) => Promise<McpToolResult> | McpToolResult,
): McpTool => ({
  name,
  description,
  inputSchema,
  call: async (args) => {
    try {
      return await run((args ?? {}) as Args);
    } catch (e) {
      return bad(e instanceof Error ? e.message : String(e));
    }
  },
});

class Bad extends Error {}
const need = <T>(v: T | undefined | null, what: string): T => {
  if (v === undefined || v === null) throw new Bad(`${what} is required`);
  return v;
};
const num = (a: Args, k: string, lo: number, hi: number): number | undefined => {
  const v = a[k];
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi) throw new Bad(`${k} must be a number from ${lo} to ${hi}`);
  return v;
};
const oneOf = <T extends string>(a: Args, k: string, xs: readonly T[]): T | undefined => {
  const v = a[k];
  if (v === undefined) return undefined;
  if (!xs.includes(v as T)) throw new Bad(`${k} must be one of ${xs.join(", ")}`);
  return v as T;
};

/** Measurements of a stretch of the master: levels, loudness, how long it sounds, onsets, a coarse envelope. */
function measure(ch: readonly Float32Array[], sr: number) {
  const r2 = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v * 100) / 100);
  let peak = 0;
  let sum = 0;
  let first = -1;
  let last = -1;
  const n = ch[0]!.length;
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (const c of ch) {
      const v = Math.abs(c[i]!);
      m = Math.max(m, v);
      sum += v * v;
    }
    peak = Math.max(peak, m);
    if (m > 0.001) {
      if (first < 0) first = i;
      last = i;
    }
  }
  const win = Math.round(sr * 0.25);
  const envelope: (number | null)[] = [];
  for (let a = 0; a < n && envelope.length < 80; a += win) {
    let p = 0;
    for (const c of ch) for (let i = a; i < Math.min(n, a + win); i++) p = Math.max(p, Math.abs(c[i]!));
    envelope.push(dbOf(p));
  }
  const loud = n >= sr * 0.4 && peak > 0 ? measureLoudness({ sampleRate: sr, channels: ch.map((c) => c) }) : null;
  const onsets = peak > 0.001 ? detectOnsets(takeToBuffer(ch, sr), 0, n, 0.6, 24).map((f) => Math.round((f / sr) * 1000) / 1000) : [];
  return {
    seconds: Math.round((n / sr) * 1000) / 1000,
    silent: peak < 0.001,
    peakDbFS: dbOf(peak),
    rmsDbFS: dbOf(Math.sqrt(sum / Math.max(1, n * ch.length))),
    truePeakDbTP: r2(loud?.truePeakDbTP),
    integratedLUFS: r2(loud?.integratedLUFS),
    firstSoundMs: first < 0 ? null : Math.round((first / sr) * 1e4) / 10,
    soundingSeconds: first < 0 ? 0 : Math.round(((last - first) / sr) * 1000) / 1000,
    onsetsSeconds: onsets,
    envelopeDbPer250ms: envelope,
  };
}

export interface AgentParts {
  gb: Slab;
  perf: Performer;
  player: PatternPlayer;
  capture: Capture;
  project: ProjectUi;
  stemsLoaded: () => boolean;
}

/** The tools an agent gets: the device's state and edits, the capture features, project save and open, and ways to measure that it sounds. */
export function agentTools(p: AgentParts): McpTool[] {
  const { gb, perf, player, capture, project } = p;
  const ctx = gb.core.context;
  const buses = gb.buses;
  const sb = capture.sb;
  const sr = ctx.sampleRate;

  const padOf = (v: unknown): Pad => {
    const s = String(need(v, "pad")).toUpperCase();
    const pad = perf.padById(s);
    if (!pad || !/^[A-J]-(1[0-6]|[1-9])$/.test(s)) throw new Bad(`pad must look like "A-1" .. "J-16", got "${s}"`);
    return pad;
  };
  const patOf = (v: unknown, k = "pattern") => {
    const n = need(v as number | undefined, k);
    if (!Number.isInteger(n) || n < 1 || n > PATTERNS) throw new Bad(`${k} must be an integer 1-${PATTERNS}`);
    return n - 1;
  };
  const padInfo = (q: Pad) => ({
    id: q.id,
    name: q.name,
    mode: q.mode,
    latch: q.latch,
    reverse: q.reverse,
    bus: WHERE[buses.destination(q.id)],
    gain: q.gain,
    pitch: q.pitch,
    muteGroup: q.muteGroup || (q.kitGroup ? `choke:${q.kitGroup}` : 0),
    seconds: q.buffer ? Math.round((q.buffer.length / q.buffer.sampleRate) * 1000) / 1000 : 0,
    region: [q.start, q.end],
    custom: q.custom,
    sidechainKey: buses.keyPad.value === q.id,
  });
  const rowText = (pat: number, id: string) => {
    const pt = player.patterns[pat]!;
    const r = pt.rows.get(id);
    let s = "";
    for (let i = 0; i < pt.bars * BAR; i++) {
      const v = r?.[i] ?? 0;
      s += (i && i % BAR === 0 ? "|" : "") + (v <= 0 ? "." : v >= 0.999 ? "X" : v >= 0.7 ? "x" : String(Math.max(1, Math.round(v * 9))));
    }
    return s;
  };
  const patternView = (pat: number) => {
    const pt = player.patterns[pat]!;
    const used = [...pt.rows].filter(([, r]) => r.some((v) => v > 0)).map(([id]) => id);
    return { pattern: pat + 1, bars: pt.bars, rows: Object.fromEntries(used.map((id) => [id, rowText(pat, id)])) };
  };
  const busView = () =>
    ([1, 2, 3, 4] as BusNo[]).map((b) => {
      const u = buses.unit(b);
      const knobs = buses.knobValues(b);
      return {
        bus: b,
        effect: u.fxName.toLowerCase(),
        on: buses.on[b - 1]!.value,
        muted: b <= 2 ? buses.muted[(b - 1) as 0 | 1].value : undefined,
        knobs: u.ctls.map((c, i) => ({ label: c.label, value01: Math.round(knobs[i]! * 1000) / 1000, shows: c.fmt(c.map(knobs[i]!)) })),
      };
    });
  const status = async () => ({
    audio: ctx.state,
    stemsLoaded: p.stemsLoaded(),
    tempo: player.tempo.value,
    swing: player.swing.value,
    transport: player.playing ? "playing" : "stopped",
    heard: player.heard() ? { pattern: player.heard()!.pat + 1, step: player.heard()!.step + 1 } : null,
    queuedPattern: player.queued() ? player.queued()!.pat + 1 : null,
    editPattern: player.editPat.value + 1,
    chain: player.chain.value.map((c) => c + 1),
    bank: perf.bank.value,
    selectedPad: perf.current.id,
    routing: buses.routing.value,
    dryJoin: buses.dryJoin.value === "pre" ? "before_bus3" : "after_bus4",
    buses: busView(),
    sidechain: {
      on: buses.duckOn.value,
      keyPad: buses.keyPad.value,
      depthDb: buses.depth.value,
      releaseS: Math.round(buses.release.value * 1000) / 1000,
      thresholdDb: buses.threshold.value,
    },
    voices: gb.bank.cells.activeVoices.value,
    skipback: { secondsHeld: Math.round((sb.held / sr) * 100) / 100, window: sb.window.value, ringChunks: sb.chunks },
    savedProject: await project.saved(),
  });

  /** wait until the master recorder's ring holds frames up to `end` (it fills in chunks about 86 ms apart) */
  const ringReach = async (end: number) => {
    for (let t = 0; sb.head < end + sr * 0.2 && t < 600; t++) await wait(20);
    if (sb.head < end) throw new Bad("the master recorder did not deliver audio (is the page's audio running?)");
  };
  const capturing = async (seconds: number, start: () => Promise<void> | void, tidy?: () => void) => {
    const f0 = Math.round(ctx.currentTime * sr);
    await start();
    const f1 = f0 + Math.round(seconds * sr);
    await ringReach(f1);
    tidy?.();
    return { f0, ch: sb.extract(f0, f1) };
  };

  const tools: McpTool[] = [
    tool(
      "gb_status",
      "State of the whole device: audio, tempo, swing, transport, heard pattern step, chain, buses and their effects with knob values, routing, sidechain, voices, skip-back history and the saved project. Call first.",
      schema({}),
      async () => ok(await status()),
    ),

    tool(
      "list_banks",
      "The ten banks A-J: how many of the 16 pads hold a sound, how many hold a user's take (custom), and the pad names.",
      schema({}),
      () =>
        ok(
          BANKS.map((b) => {
            const pads = Array.from({ length: 16 }, (_, i) => perf.pad(b, i + 1));
            return {
              bank: b,
              loaded: pads.filter((q) => q.buffer).length,
              custom: pads.filter((q) => q.custom).length,
              names: pads.map((q) => q.name),
            };
          }),
        ),
    ),

    tool(
      "list_pads",
      "The 16 pads of one bank with mode (oneshot, gate, loop), latch, reverse, bus (dry, bus1, bus2), gain 0-1, pitch in semitones, mute group, length in seconds, region, whether it is the sidechain key and whether it holds a user's take.",
      schema({ bank: { type: "string", enum: [...BANKS] } }, ["bank"]),
      (a) => {
        const b = oneOf(a, "bank", BANKS);
        if (!b) throw new Bad("bank is required");
        return ok(Array.from({ length: 16 }, (_, i) => padInfo(perf.pad(b, i + 1))));
      },
    ),

    tool(
      "set_pad",
      "Edit one pad. mode oneshot|gate|loop (latch only for loop: a latched loop keeps playing until pressed again), reverse, bus dry|bus1|bus2, gain 0-1, pitch -12..12 semitones, mute_group 0-8 (pads of one group cut each other; 0 = none), start/end 0-1 of the sound (start < end), name, sidechain_key true (this pad ducks BUS 2).",
      schema(
        {
          pad: PAD_ID,
          mode: { enum: MODES },
          latch: { type: "boolean" },
          reverse: { type: "boolean" },
          bus: { enum: [...WHERE] },
          gain: { type: "number" },
          pitch: { type: "number" },
          mute_group: { type: "integer" },
          start: { type: "number" },
          end: { type: "number" },
          name: { type: "string" },
          sidechain_key: { type: "boolean" },
        },
        ["pad"],
      ),
      (a) => {
        const q = padOf(a.pad);
        const mode = oneOf(a, "mode", MODES);
        const bus = oneOf(a, "bus", WHERE);
        const gain = num(a, "gain", 0, 1);
        const pitch = num(a, "pitch", -12, 12);
        const mg = num(a, "mute_group", 0, 8);
        const start = num(a, "start", 0, 1) ?? q.start;
        const end = num(a, "end", 0, 1) ?? q.end;
        if (!(start < end)) throw new Bad("start must be below end");
        const d = {
          name: q.name,
          mode: q.mode,
          latch: q.latch,
          reverse: q.reverse,
          muteGroup: q.muteGroup,
          gain: q.gain,
          pitch: q.pitch,
          start,
          end,
          custom: q.custom,
        };
        if (mode) {
          d.mode = mode;
          if (mode !== "loop") d.latch = false;
        }
        if (typeof a.latch === "boolean") {
          d.latch = a.latch;
          if (a.latch) d.mode = "loop";
        }
        if (typeof a.reverse === "boolean") d.reverse = a.reverse;
        if (gain !== undefined) d.gain = gain;
        if (pitch !== undefined) d.pitch = Math.round(pitch);
        if (mg !== undefined) d.muteGroup = Math.round(mg);
        if (typeof a.name === "string") d.name = a.name.slice(0, 12);
        perf.restore(q, d, q.buffer);
        if (bus) buses.setWhere(q.id, WHERE.indexOf(bus) as Where);
        if (a.sidechain_key === true) buses.setKeyPad(q.id);
        if (a.sidechain_key === false && buses.keyPad.value === q.id) buses.setKeyPad(null);
        return ok(padInfo(q));
      },
    ),

    tool(
      "set_bus",
      `Effects of the four buses. bus 1 or 2: effect ${FX_NAMES.join("|")}|off picks the one effect it holds (off bypasses it, a delay or reverb tail is cut); bus 3 is a glue compressor and bus 4 lo-fi (switch with on). knobs is 3 numbers 0-1 for the bus's current effect (null leaves one). muted true stops feeding bus 1 or 2 so its tail rings out while dry hits continue. Returns all four buses with knob labels and shown values.`,
      schema(
        {
          bus: { type: "integer", enum: [1, 2, 3, 4] },
          effect: { enum: [...FX_NAMES, "off"] },
          on: { type: "boolean" },
          knobs: { type: "array", items: { type: ["number", "null"] }, minItems: 1, maxItems: 3 },
          muted: { type: "boolean" },
        },
        ["bus"],
      ),
      (a) => {
        const b = need(a.bus as number | undefined, "bus") as BusNo;
        if (![1, 2, 3, 4].includes(b)) throw new Bad("bus must be 1, 2, 3 or 4");
        const fx = oneOf(a, "effect", [...FX_NAMES, "off"] as const);
        if (fx && b > 2) throw new Bad("effect can only be chosen on bus 1 and 2 (bus 3 is the glue compressor, bus 4 lo-fi: use on)");
        if (typeof a.muted === "boolean" && b > 2) throw new Bad("muted works on bus 1 and 2 only");
        if (fx === "off") buses.on[b - 1]!.value = false;
        else if (fx) {
          buses.fxIdx[(b - 1) as 0 | 1].value = FX_NAMES.indexOf(fx);
          buses.on[b - 1]!.value = true;
        }
        if (typeof a.on === "boolean") buses.on[b - 1]!.value = a.on;
        if (typeof a.muted === "boolean") buses.muted[(b - 1) as 0 | 1].value = a.muted;
        if (Array.isArray(a.knobs))
          a.knobs.forEach((v, i) => {
            if (v === null) return;
            if (typeof v !== "number" || v < 0 || v > 1) throw new Bad("knobs values must be numbers 0-1 or null");
            buses.setKnobAt(b, b > 2 ? 0 : buses.fxIdx[(b - 1) as 0 | 1].value, i as 0 | 1 | 2, v);
          });
        buses.selected.value = b;
        return ok(busView());
      },
    ),

    tool(
      "set_routing",
      "routing serial (BUS 1 feeds BUS 2) or parallel (both go on to BUS 3); dry_join before_bus3 (the DRY pads pass through BUS 3 and 4) or after_bus4. Switching is click-free while playing.",
      schema({ routing: { enum: ["serial", "parallel"] }, dry_join: { enum: ["before_bus3", "after_bus4"] } }),
      (a) => {
        const r = oneOf(a, "routing", ["serial", "parallel"] as const);
        const j = oneOf(a, "dry_join", ["before_bus3", "after_bus4"] as const);
        if (r) buses.routing.value = r;
        if (j) buses.dryJoin.value = j === "before_bus3" ? "pre" : "post";
        return ok({ routing: buses.routing.value, dryJoin: buses.dryJoin.value === "pre" ? "before_bus3" : "after_bus4" });
      },
    ),

    tool(
      "set_sidechain",
      "The pad that ducks BUS 2: pad (null for none), on, depth_db 0-24, release_s 0.05-0.6, threshold_db -36..0 (the key's level that triggers the duck). The key pad's own sound plays on its bus as usual; BUS 2 dips under it.",
      schema({
        pad: { type: ["string", "null"] },
        on: { type: "boolean" },
        depth_db: { type: "number" },
        release_s: { type: "number" },
        threshold_db: { type: "number" },
      }),
      (a) => {
        if (a.pad === null) buses.setKeyPad(null);
        else if (a.pad !== undefined) buses.setKeyPad(padOf(a.pad).id);
        if (typeof a.on === "boolean") buses.duckOn.value = a.on;
        const d = num(a, "depth_db", 0, 24);
        const r = num(a, "release_s", 0.05, 0.6);
        const t = num(a, "threshold_db", -36, 0);
        if (d !== undefined) buses.depth.value = Math.round(d);
        if (r !== undefined) buses.release.value = r;
        if (t !== undefined) buses.threshold.value = Math.round(t);
        return ok({
          on: buses.duckOn.value,
          keyPad: buses.keyPad.value,
          depthDb: buses.depth.value,
          releaseS: buses.release.value,
          thresholdDb: buses.threshold.value,
        });
      },
    ),

    tool(
      "write_pattern",
      'Write one of the 16 patterns. rows maps a pad id to a step string or an array of velocities 0-1. A string has one char per 16th step: "." rest, "x" hit (0.8), "X" accent (1.0), digits 1-9 a velocity (9 = loudest); "|" is ignored (bar marks). Up to bars*16 steps; shorter is padded with rests. bars 1-4. By default the whole pattern is replaced (clear true) so rows not listed are emptied; clear false merges the rows into what is there. Example: {"pattern":1,"bars":1,"rows":{"A-1":"X...x...X...x...","A-5":"..x...x...x...x."}}. Returns the pattern as written.',
      schema(
        {
          pattern: { type: "integer", minimum: 1, maximum: PATTERNS },
          bars: { type: "integer", minimum: 1, maximum: MAX_BARS },
          rows: { type: "object", additionalProperties: { oneOf: [{ type: "string" }, { type: "array", items: { type: "number" } }] } },
          clear: { type: "boolean" },
        },
        ["pattern"],
      ),
      (a) => {
        const pat = patOf(a.pattern);
        const bars = num(a, "bars", 1, MAX_BARS);
        if (bars !== undefined) player.setBars(pat, Math.round(bars));
        const len = player.patterns[pat]!.bars * BAR;
        const rows = (a.rows ?? {}) as Record<string, unknown>;
        const parsed = Object.entries(rows).map(([id, v]) => {
          const q = padOf(id);
          const vel = new Array<number>(len).fill(0);
          const src = typeof v === "string" ? [...v.replace(/[|\s]/g, (c) => (c === "|" ? "" : "."))] : Array.isArray(v) ? v : null;
          if (!src) throw new Bad(`row ${id} must be a string or an array of velocities`);
          if (src.length > len)
            throw new Bad(`row ${id} has ${src.length} steps but the pattern has ${len} (${len / BAR} bar${len > BAR ? "s" : ""}); set bars first`);
          src.forEach((c, i) => {
            if (typeof c === "number") {
              if (!(c >= 0 && c <= 1)) throw new Bad(`row ${id}: velocities must be 0-1`);
              vel[i] = c;
            } else if (c === "x") vel[i] = 0.8;
            else if (c === "X") vel[i] = 1;
            else if (/^[1-9]$/.test(c)) vel[i] = Number(c) / 9;
            else if (c !== "." && c !== "-" && c !== "_") throw new Bad(`row ${id}: unknown step character "${c}"`);
          });
          return [q.id, vel] as const;
        });
        if (a.clear !== false) player.clear(pat);
        for (const [id, vel] of parsed) {
          player.clearRow(pat, id);
          vel.forEach((v, i) => v > 0 && player.setStep(pat, id, i, v));
        }
        return ok(patternView(pat));
      },
    ),

    tool(
      "read_pattern",
      "A pattern as step strings per pad (same notation as write_pattern; X accent, x hit, 1-9 velocity), or every pattern that holds notes when pattern is left out.",
      schema({ pattern: { type: "integer" } }),
      (a) =>
        ok(
          a.pattern === undefined
            ? Array.from({ length: PATTERNS }, (_, i) => i)
                .filter((i) => !player.isEmpty(i))
                .map(patternView)
            : patternView(patOf(a.pattern)),
        ),
    ),

    tool(
      "copy_pattern",
      "Copy pattern `from` onto pattern `to` (replacing it).",
      schema({ from: { type: "integer" }, to: { type: "integer" } }, ["from", "to"]),
      (a) => {
        player.copy(patOf(a.from, "from"), patOf(a.to, "to"));
        return ok(patternView(patOf(a.to, "to")));
      },
    ),

    tool(
      "set_chain",
      "The chain: up to 16 patterns (1-16, repeats allowed) played in order, then round again. [] clears it. Start it with transport play_chain.",
      schema({ patterns: { type: "array", items: { type: "integer" }, maxItems: 16 } }, ["patterns"]),
      (a) => {
        const ps = need(a.patterns as unknown[] | undefined, "patterns");
        if (ps.length > 16) throw new Bad("a chain holds at most 16 patterns");
        const ids = ps.map((v) => patOf(v, "patterns[]"));
        player.chain.value = ids;
        player.rev.value++;
        return ok({ chain: ids.map((i) => i + 1) });
      },
    ),

    tool(
      "switch_pattern",
      "Choose the pattern that plays: while playing, queued to the next bar line, or immediately (at the next step, same place in the bar) with immediate true. Stopped: it is what the next play starts. Ends any chain.",
      schema({ pattern: { type: "integer" }, immediate: { type: "boolean" } }, ["pattern"]),
      (a) => {
        const pat = patOf(a.pattern);
        player.editPat.value = pat;
        player.request(pat, a.immediate === true);
        return ok({
          pattern: pat + 1,
          mode: player.playing ? (a.immediate === true ? "immediate" : "next bar line") : "on next play",
          queued: player.queued()?.pat,
        });
      },
    ),

    tool(
      "transport",
      "action play (the selected pattern from its start), play_chain (the chain from its first pattern) or stop. Playing needs the page's audio to be running.",
      schema({ action: { enum: ["play", "play_chain", "stop"] } }, ["action"]),
      async (a) => {
        const act = oneOf(a, "action", ["play", "play_chain", "stop"] as const);
        if (act === "stop") {
          player.stop();
          return ok({ transport: "stopped" });
        }
        const blocked = await audioBlockedResult(ctx);
        if (blocked) return blocked;
        if (act === "play_chain") {
          const ch = player.chain.value;
          if (!ch.length) return bad("the chain is empty: call set_chain first");
          player.editPat.value = ch[0]!;
          player.request(ch[0]!, false, 0);
        }
        if (!player.playing) await player.start();
        return ok({ transport: "playing", pattern: player.editPat.value + 1, chain: player.chain.value.map((c) => c + 1) });
      },
    ),

    tool(
      "set_tempo",
      "Tempo bpm 40-200 and swing percent 50-75 (50 straight). Either may be left out.",
      schema({ bpm: { type: "number" }, swing: { type: "number" } }),
      (a) => {
        const bpm = num(a, "bpm", 40, 200);
        const sw = num(a, "swing", 50, 75);
        if (bpm !== undefined) player.setTempo(bpm);
        if (sw !== undefined) player.setSwing(sw);
        return ok({ tempo: player.tempo.value, swing: player.swing.value });
      },
    ),

    tool(
      "skipback_info",
      "What the always-on master capture holds: seconds, the bar length at the current tempo, and the last whole bars with their levels (end_back 0 is the newest whole bar, 1 the one before it, ...). Use it to find the best bar, then skipback_save.",
      schema({}),
      () => {
        const bar = sb.barFrames();
        const end0 = sb.endFrame();
        const avail = Math.max(0, Math.floor((end0 - Math.max(sb.first, sb.head - sb.cap)) / bar));
        const bars = Array.from({ length: Math.min(avail, 16) }, (_, i) => {
          const m = measure(sb.extract(end0 - (i + 1) * bar, end0 - i * bar), sr);
          return { endBack: i, peakDbFS: m.peakDbFS, rmsDbFS: m.rmsDbFS, onsets: m.onsetsSeconds.length, silent: m.silent };
        });
        return ok({
          tempo: player.tempo.value,
          barSeconds: bar / sr,
          secondsHeld: sb.held / sr,
          barsAvailable: avail,
          transport: player.playing ? "playing" : "stopped",
          bars,
        });
      },
    ),

    tool(
      "skipback_save",
      "Keep whole bars of the captured master on a pad (as a latched loop): `bars` long (default the skip-back mark, 2 bars), ending end_back_bars before the newest whole bar (0 = the newest). Snapped to bars at the current tempo. Replaces the pad's sound.",
      schema({ pad: PAD_ID, bars: { type: "integer", minimum: 1, maximum: 16 }, end_back_bars: { type: "integer", minimum: 0, maximum: 15 } }, [
        "pad",
      ]),
      (a) => {
        const r = capture.skipSave(padOf(a.pad), { bars: num(a, "bars", 1, 16), endBack: num(a, "end_back_bars", 0, 15) });
        if (r.error) return bad(r.error.toLowerCase());
        return ok({ saved: padInfo(padOf(a.pad)), bars: r.bars, frames: r.frames, peakDbFS: dbOf(r.peak!) });
      },
    ),

    tool(
      "chop",
      "Chop a pad's sound (its region) into slices and put each slice on consecutive pads: mode equal with slices 2|4|8|16, or auto (transients; sensitivity 0-1, higher finds more). Slices go to the pads after the chopped one, or from to_pad on; they REPLACE whatever those pads held. Each slice plays sample-exact. Returns the pads written with start frame and length.",
      schema({ pad: PAD_ID, mode: { enum: ["equal", "auto"] }, slices: { enum: [2, 4, 8, 16] }, sensitivity: { type: "number" }, to_pad: PAD_ID }, [
        "pad",
        "mode",
      ]),
      (a) => {
        const r = capture.chopPad(padOf(a.pad), {
          mode: oneOf(a, "mode", ["equal", "auto"] as const)!,
          n: num(a, "slices", 2, 16),
          sens: num(a, "sensitivity", 0, 1),
          to: a.to_pad ? padOf(a.to_pad) : undefined,
        });
        return r.error ? bad(r.error.toLowerCase()) : ok(r);
      },
    ),

    tool(
      "resample",
      "Record the master (every bus, what is playing now) for 1, 2 or 4 bars into a pad as a latched loop. While the transport plays the take starts on the next bar line; stopped, at once. Waits until the take is saved (up to bars*bar + one bar). Needs sound: a silent take is not saved.",
      schema({ pad: PAD_ID, bars: { enum: [1, 2, 4] } }, ["pad"]),
      async (a) => {
        const blocked = await audioBlockedResult(ctx);
        if (blocked) return blocked;
        const q = padOf(a.pad);
        const bars = a.bars ?? 2;
        if (bars !== 1 && bars !== 2 && bars !== 4) throw new Bad("bars must be 1, 2 or 4");
        const r = await capture.resamplePad(q, bars);
        return r.error ? bad(r.error.toLowerCase()) : ok({ saved: padInfo(q), bars: r.bars, frames: r.frames, peakDbFS: dbOf(r.peak!) });
      },
    ),

    tool(
      "save_project",
      "Save the whole project (all pads' audio including takes and slices, modes, buses, effect settings, routing, sidechain, patterns, chain, tempo, swing) in the browser; the page restores it after a reload.",
      schema({}),
      async () => {
        const bytes = await project.save();
        return ok({ savedBytes: bytes, saved: await project.saved() });
      },
    ),

    tool("load_project", "Open the project last saved in the browser (stops playback; replaces the device's state).", schema({}), async () => {
      const s = await project.load();
      return s
        ? ok({ loaded: true, savedAt: s.doc.savedAt, tempo: s.doc.tempo, customPads: s.doc.pads.filter((q) => q.custom).map((q) => q.id) })
        : bad("no saved project");
    }),

    tool(
      "play_pad",
      "Play one pad through its bus and the master, and measure what comes out of the device: peak, RMS, loudness, how many ms after the call it starts, how long it sounds, its onsets. Proves a single pad sounds. hold_ms is how long a gate or loop pad is held down (default 500); seconds is the measuring window (default sound length + 0.4). Needs the page's audio to be running. If the transport is playing, the measure includes it.",
      schema({ pad: PAD_ID, velocity: { type: "number" }, hold_ms: { type: "number" }, seconds: { type: "number" } }, ["pad"]),
      async (a) => {
        const blocked = await audioBlockedResult(ctx);
        if (blocked) return blocked;
        const q = padOf(a.pad);
        if (!q.buffer) return bad(`${q.id} is empty (the stems may still be decoding: gb_status stemsLoaded)`);
        const vel = num(a, "velocity", 0.05, 1) ?? 1;
        const hold = num(a, "hold_ms", 20, 8000) ?? 500;
        const natural = ((q.end - q.start) * (q.buffer.length / q.buffer.sampleRate)) / 2 ** (q.pitch / 12);
        const secs = num(a, "seconds", 0.2, 20) ?? Math.min(q.mode === "oneshot" ? natural + 0.4 : hold / 1000 + 0.5, 12);
        let when = 0;
        const { f0, ch } = await capturing(
          secs,
          () => {
            const v = perf.play(q, vel);
            when = v?.when ?? ctx.currentTime;
            if (v && q.mode !== "oneshot") setTimeout(() => (q.latch ? undefined : v.stop()), hold);
          },
          () => {
            if (q.latch) perf.stopAll();
          },
        );
        const m = measure(ch, sr);
        return ok({
          pad: q.id,
          bus: WHERE[buses.destination(q.id)],
          mode: q.mode,
          velocity: vel,
          startedAtMsAfterCall: Math.round(((when * sr - f0) / sr) * 1e4) / 10,
          transportWasPlaying: player.playing,
          ...m,
        });
      },
    ),

    tool(
      "listen",
      "Measure what the device is playing now for `seconds` (1-30): peak, RMS, loudness, onset times, a 250 ms level envelope, silence. play true starts the transport (the selected pattern, or the chain with chain true) for the measure and stops it after. This is the live master, after all buses and the limiter.",
      schema({ seconds: { type: "number" }, play: { type: "boolean" }, chain: { type: "boolean" } }),
      async (a) => {
        const blocked = await audioBlockedResult(ctx);
        if (blocked) return blocked;
        const secs = num(a, "seconds", 1, 30) ?? 4;
        const started = a.play === true && !player.playing;
        if (started && a.chain === true) {
          const ch = player.chain.value;
          if (!ch.length) return bad("the chain is empty");
          player.editPat.value = ch[0]!;
          player.request(ch[0]!, false, 0);
        }
        const { ch } = await capturing(
          secs,
          async () => {
            if (started) await player.start();
          },
          () => started && player.stop(),
        );
        return ok({ transportStartedByCall: started, ...measure(ch, sr) });
      },
    ),

    tool(
      "render",
      "Render the project offline (a second copy of the whole graph, deterministic, no audio output needed) for `seconds` (0.5-60) and measure it like listen. Without pad: the chain (or the selected pattern, looped) from its first step at the current tempo. With pad: one hit of that pad alone at `velocity` (a single-pad check through its bus and the master). Does not disturb playback.",
      schema({ seconds: { type: "number" }, pad: PAD_ID, velocity: { type: "number" } }),
      async (a) => {
        const secs = num(a, "seconds", 0.5, 60) ?? 8;
        const only = a.pad ? { pad: padOf(a.pad).id, velocity: num(a, "velocity", 0.05, 1) ?? 1 } : undefined;
        if (!p.stemsLoaded()) return bad("the stems are still decoding; try again in a few seconds");
        const ch = await renderProject(perf, snapshot({ ...p, resampleBars: () => capture.rs.bars.value }).doc, secs, only);
        return ok({ offline: true, ...(only ? { pad: only.pad } : { chain: player.chain.value.map((c) => c + 1) }), ...measure(ch, sr) });
      },
    ),
  ];
  return tools;
}

/**
 * Open the MCP bridge to the relay (`node packages/mcp/dist/cli.js --port <port>`). The page opts in with `?mcp` (port 7777) or `?mcp=<port>`:
 * without a server the bridge would retry in the background and log a failed WebSocket each time.
 */
export function openAgentBridge(parts: AgentParts): { close(): void } | null {
  const q = new URLSearchParams(location.search);
  if (!q.has("mcp")) return null;
  const port = Number(q.get("mcp")) || 7777;
  const bridge = connectMcpBridge(agentTools(parts), `ws://127.0.0.1:${port}`, { audio: parts.gb.core.context });
  return bridge;
}
