// Presets and scenes: the glue between the shell's (disabled) preset and scene controls, the pedal board and the engine.
import "./presets.css";
import type { RigHandle } from "./shell";
import type { Rig } from "./engine/rig";
import type { Board } from "./engine/board";
import type { PedalType } from "./engine/pedals";
import { loadSession, loadStore, saveSession, saveStore, type PresetData, type PresetStore, type SceneMap } from "./engine/presets";

export interface PresetsDeps {
  rig: RigHandle;
  audio: Rig;
  board: Board;
  enqueue: <T>(fn: () => Promise<T> | T) => Promise<T>;
  /** Called with a short label when a preset or scene switch is committed (used by the live click measurement). */
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function setupPresets({ rig, audio, board, enqueue }: PresetsDeps) {
  const store: PresetStore = loadStore();
  let index = store.current;
  let scenes: (SceneMap | null)[] = [null, null, null, null];
  let scene: number | null = null;
  let name = store.presets[index]?.name ?? "Preset";

  const ampParams = audio.amp.params as unknown as Record<string, { value: number } | undefined>;

  /** The whole rig as data, read from the shell (which mirrors every control) with the scene table. */
  function capture(): PresetData {
    const st = rig.getState();
    const pedals: PresetData["pedals"] = {};
    for (const c of st.chain) {
      const p = st.pedals[c.id]!;
      pedals[c.id] = { on: p.on, knobs: Object.fromEntries(Object.entries(p.knobs).map(([n, k]) => [n, k.value])) };
    }
    return {
      name,
      chain: st.chain.map((c) => c.type as PedalType),
      pedals,
      amp: Object.fromEntries(Object.entries(st.amp).map(([n, k]) => [n, k.value])),
      mic: { x: st.mic.x, y: st.mic.y },
      input: { gain: st.input.gain, gate: st.input.gate },
      scenes: clone(scenes),
      scene,
    };
  }

  const orderIds = (): string[] => {
    const byFx = new Map([...board.effects].map(([id, fx]) => [fx, id]));
    return board.chain.cells.effects.value.map((fx) => byFx.get(fx)!).filter(Boolean);
  };

  /** Switches the whole rig to `p`: shell first (no events), then the engine in one queued pass. Existing pedals keep their state; only values that changed move. */
  async function apply(p: PresetData): Promise<void> {
    const prev = rig.getState();
    const sceneMap = p.scene !== null ? p.scenes[p.scene] : null;
    const wantOn = (t: string) => sceneMap?.[t] ?? p.pedals[t]?.on ?? true;
    name = p.name;
    scenes = clone(p.scenes);
    scene = p.scene !== null && p.scenes[p.scene] ? p.scene : null;

    rig.setChain(p.chain);
    for (const t of p.chain) {
      for (const [n, v] of Object.entries(p.pedals[t]!.knobs)) rig.setKnob(t, n, { value: v });
      rig.setBypass(t, wantOn(t));
    }
    for (const [n, v] of Object.entries(p.amp)) rig.setKnob("amp", n, { value: v });
    rig.setMic({ x: p.mic.x, y: p.mic.y });
    rig.setInput({ gain: p.input.gain, gate: p.input.gate });
    const st = rig.getState();

    await enqueue(async () => {
      const had = new Set(board.effects.keys());
      for (const id of [...had]) if (!p.chain.includes(id as PedalType)) board.remove(id);
      let order = orderIds().filter((id) => p.chain.includes(id as PedalType));
      for (let i = 0; i < p.chain.length; i++) {
        const id = p.chain[i]!;
        if (order[i] === id) continue;
        if (order.includes(id)) {
          board.move(id, i);
          order = order.filter((x) => x !== id);
          order.splice(i, 0, id);
        } else {
          const knobs = p.pedals[id]!.knobs;
          const fx = await board.prepare(id as PedalType, knobs);
          board.add(id, fx, i, !wantOn(id));
          order.splice(i, 0, id);
        }
      }
      for (const id of p.chain) {
        if (!had.has(id)) continue; // just built from the preset's knobs
        for (const [n, v] of Object.entries(p.pedals[id]!.knobs)) {
          if (prev.pedals[id]?.knobs[n]?.value !== v) board.knob(id, id as PedalType, n, v);
        }
        board.bypass(id, !wantOn(id));
      }
      for (const [n, v] of Object.entries(p.amp)) {
        const param = ampParams[n];
        if (param) param.value = v;
      }
      audio.cab.params.position.value = st.mic.position;
      audio.stage.params.gain.value = p.input.gain;
      audio.stage.params.threshold.value = p.input.gate;
    });
  }

  async function applyScene(i: number): Promise<void> {
    const s = scenes[i];
    if (!s) return;
    for (const c of rig.getState().chain) {
      if (c.id in s) {
        rig.setBypass(c.id, s[c.id]!);
        board.bypass(c.id, !s[c.id]);
      }
    }
    scene = i;
    refresh();
    persist();
  }

  function sceneFromNow(): SceneMap {
    return Object.fromEntries(rig.getState().chain.map((c) => [c.id, rig.getState().pedals[c.id]!.on]));
  }

  // ---- the top bar's preset and scene controls -------------------------------------------------------------
  const presetBox = document.querySelector<HTMLElement>(".preset")!;
  const sceneBox = document.querySelector<HTMLElement>(".scenes")!;
  sceneBox.title = "Click to switch scenes. Click an empty scene to store the current pedal on/off states; Shift-click to overwrite.";
  const [prevBtn, nextBtn, saveBtn] = presetBox.querySelectorAll<HTMLButtonElement>("button");
  const nameEl = presetBox.querySelector<HTMLElement>(".name")!;
  const addBtn = document.createElement("button");
  addBtn.className = "add";
  addBtn.textContent = "＋";
  addBtn.title = "Save as new preset";
  addBtn.setAttribute("aria-label", "Save as new preset");
  saveBtn!.after(addBtn);
  saveBtn!.title = "Save to the current preset";
  const sceneBtns = [...sceneBox.querySelectorAll<HTMLButtonElement>("button")];

  const sameAsSaved = () => {
    const a = capture();
    const b = store.presets[index];
    if (!b) return false;
    // while a scene drives the pedal switches, those switches are not an edit; a pedal that is not on the chain is not either
    // (a stored preset keeps the knobs of all seven pedals, the rig only reports the ones on the floor)
    const norm = (p: PresetData, ignoreOn: boolean) =>
      JSON.stringify(
        { ...p, scene: 0, name: "", pedals: p.chain.map((id) => [id, ignoreOn ? { knobs: p.pedals[id]!.knobs } : p.pedals[id]]) },
        (_k, x) => (typeof x === "number" ? Math.round(x * 1e6) / 1e6 : x),
      );
    return norm(a, scene !== null) === norm(b, scene !== null);
  };
  function refresh(): void {
    nameEl.innerHTML = `${esc(name)}<small>${index + 1} / ${store.presets.length}${sameAsSaved() ? "" : '<span class="dirty">● modified</span>'}</small>`;
    sceneBtns.forEach((b, i) => {
      b.classList.toggle("empty", !scenes[i]);
      b.setAttribute("aria-pressed", String(scene === i));
    });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  function persist(): void {
    clearTimeout(timer);
    timer = setTimeout(() => {
      saveSession({ version: 1, index, rig: capture() });
      refresh();
    }, 250);
  }
  const persistNow = () => {
    clearTimeout(timer);
    saveSession({ version: 1, index, rig: capture() });
    refresh();
  };

  async function select(i: number): Promise<void> {
    const n = store.presets.length;
    index = ((i % n) + n) % n;
    store.current = index;
    saveStore(store);
    await apply(clone(store.presets[index]!));
    persistNow();
    rig.toast(`Preset: ${name}`);
  }

  prevBtn!.addEventListener("click", () => void select(index - 1));
  nextBtn!.addEventListener("click", () => void select(index + 1));
  saveBtn!.addEventListener("click", () => {
    store.presets[index] = capture();
    store.current = index;
    const ok = saveStore(store);
    persistNow();
    rig.toast(ok ? `Saved: ${name}` : "Could not save (browser storage is blocked)");
  });
  addBtn.addEventListener("click", () => {
    name = `Preset ${store.presets.length + 1}`;
    store.presets.push(capture());
    index = store.presets.length - 1;
    store.current = index;
    const ok = saveStore(store);
    persistNow();
    rig.toast(ok ? `Saved as: ${name}` : "Could not save (browser storage is blocked)");
  });
  nameEl.addEventListener("dblclick", () => {
    const next = window.prompt("Preset name", name);
    if (next && next.trim()) {
      name = next.trim().slice(0, 24);
      persistNow();
    }
  });
  sceneBtns.forEach((b, i) =>
    b.addEventListener("click", (ev) => {
      if (!scenes[i] || ev.shiftKey) {
        scenes[i] = sceneFromNow();
        scene = i;
        rig.toast(`Scene S${i + 1} stored the current pedal on/off states`);
        refresh();
        persist();
      } else void applyScene(i);
    }),
  );

  // any hand edit makes the rig "modified" and ends the scene
  rig.on("knob", persist);
  rig.on("mic", persist);
  rig.on("input", persist);
  rig.on("bypass", () => {
    scene = null;
    persist();
  });
  rig.on("chain", () => {
    scene = null;
    persist();
  });

  /** Saves the rig under `as` (an existing name is overwritten, a new name appended) and makes it the current preset. */
  function saveAs(as: string): { index: number; created: boolean } {
    name = as.trim().slice(0, 24) || name;
    const at = store.presets.findIndex((p) => p.name === name);
    const created = at < 0;
    index = created ? store.presets.length : at;
    store.presets[index] = capture();
    store.current = index;
    saveStore(store);
    persistNow();
    return { index, created };
  }

  /** Stores a scene in slot `i` (0..3): the given pedal-id -> on map, or the pedal switches as they are now. */
  function storeScene(i: number, map?: SceneMap): SceneMap {
    const m = map ?? sceneFromNow();
    scenes[i] = m;
    scene = i;
    refresh();
    persist();
    return m;
  }

  return {
    capture,
    apply,
    saveAs,
    storeScene,
    persistNow,
    applyScene,
    select,
    /** The first state of the page: the session saved at the last change (survives a reload), else the current preset. */
    async init(): Promise<void> {
      const session = loadSession();
      if (session) {
        index = Math.min(session.index, store.presets.length - 1);
        await apply(session.rig);
      } else await apply(clone(store.presets[index]!));
      refresh();
    },
    get state() {
      return { index, name, scene, scenes: clone(scenes), presets: store.presets.map((p) => p.name), modified: !sameAsSaved() };
    },
    store,
  };
}
