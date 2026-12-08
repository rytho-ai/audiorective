import { cell } from "@audiorective/core";
import type { ControlId, KnobId, Shell } from "./shell";
import { peakOf, Resampler, SILENT, SkipBack, takeToBuffer } from "./engine/capture";
import { Chopper, sliceFrames } from "./engine/chop";
import type { Slab } from "./engine/engine";
import type { PatternPlayer } from "./engine/patterns";
import type { Performer } from "./engine/performer";
import type { Pad } from "./engine/types";

const SLICES = [2, 4, 8, 16] as const;
const SILENT_MSG = "SILENT - NOT SAVED";

/**
 * Skip-back, chop and resample: the keys, knobs and screens of capturing audio.
 * ROLL opens skip-back, RESAMPLE arms a take, REC SETUP picks 1/2/4 bars, MARK on the wave screen opens the chop editor, KEEP saves.
 */
export function createCaptureUi(shell: Shell, gb: Slab, perf: Performer, player: PatternPlayer) {
  const sb = new SkipBack(gb, player);
  const rs = new Resampler(gb, player);
  const chop = new Chopper();
  const rev = cell(0);
  const bump = () => rev.value++;
  chop.rev.subscribe(bump);
  rs.state.subscribe(bump);
  rs.bars.subscribe(bump);
  sb.window.subscribe(bump);
  let message = "";
  let messageAt = 0;
  const say = (m: string, ms = 2500) => {
    message = m;
    messageAt = performance.now() + ms;
    bump();
    setTimeout(bump, ms + 20);
  };
  const msg = () => (performance.now() < messageAt ? message : "");

  // ---- skip-back ----
  const openSkip = () => {
    perf.screen.value = "skip";
    sb.back.value = Math.min(sb.seconds, (2 * (4 * 60)) / player.tempo.value) || 1;
    bump();
  };
  /** Keep whole bars of the history on a pad: the take ends `endBack` bars before the usual end, `bars` long (the mark's length when omitted). */
  const skipSave = (pad: Pad, opts: { bars?: number; endBack?: number } = {}) => {
    const bar = sb.barFrames();
    if (sb.held < bar) return { error: "NOTHING CAPTURED" } as const;
    const end = sb.endFrame() - (opts.endBack ?? 0) * bar;
    const avail = Math.floor((end - Math.max(sb.first, sb.head - sb.cap)) / bar);
    const bars = Math.min(avail, opts.bars ?? sb.bars(end));
    if (bars < 1) return { error: "NOT ENOUGH HISTORY" } as const;
    const channels = sb.extract(end - bars * bar, end);
    const peak = peakOf(channels);
    if (peak < SILENT) return { error: SILENT_MSG } as const;
    perf.load(pad, takeToBuffer(channels, sb.sr), `SB${bars}`, "loop", true);
    bump();
    return { bars, frames: bars * bar, endFrame: end, peak };
  };
  const saveSkip = () => {
    const pad = perf.current;
    const r = skipSave(pad);
    shell.screen.popup(r.error ?? `${r.bars} BAR TO ${pad.id}`, 1400);
  };

  // ---- resample ----
  /** arm a take of `bars` bars onto `pad`; resolves when it is saved (or says why not) */
  const resamplePad = async (pad: Pad, bars: 1 | 2 | 4) => {
    if (gb.core.state.value !== "running") await gb.core.resume();
    rs.bars.value = bars;
    const take = await rs.arm(pad.id);
    if (!take) return { error: "CANCELLED OR BUSY" } as const;
    const peak = peakOf(take.channels);
    if (peak < SILENT) return { error: SILENT_MSG } as const;
    perf.load(pad, takeToBuffer(take.channels, take.sampleRate), `RS${bars}`, "loop", true);
    return { bars, frames: take.channels[0]!.length, peak };
  };
  const toggleResample = async () => {
    if (rs.state.value === "armed" || rs.state.value === "recording") {
      rs.cancel();
      return say("REC CANCELLED");
    }
    perf.screen.value = "rec";
    const pad = perf.current;
    const bars = rs.bars.value;
    const r = await resamplePad(pad, bars);
    if (r.error) return r.error === SILENT_MSG ? say(SILENT_MSG, 3500) : undefined;
    // the take is on its pad: leave the rec screen, and the popup says where it went
    if (perf.screen.value === "rec") perf.screen.value = "top";
    shell.screen.popup(`${bars} BAR TO ${pad.id}`, 2500);
  };

  // ---- chop ----
  /** put `slices` of `src` on consecutive pads from index `at` (no pads left: fewer); returns the pads written */
  const placeSlices = (src: Pad, slices: [number, number][], at: number) => {
    const buf = src.buffer!;
    const n = Math.min(slices.length, perf.pads.length - at);
    for (let i = 0; i < n; i++) perf.load(perf.pads[at + i]!, sliceFrames(buf, slices[i]![0], slices[i]![1]), `${src.name.slice(0, 5)}${i + 1}`);
    return perf.pads.slice(at, at + n).map((p, i) => ({ pad: p.id, from: slices[i]![0], frames: slices[i]![1] - slices[i]![0] }));
  };
  const assignSlices = (overwrite: boolean) => {
    const src = chop.pad!;
    // consecutive pads after the chopped one; in another bank than its own, from that bank's first pad
    let at = perf.pad(perf.bank.value, 1).index;
    if (perf.bank.value === src.bank && !overwrite) at = src.index + 1;
    const put = placeSlices(src, chop.slices(), at);
    if (put.length) shell.screen.popup(`${put.length} SLICES ${put[0]!.pad}-${perf.padById(put[put.length - 1]!.pad)!.n}`, 1600);
    else shell.screen.popup("NO PADS LEFT: SHIFT+KEEP", 2500);
  };
  /** chop a pad's region without the editor: equal slices or transients, onto the pads from `to` (default: the pads after it) */
  const chopPad = (src: Pad, o: { mode: "equal" | "auto"; n?: number; sens?: number; to?: Pad }) => {
    if (!src.buffer) return { error: "PAD EMPTY" } as const;
    const c = new Chopper();
    c.open(src);
    if (o.mode === "auto") c.setSens(o.sens ?? 0.5);
    else c.setEqual(o.n ?? 8);
    const at = o.to ? o.to.index : src.index + 1;
    return { mode: c.mode, slices: placeSlices(src, c.slices(), at) };
  };

  return {
    sb,
    rs,
    chop,
    skipSave,
    resamplePad,
    chopPad,
    rev,
    /** returns true when the key was handled here */
    press(id: ControlId, shift = false): boolean {
      switch (id) {
        case "roll":
          if (perf.screen.value === "skip") perf.screen.value = "top";
          else openSkip();
          return true;
        case "resample":
          void toggleResample();
          return true;
        case "recSetup": {
          const b = rs.bars.value === 1 ? 2 : rs.bars.value === 2 ? 4 : 1;
          rs.bars.value = b;
          if (perf.screen.value !== "skip") perf.screen.value = "rec";
          shell.screen.popup(`${b} BAR`, 700);
          return true;
        }
        case "keep":
          if (perf.screen.value === "skip") return (saveSkip(), true);
          if (perf.screen.value === "wave" && chop.active.value) return (assignSlices(shift), true);
          return false;
        case "mark":
          if (perf.screen.value !== "wave") return false;
          if (chop.active.value) chop.close();
          else if (!chop.open(perf.current)) shell.screen.popup("PAD EMPTY", 800);
          bump();
          return true;
        case "exit":
          rs.cancel();
          chop.close();
          return false;
      }
      return false;
    },
    encoder(d: number): boolean {
      if (perf.screen.value === "skip") {
        const beat = 60 / player.tempo.value;
        sb.back.value = Math.min(sb.seconds, Math.max(beat, sb.back.value - d * beat)); // +1 moves the mark right, toward now
        bump();
        return true;
      }
      if (perf.screen.value === "wave" && chop.active.value) {
        chop.move(d);
        return true;
      }
      return false;
    },
    knob(id: KnobId, v: number): boolean {
      if (perf.screen.value === "skip" && id === "ctrl1") {
        sb.window.value = v < 0.5 ? 25 : 40;
        return true;
      }
      if (perf.screen.value === "wave" && chop.active.value) {
        if (id === "ctrl1") chop.setSens(v);
        else if (id === "ctrl2") {
          const n = SLICES[Math.min(3, Math.floor(v * 4))]!;
          if (n !== chop.n || chop.mode !== "equal") chop.setEqual(n);
        } else if (id === "ctrl3") chop.select(Math.round(v * (chop.marks.length - 1)));
        return true;
      }
      return false;
    },
    /** park the knobs where the capture screens' values are; true when it did */
    knobs(): boolean {
      if (perf.screen.value === "skip") {
        shell.setKnob("ctrl1", sb.window.value === 25 ? 0.25 : 0.75);
        return true;
      }
      if (perf.screen.value === "wave" && chop.active.value) {
        shell.setKnob("ctrl1", chop.sens);
        shell.setKnob("ctrl2", (SLICES.indexOf(chop.n as 2) + 0.5) / 4);
        shell.setKnob("ctrl3", chop.marks.length > 1 ? chop.selected / (chop.marks.length - 1) : 0);
        return true;
      }
      return false;
    },
    /** draw a capture screen; true when it did */
    draw(): boolean {
      const scr = perf.screen.value;
      if (scr === "skip") {
        const back = sb.back.value;
        const win = sb.window.value;
        const end = sb.endFrame();
        const bars = sb.bars(end);
        const barSec = (4 * 60) / player.tempo.value;
        // the take is `bars` whole bars ending at `end`; the selection shows exactly that stretch of the window
        const lag = (sb.head - end) / sb.sr;
        const from = 1 - Math.min(win, bars * barSec + lag) / win;
        shell.screen.skipback({
          seconds: win,
          peaks: sb.peaks(),
          mark: Math.max(0, 1 - Math.min(win, back) / win),
          selection: [Math.max(0, from), Math.max(0, 1 - lag / win)],
          label: "SKIP",
          footer: [`-${back.toFixed(1)}S`, `${bars} BAR`, `TO ${perf.current.id}`],
        });
        return true;
      }
      if (scr === "rec") {
        const st = rs.state.value;
        const id = rs.target && st !== "idle" && st !== "done" ? rs.target : perf.current.id;
        const bars = rs.bars.value;
        const hint =
          st === "armed"
            ? player.playing
              ? `NEXT BAR TO ${id}`
              : `STARTING TO ${id}`
            : st === "recording"
              ? `REC ${bars}BAR TO ${id}`
              : msg() || `RESAMPLE ${bars}BAR TO ${id}`;
        shell.screen.rec({
          bpm: player.tempo.value,
          progress: rs.progress(),
          level: sb.level(),
          label: st === "recording" ? "rEC" : st === "armed" ? "rdy" : "rEC",
          hint,
        });
        return true;
      }
      if (scr === "wave" && chop.active.value && chop.pad?.buffer) {
        const p = chop.pad;
        const len = p.buffer!.length;
        shell.screen.wave({
          peaks: p.peaks,
          mode: "chop",
          markers: chop.marks.map((m) => m / len),
          selected: chop.selected,
          pad: p.id,
          labels: ["SENS", "SLICES", "SELECT"],
          footer: ["ENC:MOVE", `${chop.slices().length} ${chop.mode === "equal" ? "EQ" : chop.mode === "auto" ? "AUTO" : "MAN"}`, "KEEP"],
          playhead: perf.playhead(p),
        });
        return true;
      }
      return false;
    },
    lights() {
      const scr = perf.screen.value;
      shell.light("roll", scr === "skip" ? "on" : "off");
      const st = rs.state.value;
      shell.light("resample", st === "armed" ? "blink" : st === "recording" ? "on" : "off");
      shell.light("recSetup", scr === "rec" ? "on" : "off");
      shell.light("keep", scr === "skip" || (scr === "wave" && chop.active.value) ? "dim" : "off");
      if (scr === "wave") shell.light("mark", chop.active.value ? "on" : "dim");
    },
    /** tick: the screens that move on their own */
    live(): boolean {
      const scr = perf.screen.value;
      return scr === "skip" || scr === "rec";
    },
  };
}
