import { audioBlockedResult, type McpTool, type McpToolResult } from "@audiorective/mcp/page";
import { rackTools as generatedRackTools } from "@audiorective/rack/mcp";
import type { Rack } from "@audiorective/rack";
import { SPECS } from "../modules/specs";
import { emptyPatch, type PatchStore } from "../patch/patch";
import type { PatchFiles } from "../patch/files";
import type { RackEngine } from "../engine/rack-engine";
import { FACTORY } from "../patch/factory";
import { Listener } from "./listen";

/**
 * The agent's tools: the library's `rackTools` (list_module_types, read_patch, add_module, remove_module, connect, disconnect, set_param), whose every edit reaches the
 * store as the same named command the mouse sends (`applyRackEdit`), and what only this app has: where a module sits in the case (`move_module`), the Voices knob
 * (`set_voices`), the global clock, patch files and undo, and the two tools that ask the sound itself (`engine_state`, `listen`).
 * A refused command comes back as an error result with the store's reason. Which tools the library made and which are written here is counted in MCP.md.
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

/** what an agent needs to know about the signals and the case, in the first lines of `list_module_types` */
const NOTES =
  "Signal convention: audio is -5 to +5 V; pitch is 1 V per octave with 0 V = C4; gates and triggers are 0 V low and 10 V high; any output can go to any input; a knob's CV jack adds to it. A feedback loop must pass through an ECHO. Modules sit in a case of two rows (`move_module`); MIDI·CV's jacks are pitch, gate, velocity, trig, bend, mod, ccA and ccB.";

export function rackTools(cx: RackMcpContext): McpTool[] {
  const { store, engine, files } = cx;
  const listener = new Listener(engine, store);
  const mods = () => store.patch.modules.map((m) => `${m.id} (${SPECS[m.type].title})`).join(", ") || "none";

  // a new sample rate makes a new rack, so the library's tools reach it through the engine each time
  const live = new Proxy({} as Rack, { get: (_, key) => (engine.rack as unknown as Record<string | symbol, unknown>)[key] });
  const generated = generatedRackTools(live, {
    notes: NOTES,
    ignore: ["scope"],
    decorate: (view) => {
      const p = store.patch;
      const hints: string[] = [];
      for (const m of p.modules)
        if (m.type === "vca" && (m.values.level ?? 0) < 0.01 && !p.cables.some((c) => c.to.module === m.id && c.to.jack === "cv"))
          hints.push(`${m.id} (VCA) has Level 0 and nothing on its CV jack: it passes no sound. Patch an ENV into CV or raise level.`);
      return {
        name: p.name,
        settings: { tempoBpm: p.settings.tempo, clockRunning: p.settings.clockRun >= 0.5 },
        modules: view.modules.map((m) => ({ ...m, row: store.module(m.id)!.row, slot: store.module(m.id)!.slot, voices: engine.voicesOf(m.id) })),
        cables: p.cables.map((c) => ({
          id: c.id,
          from: `${c.from.module}.${c.from.jack}`,
          to: `${c.to.module}.${c.to.jack}`,
          voices: engine.cableVoices(c),
        })),
        file: { savedPatchId: files.currentId, changedSinceSaved: files.edited },
        history: { canUndo: store.history.canUndo, undoLabel: store.history.undoLabel, canRedo: store.history.canRedo },
        hints,
      };
    },
  });

  /** the patch as `read_patch` shows it, for the tools that replace it */
  const patchData = async () => (await generated.find((t) => t.name === "read_patch")!.call({})).data;

  const tools: McpTool[] = [
    ...generated,
    {
      name: "set_voices",
      description: "How many voices a MIDI·CV module plays at once, 1 to 8 (the Voices knob; more voices cost more CPU). `{module, voices}`.",
      inputSchema: obj({ module: str("a MIDI·CV module id"), voices: num("1 to 8") }, ["module", "voices"]),
      call: async (a) => {
        const { module, voices } = (a ?? {}) as { module?: string; voices?: number };
        const m = module ? store.module(module) : undefined;
        if (!m || m.type !== "midicv") return refuse(`Refused: ${JSON.stringify(module)} is not a MIDI·CV module. The modules are: ${mods()}.`);
        if (typeof voices !== "number" || !Number.isInteger(voices) || voices < 1 || voices > 8)
          return refuse(`Refused: voices must be a whole number from 1 to 8; got ${JSON.stringify(voices)}.`);
        const r = store.dispatch({ type: "setValue", module: m.id, param: "voices", value: voices });
        return r.ok ? text(`${m.id} plays ${voices} voice${voices === 1 ? "" : "s"}.`) : refuse(`Refused: ${r.why}`);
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
        const r = store.dispatch({ type: "moveModule", id, row, slot });
        if (!r.ok) return refuse(`Refused: ${r.why}`);
        const at = store.module(id)!;
        return text(`${id} is now at row ${at.row}, slot ${at.slot}.`, { row: at.row, slot: at.slot });
      },
    },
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
        return json(`Loaded factory patch "${store.patch.name}".`, await patchData());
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
        return json(`Opened "${store.patch.name}".`, await patchData());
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
