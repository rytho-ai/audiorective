// One Platter deck: top toggles, the platter with its strobe ring and position mark, the pitch fader, pad modes, CUE / PLAY and eight pads.
import type { App } from "../../core/app";
import { deckDropZone } from "../../core/dnd";
import { t } from "../../core/i18n";
import type { Scope } from "../../core/scope";
import { HOT_CUES, type DeckCtl } from "../../state/deckctl";
import { fmtBpm, fmtTime, h, setAttr, setText, svg } from "../../ui/dom";
import { keyShiftControl } from "../../ui/key";
import { analysisText } from "../../ui/wave";
import { cmdBtn, lit } from "../../ui/widgets";
import { attachJog, NATURAL_DEG_PER_SEC, platterState } from "./jog";
import { fader } from "./slider";
import { beatLabel, JUMP_PADS, PAD_MODES, padMode, ROLL_BEATS, slip, vinyl, type PadMode } from "./state";

const R_PROGRESS = 82;
const CIRC = 2 * Math.PI * R_PROGRESS;
const LOOP_PADS = [0.5, 1, 2, 4, 8, 16] as const;

type PadSpec = { cmd: string; hold: boolean; label: string; aria: string; on: boolean; slot: number | null; set: boolean; disabled: boolean };

export function mountPlatterDeck(scope: Scope, app: App, ctl: DeckCtl) {
  const id = ctl.id;
  const cmd = (s: string) => `deck.${id}.${s}`;
  const deckName = t("deck.name", { deck: id });

  // ---- top row: VINYL, SLIP (layout settings), KEYLOCK, QUANTIZE (deck commands)
  const vinylB = h("button", { class: "btn pl-toggle", type: "button", title: t("platter.vinyl.tip"), "data-role": "vinyl" }, "VINYL");
  const slipB = h("button", { class: "btn pl-toggle", type: "button", title: t("platter.slip.tip"), "data-role": "slip" }, "SLIP");
  scope.on(vinylB, "click", () => (vinyl.value = !vinyl.value));
  scope.on(slipB, "click", () => (slip.value = !slip.value));
  const keylockB = cmdBtn(app, cmd("keylock"), "KEYLOCK", { class: "pl-toggle", title: app.commands.label(cmd("keylock")) });
  const quantB = cmdBtn(app, cmd("quantize"), "QUANTIZE", { class: "pl-toggle", title: app.commands.label(cmd("quantize")) });
  const keyShift = keyShiftControl(app, ctl, "pl-keyshift");
  const top = h(
    "div",
    { class: "pl-top" },
    vinylB,
    slipB,
    keylockB,
    quantB,
    keyShift.el,
    h("span", { class: "pl-spacer" }),
    h("span", { class: "pl-deck-name" }, deckName),
  );

  // ---- platter
  const NS = (tag: string, a: Record<string, string | number> = {}) => svg(tag, a);
  const strobe = NS("g", { class: "pl-spin" });
  strobe.append(
    NS("circle", { cx: 215, cy: 215, r: 203, class: "pl-strobe", "stroke-width": 5, "stroke-dasharray": "2 5.95" }),
    NS("circle", { cx: 215, cy: 215, r: 190, class: "pl-vinyl" }),
    ...[170, 150, 130].map((r) => NS("circle", { cx: 215, cy: 215, r, class: "pl-groove" })),
    NS("rect", { x: 212, y: 30, width: 6, height: 66, rx: 3, class: "pl-mark" }),
  );
  const ring = NS("circle", {
    cx: 215,
    cy: 215,
    r: R_PROGRESS,
    class: "pl-ring",
    "stroke-width": 6,
    fill: "none",
    transform: "rotate(-90 215 215)",
    "stroke-dasharray": `0 ${CIRC}`,
  });
  const platterSvg = svg(
    "svg",
    { viewBox: "0 0 430 430", "aria-hidden": "true", class: "pl-svg" },
    NS("circle", { cx: 215, cy: 215, r: 213, class: "pl-rim" }),
    strobe,
    NS("circle", { cx: 215, cy: 215, r: R_PROGRESS, class: "pl-ring-track", fill: "none", "stroke-width": 6 }),
    ring,
    NS("circle", { cx: 215, cy: 215, r: 72, class: "pl-centre" }),
  );
  const stateText = h("span", { class: "pl-state" });
  const bpmText = h("span", { class: "pl-bpm" });
  const remainText = h("span", { class: "pl-remain" });
  const platter = h(
    "div",
    { class: "pl-platter", role: "img", "data-role": "platter", title: t("platter.vinyl.tip") },
    platterSvg as unknown as Node,
    h("div", { class: "pl-readout" }, stateText, bpmText, remainText),
  );
  const jog = attachJog(scope, app, ctl, platter);

  // ---- pitch fader (up = faster) and SYNC
  const pitchText = h("span", { class: "pl-pitch-text" });
  const pitch = fader(scope, {
    vertical: true,
    label: t("platter.pitchFader", { deck: id }),
    get: () => (ctl.fader.value + 1) / 2,
    set: (n) => ctl.setFader(n * 2 - 1),
    home: 0.5,
    centreMark: true,
    text: () => pitchText.textContent ?? "",
    data: { role: "pitch" },
  });
  pitch.el.addEventListener("dblclick", () => app.commands.run(cmd("tempo.reset")));
  const syncB = cmdBtn(app, cmd("sync"), "SYNC", { class: "pl-sync", title: app.commands.label(cmd("sync")) });
  const pitchCol = h("div", { class: "pl-pitch" }, h("span", { class: "pl-tiny" }, "PITCH"), pitch.el, pitchText, syncB);
  const main = h("div", { class: "pl-main" }, platter, pitchCol);

  // ---- pad modes
  const modeLabel: Record<PadMode, string> = { hotcue: "HOT CUE", roll: "ROLL", sampler: "SAMPLER", loop: "LOOP", jump: "JUMP" };
  const modeBtns = PAD_MODES.map((m) => {
    const b = h("button", { class: "btn pl-mode", type: "button", "data-mode": m }, modeLabel[m]);
    scope.on(b, "click", () => (padMode[id].value = m));
    return { m, b };
  });
  const modes = h("div", { class: "pl-modes", role: "group", "aria-label": t("platter.mode.group") }, ...modeBtns.map((x) => x.b));

  // ---- CUE, PLAY
  const cueB = cmdBtn(app, cmd("cue"), "CUE", { class: "pl-cue", title: app.commands.label(cmd("cue")) });
  const playB = cmdBtn(app, cmd("play"), "PLAY", { class: "pl-play", aria: app.commands.label(cmd("play")) });

  // ---- pads: what a pad does depends on the mode
  const sampler = h("p", { class: "pl-pad-note", hidden: true }, t("platter.sampler.note"));
  const padSpecs = (mode: PadMode): PadSpec[] => {
    const cues = ctl.hotcues.value;
    const loopBeats = ctl.loopBeats.value;
    return Array.from({ length: HOT_CUES }, (_, i): PadSpec => {
      const n = i + 1;
      if (mode === "hotcue") {
        const c = cues[i] ?? null;
        return {
          cmd: cmd(`hotcue.${n}`),
          hold: false,
          label: c === null ? "" : fmtTime(c),
          aria: c === null ? t("platter.pad.empty", { n }) : t("platter.pad.cue", { n, time: fmtTime(c) }),
          on: false,
          slot: i,
          set: c !== null,
          disabled: false,
        };
      }
      if (mode === "roll") {
        const b = ROLL_BEATS[i]!;
        return {
          cmd: cmd(`roll.${b}`),
          hold: true,
          label: beatLabel(b),
          aria: t("platter.pad.roll", { n, beats: beatLabel(b) }),
          on: loopBeats === b,
          slot: null,
          set: true,
          disabled: false,
        };
      }
      if (mode === "loop") {
        const fn = i === 6 ? "loop.half" : i === 7 ? "loop.double" : null;
        const b = LOOP_PADS[i] ?? 0;
        const label = fn ? (i === 6 ? "÷2" : "2×") : beatLabel(b);
        return {
          cmd: cmd(fn ?? `loop.${b}`),
          hold: false,
          label,
          aria: t("platter.pad.loop", { n, label }),
          on: !fn && loopBeats === b,
          slot: null,
          set: true,
          disabled: false,
        };
      }
      if (mode === "jump") {
        const pad = JUMP_PADS[i]!;
        const [kind, beats] = pad.split(".");
        const label = kind === "back" ? `◀ ${beats}` : kind === "forward" ? `${beats} ▶` : beats === "in" ? "IN" : "OUT";
        return {
          cmd: cmd(kind === "loop" ? pad : `jump.${pad}`),
          hold: false,
          label,
          aria: t("platter.pad.jump", { n, label }),
          on: pad === "loop.in" && ctl.loopIn.value !== null,
          slot: null,
          set: true,
          disabled: false,
        };
      }
      return { cmd: "", hold: false, label: "", aria: t("platter.pad.sampler", { n }), on: false, slot: null, set: false, disabled: true };
    });
  };
  const pads = Array.from({ length: HOT_CUES }, (_, i) => {
    const b = h("button", { class: "pl-pad", type: "button" });
    let active = "";
    let hold = false;
    const press = (e: PointerEvent) => {
      if (e.button !== 0 || !active) return;
      hold = true;
      b.setPointerCapture(e.pointerId);
      app.commands.run(active, "down");
    };
    const end = () => {
      if (!hold) return;
      hold = false;
      if (app.commands.get(active)?.release) app.commands.run(active, "up");
    };
    scope.on(b, "pointerdown", press);
    scope.on(b, "pointerup", end);
    scope.on(b, "pointercancel", end);
    scope.on(b, "lostpointercapture", end);
    scope.on(b, "contextmenu", (e: MouseEvent) => {
      e.preventDefault();
      if (padMode[id].value === "hotcue") app.commands.run(cmd(`hotcue.delete.${i + 1}`));
    });
    return {
      b,
      /** bind the pad to a command; hold-type commands run on press and release, others on press */
      bind(spec: PadSpec) {
        active = spec.cmd;
        if (spec.cmd) b.setAttribute("data-cmd", spec.cmd);
        else b.removeAttribute("data-cmd");
      },
    };
  });
  const padGrid = h("div", { class: "pl-pads", "data-role": "pads" }, ...pads.map((p) => p.b));
  const lower = h(
    "div",
    { class: "pl-lower" },
    h("div", { class: "pl-transport" }, cueB, playB),
    h("div", { class: "pl-pads-col" }, padGrid, sampler),
  );

  const el = h("section", { class: "pl-deck", "data-deck": id, "aria-label": deckName }, top, main, modes, lower);
  deckDropZone(scope, app, el, ctl);

  // ---- state -> DOM
  let boundMode: PadMode | null = null;
  let lastPads = "";
  const frame = () => {
    jog.frame();
    const pos = app.position(ctl);
    const dur = ctl.deck.duration;
    const playing = ctl.deck.cells.playing.value;
    const has = !!ctl.track.value;
    // the platter turns with the heard playhead: 33 1/3 rpm at rate 1, backwards when scrubbed back
    strobe.setAttribute("transform", `rotate(${((pos * NATURAL_DEG_PER_SEC) % 360).toFixed(2)} 215 215)`);
    ring.setAttribute("stroke-dasharray", `${dur ? (CIRC * Math.min(1, pos / dur)).toFixed(1) : 0} ${CIRC.toFixed(1)}`);
    setAttr(platter, "aria-label", t("platter.platter.aria", { deck: id, state: t(playing ? "platter.state.spinning" : "platter.state.still") }));
    platter.dataset.playing = String(playing);
    platter.dataset.grab = String(jog.grabbed);
    setText(stateText, platterState(ctl, jog));
    const msg = analysisText(ctl);
    setText(bpmText, ctl.effectiveBpm === null ? (msg ? msg : "—") : fmtBpm(ctl.effectiveBpm));
    bpmText.dataset.busy = String(ctl.effectiveBpm === null && !!msg);
    setText(remainText, has ? `−${fmtTime(dur - pos)}` : "−0:00.0");
    const pct = (ctl.tempo - 1) * 100;
    setText(pitchText, `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%`);
    pitch.refresh();
    lit(vinylB, vinyl.value);
    lit(slipB, slip.value);
    lit(keylockB, ctl.keylock.value);
    keyShift.update();
    lit(quantB, ctl.quantize.value);
    lit(syncB, ctl.sync.value);
    syncB.dataset.master = String(app.master.value === id);
    lit(playB, playing);
    setText(playB, playing ? "PAUSE" : "PLAY");
    cueB.dataset.set = String(Math.abs(pos - ctl.cuePoint.value) < 0.03);
    const mode = padMode[id].value;
    if (mode !== boundMode) {
      boundMode = mode;
      lastPads = "";
      modeBtns.forEach((x) => lit(x.b, x.m === mode));
      sampler.hidden = mode !== "sampler";
    }
    // pads: redraw only when their content changed
    const specs = padSpecs(mode);
    const key = JSON.stringify(specs);
    if (key !== lastPads) {
      lastPads = key;
      specs.forEach((s, i) => {
        const p = pads[i]!;
        p.bind(s);
        p.b.textContent = s.label;
        p.b.disabled = s.disabled;
        p.b.dataset.set = String(s.set);
        p.b.dataset.on = String(s.on);
        setAttr(p.b, "aria-label", s.aria);
        if (s.slot !== null) p.b.style.setProperty("--slot", `var(--cue-${s.slot + 1})`);
        else p.b.style.removeProperty("--slot");
        p.b.dataset.kind = mode;
      });
    }
  };
  scope.add(app.onFrame(frame));
  return { el };
}
