import { audibleLagBeats, audibleBeat } from "../../audible-position";
import { orderedLaneTracks } from "../arrange/arrange-ctx";
import { cell, effect, untracked } from "@audiorective/core";
import { sessionFor } from "@audiorective/daw/project";
import type { ProjectTrack } from "@audiorective/daw/project";
import { MidiRecorder } from "@audiorective/midi/web";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t as tr, type MsgId } from "../../i18n";
import { trackColor } from "../../colors";
import { barStartBeat } from "../../layout";
import { toast } from "../record/toast";
import { attachSlider, spawn } from "../../motion";
import { captureScenes } from "./capture";
import { getLiveKeyboard } from "./keyboard";
import "./session.css";

type Launcher = App["ws"]["cells"]["session"]["value"];
type Quantize = Launcher["quantize"]["value"];

const QUANTIZE_CHOICES: Array<{ value: Quantize; label: MsgId | string }> = [
  { value: "1m", label: "session.quantize.1m" },
  { value: "2n", label: "1/2" },
  { value: "4n", label: "1/4" },
  { value: "none", label: "session.quantize.none" },
];
const LENGTH_CHOICES: Array<{ bars: number; label: MsgId }> = [
  { bars: 1, label: "session.length.1" },
  { bars: 2, label: "session.length.2" },
  { bars: 4, label: "session.length.4" },
  { bars: 0, label: "session.length.0" },
];

/** Page state that outlives the grid's DOM (a view switch re-mounts the grid). */
/** A tap on a mouse key lasts a few ms; keep every recorded note long enough to be heard and edited. */
const MIN_NOTE_BEATS = 0.25;
const chosenQuantize = cell<Quantize>("1m");
const takeBars = cell(2);
/** 片段播放: true loops a launched clip, false plays it once and the track returns to Arrangement when it ends. */
const clipLoop = cell(true);
interface SlotRec {
  trackId: string;
  sceneId: string;
  phase: "waiting" | "recording";
  stop(): void;
  cancel(): void;
}
const slotRec = cell<SlotRec | null>(null);

