// Agent tools for the rig (opt-in with ?mcp): read and set the whole rig, presets and scenes, play the test input, and prove it sounds.
// Every result is JSON text in `content`: the bridge does not send `McpToolResult.data` to the agent (see MCP.md).
import { audioBlockedResult, connectMcpBridge, type McpTool, type McpToolResult } from "@audiorective/mcp/page";
import type { RigHandle } from "./shell";
import { AMP, INPUT_KNOBS, PEDALS, PEDAL_TYPES, knobValue, type KnobSpec, type PedalType } from "./shell/defs";
import type { LiveEngine } from "./engine/live";
import { recordOutput } from "./engine/capture";
import type { setupPresets } from "./presets-ui";
import type { PresetData } from "./engine/presets";
import { NOTE_HZ, linToDb, type NoteName } from "./engine/dsp";
import { levels, tone } from "./engine/analyse";
import { compareSources, measureSource, type Source, type TestName } from "./engine/measure-agent";

interface Deps {
  rig: RigHandle;
  e: LiveEngine;
  presets: ReturnType<typeof setupPresets>;
  wake: () => Promise<unknown>;
}

const json = (v: unknown): string => JSON.stringify(v);
const ok = (v: unknown): McpToolResult => ({ content: json(v) });
const fail = (message: string, extra?: Record<string, unknown>): McpToolResult => ({ content: json({ error: message, ...extra }), isError: true });
const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const r1 = (x: number) => Math.round(x * 100) / 100;
const lvl = (lin: number) => (lin > 1e-6 ? r1(linToDb(lin)) : "silent"); // -Infinity is not JSON

const NOTES = Object.keys(NOTE_HZ) as NoteName[];
const knobRange = (s: KnobSpec) => ({ min: s.min, max: s.max, unit: s.unit || "-", default: r1(knobValue(s, s.def)) });
const defaultsOf = (type: PedalType) => Object.fromEntries(PEDALS[type].knobs.map((s) => [s.name, knobValue(s, s.def)]));

/** Checks `values` against the knob ranges; returns the error text or null. Nothing is clamped: the agent is told the range. */
function checkKnobs(owner: string, specs: KnobSpec[], values: Record<string, unknown>): string | null {
  for (const [name, v] of Object.entries(values)) {
    const s = specs.find((x) => x.name === name);
    if (!s) return `${owner}: no knob "${name}". Knobs: ${specs.map((x) => x.name).join(", ")}.`;
    if (typeof v !== "number" || !Number.isFinite(v)) return `${owner}.${name}: must be a number.`;
    if (v < s.min || v > s.max) return `${owner}.${name}: ${v} is outside ${s.min} to ${s.max} ${s.unit || "(no unit)"}; nothing was changed.`;
  }
  return null;
}

const schema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const sourceSchema = {
  type: "object",
  description:
    "Which rig to render: `preset` (name or 1-based number; omit for the rig as it is now) and `scene` (1-4; omit to use the preset's own pedal switches).",
  properties: { preset: { type: ["string", "integer"] }, scene: { type: "integer", minimum: 1, maximum: 4 } },
  additionalProperties: false,
};

