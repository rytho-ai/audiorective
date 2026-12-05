// Console deck panel: header (badge, title, grid fixes, KEY shift group, BPM, key, grid status), whole-track strip, hot cue pads, loops,
// SYNC / MT / Q / CUE / PLAY, the platter display (ring = whole-track progress, click to seek) and the pitch fader with nudge. Everything it changes is a command.
import type { App } from "../../core/app";
import { deckDropZone } from "../../core/dnd";
import { t } from "../../core/i18n";
import type { Scope } from "../../core/scope";
import { BEAT_LOOPS, HOT_CUES, type DeckCtl } from "../../state/deckctl";
import { fmtBpm, fmtTime, h, setAttr, setText, svg } from "../../ui/dom";
import { chordReadout } from "../../ui/chord";
import { keyShiftControl, setKeyBadge } from "../../ui/key";
import { OverviewView, analysisProgress, analysisText, progressRow } from "../../ui/wave";
import { cmdBtn, lit } from "../../ui/widgets";

const RING = 86;
const CIRC = 2 * Math.PI * RING;

export function mountDeckPanel(scope: Scope, app: App, ctl: DeckCtl) {
  const id = ctl.id;
  const cmd = (s: string) => `deck.${id}.${s}`;
  const name = t("deck.name", { deck: id });

  // ---- header
  const badge = h("span", { class: "badge" }, id);
  const title = h("span", { class: "deck-title" });
  const artist = h("span", { class: "deck-artist" });
  const origBpm = h("span", { class: "orig-bpm" });
  const origKey = h("span", { class: "deck-key", "data-role": "deck-key" });
  const length = h("span", { class: "deck-length" });
  const chord = chordReadout("deck-chord");
  const gridStatus = h("span", { class: "grid-status", "data-role": "grid-status" });
  // loading and analysis progress: words, a bar and a percentage, in the header from the drop until beats are found
  const prog = progressRow("deck-progress");
  const progress = prog.el;
  const half = cmdBtn(app, cmd("grid.half"), "÷2", { class: "mini", title: t("cmd.gridHalf", { deck: id }), aria: t("cmd.gridHalf", { deck: id }) });
  const double = cmdBtn(app, cmd("grid.double"), "×2", {
    class: "mini",
    title: t("cmd.gridDouble", { deck: id }),
    aria: t("cmd.gridDouble", { deck: id }),
  });
  const keyShift = keyShiftControl(app, ctl);
  const head = h(
    "div",
    { class: "deck-head" },
    badge,
    h("div", { class: "titles" }, title, h("span", { class: "sub" }, artist, gridStatus)),
    h("div", { class: "fixes" }, half, double),
    keyShift.el,
    h("div", { class: "bpm-col" }, origBpm, h("span", { class: "deck-meta" }, origKey, length), chord.el),
  );

  // ---- whole-track strip
  const overview = new OverviewView(scope, ctl, (tm) => ctl.jumpTo(tm));

  // ---- hot cue pads
  const pads = Array.from({ length: HOT_CUES }, (_, i) => {
    const label = h("span", { class: "pad-name" });
    const bar = h("span", { class: "pad-bar" });
    const b = cmdBtn(app, cmd(`hotcue.${i + 1}`), h("span", { class: "pad-inner" }, label, bar), { class: "pad", aria: "" });
    b.style.setProperty("--slot", `var(--cue-${i + 1})`);
    b.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      app.commands.run(cmd(`hotcue.delete.${i + 1}`));
    });
    b.addEventListener("click", (e) => e.shiftKey && app.commands.run(cmd(`hotcue.delete.${i + 1}`)));
    return { b, label, bar };
  });
  const padGrid = h("div", { class: "pads" }, ...pads.map((p) => p.b));

  // ---- loops
  const loopInfo = h("div", { class: "loop-info", "data-role": "loop-info" });
  // beat jump beside the loop line: ◀ size ▶ (the size button steps through 1-32 beats)
  const jumpBack = cmdBtn(app, cmd("jump.back"), "◀", { class: "mini jump-btn", title: t("cmd.jumpBack", { deck: id }) });
  const jumpFwd = cmdBtn(app, cmd("jump.forward"), "▶", { class: "mini jump-btn", title: t("cmd.jumpForward", { deck: id }) });
  const jumpSize = cmdBtn(app, cmd("jump.size.up"), "4", { class: "mini jump-size" });
  const loopLine = h("div", { class: "loop-line" }, loopInfo, jumpBack, jumpSize, jumpFwd);
  const loopBtns = BEAT_LOOPS.map((n) => ({
    n,
    b: cmdBtn(app, cmd(`loop.${n}`), n === 0.5 ? "½" : String(n), {
      class: "loop-size",
      aria: t("cmd.loopBeats", { deck: id, n: n === 0.5 ? "½" : n }),
    }),
  }));
  const loopRow = h("div", { class: "loop-sizes" }, ...loopBtns.map((x) => x.b));
  const loopInB = cmdBtn(app, cmd("loop.in"), "IN", { class: "mini", title: t("cmd.loopIn", { deck: id }) });
  const loopOutB = cmdBtn(app, cmd("loop.out"), "OUT", { class: "mini", title: t("cmd.loopOut", { deck: id }) });
  const loopFns = h(
    "div",
    { class: "loop-fns" },
    loopInB,
    loopOutB,
    cmdBtn(app, cmd("loop.half"), "÷2", { class: "mini", title: t("cmd.loopHalf", { deck: id }) }),
    cmdBtn(app, cmd("loop.double"), "2×", { class: "mini", title: t("cmd.loopDouble", { deck: id }) }),
    cmdBtn(app, cmd("loop.exit"), "EXIT", { class: "mini", title: t("cmd.loopExit", { deck: id }) }),
  );

  // ---- transport
  const syncB = cmdBtn(app, cmd("sync"), "SYNC", { title: t("cmd.sync", { deck: id }) });
  const mtB = cmdBtn(app, cmd("keylock"), "MT", { title: t("cmd.keylock", { deck: id }) });
  const qB = cmdBtn(app, cmd("quantize"), "Q", { title: t("cmd.quantize", { deck: id }) });
  const cueB = cmdBtn(app, cmd("cue"), "CUE", { class: "cue-btn", title: t("cmd.cue", { deck: id }) });
  const playB = cmdBtn(app, cmd("play"), "", { class: "play-btn", aria: t("cmd.play", { deck: id }) });
  const playIcon = svg("svg", { width: 16, height: 16, viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": "true" });
  const playLabel = h("span", {}, "PLAY");
  playB.append(playIcon as unknown as Node, playLabel);
  const transport = h("div", { class: "transport" }, syncB, mtB, qB);
  // CUE and PLAY are the deck's main controls: large, labelled, at the bottom of the deck like the design
  const deckTransport = h("div", { class: "deck-transport" }, cueB, playB);

  // ---- platter display
  const ring = svg("circle", {
    cx: 95,
    cy: 95,
    r: RING,
    class: "ring-progress",
    fill: "none",
    "stroke-width": 6,
    transform: "rotate(-90 95 95)",
    "stroke-dasharray": `0 ${CIRC}`,
  });
  const needle = svg("line", { x1: 95, y1: 95, x2: 95, y2: 27, class: "needle", "stroke-width": 5, "stroke-linecap": "round" });
  const platterSvg = svg(
    "svg",
    { width: 190, height: 190, viewBox: "0 0 190 190", "aria-hidden": "true", class: "platter-svg" },
    svg("circle", { cx: 95, cy: 95, r: 92, class: "platter-disc" }),
    svg("circle", { cx: 95, cy: 95, r: RING, class: "ring-track", fill: "none", "stroke-width": 6 }),
    ring,
    svg("circle", { cx: 95, cy: 95, r: 70, class: "platter-face" }),
    needle,
    svg("circle", { cx: 95, cy: 95, r: 44, class: "platter-face" }),
  );
  const bpmText = h("span", { class: "pl-bpm" });
  const pitchText = h("span", { class: "pl-pitch" });
  const elapsed = h("span", { class: "pl-elapsed" });
  const remain = h("span", { class: "pl-remain" });
  const platter = h(
    "div",
    { class: "platter", role: "slider", "aria-label": t("deck.overview", { deck: id }), "data-role": "platter" },
    platterSvg as unknown as Node,
    h("div", { class: "platter-text" }, bpmText, pitchText, elapsed, remain),
  );
  let seeking = false;
  const platterSeek = (e: PointerEvent) => {
    const dur = ctl.deck.duration;
    if (!dur) return;
    const r = platter.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const ang = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    ctl.seekTo((((ang + 360) % 360) / 360) * dur);
  };
  scope.on(platter, "pointerdown", (e: PointerEvent) => {
    const r = platter.getBoundingClientRect();
    const dist = Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2));
    if (dist < 74 || dist > 96) return; // only the ring seeks
    seeking = true;
    platter.setPointerCapture(e.pointerId);
    platterSeek(e);
  });
  scope.on(platter, "pointermove", (e: PointerEvent) => seeking && platterSeek(e));
  scope.on(platter, "pointerup", () => (seeking = false));
  scope.on(platter, "pointercancel", () => (seeking = false));

  // ---- pitch fader
  const range = () => app.settings.tempoRange.value * 100;
  const fader = h("input", {
    class: "pitch",
    type: "range",
    min: -8,
    max: 8,
    step: 0.01,
    value: 0,
    "aria-label": t("deck.pitch", { deck: id }),
    "data-role": "pitch",
  });
  const rangeB = cmdBtn(app, cmd("tempo.range"), "", { class: "range-btn", title: t("cmd.tempoRange", { deck: id }) });
  scope.on(fader, "input", () => ctl.setFader(fader.valueAsNumber / range()));
  scope.on(fader, "dblclick", () => app.commands.run(cmd("tempo.reset")));
  const nudgeRow = h(
    "div",
    { class: "nudge" },
    cmdBtn(app, cmd("nudge.minus"), "‹", { class: "mini", title: t("cmd.nudgeMinus", { deck: id }) }),
    cmdBtn(app, cmd("nudge.plus"), "›", { class: "mini", title: t("cmd.nudgePlus", { deck: id }) }),
  );
  const pitchCol = h("div", { class: "pitch-col" }, h("span", { class: "tiny" }, "PITCH"), fader, rangeB, nudgeRow);

  const left = h("div", { class: "deck-left" }, padGrid, loopLine, loopRow, loopFns, deckTransport);
  const mid = h("div", { class: "deck-mid" }, transport, platter);
  const body = h("div", { class: "deck-body" }, left, mid, pitchCol);
  const empty = h("div", { class: "deck-empty" }, h("strong", {}, t("deck.empty")), h("span", {}, t("deck.emptyHint")));
  const el = h("section", { class: "deck", "data-deck": id, "aria-label": name }, head, progress, overview.el, body, empty);
  deckDropZone(scope, app, el, ctl);

  // ---- state -> DOM
  let lastTrack: unknown = undefined;
  const refreshStatic = () => {
    const tr = ctl.track.value;
    el.dataset.empty = String(!tr);
    setText(title, tr?.title ?? "");
    setText(artist, tr?.artist ?? "");
    setText(length, tr ? fmtTime(ctl.deck.duration) : "");
    lastTrack = tr;
  };
  scope.sub(ctl.track, refreshStatic);
  scope.sub(app.settings.tempoRange, () => {
    const r = range();
    fader.min = String(-r);
    fader.max = String(r);
    setText(rangeB, `±${r}%`);
    fader.value = String(ctl.fader.value * r);
  });
  const frame = () => {
    if (lastTrack !== ctl.track.value || length.textContent === "") refreshStatic();
    const pos = app.position(ctl);
    const dur = ctl.deck.duration;
    setText(length, ctl.track.value && dur ? fmtTime(dur) : "");
    const playing = ctl.deck.cells.playing.value;
    // header: original BPM, grid status
    const g = ctl.grid;
    setText(origBpm, g ? fmtBpm(ctl.bpm, 2) : "—");
    setKeyBadge(origKey, ctl.key.value, ctl.keyShift.value);
    chord.update(ctl, pos);
    keyShift.update();
    prog.update(analysisProgress(ctl));
    const conf = ctl.confidence;
    const msg = analysisText(ctl);
    // while beats are being found the progress row says so; the line under the title only names the grid result or a failure
    const busy = analysisProgress(ctl) !== null;
    setText(gridStatus, busy ? "" : msg || (ctl.track.value ? (conf ? t(`deck.grid.${conf}`) : t("deck.grid.none")) : ""));
    gridStatus.dataset.state = msg ? "busy" : (conf ?? "");
    const scale = ctl.gridScale.value;
    lit(half, scale === 0.5);
    lit(double, scale === 2);
    (half as HTMLButtonElement).disabled = (double as HTMLButtonElement).disabled = !g;
    // pads
    ctl.hotcues.value.forEach((c, i) => {
      const p = pads[i]!;
      const set = c !== null;
      p.b.dataset.set = String(set);
      setText(p.label, set ? fmtTime(c!) : String(i + 1));
      setAttr(p.b, "aria-label", set ? t("deck.hotcueSet", { n: i + 1, time: fmtTime(c!) }) : t("deck.hotcueEmpty", { n: i + 1 }));
    });
    // loops
    const loop = ctl.deck.cells.loop.value;
    const inAt = ctl.loopIn.value;
    setText(
      loopInfo,
      inAt !== null
        ? t("deck.loopInSet", { at: fmtTime(inAt) })
        : loop && ctl.loopBeats.value
          ? t("deck.loopActive", { beats: ctl.loopBeats.value === 0.5 ? "½" : ctl.loopBeats.value, from: fmtTime(loop.start), to: fmtTime(loop.end) })
          : loop
            ? t("deck.loopManual", { from: fmtTime(loop.start), to: fmtTime(loop.end) })
            : t("deck.loopNone"),
    );
    loopInfo.dataset.on = String(!!loop || inAt !== null);
    lit(loopInB, inAt !== null);
    setText(jumpSize, String(ctl.jumpBeats.value));
    setAttr(jumpSize, "aria-label", t("deck.jumpSize", { n: ctl.jumpBeats.value }));
    setAttr(jumpSize, "title", t("deck.jumpSize", { n: ctl.jumpBeats.value }));
    for (const x of loopBtns) lit(x.b, ctl.loopBeats.value === x.n);
    // transport
    lit(syncB, ctl.sync.value);
    // the range readout turns to the warning colour while SYNC is held at the fader's edge
    rangeB.dataset.clamped = String(ctl.sync.value && ctl.tempoClamped.value);
    lit(mtB, ctl.keylock.value);
    lit(qB, ctl.quantize.value);
    lit(playB, playing);
    syncB.dataset.master = String(app.master.value === id);
    playIcon.innerHTML = playing
      ? '<rect x="6" y="5" width="4" height="14" rx="1"></rect><rect x="14" y="5" width="4" height="14" rx="1"></rect>'
      : '<path d="M7 4.5v15l12-7.5z"></path>';
    setText(playLabel, playing ? "PAUSE" : "PLAY");
    cueB.dataset.set = String(Math.abs(pos - ctl.cuePoint.value) < 0.03);
    // platter
    ring.setAttribute("stroke-dasharray", `${dur ? (CIRC * Math.min(1, pos / dur)).toFixed(1) : 0} ${CIRC.toFixed(1)}`);
    const ang = ((pos * 200) % 360) - 90;
    needle.setAttribute("x2", (95 + 68 * Math.cos((ang * Math.PI) / 180)).toFixed(1));
    needle.setAttribute("y2", (95 + 68 * Math.sin((ang * Math.PI) / 180)).toFixed(1));
    const eff = ctl.effectiveBpm;
    setText(bpmText, eff === null ? "—" : eff.toFixed(1));
    const pct = (ctl.deck.effectiveRate - 1) * 100;
    setText(pitchText, `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}% · ±${range()}`);
    setText(elapsed, ctl.track.value ? fmtTime(pos) : "0:00.0");
    setText(remain, ctl.track.value ? `−${fmtTime(dur - pos)}` : "−0:00.0");
    // pitch fader follows the model (sync, keys, MIDI) unless the pointer is on it
    if (document.activeElement !== fader || !fader.matches(":active")) {
      const v = ctl.fader.value * range();
      if (Math.abs(fader.valueAsNumber - v) > 0.004) fader.value = String(v);
    }
    el.dataset.endWarn = String(endWarn(app, ctl, pos, dur, playing));
    overview.draw(pos);
  };
  scope.add(app.onFrame(frame));
  return { el, overview };
}

/** the deck flashes in the last 30 / 60 s of a playing track (Settings → Decks → Track end warning) */
function endWarn(app: App, ctl: DeckCtl, pos: number, dur: number, playing: boolean): boolean {
  const w = app.settings.endWarning.value;
  return playing && w !== "off" && dur > 0 && dur - pos < Number(w) && !ctl.deck.cells.loop.value;
}