export function mountSession(root: HTMLElement, app: App): () => void {
  const d = disposer();
  const ws = app.ws;
  const author = app.author;
  const session = () => sessionFor(app.project);

  // ---------------------------------------------------------------- shell of the view
  const toolbar = h("div", { class: "session-toolbar" });
  const captureBox = h("div", { class: "capture-form", "data-role": "capture-form", hidden: "" });
  const scroller = h("div", { class: "session-scroll" });
  const view = h("div", { class: "session" }, toolbar, captureBox, scroller);
  root.append(view);

  // ---------------------------------------------------------------- launching
  async function ensurePlaying() {
    if (ws.transport.state.value !== "playing") {
      await app.ctx.resume();
      await ws.play(); // a launch made while stopped waits for play
    }
  }
  const launcher = () => ws.cells.session.value;
  /** Apply the chosen play mode to every session clip before a launch (a playing clip keeps its loop until its next wrap). */
  function applyPlayMode() {
    for (const track of Object.values(launcher().tracks))
      for (const clip of track.clips) if (clip && clip.options.value.loop !== clipLoop.value) clip.configure({ loop: clipLoop.value });
  }

  async function launchClip(trackId: string, sceneIndex: number) {
    app.ui.selectedTrackId.value = trackId;
    const lc = launcher().tracks[trackId]?.clips[sceneIndex];
    if (!lc) return;
    await ensurePlaying();
    applyPlayMode();
    lc.launch();
  }
  async function launchScene(index: number) {
    await ensurePlaying();
    applyPlayMode();
    launcher().launchScene(index);
  }

  // ---------------------------------------------------------------- scene management (each one Undo step)
  const sceneCount = () => session().scenes.length;
  function addScene() {
    const n = sceneCount() + 1;
    app.project.edit(tr("session.scene.add.undo"), () => session().addScene({ name: tr("session.scene.defaultName", { n }) }), { author });
  }
  function duplicateScene(id: string) {
    app.project.edit(tr("session.scene.duplicate.undo"), () => session().duplicateScene(id), { author });
  }
  function deleteScene(id: string) {
    const s = session();
    const scene = s.scenes.find((x) => x.id === id);
    if (!scene) return;
    const clips = app.project.tracks.filter((t) => s.clipAt({ trackId: t.id, sceneId: id })).length;
    app.project.edit(tr("session.scene.delete.undo"), () => s.removeScene(id), { author });
    toast(tr("session.scene.deleted", { name: scene.name, n: clips }));
  }
  function renameScene(id: string, name: string) {
    const clean = name.trim();
    const scene = session().scenes.find((x) => x.id === id);
    if (!clean || !scene || clean === scene.name) return;
    app.project.edit(tr("session.scene.rename.undo"), () => session().renameScene(id, clean), { author });
  }

  // ---------------------------------------------------------------- record a slot from the on-screen keyboard
  const rerender = cell(0);
  async function armSlot(trackId: string, sceneId: string) {
    if (slotRec.value) return;
    app.ui.selectedTrackId.value = trackId;
    const live = await getLiveKeyboard(app);
    live.show(trackId);
    await ensurePlaying();
    const recorder = new MidiRecorder(app.ctx, live.keyboard);
    const detach = ws.transport.attach(recorder);
    const bars = takeBars.value;
    const state: SlotRec = {
      trackId,
      sceneId,
      phase: "waiting",
      stop: () => void recorder.stop().catch(() => {}),
      cancel: () => recorder.cancel(),
    };
    slotRec.value = state;
    const watch = effect(() => {
      const s = recorder.cells.state.value;
      if (s === "recording" && slotRec.value === state) slotRec.value = { ...state, phase: "recording" };
    });
    try {
      const take = await recorder.record({ quantize: "1m", length: bars > 0 ? `${bars}m` : undefined });
      const beat0 = take.startBeat ?? 0;
      const barBeats = app.project.meterMap.barBeatsAt(beat0);
      const duration = bars > 0 ? bars * barBeats : Math.max(1, Math.ceil(take.duration / barBeats - 1e-6)) * barBeats;
      if (!take.notes.length) {
        toast(tr("session.rec.noNotes"));
        return;
      }
      const notes = take.notes.map((n) => ({ pitch: n.pitch, velocity: n.velocity, start: n.start, duration: Math.max(n.duration, MIN_NOTE_BEATS) }));
      const track = app.project.tracks.find((t) => t.id === trackId);
      const slot = { trackId, sceneId };
      const clip = app.project.edit(
        tr("session.rec.undo"),
        () => session().setMidiClip(slot, { notes, duration }, { name: tr("session.rec.clipName", { track: track?.name ?? "MIDI" }) }),
        { author },
      );
      await ws.flush();
      const lc = ws.sessionClip(trackId, clip.id);
      lc?.launch();
      toast(tr("session.rec.done", { n: notes.length, track: track?.name ?? "" }));
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        console.error(err);
        toast(tr("session.rec.failed", { error: err instanceof Error ? err.message : String(err) }));
      }
    } finally {
      watch();
      detach();
      recorder.dispose();
      slotRec.value = null;
    }
  }

  // ---------------------------------------------------------------- toolbar
  const quantBtns = QUANTIZE_CHOICES.map((c) =>
    h("button", {
      class: "pill sm",
      "data-quantize": c.value,
      text: c.label.includes(".") ? tr(c.label as MsgId) : c.label,
      onclick: () => {
        chosenQuantize.value = c.value;
        launcher().quantize.value = c.value;
      },
    }),
  );
  const lengthBtns = LENGTH_CHOICES.map((c) =>
    h("button", { class: "pill sm", "data-bars": String(c.bars), text: tr(c.label), onclick: () => (takeBars.value = c.bars) }),
  );
  const captureToggle = h("button", { class: "pill sm", "data-role": "capture-toggle", text: tr("session.toolbar.capture") });
  const kbdToggle = h("button", {
    class: "pill sm",
    "data-role": "keyboard-toggle",
    text: tr("session.toolbar.keyboard"),
    onclick: async () => (await getLiveKeyboard(app)).toggle(),
  });
  const modeBtns = [
    { loop: true, label: tr("session.toolbar.loop") },
    { loop: false, label: tr("session.toolbar.once") },
  ].map((c) =>
    h("button", { class: "pill sm", "data-play-mode": c.loop ? "loop" : "once", text: c.label, onclick: () => (clipLoop.value = c.loop) }),
  );
  const modeSeg = h("div", { class: "seg", "data-role": "play-mode", title: tr("session.toolbar.onceTitle") }, ...modeBtns);
  d.add(attachSlider(modeSeg));
  const backBtn = h("button", {
    class: "pill sm",
    "data-role": "return-arrangement",
    text: tr("session.toolbar.back"),
    title: tr("session.toolbar.backTitle"),
    onclick: () => launcher().stopAll(),
  });
  d.add(
    effect(() => {
      const loop = clipLoop.value;
      modeBtns.forEach((b) => b.setAttribute("aria-pressed", String((b.dataset.playMode === "loop") === loop)));
    }),
  );
  d.add(
    effect(() => {
      const lau = launcher();
      backBtn.toggleAttribute("disabled", !lau.playing.value.length);
    }),
  );
  const quantSeg = h("div", { class: "seg" }, ...quantBtns);
  const lengthSeg = h("div", { class: "seg" }, ...lengthBtns);
  d.add(attachSlider(quantSeg));
  d.add(attachSlider(lengthSeg));
  toolbar.append(
    h("div", { class: "tb-group" }, h("span", { class: "section-label" }, tr("session.toolbar.quantize")), quantSeg),
    h("span", { class: "tb-sep" }),
    h("div", { class: "tb-group" }, h("span", { class: "section-label" }, tr("session.toolbar.clipPlayback")), modeSeg),
    h("span", { class: "tb-sep" }),
    backBtn,
    h("button", {
      class: "pill sm",
      "data-role": "stop-all",
      text: tr("session.toolbar.stopAll"),
      title: tr("session.toolbar.stopAllTitle"),
      onclick: () => launcher().stopAll({ quantize: "none" }),
    }),
    h("button", {
      class: "pill sm",
      "data-role": "cancel-queued",
      text: tr("session.toolbar.cancelQueued"),
      onclick: () => launcher().cancelQueued(),
    }),
    h("span", { class: "tb-sep" }),
    h("button", { class: "pill sm", "data-role": "add-scene", text: tr("session.toolbar.addScene"), onclick: addScene }),
    h("span", { class: "spacer" }),
    h("div", { class: "tb-group" }, h("span", { class: "section-label" }, tr("session.toolbar.recLength")), lengthSeg),
    kbdToggle,
    captureToggle,
  );
  d.add(
    effect(() => {
      const q = chosenQuantize.value;
      quantBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.quantize === q)));
      const bars = takeBars.value;
      lengthBtns.forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.bars) === bars)));
    }),
  );

  // ---------------------------------------------------------------- capture-to-arrangement form
  const chain = cell<string[]>([]);
  const startBar = cell(1);
  const captureNote = h("div", { class: "capture-note", "data-role": "capture-result" });
  captureToggle.addEventListener("click", () => {
    const open = captureBox.hidden;
    captureBox.hidden = !open;
    captureToggle.setAttribute("aria-pressed", String(open));
    if (open) {
      const p = app.project;
      const endBeat = p.tempoMap.secondsToBeat(ws.duration);
      startBar.value = Math.max(1, p.meterMap.beatToBar(endBeat - 1e-6).bar + 1);
      captureNote.textContent = "";
    }
  });
  const chainEl = h("div", { class: "chain", "data-role": "chain" });
  const sceneAdders = h("div", { class: "chain-adders" });
  const barInput = h("input", {
    class: "bar-input",
    type: "number",
    min: "1",
    "data-role": "capture-start",
    onchange: (e: Event) => (startBar.value = Math.max(1, Math.floor(Number((e.target as HTMLInputElement).value) || 1))),
  }) as HTMLInputElement;
  const goBtn = h("button", {
    class: "pill sm primary",
    "data-role": "capture-run",
    text: tr("session.capture.go"),
    onclick: () => {
      const ids = chain.value;
      if (!ids.length) return toast(tr("session.capture.empty"));
      const p = app.project;
      const before = p.tracks.reduce((n, t) => n + t.clips.length, 0);
      const startBeat = barStartBeat(p, startBar.value);
      const endBeat = captureScenes(p, ids, startBeat, tr("session.capture.undo"), author);
      const after = p.tracks.reduce((n, t) => n + t.clips.length, 0);
      const endBar = p.meterMap.beatToBar(endBeat - 1e-6).bar;
      const names = ids.map((id) => session().scenes.find((s) => s.id === id)?.name ?? "?").join(" → ");
      captureNote.textContent = tr("session.capture.done", { names, from: startBar.value, to: endBar, n: after - before });
      toast(captureNote.textContent);
    },
  });
  captureBox.append(
    h("span", { class: "label-sm" }, tr("session.capture.order")),
    chainEl,
    h("span", { class: "label-sm" }, tr("session.capture.add")),
    sceneAdders,
    h("span", { class: "label-sm" }, tr("session.capture.startBar")),
    barInput,
    goBtn,
    h("button", { class: "pill sm", text: tr("session.capture.clear"), onclick: () => (chain.value = []) }),
    h("button", {
      class: "pill sm",
      "data-role": "to-arrange",
      text: tr("session.capture.toArrange"),
      onclick: () => (app.ui.view.value = "arrange"),
    }),
    captureNote,
  );
  d.add(
    effect(() => {
      const scenes = session().scenes;
      const ids = chain.value;
      barInput.value = String(startBar.value);
      chainEl.replaceChildren(
        ...(ids.length
          ? ids.map((id, i) =>
              h("button", {
                class: "chip",
                title: tr("session.capture.remove"),
                text: `${scenes.find((s) => s.id === id)?.name ?? "?"} ✕`,
                onclick: () => (chain.value = ids.filter((_, j) => j !== i)),
              }),
            )
          : [h("span", { class: "muted" }, tr("session.capture.none"))]),
      );
      sceneAdders.replaceChildren(
        ...scenes.map((s) =>
          h("button", {
            class: "pill sm",
            "data-scene-add": s.id,
            text: tr("session.capture.addChip", { name: s.name }),
            onclick: () => (chain.value = [...chain.value, s.id]),
          }),
        ),
      );
    }),
  );

  // ---------------------------------------------------------------- the clip grid
  let stateStops: Array<() => void> = [];
  let raf = 0;
  /** ids drawn last time, so only genuinely new clips / scenes spawn (null = first draw: nothing spawns). */
  let prevSlots: Set<string> | null = null;
  let prevScenes: Set<string> | null = null;
  const bars: Array<{ slot: HTMLElement; trackId: string; index: number; beats: number }> = [];

  function renderGrid() {
    stateStops.forEach((s) => s());
    stateStops = [];
    bars.length = 0;
    rerender.value; // a manual refresh after edits
    const project = app.project;
    const s = session();
    const scenes = s.scenes;
    const tracks = orderedLaneTracks(project).filter((t): t is ProjectTrack => t.kind === "midi" || t.kind === "audio");
    const lau = launcher();
    const rec = slotRec.value;
    // reading each slot here makes the grid re-render when a clip is added, cleared or moved
    const slotClip = (t: ProjectTrack, sceneId: string) => s.clipAt({ trackId: t.id, sceneId });
    const clipsGrid: Array<Array<ReturnType<typeof slotClip>>> = scenes.map((sc) => tracks.map((t) => slotClip(t, sc.id)));
    const colors = tracks.map((t) => trackColor(project, t.id));
    const names = clipsGrid.map((row) => row.map((c) => (c ? (project.clipName(c.id) ?? "") : "")));

    untracked(() => {
      const grid = h("div", {
        class: "grid",
        style: { gridTemplateColumns: `152px repeat(${tracks.length}, minmax(84px, 1fr))`, minWidth: `${152 + tracks.length * 90}px` },
      });
      // header row
      grid.append(h("div", { class: "corner" }, h("span", { class: "label-sm" }, tr("session.grid.scene"))));
      tracks.forEach((t, ti) => {
        const color = colors[ti]!;
        const head = h(
          "div",
          { class: "track-head", "data-track": t.id, style: `--c:${color}` },
          h("div", { class: "edge" }),
          h("span", { class: "num" }, String(ti + 1)),
          h("span", { class: "name", title: t.name }, t.name),
          h("button", {
            class: "stop-btn",
            title: tr("session.grid.stopTrack", { name: t.name }),
            "data-role": "track-stop",
            onclick: (e: Event) => {
              e.stopPropagation();
              lau.tracks[t.id]?.stop();
            },
          }),
        );
        head.addEventListener("click", () => (app.ui.selectedTrackId.value = t.id));
        stateStops.push(
          effect(() => {
            head.classList.toggle("selected", app.ui.selectedTrackId.value === t.id);
            head.classList.toggle("live", !!lau.tracks[t.id]?.playing.value);
          }),
        );
        grid.append(head);
      });
      // scene rows
      scenes.forEach((sc, si) => {
        const nameEl = h("span", { class: "scene-name", title: tr("session.grid.rename") }, sc.name);
        nameEl.addEventListener("dblclick", () => {
          const input = h("input", { class: "scene-input", value: sc.name }) as HTMLInputElement;
          nameEl.replaceWith(input);
          input.focus();
          input.select();
          let done = false;
          const finish = (commit: boolean) => {
            if (done) return;
            done = true;
            if (commit) renameScene(sc.id, input.value);
            if (input.isConnected) input.replaceWith(nameEl);
          };
          input.addEventListener("keydown", (e) => {
            e.stopPropagation();
            if (e.key === "Enter") finish(true);
            else if (e.key === "Escape") finish(false);
          });
          input.addEventListener("blur", () => finish(true));
        });
        const sceneHead = h(
          "div",
          { class: "scene-head", "data-scene": sc.id },
          h("button", {
            class: "scene-play",
            title: tr("session.grid.launchScene", { name: sc.name }),
            "data-role": "scene-launch",
            onclick: () => void launchScene(si),
          }),
          nameEl,
          h(
            "span",
            { class: "scene-actions" },
            h("button", {
              class: "tiny-btn",
              title: tr("session.grid.duplicateScene"),
              "data-role": "scene-duplicate",
              text: "⧉",
              onclick: () => duplicateScene(sc.id),
            }),
            h("button", {
              class: "tiny-btn",
              title: tr("session.grid.deleteScene"),
              "data-role": "scene-delete",
              text: "✕",
              onclick: () => deleteScene(sc.id),
            }),
          ),
        );
        grid.append(sceneHead);
        tracks.forEach((t, ti) => {
          const clip = clipsGrid[si]![ti];
          const color = colors[ti]!;
          if (!clip) {
            const empty = h("div", { class: "slot empty", "data-track": t.id, "data-scene": sc.id, style: `--c:${color}` });
            const armed = rec && rec.trackId === t.id && rec.sceneId === sc.id;
            if (armed) {
              empty.classList.add("armed");
              empty.dataset.phase = rec.phase;
              empty.append(
                h("span", { class: "rec-dot on" }),
                h("span", { class: "slot-name" }, rec.phase === "waiting" ? tr("session.grid.waiting") : tr("session.grid.recording")),
              );
              empty.addEventListener("click", () => (rec.phase === "recording" ? rec.stop() : rec.cancel()));
            } else if (t.kind === "midi") {
              empty.append(
                h("button", {
                  class: "rec-dot",
                  title: tr("session.grid.recordSlot", { name: t.name }),
                  "data-role": "slot-record",
                  onclick: (e: Event) => {
                    e.stopPropagation();
                    void armSlot(t.id, sc.id);
                  },
                }),
              );
            }
            grid.append(empty);
            return;
          }
          const play = h("span", { class: "slot-play" });
          const bar = h("span", { class: "slot-progress" });
          const slot = h(
            "div",
            {
              class: "slot",
              "data-track": t.id,
              "data-scene": sc.id,
              "data-clip": clip.id,
              "data-state": "idle",
              style: `--c:${color}`,
              title: tr("session.grid.launchClip", { name: names[si]![ti] || t.name }),
            },
            play,
            h("span", { class: "slot-name" }, names[si]![ti] || `${t.name} ${si + 1}`),
            bar,
          );
          if (clip.kind === "audio" && clip.warp) {
            // a warped clip follows the song tempo in the Session too: the same mark as on the timeline, and the mode for scripts and tests
            slot.dataset.warp = clip.warp.mode;
            slot.insertBefore(
              h(
                "span",
                {
                  class: "warp-badge",
                  title: tr(clip.warp.mode === "stretch" ? "arrange.clip.warpBadge.stretch" : "arrange.clip.warpBadge.repitch"),
                },
                "≋",
              ),
              bar,
            );
          }
          slot.addEventListener("click", () => void launchClip(t.id, si));
          // state and progress are read per frame from the live launcher clip (audio and MIDI alike), so a rebuilt launcher clip never leaves a stale cell
          const beats = clip.kind === "midi" || clip.warp ? clip.duration : project.tempoMap.secondsToBeat(clip.duration);
          // Group long loops in powers of two so beat divisions stay legible in narrow cells.
          if (beats > 0) {
            const step = 2 ** Math.max(0, Math.ceil(Math.log2(beats / 16)));
            slot.style.setProperty("--beat-width", (100 * step) / beats + "%");
          }
          bars.push({ slot, trackId: t.id, index: si, beats });
          grid.append(slot);
        });
      });
      scroller.replaceChildren(grid);
      if (!scenes.length)
        scroller.append(
          h(
            "div",
            { class: "empty-state", "data-role": "session-empty" },
            h("strong", {}, tr("session.empty.title")),
            h("span", {}, tr("session.empty.body")),
            h("button", { class: "pill primary", text: tr("session.toolbar.addScene"), onclick: addScene }),
          ),
        );
      else
        scroller.append(
          h(
            "div",
            { class: "session-foot" },
            h("button", { class: "add-row", "data-role": "add-scene-row", text: tr("session.toolbar.addScene"), onclick: addScene }),
            h("span", { class: "hint" }, tr("session.hint.recSlot")),
          ),
        );
      const slotIds = new Set(clipsGrid.flatMap((row) => row.flatMap((c) => (c ? [c.id] : []))));
      const sceneIds = new Set(scenes.map((sc) => sc.id));
      if (prevSlots && prevScenes) {
        for (const el of Array.from(grid.querySelectorAll<HTMLElement>(".slot[data-clip]"))) if (!prevSlots.has(el.dataset.clip!)) spawn(el);
        for (const el of Array.from(grid.querySelectorAll<HTMLElement>(".scene-head[data-scene]"))) if (!prevScenes.has(el.dataset.scene!)) spawn(el);
      }
      prevSlots = slotIds;
      prevScenes = sceneIds;
    });
  }
  d.add(effect(renderGrid));
  d.add(() => stateStops.forEach((s) => s()));
  // keep the chosen quantize on whichever launcher is current (sync() replaces it)
  d.add(
    effect(() => {
      const lau = launcher();
      untracked(() => (lau.quantize.value = chosenQuantize.value));
    }),
  );

  // playback progress inside playing clips (position is not tracked: read per frame)
  const tick = () => {
    const lau = launcher();
    const lagBeats = audibleLagBeats(app);
    // queued cells and the armed record dot blink with the beat itself: on the beat, off on the off-beat (clock-driven, no easing)
    const beatPhase = String(Math.floor(Math.max(0, audibleBeat(app)) * 2) % 2);
    if (view.dataset.beat !== beatPhase) view.dataset.beat = beatPhase;
    for (const b of bars) {
      const lc = lau.tracks[b.trackId]?.clips[b.index];
      let pct = 0;
      const state = lc?.queued.value ? "queued" : lc?.playing.value ? "playing" : "idle";
      if (b.slot.dataset.state !== state) b.slot.dataset.state = state;
      if (lc?.playing.value) {
        const pos = lc.position; // beats since the clip started; loops over its length
        if (typeof pos === "number" && b.beats > 0) {
          const heard = Math.max(0, pos - lagBeats); // what is audible now, not what the scheduler has reached
          pct = ((((heard % b.beats) + b.beats) % b.beats) / b.beats) * 100;
        }
      }
      b.slot.style.setProperty("--played", `${pct}%`);
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  d.add(() => cancelAnimationFrame(raf));

  return () => {
    d.run();
    view.remove();
  };
}
