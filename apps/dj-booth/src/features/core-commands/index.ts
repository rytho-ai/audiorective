// The built-in command set: deck transport, cues, loops, tempo, mixer nudges, FX, headphones, library browse, UI. Ids are stable (saved
// key maps and MIDI maps point at them). Add commands from your own feature with `Feature.commands`.
//
//   deck.<A|B>.play (state: playing, position, loaded, key) | cue (hold) | sync | master | keylock | quantize | phones | tempo.reset | tempo.range
//   deck.<X>.nudge.minus | nudge.plus (hold)   deck.<X>.tempo.down | tempo.up (repeat)
//   deck.<X>.hotcue.<1-8> | hotcue.delete.<1-8>   deck.<X>.loop.<0.5|1|2|4|8|16> | loop.half | loop.double | loop.exit
//   deck.<X>.keyshift.up | keyshift.down | keyshift.reset | keyshift.match (state: keyShift, key, effectiveKey)   deck.<X>.keyshift (typed: semitones)
//   deck.<X>.grid.half | grid.double
//   deck.<X>.jump.back | jump.forward (by the deck's jump size) | jump.size.down | jump.size.up   deck.<X>.loop.in | loop.out
//   deck.<X>.jump.back.<n> | jump.forward.<n> (n = 1 2 4 8 16 32)   deck.<X>.jump (typed: beats)
//   xfader.nudge.left | right | center     fx.toggle     phones.toggle
//   library.loadSelected.<A|B>   library.browse.up | down
//   ui.shortcuts   ui.route.<perform|library|settings>
import type { App } from "../../core/app";
import type { CommandDef } from "../../core/commands";
import type { Feature } from "../../core/features";
import { keyState, MAX_KEY_SHIFT } from "../../engine/key";
import { BEAT_LOOPS, HOT_CUES, JUMP_BEATS, type DeckCtl } from "../../state/deckctl";
import { strings } from "@audiorective/i18n/dj-booth/core-commands";

const NUDGE = 0.04;
const TEMPO_STEP = 0.01;

