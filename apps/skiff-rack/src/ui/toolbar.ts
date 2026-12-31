import { SKINS, onSkin as onSkinChange, savedSkin, setSkin, skinName, type SkinId } from "./skins";
import { esc } from "./html";
import { t, tn } from "../i18n";
import type { RackEngine } from "../engine/rack-engine";
import type { PatchStore } from "../patch/patch";
import type { RackView } from "./rack";
import { cableStyle, setCableStyle } from "./cable-style";
import { closePop, openPop } from "./menus";
import { openKnobMenu } from "./knob-menu";
import { SPECS } from "../modules/specs";
import type { Player } from "../play/player";
import type { PatchFiles } from "../patch/files";
import { mountPatchMenu } from "./patch-menu";
import { WavRecording, download } from "../engine/capture";
import { openAudioMenu, type AudioMenuHost } from "./audio-menu";
import { setViewPrefs, viewPrefs } from "./view-prefs";
import { openSettings } from "./settings";

const CARET = `<svg viewBox="0 0 14 14" style="width:10px;height:10px"><path d="M2 4.5h10L7 10.5z"/></svg>`;

/** the toolbar of App.dc.html; controls that belong to a later phase are drawn but inert and say so in their tooltip */
export function mountToolbar(
  bar: HTMLElement,
  store: PatchStore,
  engine: RackEngine,
  view: RackView,
  onSkin: ((id: SkinId) => void) | undefined,
  play: { player: Player; strip: { show(on: boolean): void } } | undefined,
  files: PatchFiles,
  rec: WavRecording,
) {
  bar.className = "bar";
  bar.innerHTML = `
    <span class="brand">RACK</span>
    <div class="sep"></div>
    <div class="tb" id="tb-patch" role="button" tabindex="0" aria-haspopup="menu" aria-expanded="false" title="${esc(t("bar.patch.tip"))}"><span id="tb-name">${store.patch.name}</span><span class="mute" id="tb-edited">&nbsp;</span>${CARET}</div>
    <div class="tb ghost mute" id="tb-undo" role="button" tabindex="0" aria-label="${esc(t("bar.undo"))}" title="${esc(t("bar.undo.none"))}"><svg viewBox="0 0 14 14"><path d="M5.5 2 1.5 5.5l4 3.5V6.6c2.6 0 4.4.9 5.6 3.4-.2-3.6-2.3-5.8-5.6-6z"/></svg></div>
    <div class="tb ghost mute" id="tb-redo" role="button" tabindex="0" aria-label="${esc(t("bar.redo"))}" title="${esc(t("bar.redo.none"))}"><svg viewBox="0 0 14 14"><path d="M8.5 2l4 3.5-4 3.5V6.6c-2.6 0-4.4.9-5.6 3.4.2-3.6 2.3-5.8 5.6-6z"/></svg></div>
    <div style="flex: 1;"></div>
    <div class="tb acc" id="tb-run" role="button" tabindex="0" title="${esc(t("bar.run.tip"))}"><svg viewBox="0 0 14 14"><path d="M3 2l9 5-9 5z"/></svg><span>${esc(t("bar.start"))}</span></div>
    <span class="read" id="tb-tempo" role="slider" tabindex="0" aria-label="${esc(t("bar.tempo"))}" style="cursor: ns-resize; user-select: none; touch-action: none;" title="${esc(t("bar.tempo.tip"))}">${store.patch.settings.tempo}</span><span class="mute" id="tb-clockrun" role="button" tabindex="0" style="cursor: pointer; user-select: none;" title="${esc(t("bar.clockrun.tip"))}">BPM</span>
    <div class="sep"></div>
    <div class="tb" id="tb-rec" role="button" tabindex="0" aria-pressed="false" title="${esc(t("bar.rec.tip"))}"><svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="5"/></svg><span>${esc(t("bar.rec"))}</span></div>
    <div style="flex: 1;"></div>
    <span class="mute" id="tb-cpu-label" role="button" tabindex="0" style="cursor: pointer; user-select: none;">CPU</span><span class="read" id="tb-cpu" role="button" tabindex="0" style="font-size: 16px; cursor: pointer; user-select: none;" aria-haspopup="menu">--</span>
    <span class="mute" id="tb-midi-label" role="button" tabindex="0" style="cursor: pointer; user-select: none;" title="${esc(t("bar.midi.connect"))}">MIDI</span><i id="tb-midi" style="width: 9px; height: 9px; border-radius: 50%; background: var(--ui-mute); opacity: .5;"></i>
    <div class="sep"></div>
    <div class="tb" id="tb-view" role="button" tabindex="0" title="${esc(t("bar.cables.tip"))}"><svg viewBox="0 0 14 14"><path d="M1 9c2.5-5 5-5 6.5-2S11 9 13 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>${esc(t("bar.cables"))}</span>${CARET}</div>
    <div class="tb ghost" id="tb-lock" role="button" tabindex="0" title="${esc(t("bar.lock.tip"))}"><svg viewBox="0 0 14 14"><path d="M4 6V4.5a3 3 0 0 1 6 0V6h1v6.5H3V6zm1.6 0h2.8V4.5a1.4 1.4 0 0 0-2.8 0z"/></svg></div>
    <div class="tb" id="tb-keys" role="button" tabindex="0" aria-pressed="false" title="${esc(t("bar.keys.tip"))}"><svg viewBox="0 0 14 14"><path d="M1 3h12v8H1zm1.2 1.2v5.6h2.2V7.4H3.6V4.2zm3.4 5.6h2.8V7.4H7.6V4.2H6.4v3.2H5.6zm4 0h2.2V4.2h-1.4v3.2h-.8z" fill-rule="evenodd"/></svg><span>${esc(t("bar.keys"))}</span></div>
    <div class="tb" id="tb-skin" role="button" tabindex="0" title="${esc(t("bar.skin.tip"))}"><span id="tb-skin-name"></span>${CARET}</div>
    <div class="tb acc" id="tb-add" role="button" tabindex="0" title="${esc(t("bar.add.tip"))}"><svg viewBox="0 0 14 14"><path d="M6 1.5h2V6h4.5v2H8v4.5H6V8H1.5V6H6z"/></svg><span>${esc(t("bar.add"))}</span></div>
    <div class="tb ghost" id="tb-settings" role="button" tabindex="0" aria-haspopup="dialog" aria-label="${esc(t("bar.settings"))}" title="${esc(t("bar.settings.tip"))}"><svg viewBox="0 0 14 14"><path fill-rule="evenodd" d="M6 1h2l.4 1.6 1.1.5 1.4-.9 1.4 1.4-.9 1.4.5 1.1L13 6v2l-1.6.4-.5 1.1.9 1.4-1.4 1.4-1.4-.9-1.1.5L8 13H6l-.4-1.6-1.1-.5-1.4.9-1.4-1.4.9-1.4-.5-1.1L1 8V6l1.6-.4.5-1.1-.9-1.4 1.4-1.4 1.4.9 1.1-.5zM7 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/></svg></div>`;

  // start / stop
  const run = bar.querySelector<HTMLElement>("#tb-run")!;
  const paint = () => {
    const on = engine.running;
    run.classList.toggle("acc", on); // the design shows the red Stop button while playing
    run.classList.remove("on");
    run.innerHTML = on
      ? `<svg viewBox="0 0 14 14"><rect x="2.5" y="2.5" width="9" height="9" rx="1.5"/></svg><span>${esc(t("bar.stop"))}</span>`
      : `<svg viewBox="0 0 14 14"><path d="M3 2l9 5-9 5z"/></svg><span>${esc(t("bar.start"))}</span>`;
  };
  const toggle = async () => {
    // engine.suspend() holds against autoStart until engine.resume()
    if (engine.running) await engine.suspend();
    else await engine.resume();
    paint();
  };
  run.addEventListener("click", toggle);
  run.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), void toggle()));
  let watched = engine.ctx;
  watched.addEventListener("statechange", paint);
  // a sample-rate change builds a new context: follow it
  engine.onReopen(() => {
    watched.removeEventListener("statechange", paint);
    watched = engine.ctx;
    watched.addEventListener("statechange", paint);
    paint();
  });
  paint();
  // a click with the mouse lets go of the button's focus: Enter then opens the module browser instead of pressing this button again
  bar.addEventListener("click", (e) => {
    const f = document.activeElement as HTMLElement | null;
    if (e.detail > 0 && f?.closest(".tb")) f.blur();
  });

  // Record: the output to a WAV file, with the elapsed time of the audio clock (App.dc.html / AppCables.dc.html)
  const recBtn = bar.querySelector<HTMLElement>("#tb-rec")!;
  const fmtTime = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
  let recTimer = 0;
  const paintRec = () => {
    const on = rec.recording;
    recBtn.style.borderColor = on ? "var(--ui-acc)" : "";
    recBtn.style.color = on ? "var(--ui-acc)" : "";
    recBtn.setAttribute("aria-pressed", String(on));
    recBtn.querySelector("span")!.textContent = on ? t("bar.rec.running", { time: fmtTime(rec.seconds) }) : t("bar.rec");
    recBtn.title = on ? t("bar.rec.stopTip") : t("bar.rec.tip");
  };
  let saving: Promise<void> | null = null;
  const stopRec = (full = false) => (saving ??= saveRec(full).finally(() => (saving = null)));
  const saveRec = async (full: boolean) => {
    if (!rec.recording) return;
    clearInterval(recTimer);
    try {
      const take = await rec.stop();
      const name = `${store.patch.name.replace(/[^\w.-]+/g, "-") || "rack"}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.wav`;
      download(take.blob, name);
      const info = { name, s: take.seconds.toFixed(2), mb: (take.blob.size / 1e6).toFixed(1), khz: take.sampleRate / 1000 };
      const saved = take.dropouts ? t("rec.saved.dropouts", { ...info, n: take.dropouts }) : t("rec.saved", info);
      view.say(full ? `${t("rec.full")} ${saved}` : saved, full ? 15000 : 7000);
    } catch (e) {
      view.say(t("rec.failed", { why: e instanceof Error ? e.message : String(e) }), 7000);
    }
    paintRec();
  };
  const startRec = async () => {
    try {
      await rec.start();
    } catch (e) {
      view.say(t("rec.cannot", { why: e instanceof Error ? e.message : String(e) }), 6000);
      return;
    }
    if (rec.error) view.say(t("rec.problem", { why: rec.error }), 6000);
    recTimer = window.setInterval(paintRec, 250);
    paintRec();
  };
  rec.onFull = () => void stopRec(true);
  const toggleRec = () => void (rec.recording ? stopRec() : startRec());
  recBtn.addEventListener("click", toggleRec);
  recBtn.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), e.stopPropagation(), toggleRec()));
  paintRec();
  (bar as HTMLElement & { stopRecording?: () => Promise<void> }).stopRecording = () => stopRec();

  // CPU: the rack's worklet load as a share of the render thread; click for the per-module list, sample rate and output device
  const cpu = bar.querySelector<HTMLElement>("#tb-cpu")!;
  const cpuLabel = bar.querySelector<HTMLElement>("#tb-cpu-label")!;
  const paintCpu = () => {
    const r = engine.cpuReport();
    const pct = r.load * 100;
    cpu.textContent = engine.running ? `${pct < 9.5 ? pct.toFixed(1).replace(/\.0$/, "") : Math.round(pct)}%` : "--";
    const ps = r.stats;
    cpu.title = cpuLabel.title =
      t("bar.cpu.tip", { pct: pct.toFixed(1) }) +
      " " +
      (ps ? t("bar.cpu.underruns", { n: ps.underrunEvents }) : t("bar.cpu.noUnderruns")) +
      " " +
      t("bar.cpu.click");
  };
  setInterval(paintCpu, 500);
  paintCpu();
  const audioHost: AudioMenuHost = {
    engine,
    say: (m, ms) => view.say(m, ms),
    patch: () => store.patch,
    beforeRebuild: async () => {
      if (rec.recording) {
        view.say(t("audio.recStopped"), 5000);
        await stopRec();
      }
    },
  };
  const openAudio = () => openAudioMenu(cpu, audioHost);
  for (const el of [cpu, cpuLabel]) {
    el.addEventListener("click", (e) => (e.stopPropagation(), openAudio()));
    el.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), e.stopPropagation(), openAudio()));
  }

  // global clock: the tempo readout and the Run light of the BPM label
  const tempo = bar.querySelector<HTMLElement>("#tb-tempo")!;
  const clockRun = bar.querySelector<HTMLElement>("#tb-clockrun")!;
  const tempoDef = SPECS.clock.params.find((d) => d.id === "tempo")!;
  const paintClock = () => {
    const s = store.patch.settings;
    tempo.textContent = String(Math.round(s.tempo));
    tempo.setAttribute("aria-valuenow", String(Math.round(s.tempo)));
    const running = (s.clockRun ?? 1) >= 0.5;
    tempo.style.opacity = clockRun.style.opacity = running ? "" : "0.45";
    clockRun.setAttribute("aria-pressed", String(running));
  };
  const setTempo = (v: number) =>
    store.dispatch({ type: "setSetting", key: "tempo", value: Math.min(tempoDef.max, Math.max(tempoDef.min, Math.round(v * 10) / 10)) });
  let tLast = 0,
    tVal = 0;
  const tMove = (e: PointerEvent) => {
    // one pixel is one BPM; Ctrl a tenth, Shift five times
    tVal += (tLast - e.clientY) * (e.ctrlKey || e.metaKey ? 0.1 : e.shiftKey ? 5 : 1);
    tLast = e.clientY;
    tVal = Math.min(tempoDef.max, Math.max(tempoDef.min, tVal));
    setTempo(tVal);
  };
  const tUp = () => {
    store.history.hold(false);
    document.removeEventListener("pointermove", tMove);
    document.removeEventListener("pointerup", tUp);
  };
  tempo.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    tLast = e.clientY;
    tVal = store.patch.settings.tempo;
    e.preventDefault();
    tempo.focus();
    tUp();
    store.history.hold(true);
    document.addEventListener("pointermove", tMove);
    document.addEventListener("pointerup", tUp);
  });
  tempo.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      setTempo(store.patch.settings.tempo - Math.sign(e.deltaY || e.deltaX) * (e.ctrlKey || e.metaKey ? 0.1 : e.shiftKey ? 10 : 1));
    },
    { passive: false },
  );
  tempo.addEventListener("keydown", (e) => {
    const d = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -1 : 0;
    if (d) (setTempo(store.patch.settings.tempo + d * (e.ctrlKey || e.metaKey ? 0.1 : e.shiftKey ? 10 : 1)), e.preventDefault());
  });
  const typeTempo = (x: number, y: number) =>
    openKnobMenu({ at: { x, y }, moduleType: "clock", def: tempoDef, value: store.patch.settings.tempo, set: setTempo, say: (m) => view.say(m) });
  tempo.addEventListener("dblclick", () => {
    const r = tempo.getBoundingClientRect();
    typeTempo(r.left, r.bottom + 8);
  });
  tempo.addEventListener("contextmenu", (e) => (e.preventDefault(), typeTempo(e.clientX, e.clientY)));
  const toggleClock = () => store.dispatch({ type: "setSetting", key: "clockRun", value: (store.patch.settings.clockRun ?? 1) >= 0.5 ? 0 : 1 });
  clockRun.addEventListener("click", toggleClock);
  clockRun.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), toggleClock()));
  store.subscribe((cmd) => (cmd.type === "setSetting" || cmd.type === "loadPatch") && paintClock());
  paintClock();

  // on-screen keyboard and the MIDI light
  if (play) {
    const keys = bar.querySelector<HTMLElement>("#tb-keys")!;
    let shown = false;
    try {
      shown = localStorage.getItem("rack:keys") === "1";
    } catch {
      /* storage can be blocked */
    }
    const showKeys = (on: boolean) => {
      shown = on;
      keys.classList.toggle("on", on);
      keys.setAttribute("aria-pressed", String(on));
      play.strip.show(on);
      try {
        localStorage.setItem("rack:keys", on ? "1" : "0");
      } catch {
        /* storage can be blocked */
      }
    };
    const flip = () => showKeys(!shown);
    keys.addEventListener("click", flip);
    keys.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), flip()));
    showKeys(shown);

    const dot = bar.querySelector<HTMLElement>("#tb-midi")!;
    const label = bar.querySelector<HTMLElement>("#tb-midi-label")!;
    const paintMidi = () => {
      const names = play.player.inputs;
      const on = names.length > 0;
      dot.style.background = on ? "var(--ui-acc)" : "var(--ui-mute)";
      dot.style.opacity = on ? "1" : ".5";
      dot.dataset.connected = String(names.length);
      const tip = on
        ? t("bar.midi.on", { names: names.join(", ") })
        : play.player.error
          ? t("bar.midi.noAccess", { why: play.player.error })
          : t("bar.midi.none");
      dot.title = label.title = tip;
    };
    const connect = async () => {
      await play.player.open();
      paintMidi();
      if (play.player.error) view.say(t("midi.unavailable", { why: play.player.error }), 6000);
      else if (!play.player.inputs.length) view.say(t("midi.noDevice"), 5000);
      else view.say(t("bar.midi.on", { names: play.player.inputs.join(", ") }), 4000);
    };
    label.addEventListener("click", () => void connect());
    label.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), void connect()));
    play.player.onChange(paintMidi);
    paintMidi();
  }

  // skin menu
  const name = bar.querySelector<HTMLElement>("#tb-skin-name")!;
  let current = savedSkin();
  const apply = (id: SkinId) => {
    current = id;
    setSkin(id);
    name.textContent = skinName(id);
    onSkin?.(id);
  };
  apply(current);
  // a skin chosen in Settings (or anywhere else) moves this button's label too; a new language rebuilds the bar on reload
  onSkinChange((id) => id !== current && apply(id));
  const skinBtn = bar.querySelector<HTMLElement>("#tb-skin")!;
  let pop: HTMLElement | null = null;
  const close = () => {
    pop?.remove();
    pop = null;
  };
  skinBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (pop) return close();
    pop = document.createElement("div");
    pop.className = "pop";
    pop.id = "skin-menu";
    const r = skinBtn.getBoundingClientRect();
    pop.style.cssText = `position: fixed; left: ${r.left}px; top: ${r.bottom + 6}px; z-index: 20; min-width: ${r.width + 40}px;`;
    pop.innerHTML = SKINS.map(
      (s) =>
        `<div class="mi${s.id === current ? " on" : ""}" data-skin="${s.id}" role="menuitem" style="cursor: pointer;"><span>${esc(skinName(s.id))}</span></div>`,
    ).join("");
    pop.addEventListener("click", (ev) => {
      const id = (ev.target as HTMLElement).closest<HTMLElement>("[data-skin]")?.dataset.skin as SkinId | undefined;
      if (id) {
        apply(id);
        close();
      }
    });
    document.body.append(pop);
  });
  document.addEventListener("click", close);

  // the patch name, "edited", Undo, Redo and the patch menu
  mountPatchMenu(bar, store, files, view);

  // + Module
  const add = bar.querySelector<HTMLElement>("#tb-add")!;
  add.addEventListener("click", (e) => {
    e.stopPropagation();
    view.openBrowser();
  });
  add.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), e.stopPropagation(), view.openBrowser()));

  // settings
  const settingsBtn = bar.querySelector<HTMLElement>("#tb-settings")!;
  const openSettingsPanel = () => openSettings({ audio: audioHost, player: play?.player ?? null, files, view });
  settingsBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    openSettingsPanel();
  });
  settingsBtn.addEventListener(
    "keydown",
    (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), e.stopPropagation(), openSettingsPanel()),
  );

  // lock positions
  const lock = bar.querySelector<HTMLElement>("#tb-lock")!;
  const paintLock = () => {
    lock.classList.toggle("on", view.isLocked);
    lock.classList.toggle("ghost", !view.isLocked);
    lock.setAttribute("aria-pressed", String(view.isLocked));
  };
  const toggleLock = () => {
    view.setLocked(!view.isLocked);
    paintLock();
  };
  lock.addEventListener("click", toggleLock);
  lock.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), e.stopPropagation(), toggleLock()));
  paintLock();

  // cables menu: opacity, tension, signal level, clear all (the design has no place for these; see the friction log)
  const viewBtn = bar.querySelector<HTMLElement>("#tb-view")!;
  viewBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    closePop();
    const menu = document.createElement("div");
    menu.id = "cables-menu";
    menu.style.width = "250px";
    const n = store.patch.cables.length;
    menu.innerHTML = `
      <div style="padding: 6px 6px 8px; display: flex; flex-direction: column; gap: 10px;">
        <span class="cap2">${esc(t("bar.cables"))}</span>
        <label style="display: flex; flex-direction: column; gap: 4px;"><span style="display: flex; justify-content: space-between;"><span>${esc(t("cables.opacity"))}</span><span class="mute" id="cm-o"></span></span><input id="cm-opacity" type="range" min="0.2" max="1" step="0.05" style="accent-color: var(--ui-acc);" /></label>
        <label style="display: flex; flex-direction: column; gap: 4px;"><span style="display: flex; justify-content: space-between;"><span>${esc(t("cables.tension"))}</span><span class="mute" id="cm-t"></span></span><input id="cm-tension" type="range" min="0" max="1" step="0.05" style="accent-color: var(--ui-acc);" /></label>
      </div>
      <div class="rule"></div>
      <div class="mi" data-act="level" role="menuitemcheckbox"><span>${esc(t("cables.level"))}</span><span class="kbd" id="cm-l"></span></div>
      <div class="mi" data-act="tips" role="menuitemcheckbox"><span>${esc(t("cables.tips"))}</span><span class="kbd" id="cm-tips"></span></div>
      <div class="mi${n ? "" : " mute"}" data-act="clear"><span>${esc(t("cables.clear"))}</span><span class="kbd">${n}</span></div>`;
    const sync = () => {
      menu.querySelector("#cm-o")!.textContent = `${Math.round(cableStyle.opacity * 100)}%`;
      menu.querySelector("#cm-t")!.textContent = `${Math.round(cableStyle.tension * 100)}%`;
      menu.querySelector("#cm-l")!.textContent = cableStyle.level ? t("value.on") : t("value.off");
      menu.querySelector("#cm-tips")!.textContent = viewPrefs.tooltips ? t("value.on") : t("value.off");
    };
    const o = menu.querySelector<HTMLInputElement>("#cm-opacity")!,
      tn_ = menu.querySelector<HTMLInputElement>("#cm-tension")!;
    o.value = String(cableStyle.opacity);
    tn_.value = String(cableStyle.tension);
    o.addEventListener("input", () => (setCableStyle({ opacity: +o.value }), sync()));
    tn_.addEventListener("input", () => (setCableStyle({ tension: +tn_.value }), sync()));
    menu.addEventListener("click", (ev) => {
      const act = (ev.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
      if (act === "level") (setCableStyle({ level: !cableStyle.level }), sync());
      if (act === "tips") (setViewPrefs({ tooltips: !viewPrefs.tooltips }), sync());
      if (act === "clear" && store.patch.cables.length) {
        const count = store.patch.cables.length;
        store.dispatch({ type: "clearCables" });
        view.say(tn("cables.removed", count));
        closePop();
      }
    });
    sync();
    const r = viewBtn.getBoundingClientRect();
    openPop(menu, { x: r.left, y: r.bottom + 6 });
  });
}
