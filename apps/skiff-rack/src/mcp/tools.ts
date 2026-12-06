import { audioBlockedResult, paramTools, type McpTool, type McpToolResult, type ParamLike } from "@audiorective/mcp/page";
import { CATEGORIES, SPECS, formatValue, type JackDef, type ModuleType } from "../modules/specs";
import { emptyPatch, type Command, type JackRef, type PatchStore } from "../patch/patch";
import type { PatchFiles } from "../patch/files";
import type { RackEngine } from "../engine/rack-engine";
import { FACTORY } from "../patch/factory";
import { Listener } from "./listen";

/**
 * The agent's tools. Every edit goes through `PatchStore.dispatch`, the same named commands the mouse uses, and a
 * refused command reaches the agent as an `isError` result carrying the store's own `why`.
 *
 * Which tools the library made and which are written here is counted in MCP.md: `describe_params` and `set_params`
 * come from `paramTools` (over adapters that route a write through `setValue`); `audiorective_status` is added by the
 * relay; the rest are hand-written because they are commands, not params.
 */

export interface RackMcpContext {
  store: PatchStore;
  engine: RackEngine;
  files: PatchFiles;
}

const text = (content: string, data?: unknown): McpToolResult => ({ content, data });
const refuse = (content: string, data?: unknown): McpToolResult => ({ content, isError: true, data });
const json = (lead: string, data: unknown): McpToolResult => ({ content: `${lead}\n${JSON.stringify(data)}`, data });

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
});
const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description });

/** what a jack carries: the spec does not say, so this is a hand-written table (see MCP.md) */
function jackKind(type: ModuleType, j: JackDef): string {
  const id = j.id;
  if (id === "voct") return "pitch CV, 1 V per octave, 0 V = C4";
  if (["gate", "retrig", "reset", "clock", "run", "trig", "eoc", "x1", "x2", "d2", "d4"].includes(id) && !(type === "env" && id === "env"))
    return "gate or trigger, 0 V low and 10 V high";
  if (type === "lfo" && j.dir === "out") return "CV, -5 to +5 V (the LFO is too slow to hear as a tone)";
  if (type === "env" && j.dir === "out") return "CV, 0 to 10 V";
  if (["cv", "cutoff", "reso", "pwm", "rate", "time", "bend", "mod", "vel", "cca", "ccb"].includes(id) || (type === "vco" && id === "fm"))
    return j.dir === "in" ? "CV input (audio rate also works for FM)" : "CV, 0 to 10 V";
  return "audio, -5 to +5 V";
}

const jackInfo = (type: ModuleType, j: JackDef) => ({
  id: j.id,
  label: j.label,
  direction: j.dir,
  polyphony: j.poly || j.voices ? "poly (one channel per voice; a mono cable feeds every voice)" : "mono",
  kind: jackKind(type, j),
});

const ref = (r: JackRef) => `${r.module}.${r.jack}`;
function parseRef(s: unknown, what: string): JackRef | string {
  if (typeof s !== "string" || !/^[^.\s]+\.[^.\s]+$/.test(s))
    return `${what} must be "moduleId.jackId", for example "m3.saw"; got ${JSON.stringify(s)}`;
  const [module, jack] = s.split(".");
  return { module: module!, jack: jack! };
}