function deckCommands(app: App, ctl: DeckCtl): CommandDef[] {
  const id = ctl.id;
  const g = id;
  const p = { deck: id };
  const def = (
    suffix: string,
    label: string,
    run: (a?: Record<string, unknown>) => void,
    extra: Partial<CommandDef> = {},
    params: Record<string, string | number> = p,
  ): CommandDef => ({
    id: `deck.${id}.${suffix}`,
    group: g,
    label,
    params,
    run,
    ...extra,
  });
  const keyShiftState = () => ({ keyShift: ctl.keyShift.value, key: keyState(ctl.key.value), effectiveKey: keyState(ctl.effectiveKey.value) });
  const list: CommandDef[] = [
    def("play", "cmd.play", () => ctl.playPause(), {
      state: () => ({
        playing: ctl.deck.cells.playing.value,
        position: +ctl.deck.positionAt().toFixed(3),
        loaded: ctl.track.value?.title ?? null,
        key: keyState(ctl.key.value),
        effectiveKey: keyState(ctl.effectiveKey.value),
        keyShift: ctl.keyShift.value,
      }),
    }),
    def("cue", "cmd.cue", () => ctl.cueDown(), { release: () => ctl.cueUp() }),
    def("sync", "cmd.sync", () => app.syncPress(ctl), { state: () => ({ sync: ctl.sync.value, master: app.master.value === id }) }),
    def("master", "cmd.master", () => (app.master.value = id)),
    def("keylock", "cmd.keylock", () => (ctl.keylock.value = !ctl.keylock.value), { state: () => ({ keylock: ctl.keylock.value }) }),
    def("quantize", "cmd.quantize", () => (ctl.quantize.value = !ctl.quantize.value), { state: () => ({ quantize: ctl.quantize.value }) }),
    def("phones", "cmd.phones", () => (ctl.strip.params.cue.value = !ctl.strip.params.cue.value)),
    def("tempo.reset", "cmd.tempoReset", () => ctl.setFader(0), { state: () => ({ tempo: ctl.tempo, bpm: ctl.effectiveBpm }) }),
    def("tempo.range", "cmd.tempoRange", () => (app.settings.tempoRange.value = app.settings.tempoRange.value === 0.08 ? 0.16 : 0.08)),
    def("nudge.minus", "cmd.nudgeMinus", () => ctl.nudge(-NUDGE), { release: () => ctl.nudge(0) }),
    def("nudge.plus", "cmd.nudgePlus", () => ctl.nudge(NUDGE), { release: () => ctl.nudge(0) }),
    def("tempo.down", "cmd.tempoDown", () => ctl.setFader(ctl.fader.value - TEMPO_STEP), { repeat: true }),
    def("tempo.up", "cmd.tempoUp", () => ctl.setFader(ctl.fader.value + TEMPO_STEP), { repeat: true }),
    def("keyshift.up", "cmd.keyShiftUp", () => ctl.setKeyShift(ctl.keyShift.value + 1), { state: keyShiftState }),
    def("keyshift.down", "cmd.keyShiftDown", () => ctl.setKeyShift(ctl.keyShift.value - 1), { state: keyShiftState }),
    def("keyshift.reset", "cmd.keyShiftReset", () => ctl.setKeyShift(0), { state: keyShiftState }),
    def("keyshift.match", "cmd.keyShiftMatch", () => app.matchKey(ctl), { state: keyShiftState }),
    def("loop.half", "cmd.loopHalf", () => ctl.loopScale(0.5)),
    def("loop.double", "cmd.loopDouble", () => ctl.loopScale(2)),
    def("loop.exit", "cmd.loopExit", () => ctl.loopExit()),
    def("loop.in", "cmd.loopIn", () => ctl.loopInPress(), { state: () => ({ loopIn: ctl.loopIn.value }) }),
    def("loop.out", "cmd.loopOut", () => ctl.loopOutPress(), { state: () => ({ loop: ctl.deck.cells.loop.value }) }),
    def("jump.back", "cmd.jumpBack", () => ctl.beatJump(-ctl.jumpBeats.value), { state: () => ({ beats: ctl.jumpBeats.value }) }),
    def("jump.forward", "cmd.jumpForward", () => ctl.beatJump(ctl.jumpBeats.value), { state: () => ({ beats: ctl.jumpBeats.value }) }),
    def("jump.size.down", "cmd.jumpSizeDown", () => ctl.stepJumpSize(-1), { state: () => ({ beats: ctl.jumpBeats.value }) }),
    def("jump.size.up", "cmd.jumpSizeUp", () => ctl.stepJumpSize(1), { state: () => ({ beats: ctl.jumpBeats.value }) }),
    def("grid.half", "cmd.gridHalf", () => ctl.setGridScale(0.5)),
    def("grid.double", "cmd.gridDouble", () => ctl.setGridScale(2)),
    // absolute controls with typed arguments (the same ids a tool bridge or a MIDI fader would call)
    def("tempo.set", "cmd.tempoSet", (a) => ctl.setFader((a!.percent as number) / 100 / app.settings.tempoRange.value), {
      args: { percent: { type: "number", min: -16, max: 16, description: "tempo change in percent; the fader range clamps it" } },
      state: () => ({ percent: +((ctl.tempo - 1) * 100).toFixed(2), bpm: ctl.effectiveBpm }),
    }),
    def("keyshift", "cmd.keyShiftSet", (a) => ctl.setKeyShift(a!.semitones as number), {
      args: {
        semitones: {
          type: "integer",
          min: -MAX_KEY_SHIFT,
          max: MAX_KEY_SHIFT,
          description: "key shift in semitones (0 = original key); with keylock on the speed does not change",
        },
      },
      state: keyShiftState,
    }),
    def("hotcue", "cmd.hotcueSlot", (a) => ctl.hotcue((a!.slot as number) - 1, "jump"), {
      args: { slot: { type: "integer", min: 1, max: HOT_CUES, description: "slot 1-8: sets the cue when empty, jumps to it when set" } },
      state: () => ({ cues: ctl.hotcues.value }),
    }),
    def("loop.beats", "cmd.loopSet", (a) => ctl.beatLoop(a!.beats as number), {
      args: { beats: { type: "number", enum: BEAT_LOOPS, description: "loop length in beats, from the playhead" } },
      state: () => ({ loopBeats: ctl.loopBeats.value, loop: ctl.deck.cells.loop.value }),
    }),
    def("eq", "cmd.eqSet", (a) => (ctl.strip.params[a!.band as "low" | "mid" | "high"].value = a!.db as number), {
      args: { band: { type: "string", enum: ["low", "mid", "high"] }, db: { type: "number", min: -26, max: 6, description: "-26 is a kill" } },
      state: () => ({ low: ctl.strip.params.low.value, mid: ctl.strip.params.mid.value, high: ctl.strip.params.high.value }),
    }),
    def("jump", "cmd.jumpBeats", (a) => ctl.beatJump(a!.beats as number), {
      args: {
        beats: {
          type: "integer",
          min: -Math.max(...JUMP_BEATS) * 4,
          max: Math.max(...JUMP_BEATS) * 4,
          description: "beats to move, negative = back; keeps the phase; with a loop on, moves the loop",
        },
      },
      state: () => ({ position: +ctl.deck.positionAt().toFixed(3), loop: ctl.deck.cells.loop.value }),
    }),
    def("seek", "cmd.seek", (a) => ctl.deck.seek(a!.seconds as number), {
      args: { seconds: { type: "number", min: 0, description: "source time in seconds" } },
    }),
  ];
  for (const n of BEAT_LOOPS) {
    // pressing the active size again leaves the loop
    list.push(
      def(
        `loop.${n}`,
        "cmd.loopBeats",
        () => (ctl.loopBeats.value === n ? ctl.loopExit() : ctl.beatLoop(n)),
        {},
        { deck: id, n: n === 0.5 ? "½" : n },
      ),
    );
  }
  for (const n of JUMP_BEATS) {
    list.push(def(`jump.back.${n}`, "cmd.jumpBackN", () => ctl.beatJump(-n), {}, { deck: id, n }));
    list.push(def(`jump.forward.${n}`, "cmd.jumpForwardN", () => ctl.beatJump(n), {}, { deck: id, n }));
  }
  for (let i = 1; i <= HOT_CUES; i++) {
    list.push(def(`hotcue.${i}`, "cmd.hotcue", () => ctl.hotcue(i - 1, "jump"), {}, { deck: id, n: i }));
    list.push(def(`hotcue.delete.${i}`, "cmd.hotcueDelete", () => ctl.hotcue(i - 1, "delete"), {}, { deck: id, n: i }));
  }
  return list;
}

