import { cell } from "@audiorective/core";
import type { ControlId, Shell } from "./shell";
import {
  applyProject,
  decodeProject,
  downloadProject,
  encodeProject,
  fetchProject,
  pickProjectFile,
  readDoc,
  snapshot,
  storeProject,
  type Snapshot,
} from "./engine/project";
import type { Slab } from "./engine/engine";
import type { PatternPlayer } from "./engine/patterns";
import type { Performer } from "./engine/performer";

const ITEMS = ["SAVE", "LOAD", "EXPORT", "IMPORT"] as const;

type Parts = { gb: Slab; perf: Performer; player: PatternPlayer; resampleBars: () => number };

/**
 * Save and reopen. PITCH/SPEED opens the PROJECT menu (SAVE, LOAD, EXPORT file, IMPORT file: the encoder scrolls, its push runs the row, EXIT leaves);
 * SHIFT + PITCH/SPEED saves at once. The last saved project (IndexedDB) is opened when the page starts.
 */
export function createProjectUi(shell: Shell, parts: Parts, applied: (s: Snapshot) => void) {
  const { gb, perf } = parts;
  const sel = cell(0);
  const say = (m: string, ms = 1400) => shell.screen.popup(m, ms);
  const fmt = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1e3))}KB`);

  const open = (s: Snapshot) => {
    applyProject(parts, s);
    applied(s);
  };
  const save = async () => {
    const bytes = encodeProject(snapshot(parts));
    await storeProject(bytes);
    say(`SAVED ${fmt(bytes.length)}`);
    return bytes.length;
  };
  const loadBytes = async (bytes: Uint8Array) => {
    const s = await decodeProject(bytes, gb.core.context);
    open(s);
    return s;
  };
  const load = async (quiet = false) => {
    const bytes = await fetchProject();
    if (!bytes) {
      if (!quiet) say("NO SAVED PROJECT");
      return null;
    }
    const s = await loadBytes(bytes);
    say(quiet ? "PROJECT OPENED" : "LOADED");
    return s;
  };
  const exportFile = () => {
    const bytes = encodeProject(snapshot(parts));
    downloadProject(bytes, `slab-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.slab`);
    say(`EXPORTED ${fmt(bytes.length)}`);
  };
  const importFile = async () => {
    const bytes = await pickProjectFile();
    if (!bytes) return;
    try {
      await loadBytes(bytes);
      say("IMPORTED");
    } catch (e) {
      say("BAD FILE");
      console.warn("project import failed", e);
    }
  };
  const run = () => void [save, () => load(), exportFile, importFile][sel.value]!();

  return {
    sel,
    save,
    load,
    loadBytes,
    exportFile,
    /** the saved project's size and time, or null */
    async saved() {
      const bytes = await fetchProject();
      return bytes ? { bytes: bytes.length, savedAt: readDoc(bytes).doc.savedAt } : null;
    },
    /** returns true when the key was handled here */
    press(id: ControlId, shift: boolean): boolean {
      if (id === "pitchSpeed") {
        if (shift) void save();
        else perf.screen.value = perf.screen.value === "menu" ? "top" : "menu";
        return true;
      }
      if (perf.screen.value !== "menu") return false;
      if (id === "encoder") return (run(), true);
      return false;
    },
    encoder(d: number): boolean {
      if (perf.screen.value !== "menu") return false;
      sel.value = (sel.value + d + ITEMS.length * 64) % ITEMS.length;
      return true;
    },
    draw(): boolean {
      if (perf.screen.value !== "menu") return false;
      shell.screen.menu({ title: "PROJECT", items: [...ITEMS], selected: sel.value });
      return true;
    },
    lights() {
      shell.light("pitchSpeed", perf.screen.value === "menu" ? "on" : "off");
    },
  };
}