export function rackTools(cx: RackMcpContext): McpTool[] {
  const { store, engine, files } = cx;
  const listener = new Listener(engine, store);
  const mods = () => store.patch.modules.map((m) => `${m.id} (${SPECS[m.type].title})`).join(", ") || "none";

  /** run one command; a refusal keeps the store's reason word for word */
  const run = (cmd: Command, ok: (id?: string) => McpToolResult): McpToolResult => {
    const r = store.dispatch(cmd);
    return r.ok ? ok(r.id) : refuse(`Refused: ${r.why}`, { ok: false, why: r.why });
  };

  const patchView = () => {
    const p = store.patch;
    const toOut = new Set<string>();
    // modules that have a path to an OUT module
    const into = new Map<string, string[]>();
    for (const c of p.cables) into.set(c.to.module, [...(into.get(c.to.module) ?? []), c.from.module]);
    const stack = p.modules.filter((m) => m.type === "out").map((m) => m.id);
    while (stack.length) {
      const id = stack.pop()!;
      if (toOut.has(id)) continue;
      toOut.add(id);
      stack.push(...(into.get(id) ?? []));
    }
    const hints: string[] = [];
    if (!p.modules.some((m) => m.type === "out")) hints.push("There is no OUT module: nothing can reach the speakers.");
    const dead = p.modules.filter((m) => m.type !== "out" && m.type !== "scope" && !toOut.has(m.id)).map((m) => `${m.id} (${SPECS[m.type].title})`);
    if (dead.length && p.modules.some((m) => m.type === "out"))
      hints.push(`No cable path from these modules to OUT, so they are not heard: ${dead.join(", ")}.`);
    for (const m of p.modules)
      if (m.type === "vca" && (m.values.level ?? 0) < 0.01 && !p.cables.some((c) => c.to.module === m.id && c.to.jack === "cv"))
        hints.push(`${m.id} (VCA) has Level 0 and nothing on its CV jack: it passes no sound. Patch an ENV into CV or raise level.`);
    return {
      name: p.name,
      settings: { tempoBpm: p.settings.tempo, clockRunning: p.settings.clockRun >= 0.5 },
      modules: p.modules.map((m) => ({
        id: m.id,
        type: m.type,
        title: SPECS[m.type].title,
        row: m.row,
        slot: m.slot,
        voices: engine.voicesOf(m.id),
        values: Object.fromEntries(SPECS[m.type].params.filter((d) => !d.global).map((d) => [d.id, +store.value(m.id, d.id).toFixed(4)])),
      })),
      cables: p.cables.map((c) => ({ id: c.id, from: ref(c.from), to: ref(c.to), voices: engine.cableVoices(c) })),
      file: { savedPatchId: files.currentId, changedSinceSaved: files.edited },
      history: { canUndo: store.history.canUndo, undoLabel: store.history.undoLabel, canRedo: store.history.canRedo },
      hints,
    };
  };

  /** the registry `paramTools` reads: one adapter per knob, keyed "moduleId.knob"; a write is a `setValue` command */
  const registry = () => {
    const reg: Record<string, ParamLike<number>> = {};
    for (const m of store.patch.modules)
      for (const d of SPECS[m.type].params)
        reg[`${m.id}.${d.id}`] = {
          get value() {
            return store.value(m.id, d.id);
          },
          set value(v: number) {
            const r = store.dispatch({ type: "setValue", module: m.id, param: d.id, value: v });
            if (!r.ok) throw new Error(r.why);
          },
          label: `${SPECS[m.type].title} ${d.label} (now ${formatValue(d, store.value(m.id, d.id))})`,
          unit: d.unit,
          scale: d.scale ?? "linear",
          min: d.min,
          max: d.max,
          ...(d.step ? { step: d.step } : {}),
        };
    return reg;
  };
  // the registry changes with the patch, so the generated tools are rebuilt per call and the call is handed to them
  const generated = (name: "describe_params" | "set_params"): McpTool => {
    const seed = paramTools(registry()).find((t) => t.name === name)!;
    return {
      name,
      description:
        name === "describe_params"
          ? "Every knob of every module in the rack, keyed by `moduleId.knob` (for example `m3.cutoff`): label with its current text, current value, min, max, step, unit and scale (linear or log). Generated by the library from the rack's knobs. `read_patch` is shorter when you only need values."
          : 'Set one or several knobs at once: `{ values: { "m3.cutoff": 800, "m4.attack": 0.1 } }`, keys as in `describe_params`. The whole batch is checked first and nothing is written if any value is outside its min..max (nothing is clamped; the error names the range). Generated by the library; each write is an undoable `setValue` command.',
      inputSchema: seed.inputSchema,
      call: (args) =>
        paramTools(registry())
          .find((t) => t.name === name)!
          .call(args),
    };
  };

  const tools: McpTool[] = [
    {
      name: "read_patch",
      description:
        "Read the whole patch: name, tempo and clock, every module (id, type, row and slot, voices, knob values), every cable (id, from, to), whether it is saved, undo state, and `hints` (plain warnings such as a module with no path to OUT). Ids are what the other tools take: modules `m1`, cables `c7`; a jack is written `moduleId.jackId`.",
      inputSchema: obj({}),
      call: async () => json("Patch as it is now.", patchView()),
    },
    {
      name: "list_module_types",
      description:
        "The 13 module types you can add, each with its jacks (id, label, direction, mono or poly, signal kind) and knobs (id, label, min, max, unit, default, log or linear, which jack modulates it). Call this before add_module and connect.",
      inputSchema: obj({}),
      call: async () =>
        json(
          "Module types. Signal convention: audio is -5 to +5 V; pitch is 1 V per octave with 0 V = C4; gates and triggers are 0 V low and 10 V high; any output can go to any input; a knob's CV jack adds to it. A feedback loop must pass through an ECHO.",
          {
            categories: CATEGORIES,
            types: Object.values(SPECS).map((s) => ({
              type: s.type,
              title: s.title,
              category: s.cat,
              about: s.blurb,
              widthPx: s.width,
              jacks: s.jacks.map((j) => jackInfo(s.type, j)),
              knobs: s.params.map((d) => ({
                id: d.id,
                label: d.label,
                min: d.min,
                max: d.max,
                unit: d.unit,
                default: d.default,
                scale: d.scale === "log" ? "log" : "lin",
                ...(d.step ? { step: d.step } : {}),
                ...(d.cv ? { cvJack: d.cv.jack } : {}),
                ...(d.global ? { note: `this knob is the global ${d.global}; the clock's setting` } : {}),
              })),
            })),
          },
        ),
    },
    {
      name: "add_module",
      description:
        "Add a module. `type` is one of list_module_types (seq vco vcf env vca echo out clock midicv lfo noise mixer scope). Optional `row` (0 or 1), `slot` (place in the row, 0 is left) and `values` (knob ids to values, checked against each knob's range). Without row and slot it goes to the first free space. Returns the new module id.",
      inputSchema: obj(
        {
          type: str("module type"),
          row: num("0 or 1"),
          slot: num("position in the row, 0 first"),
          values: { type: "object", description: "knob id to value", additionalProperties: { type: "number" } },
        },
        ["type"],
      ),
      call: async (a) => {
        const { type, row, slot, values } = (a ?? {}) as { type?: string; row?: number; slot?: number; values?: Record<string, number> };
        const spec = SPECS[type as ModuleType];
        if (!type || !spec)
          return refuse(`Refused: there is no module type ${JSON.stringify(type)}. The types are: ${Object.keys(SPECS).join(", ")}.`);
        for (const [k, v] of Object.entries(values ?? {})) {
          const d = spec.params.find((x) => x.id === k && !x.global);
          if (!d)
            return refuse(
              `Refused: ${spec.title} has no knob ${JSON.stringify(k)}. Its knobs are: ${spec.params
                .filter((x) => !x.global)
                .map((x) => x.id)
                .join(", ")}.`,
            );
          if (typeof v !== "number" || !Number.isFinite(v) || v < d.min || v > d.max)
            return refuse(
              `Refused: ${spec.title} ${k} must be a number from ${d.min} to ${d.max} (${d.unit}); got ${JSON.stringify(v)}. Nothing is clamped.`,
            );
        }
        if (row !== undefined && row !== 0 && row !== 1) return refuse(`Refused: row must be 0 or 1 (the case has two rows); got ${row}.`);
        return run({ type: "addModule", moduleType: spec.type, row, slot, values }, (id) => {
          const m = store.module(id!)!;
          return json(`Added ${spec.title} as ${id} (row ${m.row}, slot ${m.slot}).`, {
            id,
            row: m.row,
            slot: m.slot,
            jacks: spec.jacks.map((j) => `${id}.${j.id} (${j.dir})`),
          });
        });
      },
    },
    {
      name: "remove_module",
      description: "Remove a module by id. Its cables go with it. Undoable.",
      inputSchema: obj({ id: str("module id such as m3") }, ["id"]),
      call: async (a) => {
        const id = (a as { id?: string } | null)?.id ?? "";
        if (!store.module(id)) return refuse(`Refused: there is no module ${JSON.stringify(id)}. The modules are: ${mods()}.`);
        const gone = store.patch.cables.filter((c) => c.from.module === id || c.to.module === id).map((c) => c.id);
        return run({ type: "removeModule", id }, () =>
          text(`Removed ${id}${gone.length ? ` and its cables ${gone.join(", ")}` : ""}.`, { removedCables: gone }),
        );
      },
    },
    {
      name: "move_module",
      description:
        "Move a module to a row (0 or 1) and a slot (its place in that row, 0 first). Modules already there shift right; one that no longer fits in the row moves on to the next. Refused when the case has no room.",
      inputSchema: obj({ id: str("module id"), row: num("0 or 1"), slot: num("position in the row") }, ["id", "row", "slot"]),
      call: async (a) => {
        const { id, row, slot } = (a ?? {}) as { id?: string; row?: number; slot?: number };
        if (!id || !store.module(id)) return refuse(`Refused: there is no module ${JSON.stringify(id)}. The modules are: ${mods()}.`);
        if (typeof row !== "number" || typeof slot !== "number") return refuse("Refused: row and slot must both be numbers.");
        return run({ type: "moveModule", id, row, slot }, () => {
          const m = store.module(id)!;
          return text(`${id} is now at row ${m.row}, slot ${m.slot}.`, { row: m.row, slot: m.slot });
        });
      },
    },
    {
      name: "connect",
      description:
        'Patch a cable from an output jack to an input jack, each written "moduleId.jackId" (for example from "m2.saw" to "m3.in"). Several cables may leave one output; several may enter one input (they add). Refused with the reason when a jack is missing, the direction is wrong, the cable already exists, or it would close a feedback loop with no ECHO in it. Returns the cable id.',
      inputSchema: obj({ from: str('output jack, "m2.saw"'), to: str('input jack, "m3.in"') }, ["from", "to"]),
      call: async (a) => {
        const { from, to } = (a ?? {}) as { from?: unknown; to?: unknown };
        const f = parseRef(from, "from"),
          t = parseRef(to, "to");
        if (typeof f === "string") return refuse(`Refused: ${f}.`);
        if (typeof t === "string") return refuse(`Refused: ${t}.`);
        return run({ type: "connect", from: f, to: t }, (id) => text(`Connected ${ref(f)} to ${ref(t)} as cable ${id}.`, { id }));
      },
    },
    {
      name: "disconnect",
      description: "Remove one cable by its id (from read_patch or connect).",
      inputSchema: obj({ id: str("cable id such as c7") }, ["id"]),
      call: async (a) => {
        const id = (a as { id?: string } | null)?.id ?? "";
        if (!store.patch.cables.some((c) => c.id === id))
          return refuse(
            `Refused: there is no cable ${JSON.stringify(id)}. The cables are: ${store.patch.cables.map((c) => c.id).join(", ") || "none"}.`,
          );
        return run({ type: "disconnect", id }, () => text(`Removed cable ${id}.`));
      },
    },
    generated("describe_params"),
    generated("set_params"),
    {
      name: "set_clock",
      description:
        "The global clock: `tempo` in BPM (20 to 400) and/or `run` (true starts, false stops the clock; CLOCK, SEQ and LFO modules that follow it start and stop with it). Give either or both.",
      inputSchema: obj({ tempo: num("BPM, 20 to 400"), run: { type: "boolean", description: "true to run the clock, false to stop it" } }),
      call: async (a) => {
        const { tempo, run: go } = (a ?? {}) as { tempo?: number; run?: boolean };
        if (tempo === undefined && go === undefined) return refuse("Refused: give `tempo`, `run` or both.");
        if (tempo !== undefined && (typeof tempo !== "number" || !Number.isFinite(tempo) || tempo < 20 || tempo > 400))
          return refuse(`Refused: tempo must be a number from 20 to 400 BPM; got ${JSON.stringify(tempo)}. Nothing is clamped.`);
        if (go !== undefined && typeof go !== "boolean") return refuse("Refused: run must be true or false.");
        if (tempo !== undefined) store.dispatch({ type: "setSetting", key: "tempo", value: tempo });
        if (go !== undefined) store.dispatch({ type: "setSetting", key: "clockRun", value: go ? 1 : 0 });
        const s = store.patch.settings;
        return text(`Clock is ${s.clockRun >= 0.5 ? "running" : "stopped"} at ${s.tempo} BPM.`, { tempo: s.tempo, running: s.clockRun >= 0.5 });
      },
    },
    {
      name: "list_patches",
      description: "The factory patches (id, name, what it does) and the patches saved in this browser (id, name, when).",
      inputSchema: obj({}),
      call: async () =>
        json("Patches you can load.", {
          factory: FACTORY.map((f) => ({ id: f.id, name: f.name, about: f.blurb })),
          saved: files.list().map((e) => ({ id: e.id, name: e.name, savedAt: new Date(e.savedAt).toISOString() })),
          open: { name: store.patch.name, savedPatchId: files.currentId, changedSinceSaved: files.edited },
        }),
    },
    {
      name: "load_factory_patch",
      description: "Replace the patch with a factory patch (ids from list_patches: bass, pad, drone, bleeps, keys). Undoable.",
      inputSchema: obj({ id: str("factory patch id") }, ["id"]),
      call: async (a) => {
        const id = (a as { id?: string } | null)?.id ?? "";
        if (!FACTORY.some((f) => f.id === id))
          return refuse(`Refused: there is no factory patch ${JSON.stringify(id)}. The factory patches are: ${FACTORY.map((f) => f.id).join(", ")}.`);
        files.openFactory(id);
        return json(`Loaded factory patch "${store.patch.name}".`, patchView());
      },
    },
    {
      name: "new_patch",
      description: "Start from an empty rack (no modules, no cables, tempo 120). Optional `name`. Undoable.",
      inputSchema: obj({ name: str("patch name") }),
      call: async (a) => {
        const name = ((a as { name?: string } | null)?.name ?? "Untitled").toString();
        // through the file layer, so the open patch is no longer tied to an earlier saved patch (a plain loadPatch command would leave Save pointing at it)
        const r = files.importText(JSON.stringify(emptyPatch(name.trim() || "Untitled")), "new patch");
        return r.ok ? text(`The rack is empty and named "${store.patch.name}".`) : refuse(`Refused: ${r.why}`);
      },
    },
    {
      name: "save_patch",
      description:
        "Save the patch in this browser under `name`. Never overwrites: a name that is taken gets a number after it. Returns the saved id for load_patch.",
      inputSchema: obj({ name: str("patch name") }, ["name"]),
      call: async (a) => {
        const name = (a as { name?: unknown } | null)?.name;
        if (typeof name !== "string" || !name.trim()) return refuse("Refused: give a non-empty `name`.");
        if (!files.saveAs(name)) return refuse(`Refused: ${files.storageError ?? "the browser would not store the patch"}`);
        return text(`Saved as "${store.patch.name}" with id ${files.currentId}.`, { id: files.currentId, name: store.patch.name });
      },
    },
    {
      name: "load_patch",
      description:
        "Replace the patch with one saved in this browser (ids from list_patches or save_patch). Unsaved changes to the current patch are lost unless you saved them.",
      inputSchema: obj({ id: str("saved patch id") }, ["id"]),
      call: async (a) => {
        const id = (a as { id?: string } | null)?.id ?? "";
        if (!files.list().some((e) => e.id === id))
          return refuse(
            `Refused: no saved patch has id ${JSON.stringify(id)}. Saved: ${
              files
                .list()
                .map((e) => `${e.id} ("${e.name}")`)
                .join(", ") || "none"
            }.`,
          );
        if (!files.open(id)) return refuse("Refused: the saved patch could not be opened (it is damaged or newer than this app).");
        return json(`Opened "${store.patch.name}".`, patchView());
      },
    },
    {
      name: "undo",
      description:
        "Undo the last edit (a knob change, cable, module, load: whatever the person or you did last). Says what it undid, or that there is nothing to undo.",
      inputSchema: obj({}),
      call: async () => {
        const label = store.history.undo();
        return label ? text(`Undid: ${label}.`, { label }) : refuse("Nothing to undo.");
      },
    },
    {
      name: "redo",
      description: "Redo what undo took back.",
      inputSchema: obj({}),
      call: async () => {
        const label = store.history.redo();
        return label ? text(`Redid: ${label}.`, { label }) : refuse("Nothing to redo.");
      },
    },
    {
      name: "engine_state",
      description:
        "Whether the rack can make sound right now: audio context state, sample rate, clock, output peak, underruns, CPU load. If the browser holds audio paused (it does until a person clicks the page, and you cannot do that), this says so and says what to ask the person.",
      inputSchema: obj({}),
      call: async () => {
        const ctx = engine.ctx;
        const blocked = await audioBlockedResult(ctx);
        const s = store.patch.settings;
        const cpu = engine.cpuReport();
        const state = {
          audio: ctx.state,
          sampleRate: ctx.sampleRate,
          clock: { tempoBpm: s.tempo, running: s.clockRun >= 0.5 },
          modules: store.patch.modules.length,
          cables: store.patch.cables.length,
          outputPeak: +engine.outPeak().toFixed(4),
          workletLoadShare: +cpu.load.toFixed(3),
          underrunEvents: cpu.stats?.underrunEvents ?? null,
        };
        const words = blocked
          ? `Audio is ${ctx.state}: the browser keeps sound paused until a person clicks or presses a key on the RACK page, and an agent cannot do that. Nothing is audible and \`listen\` will refuse. Ask the person to click anywhere on the RACK page, then call engine_state again. Editing the patch still works meanwhile.`
          : "Audio is running.";
        return { content: `${words}\n${JSON.stringify(state)}`, data: state };
      },
    },
    {
      name: "listen",
      description:
        "Hear the patch as numbers. Records the output for `ms` (default 500, 100 to 3000) and returns: peak and RMS in dBFS, share of silent 50 ms windows, `sounds` (true when there is real signal), the strongest partials with note names, spectral centroid, energy by band; plus, for every cable, the peak voltage at its source over that time (`carriesSignal`, `varies`). Cables that stay at 0 V show where the signal stops. Needs audio running (see engine_state).",
      inputSchema: obj({ ms: num("listening time in milliseconds, 100 to 3000") }),
      call: async (a) => {
        const raw = (a as { ms?: unknown } | null)?.ms;
        const ms = raw === undefined ? 500 : raw;
        if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 100 || ms > 3000)
          return refuse(`Refused: ms must be a number from 100 to 3000; got ${JSON.stringify(raw)}.`);
        const blocked = await audioBlockedResult(engine.ctx);
        if (blocked) return blocked;
        try {
          const r = await listener.listen(ms);
          const o = r.output;
          const lead = o.sounds
            ? `It sounds: peak ${o.peakDbFS} dBFS, RMS ${o.rmsDbFS} dBFS${o.strongestPartialsHz[0] ? `, strongest partial ${o.strongestPartialsHz[0].hz} Hz (${o.strongestPartialsHz[0].note})` : ""}.`
            : "Silent: no usable signal at the output during this time. See `cables` for where the signal stops.";
          return json(lead, r);
        } catch (e) {
          return refuse(`Could not listen: ${e instanceof Error ? e.message : String(e)}`);
        }
      },
    },
  ];
  return tools;
}