function mixerCommands(app: App): CommandDef[] {
  const xf = app.engine.xf;
  const move = (to: number) => {
    xf.pos = Math.min(1, Math.max(0, to));
    app.engine.applyCrossfade();
  };
  const sel = (dir: 1 | -1) => () => {
    const list = app.browseList();
    if (!list.length) return;
    const at = list.findIndex((e) => e.id === app.selected.value);
    app.selected.value = list[Math.min(list.length - 1, Math.max(0, at < 0 ? (dir > 0 ? 0 : list.length - 1) : at + dir))]!.id;
  };
  const loadSelected = (ctl: DeckCtl) => () => {
    const entry = app.library.value.find((e) => e.id === app.selected.value);
    if (!entry) return app.notify("notice.load.nothingSelected");
    void app.loadInto(ctl, entry);
  };
  const c = (
    id: string,
    group: string,
    label: string,
    run: (a?: Record<string, unknown>) => void,
    params?: Record<string, string | number>,
    extra: Partial<CommandDef> = {},
  ): CommandDef => ({ id, group, label, run, params, ...extra });
  return [
    c("xfader.set", "mixer", "cmd.xfSet", (a) => move(a!.position as number), undefined, {
      args: { position: { type: "number", min: 0, max: 1, description: "0 = all deck A, 1 = all deck B" } },
      state: () => ({ position: xf.pos, curve: xf.curve }),
    }),
    c(
      "fx.set",
      "mixer",
      "cmd.fxSet",
      (a) => {
        const st = app.engine.fx.state;
        st.kind = a!.kind as "echo" | "reverb" | "sweep";
        st.beats = a!.beats as number;
        st.wet = a!.wet as number;
        app.refreshFx();
      },
      undefined,
      {
        args: {
          kind: { type: "string", enum: ["echo", "reverb", "sweep"] },
          beats: { type: "number", enum: [0.25, 0.5, 1, 2, 4] },
          wet: { type: "number", min: 0, max: 1 },
        },
        state: () => ({ ...app.engine.fx.state, target: [...app.engine.fx.state.target] }),
      },
    ),
    c(
      "library.load",
      "browser",
      "cmd.loadTrack",
      (a) => {
        const entry = app.library.value.find((e) => e.id === a!.trackId);
        if (!entry) return app.notify("notice.load.nothingSelected");
        void app.loadInto(a!.deck === "B" ? app.B : app.A, entry);
      },
      undefined,
      {
        args: { deck: { type: "string", enum: ["A", "B"] }, trackId: { type: "string", description: "id of a library row" } },
        state: () => ({ tracks: app.library.value.map((e) => ({ id: e.id, title: e.title, artist: e.artist })) }),
      },
    ),
    c("xfader.nudge.left", "mixer", "cmd.xfLeft", () => move(xf.pos - 0.1), undefined, { state: () => ({ position: xf.pos }) }),
    c("xfader.nudge.right", "mixer", "cmd.xfRight", () => move(xf.pos + 0.1)),
    c("xfader.nudge.center", "mixer", "cmd.xfCenter", () => move(0.5)),
    c(
      "fx.toggle",
      "mixer",
      "cmd.fxToggle",
      () => {
        app.engine.fx.state.on = !app.engine.fx.state.on;
        app.refreshFx();
      },
      undefined,
      { state: () => ({ on: app.engine.fx.state.on }) },
    ),
    c("phones.toggle", "mixer", "cmd.phonesToggle", () => {
      // the cue of the master deck (deck A when nothing is master); a cue needs a headphone mode, so "off" turns split on
      const ctl = app.masterDeck() ?? app.A;
      if (app.settings.phonesMode.value === "off") app.settings.phonesMode.value = "split";
      ctl.strip.params.cue.value = !ctl.strip.params.cue.value;
    }),
    c("library.loadSelected.A", "browser", "cmd.loadSelected", loadSelected(app.A), { deck: "A" }),
    c("library.loadSelected.B", "browser", "cmd.loadSelected", loadSelected(app.B), { deck: "B" }),
    c("library.browse.up", "browser", "cmd.browseUp", sel(-1)),
    c("library.browse.down", "browser", "cmd.browseDown", sel(1)),
    c("ui.shortcuts", "ui", "cmd.shortcuts", () => (app.shortcutsOpen.value = !app.shortcutsOpen.value)),
    c("ui.route.perform", "ui", "cmd.routePerform", () => (app.route.value = "perform")),
    c("ui.route.settings", "ui", "cmd.routeSettings", () => (app.route.value = "settings")),
  ];
}

export const feature: Feature = {
  strings,
  commands: (app) => [...deckCommands(app, app.A), ...deckCommands(app, app.B), ...mixerCommands(app)],
};