export function rigTools({ rig, e, presets, wake }: Deps): McpTool[] {
  const audio = e.rig;

  // ---- reading -----------------------------------------------------------------------------------------------
  function readRig() {
    const st = rig.getState();
    const knobs = (k: Record<string, { value: number; unit: string }>) =>
      Object.fromEntries(Object.entries(k).map(([n, v]) => [n, { value: r1(v.value), unit: v.unit || "-" }]));
    const ps = presets.state;
    return {
      audio: e.context.state,
      input: {
        source: audio.source.value,
        gain_dB: r1(st.input.gain),
        gate_dBFS: st.input.gate <= -90 ? "off" : st.input.gate,
        riffLooping: st.riff,
      },
      chain: st.chain.map((c, i) => ({ position: i + 1, id: c.id, type: c.type, on: st.pedals[c.id]!.on, knobs: knobs(st.pedals[c.id]!.knobs) })),
      notOnTheFloor: PEDAL_TYPES.filter((t) => !st.chain.some((c) => c.id === t)),
      amp: knobs(st.amp),
      cab: {
        micPosition: r1(st.mic.position),
        x: r1(st.mic.x),
        y: r1(st.mic.y),
        meaning: "position 0 = at a cone centre (brighter), 1 = grille edge (darker)",
      },
      preset: {
        index: ps.index + 1,
        name: ps.name,
        modifiedSinceSave: ps.modified,
        count: ps.presets.length,
        scene: ps.scene === null ? null : ps.scene + 1,
      },
      scenes: ps.scenes.map((s, i) => ({
        slot: i + 1,
        on: s
          ? Object.entries(s)
              .filter(([, v]) => v)
              .map(([k]) => k)
          : null,
      })),
      meters: { inputDbfs: lvl(e.inMeter.peak), outputDbfs: lvl(e.outMeter.peak) },
      latencyMs: { processing: r1((e.app.core.latency.value / e.context.sampleRate) * 1000) },
    };
  }

  /** Reads the rig as preset data, lets `fn` change it, and applies it the way a preset switch does (no clicks, edits queued after any pedal still loading). */
  async function mutate(fn: (p: PresetData) => string | null): Promise<McpToolResult> {
    const p = presets.capture();
    const bad = fn(p);
    if (bad) return fail(bad);
    await presets.apply(p);
    presets.persistNow();
    return ok(readRig());
  }

  const resolveSource = (s: unknown): Source | string => {
    const o = rec(s);
    const scene = typeof o.scene === "number" ? o.scene - 1 : null;
    let data: PresetData;
    if (o.preset === undefined) data = presets.capture();
    else {
      const names = presets.state.presets;
      const at = typeof o.preset === "number" ? o.preset - 1 : names.indexOf(String(o.preset));
      const found = presets.store.presets[at];
      if (!found) return `No preset ${JSON.stringify(o.preset)}. Presets: ${names.map((n, i) => `${i + 1} "${n}"`).join(", ")}.`;
      data = JSON.parse(JSON.stringify(found)) as PresetData;
    }
    if (scene !== null && !data.scenes[scene])
      return `Scene ${scene + 1} is empty in ${o.preset === undefined ? "the current rig" : `preset "${data.name}"`}. Stored scenes: ${
        data.scenes
          .map((x, i) => (x ? i + 1 : null))
          .filter(Boolean)
          .join(", ") || "none"
      }.`;
    return { data, scene };
  };
  const testsOf = (v: unknown): TestName[] => {
    const all: TestName[] = ["riff", "harmonics", "echo"];
    return Array.isArray(v) && v.length ? all.filter((t) => v.includes(t)) : all;
  };
  const secondsOf = (v: unknown) => (typeof v === "number" && v >= 2 && v <= 20 ? v : 6);

  const tools: McpTool[] = [
    {
      name: "describe_gear",
      description:
        "What can be set: the ten pedal types and their knobs (min, max, unit, default), the amp knobs, the input knobs, the cab mic, the test notes. Call once; read_rig shows the current values.",
      inputSchema: schema({}),
      call: async () =>
        ok({
          pedals: Object.fromEntries(
            PEDAL_TYPES.map((t) => [t, { about: PEDALS[t].about, knobs: Object.fromEntries(PEDALS[t].knobs.map((s) => [s.name, knobRange(s)])) }]),
          ),
          amp: Object.fromEntries(AMP.knobs.map((s) => [s.name, knobRange(s)])),
          input: Object.fromEntries(INPUT_KNOBS.map((s) => [s.name, knobRange(s)])),
          cab: { position: { min: 0, max: 1, meaning: "0 = cone centre (brighter) .. 1 = grille edge (darker)" } },
          testNotes: NOTES,
          limits: "Each pedal type at most once (id = type). Four scene slots per preset. A scene says which pedals are on.",
        }),
    },
    {
      name: "read_rig",
      description:
        "The whole rig now, as JSON: input source and gain, noise gate, chain in order (each pedal on/off and every knob in its shown unit), amp, cab mic, current preset and scene, the four scene slots, output/input peak meters, audio state.",
      inputSchema: schema({}),
      call: async () => ok(readRig()),
    },

    // ---- setting -----------------------------------------------------------------------------------------------
    {
      name: "set_chain",
      description:
        "Set the pedal order. `order` lists pedal types first to last (signal flows in this order into the amp). Pedals not listed are removed, new ones are added with default knobs and switched on. Sound keeps running without clicks.",
      inputSchema: schema({ order: { type: "array", items: { enum: [...PEDAL_TYPES] }, uniqueItems: true } }, ["order"]),
      call: async (a) => {
        const order = rec(a).order;
        if (!Array.isArray(order) || order.some((t) => !PEDAL_TYPES.includes(t as PedalType)))
          return fail(`order must be a list of: ${PEDAL_TYPES.join(", ")}.`);
        if (new Set(order).size !== order.length) return fail("Each pedal type may appear once.");
        return mutate((p) => {
          for (const t of order as PedalType[]) p.pedals[t] ??= { on: true, knobs: defaultsOf(t) };
          for (const t of Object.keys(p.pedals)) if (!order.includes(t)) delete p.pedals[t];
          p.chain = order as PedalType[];
          return null;
        });
      },
    },
    {
      name: "set_pedals",
      description:
        'Switch pedals on/off and turn their knobs. `pedals` maps a pedal id (its type) to `{ on?: boolean, knobs?: { name: value } }`, values in the unit read_rig/describe_gear shows. Out-of-range values are refused (nothing is clamped). A pedal not on the chain: add it with set_chain first. Example: { "pedals": { "overdrive": { "on": true, "knobs": { "drive": 4 } } } }.',
      inputSchema: schema(
        {
          pedals: {
            type: "object",
            additionalProperties: {
              type: "object",
              properties: { on: { type: "boolean" }, knobs: { type: "object", additionalProperties: { type: "number" } } },
              additionalProperties: false,
            },
          },
        },
        ["pedals"],
      ),
      call: async (a) => {
        const req = rec(rec(a).pedals);
        const onChain = new Set(rig.getState().chain.map((c) => c.id));
        for (const [id, v] of Object.entries(req)) {
          if (!onChain.has(id)) return fail(`"${id}" is not on the chain (on the chain: ${[...onChain].join(", ")}). Use set_chain to add it.`);
          const bad = checkKnobs(id, PEDALS[id as PedalType].knobs, rec(rec(v).knobs));
          if (bad) return fail(bad);
        }
        return mutate((p) => {
          for (const [id, v] of Object.entries(req)) {
            const o = rec(v);
            if (typeof o.on === "boolean") {
              p.pedals[id]!.on = o.on;
              p.scene = null; // a hand edit of a switch ends the scene
            }
            Object.assign(p.pedals[id]!.knobs, rec(o.knobs));
          }
          return null;
        });
      },
    },
    {
      name: "set_amp",
      description: "Set amp knobs: gain 0-10, bass -12..12 dB, middle -10..10 dB, treble -10..10 dB, master 0-10. Only the knobs you pass change.",
      inputSchema: schema(Object.fromEntries(AMP.knobs.map((s) => [s.name, { type: "number", minimum: s.min, maximum: s.max }]))),
      call: async (a) => {
        const v = rec(a);
        const bad = checkKnobs("amp", AMP.knobs, v);
        if (bad) return fail(bad);
        return mutate((p) => {
          Object.assign(p.amp, v);
          return null;
        });
      },
    },
    {
      name: "set_cab",
      description:
        "Move the cab mic: `position` 0 (at a cone centre, brighter, fuller) .. 1 (grille edge, darker, duller). The mic then sits on the line between the cone centres, as the shell's own `position` setter does.",
      inputSchema: schema({ position: { type: "number", minimum: 0, maximum: 1 } }, ["position"]),
      call: async (a) => {
        const pos = rec(a).position;
        if (typeof pos !== "number" || pos < 0 || pos > 1) return fail("position must be a number from 0 to 1.");
        return mutate((p) => {
          p.mic = { x: 0.27 + (pos * 0.45) / 1.6, y: 0.5 }; // the shell's own setMic({ position }) mapping
          return null;
        });
      },
    },
    {
      name: "set_input",
      description:
        "Input gain (-12..24 dB) and noise gate threshold (-90 = off .. -30 dBFS). The live guitar/microphone input cannot be switched on from here (it needs the person's permission in the page); use play_test for the test input.",
      inputSchema: schema({ gain: { type: "number", minimum: -12, maximum: 24 }, gate: { type: "number", minimum: -90, maximum: -30 } }),
      call: async (a) => {
        const v = rec(a);
        const bad = checkKnobs("input", INPUT_KNOBS, v);
        if (bad) return fail(bad);
        return mutate((p) => {
          if (typeof v.gain === "number") p.input.gain = v.gain;
          if (typeof v.gate === "number") p.input.gate = v.gate;
          return null;
        });
      },
    },
    {
      name: "play_test",
      description:
        "Switch the input to the test guitar (a deterministic plucked-string riff and notes) and play: `riff` true/false starts/stops the looping two-bar riff, `pluck` plays one note (or true for the next of the cycle). The page needs one click first if audio is blocked.",
      inputSchema: schema({ riff: { type: "boolean" }, pluck: { oneOf: [{ enum: NOTES }, { const: true }] } }),
      call: async (a) => {
        const v = rec(a);
        const blocked = await audioBlockedResult(e.context);
        if (blocked) return blocked;
        await wake();
        audio.source.value = "test";
        audio.live?.close();
        const cur = rig.getState().input;
        rig.setInput({ source: "test", deviceId: cur.deviceId, gain: cur.gain, gate: cur.gate });
        rig.setInputStatus("Test source", "info");
        if (typeof v.riff === "boolean") {
          rig.setRiff(v.riff);
          audio.test.setRiff(v.riff);
        }
        let plucked: string | null = null;
        if (v.pluck !== undefined) {
          if (v.pluck !== true && !NOTES.includes(v.pluck as NoteName)) return fail(`pluck must be true or one of ${NOTES.join(", ")}.`);
          plucked = audio.test.pluck(v.pluck === true ? undefined : (v.pluck as NoteName));
        }
        return ok({ source: "test", riffLooping: rig.getState().riff, plucked });
      },
    },

    // ---- presets and scenes ------------------------------------------------------------------------------------
    {
      name: "list_presets",
      description: "The saved presets (kept in the browser): number, name, chain, scenes stored. The current one is marked.",
      inputSchema: schema({}),
      call: async () =>
        ok({
          current: presets.state.index + 1,
          presets: presets.store.presets.map((p, i) => ({
            number: i + 1,
            name: p.name,
            chain: p.chain,
            scenesStored: p.scenes.map((s, k) => (s ? k + 1 : null)).filter(Boolean),
          })),
        }),
    },
    {
      name: "load_preset",
      description: "Switch the whole rig to a saved preset (by name or 1-based number) at once, without clicks. Returns the rig as read_rig does.",
      inputSchema: schema({ preset: { type: ["string", "integer"] } }, ["preset"]),
      call: async (a) => {
        const want = rec(a).preset;
        const at = typeof want === "number" ? want - 1 : presets.state.presets.indexOf(String(want));
        if (!presets.store.presets[at])
          return fail(`No preset ${JSON.stringify(want)}. Presets: ${presets.state.presets.map((n, i) => `${i + 1} "${n}"`).join(", ")}.`);
        await presets.select(at);
        return ok(readRig());
      },
    },
    {
      name: "save_preset",
      description:
        "Save the rig as it is now, with its four scene slots, under `name` (max 24 characters). An existing name is overwritten, a new name is added; it becomes the current preset. Saved in the browser; survives a reload.",
      inputSchema: schema({ name: { type: "string", minLength: 1, maxLength: 24 } }, ["name"]),
      call: async (a) => {
        const name = rec(a).name;
        if (typeof name !== "string" || !name.trim()) return fail("name must be a non-empty string.");
        const r = presets.saveAs(name);
        return ok({
          saved: presets.state.name,
          number: r.index + 1,
          created: r.created,
          scenesStored: presets.state.scenes.map((s, i) => (s ? i + 1 : null)).filter(Boolean),
          presets: presets.state.presets,
        });
      },
    },
    {
      name: "list_scenes",
      description: "The four scene slots of the current preset: which pedals each switches on (null = empty), and the active one.",
      inputSchema: schema({}),
      call: async () => {
        const r = readRig();
        return ok({ active: r.preset.scene, scenes: r.scenes });
      },
    },
    {
      name: "store_scene",
      description:
        "Store a scene in slot 1-4 and switch to it. `on` lists the pedal ids that are on in the scene (all other pedals of the chain are off); omit it to store the pedal switches as they are now. Scenes switch only pedals on or off; amp, cab and knobs are shared by all scenes of a preset (so keep the amp gain moderate if one scene should be clean). Scenes belong to the preset: call save_preset afterwards to keep them.",
      inputSchema: schema({ slot: { type: "integer", minimum: 1, maximum: 4 }, on: { type: "array", items: { enum: [...PEDAL_TYPES] } } }, ["slot"]),
      call: async (a) => {
        const v = rec(a);
        const slot = v.slot;
        if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 1 || slot > 4) return fail("slot must be 1, 2, 3 or 4.");
        const chain = rig.getState().chain.map((c) => c.id);
        if (Array.isArray(v.on)) {
          const stray = v.on.filter((id) => !chain.includes(id as string));
          if (stray.length) return fail(`Not on the chain: ${stray.join(", ")}. On the chain: ${chain.join(", ")}.`);
          presets.storeScene(slot - 1, Object.fromEntries(chain.map((id) => [id, (v.on as string[]).includes(id)])));
          await presets.applyScene(slot - 1);
        } else presets.storeScene(slot - 1);
        return ok({ stored: slot, scenes: readRig().scenes });
      },
    },
    {
      name: "switch_scene",
      description: "Switch to scene 1-4 of the current preset at once (the pedal switches change; no clicks). Errors if the slot is empty.",
      inputSchema: schema({ slot: { type: "integer", minimum: 1, maximum: 4 } }, ["slot"]),
      call: async (a) => {
        const slot = rec(a).slot;
        if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 1 || slot > 4) return fail("slot must be 1, 2, 3 or 4.");
        if (!presets.state.scenes[slot - 1])
          return fail(
            `Scene ${slot} is empty. Stored: ${
              presets.state.scenes
                .map((s, i) => (s ? i + 1 : null))
                .filter(Boolean)
                .join(", ") || "none"
            }. Use store_scene.`,
          );
        await presets.applyScene(slot - 1);
        return ok({ scene: slot, chain: readRig().chain.map((c) => ({ id: c.id, on: c.on })) });
      },
    },

    // ---- prove it sounds ---------------------------------------------------------------------------------------
    {
      name: "measure_rig",
      description:
        "Render the rig offline (no audio needs to be running) and return numbers. `riff`: levels (peak/rms dBFS) and tone (brightness centroid Hz, 85% rolloff, power per band) of 6 s of the test riff. `harmonics`: a 220 Hz sine through the rig: harmonic levels and THD percent (how much it distorts). `echo`: a short stab: repeat times, spacing in ms, drop per repeat. Default all three. Takes a few seconds.",
      inputSchema: schema({
        source: sourceSchema,
        tests: { type: "array", items: { enum: ["riff", "harmonics", "echo"] } },
        seconds: { type: "number", minimum: 2, maximum: 20 },
      }),
      call: async (a) => {
        const src = resolveSource(rec(a).source);
        if (typeof src === "string") return fail(src);
        return ok(await measureSource(src, testsOf(rec(a).tests), secondsOf(rec(a).seconds)).then((r) => r.m));
      },
    },
    {
      name: "compare_rigs",
      description:
        "Render two rigs (two scenes, two presets, or a scene against the rig now) on the same test riff, sine and stab, and return both measurements, b minus a, the sample-by-sample difference of the riff renders, and a verdict (DIFFERENT with reasons, or SAME). Use it to prove two scenes or presets sound different.",
      inputSchema: schema(
        {
          a: sourceSchema,
          b: sourceSchema,
          tests: { type: "array", items: { enum: ["riff", "harmonics", "echo"] } },
          seconds: { type: "number", minimum: 2, maximum: 20 },
        },
        ["a", "b"],
      ),
      call: async (x) => {
        const a = resolveSource(rec(x).a);
        if (typeof a === "string") return fail(`a: ${a}`);
        const b = resolveSource(rec(x).b);
        if (typeof b === "string") return fail(`b: ${b}`);
        return ok(await compareSources(a, b, testsOf(rec(x).tests), secondsOf(rec(x).seconds)));
      },
    },
    {
      name: "measure_live",
      description:
        "Record the rig's real output for `seconds` (1-10, default 3) while it plays (call play_test with riff true first) and return levels and tone. Proves the live engine makes the sound the offline numbers describe. Needs audio running.",
      inputSchema: schema({ seconds: { type: "number", minimum: 1, maximum: 10 } }),
      call: async (a) => {
        const blocked = await audioBlockedResult(e.context);
        if (blocked) return blocked;
        const s = typeof rec(a).seconds === "number" ? Math.min(10, Math.max(1, rec(a).seconds as number)) : 3;
        const t = await recordOutput(e, s);
        const from = Math.min(Math.round(0.3 * t.sampleRate), t.y.length >> 1);
        return ok({ seconds: s, riffLooping: rig.getState().riff, levels: levels(t.y, from), tone: tone(t.y, t.sampleRate, from) });
      },
    },
  ];
  return tools;
}

/** `?mcp` connects to ws://127.0.0.1:7777; `?mcp=<port>` picks the port. Returns the bridge, or null when the page was not opened with ?mcp. */
export function connectRigMcp(deps: Deps) {
  const q = new URLSearchParams(location.search);
  if (!q.has("mcp")) return null;
  const port = Number(q.get("mcp")) || 7777;
  const tools = rigTools(deps);
  const bridge = connectMcpBridge(tools, `ws://127.0.0.1:${port}`, {
    audio: deps.e.context,
    onStatus: (connected) => {
      if (connected) deps.rig.toast(`MCP connected (port ${port})`);
    },
  });
  return bridge;
}
