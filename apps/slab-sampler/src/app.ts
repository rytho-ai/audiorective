import { firstPlay } from "../../first-play";
import { cell, effect } from "@audiorective/core";
import type { ControlId, KnobId, Shell } from "./shell";
import { createSlab } from "./engine/engine";
import { loadStems, stemNames } from "./engine/material";
import { Performer } from "./engine/performer";
import { BAR, PatternPlayer } from "./engine/patterns";
import { BANKS, type BankLetter, type Pad } from "./engine/types";
import type { BusNo } from "./engine/buses";
import { createCaptureUi } from "./capture-ui";
import { createProjectUi } from "./project-ui";
import { openAgentBridge } from "./agent";

const PAD = /^pad(\d+)$/;
const MODE3 = { oneshot: "1SH", gate: "GAT", loop: "LOP" } as const;

/** Glue from the shell's events to the engine, and the engine's state back to the shell's screens and lights. */
export function startApp(shell: Shell) {
  const gb = createSlab();
  const perf = new Performer(gb);

  let lastHit: ControlId | null = null;
  const hit = (id: ControlId, title: string, hint: string) => ({
    title,
    hint,
    target: () => shell.controlBounds(id),
    enter: () => {
      lastHit = null;
    },
    done: () => lastHit === id,
  });
  firstPlay("slab", "#ffd07f", [
    hit("pad1", "Play a sample", "Tap the first pad or press 1. Listen to the sound before reversing it."),
    hit("reverse", "Reverse the sample", "Tap Reverse or press B to flip the selected sample."),
    hit("pad1", "Hear the difference", "Play pad 1 again. Press B to return to the original direction."),
  ]);
  const player = new PatternPlayer(gb, perf);
  const capture = createCaptureUi(shell, gb, perf, player);
  const cursor = cell(0); // the step the step screen edits (0-based across the pattern's bars)
  let stemsDone = false;
  const project = createProjectUi(shell, { gb, perf, player, resampleBars: () => capture.rs.bars.value }, (s) => {
    // a project was opened: the shell's own bank key and volume knob follow the device
    shell.setBank(s.doc.bank);
    shell.setKnob("volume", s.doc.volume / 2);
    capture.rs.bars.value = s.doc.resampleBars as 1 | 2 | 4;
    cursor.value = 0;
  });
  gb.core.autoStart(document, { events: ["pointerdown", "keydown", "click", "touchstart"] });

  void loadStems(gb.core.context, stemNames(gb.seeds), (name, buffer) => perf.fill(name, buffer))
    .then(() => (stemsDone = true))
    .catch((e) => console.error("stem load failed", e));
  // the last saved project comes back after a reload, as on hardware; ?fresh starts from the factory sounds; ?mcp[=port] lets an agent drive the page
  if (!new URLSearchParams(location.search).has("fresh")) void project.load(true).catch((e) => console.error("project open failed", e));
  openAgentBridge({ gb, perf, player, capture, project, stemsLoaded: () => stemsDone });

  // ---- pads ----
  const down = new Set<number>();
  const buses = gb.buses;
  let shiftDown = false;
  let fxbusDown = false;
  let fxbusUsed = false;
  let copyDown = false;
  let delDown = false;
  let keepDown = false;
  let bpmDown = false;
  let bpmUsed = false;
  let regionLast: "start" | "end" = "start"; // the START/END screen: the point the encoder fine-moves
  let loopHintShown = false;
  const downAt = new Map<number, number>(); // pad number -> when its press began
  const FX = /^fx([1-6])$/;
  const WHERE = ["DRY", "BUS-1", "BUS-2"];
  const gripFx = new Set<string>(); // fx keys held as a grab, so their release undoes it
  shell.on("press", async (id: ControlId, info) => {
    if (id === "shift") shiftDown = true;
    const m = PAD.exec(id);
    if (m && fxbusDown) {
      // FX BUS held + pad: set where the pad goes (SHIFT as well: make it the sidechain key)
      fxbusUsed = true;
      const pad = perf.pad(perf.bank.value, Number(m[1]));
      perf.sel.value = Number(m[1]);
      if (shiftDown) {
        buses.setKeyPad(buses.keyPad.value === pad.id ? null : pad.id);
        shell.screen.popup(buses.keyPad.value ? `KEY ${pad.id}` : "KEY OFF", 900);
      } else shell.screen.popup(`${pad.id} ${WHERE[buses.cycleWhere(pad.id)]}`, 900);
      return;
    }
    if (m && perf.screen.value === "chain") return patternPad(Number(m[1]) - 1);
    if (m && perf.screen.value === "step") return stepPad(Number(m[1]), info.velocity);
    if (m) {
      const n = Number(m[1]);
      down.add(n);
      downAt.set(n, performance.now());
      if (gb.core.state.value !== "running") await gb.core.resume(); // the first gesture starts the context; schedule after it runs
      const voice = perf.press(n, info.velocity);
      if (voice) {
        lastHit = id;
        player.recordHit(perf.current.id, info.velocity);
      }
      if (!down.has(n)) perf.release(n);
      return;
    }
    const fm = FX.exec(id);
    if (fm) {
      const f = Number(fm[1]) - 1;
      perf.screen.value = "fx";
      if (shiftDown) {
        gripFx.add(id);
        buses.grab(f, true);
      } else buses.press(f);
      return;
    }
    if (project.press(id, shiftDown)) return;
    if (capture.press(id, shiftDown)) return;
    const p = perf.current;
    switch (id) {
      case "fxbus":
        fxbusDown = true;
        fxbusUsed = false;
        return;
      case "input":
        if (shiftDown) {
          buses.toggleDryJoin();
          shell.screen.popup(`DRY JOIN ${buses.dryJoin.value === "pre" ? "BEFORE 3" : "AFTER 4"}`, 900);
        } else buses.toggleMute();
        perf.screen.value = "bus";
        return;
      case "gate":
        return perf.setMode(p, "gate");
      case "latch":
        return perf.toggleLatch(p);
      case "reverse":
        if (perf.sel.value === 1) lastHit = id;
        return perf.toggleReverse(p);
      case "subpad":
        return perf.toggleLevel16();
      case "startEnd":
        perf.screen.value = perf.screen.value === "wave" ? "top" : "wave";
        return;
      case "exit":
        perf.screen.value = "top";
        return;
      case "del":
        delDown = true;
        if (perf.screen.value === "step") {
          player.clearRow(player.editPat.value, perf.current.id);
          return shell.screen.popup(`CLR ${perf.current.id}`, 800);
        }
        if (perf.screen.value === "chain") return;
        return perf.stopAll();
      case "copy":
        copyDown = true;
        return;
      case "keep":
        keepDown = true;
        if (shiftDown) {
          player.clearChain();
          shell.screen.popup("CHAIN CLR", 800);
        }
        return;
      case "bpmSync":
        bpmDown = true;
        bpmUsed = false;
        return;
      case "rec":
        player.armed.value = !player.armed.value;
        return shell.screen.popup(player.armed.value ? "REC ARMED" : "REC OFF", 800);
      case "patternEdit":
        perf.screen.value = perf.screen.value === "step" ? "top" : "step";
        return;
      case "patternSelect":
        perf.screen.value = perf.screen.value === "chain" ? "top" : "chain";
        return;
      case "loop":
        if (perf.screen.value === "step") {
          const pt = player.patterns[player.editPat.value]!;
          player.setBars(player.editPat.value, (pt.bars % 4) + 1);
          cursor.value = Math.min(cursor.value, pt.bars * BAR - 1);
          return shell.screen.popup(`BARS ${pt.bars}`, 800);
        }
        return perf.setMode(p, "loop");
      case "mark":
        return startChain();
    }
  });
  shell.on("release", (id) => {
    if (id === "shift") shiftDown = false;
    if (id === "del") delDown = false;
    if (id === "copy") copyDown = false;
    if (id === "keep") keepDown = false;
    if (id === "bpmSync") {
      bpmDown = false;
      if (!bpmUsed) void (player.playing ? Promise.resolve(player.stop()) : player.start());
      return;
    }
    if (gripFx.delete(id)) buses.grab(Number(id.slice(2)) - 1, false);
    if (id === "fxbus") {
      fxbusDown = false;
      if (!fxbusUsed) {
        // a tap: show the bus screen; shift + tap flips serial / parallel; a plain tap moves between BUS 1 and 2
        if (shiftDown) buses.toggleRouting();
        else if (perf.screen.value === "bus") buses.selected.value = buses.selected.value === 1 ? 2 : 1;
        else if (buses.selected.value > 2) buses.selected.value = 1;
        perf.screen.value = "bus";
      }
      return;
    }
    const m = PAD.exec(id);
    if (!m) return;
    const n = Number(m[1]);
    down.delete(n);
    const pad = perf.pad(perf.bank.value, n);
    // a LOOP pad plays while held: a quick tap only blips, so say once how to keep it going
    if (pad.mode === "loop" && !pad.latch && !loopHintShown && performance.now() - (downAt.get(n) ?? 0) < 400) {
      loopHintShown = true;
      shell.screen.popup("LOOP: HOLD, OR H TO LATCH", 2500);
    }
    perf.release(n);
  });
  shell.on("bank", (b) => {
    perf.setBank(b as BankLetter);
    shell.setBank(b);
  });

  // ---- patterns ----
  const chainText = () => player.chain.value.map((c) => c + 1).join(" ") || "-";
  /** chain screen: a pad is a pattern; hold COPY (copy the edited one onto it), DEL (clear it) or KEEP (append to the chain) */
  let lastStepVel = 1;
  const patternPad = (pat: number) => {
    if (delDown) {
      player.clear(pat);
      return shell.screen.popup(`CLR P${pat + 1}`, 800);
    }
    if (copyDown) {
      player.copy(player.editPat.value, pat);
      return shell.screen.popup(`P${player.editPat.value + 1}>P${pat + 1}`, 800);
    }
    if (keepDown) {
      player.addToChain(pat);
      return shell.screen.popup(`CH ${chainText()}`, 1400);
    }
    player.editPat.value = pat;
    cursor.value = 0;
    player.request(pat, shiftDown);
  };
  const startChain = () => {
    const ch = player.chain.value;
    if (!ch.length) return shell.screen.popup("CHAIN EMPTY", 800);
    player.editPat.value = ch[0]!;
    player.request(ch[0]!, shiftDown, 0);
    if (!player.playing) void player.start();
    shell.screen.popup(`CH ${chainText()}`, 1400);
  };
  /** step screen: a pad is a step of the shown bar on the selected pad's row; the press velocity sets the step's velocity */
  const stepPad = (n: number, velocity: number) => {
    lastStepVel = velocity;
    const pat = player.editPat.value;
    const idx = Math.floor(cursor.value / BAR) * BAR + n - 1;
    const pad = perf.current;
    cursor.value = idx;
    if (player.velocity(pat, pad.id, idx) > 0) return player.clearStep(pat, pad.id, idx);
    const vel = Math.max(0.1, lastStepVel);
    player.setStep(pat, pad.id, idx, vel);
    if (!player.playing) perf.play(pad, vel); // audition the step
  };

  // ---- knobs and encoder ----
  const pct = (v: number) => Math.round(v * 100);
  shell.on("knob", (id: KnobId, v: number) => {
    const p = perf.current;
    const wave = perf.screen.value === "wave";
    const scr = perf.screen.value;
    if (id !== "volume" && capture.knob(id, v)) return;
    if (id !== "volume" && (scr === "fx" || scr === "bus")) {
      const i = Number(id.slice(4)) - 1;
      if (scr === "fx") buses.setKnob(i as 0 | 1 | 2, v);
      else if (i === 0) buses.depth.value = Math.round(v * 24);
      else if (i === 1) buses.release.value = 0.05 + v * 0.55;
      else buses.threshold.value = Math.round(-36 + v * 36);
      return;
    }
    if (id !== "volume" && scr === "step") {
      const pat = player.editPat.value;
      if (id === "ctrl1") {
        if (player.velocity(pat, p.id, cursor.value) > 0) player.setStep(pat, p.id, cursor.value, Math.max(0.05, v));
      } else if (id === "ctrl2") {
        perf.sel.value = Math.round(v * 15) + 1;
        shell.screen.popup(perf.current.id, 600);
      } else player.setSwing(50 + v * 25);
      return;
    }
    if (id !== "volume" && scr === "chain") {
      if (id === "ctrl3") player.setSwing(50 + v * 25);
      return;
    }
    if (id === "volume") {
      gb.master.params.volume.value = v * 2; // centre is unity, full clockwise +6 dB
      const db = Math.round(20 * Math.log10(v * 2) * 10) / 10;
      return shell.screen.popup(v < 0.005 ? "VOL OFF" : `VOL ${db > 0 ? "+" : ""}${db} DB`, 600);
    }
    if (id === "ctrl1" && wave) {
      regionLast = "start";
      perf.setRegion(p, v, p.end);
    } else if (id === "ctrl1") perf.setGain(p, v);
    else if (id === "ctrl2") {
      perf.setPitch(p, Math.round(v * 24 - 12));
      shell.screen.popup(`PITCH ${p.pitch > 0 ? "+" : ""}${p.pitch}`, 600);
    } else if (id === "ctrl3" && wave) {
      regionLast = "end";
      perf.setRegion(p, p.start, v);
    } else if (id === "ctrl3") {
      perf.setMuteGroup(p, Math.round(v * 8));
      shell.screen.popup(p.muteGroup ? `MUTE GRP ${p.muteGroup}` : "MUTE GRP OFF", 600);
    }
  });
  shell.on("encoder", (d) => {
    if (bpmDown) {
      bpmUsed = true;
      player.setTempo(player.tempo.value + d);
      return shell.screen.popup(`TEMPO ${player.tempo.value}`, 700);
    }
    if (project.encoder(d)) return;
    if (capture.encoder(d)) return;
    if (perf.screen.value === "step") {
      const n = player.patterns[player.editPat.value]!.bars * BAR;
      cursor.value = (((cursor.value + d) % n) + n) % n;
      return;
    }
    if (perf.screen.value === "chain") return;
    if (perf.screen.value === "wave") {
      // the START/END screen: one click moves the point last touched by 1/1000 of the sound
      const p = perf.current;
      if (regionLast === "start") perf.setRegion(p, p.start + d / 1000, p.end);
      else perf.setRegion(p, p.start, p.end + d / 1000);
      return;
    }
    if (perf.screen.value === "fx" || perf.screen.value === "bus") {
      buses.selected.value = (((((buses.selected.value - 1 + d) % 4) + 4) % 4) + 1) as BusNo;
      return;
    }
    perf.sel.value = ((((perf.sel.value - 1 + d) % 16) + 16) % 16) + 1;
  });

  // ---- screens and lights ----
  const knobsFor = (p: Pad) => {
    const scr = perf.screen.value;
    if (capture.knobs()) return;
    if (scr === "fx") {
      buses.knobValues().forEach((v, i) => shell.setKnob(`ctrl${i + 1}` as KnobId, v));
      return;
    }
    if (scr === "step" || scr === "chain") {
      if (scr === "step") {
        shell.setKnob("ctrl1", player.velocity(player.editPat.value, p.id, cursor.value));
        shell.setKnob("ctrl2", (perf.sel.value - 1) / 15);
      }
      shell.setKnob("ctrl3", (player.swing.value - 50) / 25);
      return;
    }
    if (scr === "bus") {
      shell.setKnob("ctrl1", buses.depth.value / 24);
      shell.setKnob("ctrl2", (buses.release.value - 0.05) / 0.55);
      shell.setKnob("ctrl3", (buses.threshold.value + 36) / 36);
      return;
    }
    const wave = perf.screen.value === "wave";
    shell.setKnob("ctrl1", wave ? p.start : p.gain);
    shell.setKnob("ctrl2", (p.pitch + 12) / 24);
    shell.setKnob("ctrl3", wave ? p.end : p.muteGroup / 8);
  };
  effect(() => {
    // knobs follow the pad and screen, not every edit (that would fight a drag)
    perf.bank.value;
    perf.sel.value;
    perf.screen.value;
    buses.selected.value;
    buses.fxIdx[0].value;
    buses.fxIdx[1].value;
    player.editPat.value;
    cursor.value;
    player.swing.value;
    capture.chop.active.value;
    knobsFor(perf.current);
  });
  const draw = () => {
    const p = perf.current;
    const scr = perf.screen.value;
    if (project.draw() || capture.draw()) return;
    if (scr === "step") {
      const pat = player.editPat.value;
      const bars = player.patterns[pat]!.bars;
      const page = Math.floor(cursor.value / BAR);
      const row = player.row(pat, p.id);
      const heard = player.heard();
      const slice = (i: number) => row?.[page * BAR + i] ?? 0;
      shell.screen.step({
        steps: Array.from({ length: BAR }, (_, i) => slice(i) > 0),
        velocity: Array.from({ length: BAR }, (_, i) => slice(i)),
        swing: player.swing.value,
        pattern: `P${pat + 1} ${p.id}`,
        playhead: heard && heard.pat === pat && Math.floor(heard.step / BAR) === page ? heard.step % BAR : null,
        cursor: cursor.value % BAR,
        page: page + 1,
        pages: bars,
      });
    } else if (scr === "chain") {
      const heard = player.heard();
      const q = player.queued();
      const chainAt = (i: number) => player.chain.value.indexOf(i);
      shell.screen.chain({
        patterns: Array.from({ length: 16 }, (_, i) => {
          const c = chainAt(i);
          return c >= 0 ? `P${i + 1}*${c + 1}` : player.isEmpty(i) ? "" : `P${i + 1}`;
        }),
        current: heard ? heard.pat : player.editPat.value,
        queued: q ? q.pat : null,
        mode: shiftDown ? "now" : "bar",
      });
    } else if (scr === "fx") {
      const sel = buses.selected.value;
      const u = buses.unit();
      const vals = buses.knobValues();
      shell.screen.fx({
        name: u.fxName + (sel <= 2 && !buses.on[sel - 1]!.value ? "-OFF" : ""),
        params: [u.ctls[0].label, u.ctls[1].label, u.ctls[2].label],
        values: u.ctls.map((c, i) => c.fmt(c.map(vals[i]!))) as [string, string, string],
        bus: `BUS-${sel}`,
      });
    } else if (scr === "bus") {
      const unitOf = (b: 0 | 1) => buses.units[b][buses.fxIdx[b].value]!.fxName;
      shell.screen.bus({
        buses: [
          { name: "BUS-1", effect: unitOf(0), on: buses.on[0].value },
          { name: "BUS-2", effect: unitOf(1), on: buses.on[1].value },
          { name: "BUS-3", effect: buses.glue.fxName, on: buses.on[2].value },
          { name: "BUS-4", effect: buses.lofi.fxName, on: buses.on[3].value },
        ],
        routing: buses.routing.value,
        selected: buses.selected.value - 1,
        sidechain: buses.duckOn.value ? (buses.keyPad.value ?? null) : null,
        mute: buses.selected.value <= 2 && buses.muted[(buses.selected.value - 1) as 0 | 1].value,
      });
    } else if (scr === "wave") {
      shell.screen.wave({
        peaks: p.peaks,
        start: p.start,
        end: p.end,
        playhead: perf.playhead(p),
        pad: p.id,
        labels: ["START", "PITCH", "END"],
        footer: [regionLast === "start" ? "ENC:START" : "ENC:END", p.name, p.reverse ? "REV" : "FWD"],
      });
    } else {
      shell.screen.top({
        pad: p.id,
        bank: p.bank,
        pattern: `P-${(player.heard()?.pat ?? player.editPat.value) + 1}`,
        bus: WHERE[buses.destination(p.id)]!,
        value: perf.level16.value ? "16L" : pct(p.gain),
        extra: [p.muteGroup ? `MG${p.muteGroup}` : p.kitGroup ? "HAT" : "MG-", `${p.latch ? "LAT" : MODE3[p.mode]}${p.reverse ? "R" : ""}`],
      });
    }
  };
  effect(() => {
    perf.bank.value;
    perf.sel.value;
    perf.level16.value;
    perf.screen.value;
    perf.rev.value;
    buses.rev.value;
    buses.selected.value;
    buses.routing.value;
    buses.dryJoin.value;
    buses.muted[0].value;
    buses.muted[1].value;
    buses.fxIdx[0].value;
    buses.fxIdx[1].value;
    buses.on.forEach((c) => c.value);
    buses.keyPad.value;
    buses.duckOn.value;
    buses.depth.value;
    player.rev.value;
    player.editPat.value;
    player.swing.value;
    player.armed.value;
    cursor.value;
    capture.rev.value;
    project.sel.value;
    draw();
  });
  const paintLights = () => {
    const bank = perf.bank.value;
    const playing = gb.bank.cells.playing.value;
    perf.rev.value;
    player.rev.value;
    player.armed.value;
    cursor.value;
    const lvl = perf.level16.value;
    const scr = perf.screen.value;
    const heard = player.heard();
    const q = player.queued();
    for (let n = 1; n <= 16; n++) {
      const pad = perf.pad(bank, n);
      const id = `pad${n}` as ControlId;
      if (scr === "step") {
        const idx = Math.floor(cursor.value / BAR) * BAR + n - 1;
        const v = player.velocity(player.editPat.value, perf.current.id, idx);
        const here = heard && heard.pat === player.editPat.value && heard.step === idx;
        if (here) shell.light(id, "on");
        else if (v > 0) shell.light(id, "level", undefined, 0.25 + 0.75 * v);
        else shell.light(id, idx === cursor.value ? "dim" : "off");
      } else if (scr === "chain") {
        const pat = n - 1;
        if (heard ? heard.pat === pat : player.editPat.value === pat) shell.light(id, "on");
        else if (q?.pat === pat) shell.light(id, "blink");
        else shell.light(id, player.isEmpty(pat) ? "off" : "dim");
      } else if (lvl) shell.light(id, "level", undefined, n / 16);
      else if (playing.includes(pad.id)) shell.light(id, pad.latch && pad.mode === "loop" ? "blink" : "on");
      else if (n === perf.sel.value) shell.light(id, "level", undefined, 0.5);
      else shell.light(id, pad.buffer ? "dim" : "off");
    }
    const p = perf.current;
    shell.light("gate", p.mode === "gate" ? "on" : "off");
    shell.light("loop", p.mode === "loop" ? "on" : "off");
    shell.light("latch", p.latch ? "on" : "off");
    shell.light("reverse", p.reverse ? "on" : "off");
    shell.light("subpad", lvl ? "on" : "off");
    shell.light("startEnd", perf.screen.value === "wave" ? "on" : "off");
    const sel = buses.selected.value;
    for (let f = 0; f < 6; f++) {
      const lit = sel <= 2 ? buses.on[sel - 1]!.value && buses.fxIdx[sel - 1]!.value === f : false;
      shell.light(`fx${f + 1}` as ControlId, lit ? "on" : "off");
    }
    shell.light("fxbus", sel === 2 ? "blink" : "on", "#ff8a00");
    shell.light("input", sel <= 2 && buses.muted[(sel - 1) as 0 | 1].value ? "blink" : "off");
    shell.light("rec", player.armed.value ? (player.playing ? "on" : "blink") : "off");
    shell.light("bpmSync", player.playing ? "on" : "off");
    shell.light("patternEdit", scr === "step" ? "on" : "off");
    shell.light("patternSelect", scr === "chain" ? "on" : "off");
    shell.light("mark", player.chain.value.length ? "dim" : "off");
    capture.lights();
    project.lights();
  };
  effect(() => {
    capture.rev.value;
    paintLights();
  });
  shell.setBank("A");
  // the wave screen's playhead moves with the sound
  let last: number | null | undefined;
  let lastHeard = "";
  let lastLive = 0;
  const tick = (now = performance.now()) => {
    const scr = perf.screen.value;
    const h = player.heard();
    const key = h ? `${h.g}` : "";
    if (key !== lastHeard) {
      lastHeard = key;
      if (scr === "step" || scr === "chain" || scr === "top") draw();
      if (scr === "step" || scr === "chain") paintLights();
    }
    if (capture.live() && now - lastLive > 80) {
      lastLive = now;
      draw();
    }
    if (perf.screen.value === "wave") {
      const h = perf.playhead(perf.current);
      if (h !== last) {
        last = h;
        draw();
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return { gb, perf, player };
}
export { BANKS };
