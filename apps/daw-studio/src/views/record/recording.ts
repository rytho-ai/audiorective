import { effect } from "@audiorective/core";
import { countInClicks } from "@audiorective/clock";
import { AudioRecorder, MicrophoneInput } from "@audiorective/recorder";
import type { RecordedAudioSpan } from "@audiorective/recorder";
import { createOpfsAudioMediaWriter } from "@audiorective/daw/runtime";
import type { AudioMedia, AudioMediaWriter } from "@audiorective/daw/project";
import { MidiRecorder } from "@audiorective/midi/web";
import type { MidiTake } from "@audiorective/midi";
import type { App } from "../../app";
import { getLiveKeyboard } from "../session/keyboard";
import { settings } from "../../settings";
import { click } from "../transport/metronome";
import { t } from "../../i18n";
import { recordElapsed, recordLatencyMs, recordLoopTakes, recordNote, recordPhase, recordSource } from "./state";
import { checkpointTake, newCheckpointName } from "./recovery";
import { refreshRecoveryList } from "./panel-bus";
import { toast } from "./toast";
import { carve } from "../arrange/edit";

export interface Recording {
  toggle(): Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Shown when a take cannot be placed; the library's English reason goes to the console, not the screen. */
const placeFailed = () => t("record.placeFailed");
/** How long before the count-in ends the transport is told to start: time to flush and load media. */
const START_MARGIN_MS = 300;
const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/** A live signal source for the recorder: the microphone, or a page-made pulsing tone. */
interface Input {
  label: string;
  connect(recorder: AudioRecorder): void;
  dispose(): void;
}

function testSignal(ctx: AudioContext): Input {
  const osc1 = new OscillatorNode(ctx, { type: "sawtooth", frequency: 220 });
  const osc2 = new OscillatorNode(ctx, { type: "sine", frequency: 331 });
  const mix = new GainNode(ctx, { gain: 0.5 });
  const gate = new GainNode(ctx, { gain: 0 }); // 0.4 + 0.35 * sin(2 Hz): a pulsing tone, never silent
  const bias = new ConstantSourceNode(ctx, { offset: 0.4 });
  const lfo = new OscillatorNode(ctx, { type: "sine", frequency: 2 });
  const lfoDepth = new GainNode(ctx, { gain: 0.35 });
  osc1.connect(mix);
  osc2.connect(mix);
  mix.connect(gate);
  bias.connect(gate.gain);
  lfo.connect(lfoDepth).connect(gate.gain);
  const sources = [osc1, osc2, bias, lfo];
  sources.forEach((s) => s.start());
  return {
    label: t("record.source.test"),
    connect: (recorder) => void gate.connect(recorder.input),
    dispose: () => {
      sources.forEach((s) => s.stop());
      gate.disconnect();
    },
  };
}

async function openInput(app: App): Promise<Input> {
  if (recordSource.value === "test") return testSignal(app.ctx);
  // The signal also disposes the microphone when it aborts after open, so the timeout must be cleared once it resolves.
  const ctl = new AbortController();
  const timeout = setTimeout(() => ctl.abort(new DOMException("timeout", "TimeoutError")), 4000);
  try {
    const mic = await MicrophoneInput.open(app.ctx, { signal: ctl.signal }).finally(() => clearTimeout(timeout));
    return {
      label: t("record.source.mic"),
      connect: (recorder) => mic.connect(recorder),
      dispose: () => mic.dispose(),
    };
  } catch (err) {
    const name = err instanceof DOMException ? err.name : err instanceof Error ? err.name : "Error";
    const msg = t("record.micFailed", { name });
    recordNote.value = msg;
    toast(msg);
    return testSignal(app.ctx);
  }
}

const instances = new WeakMap<App, Recording>();

export function createRecording(app: App): Recording {
  const have = instances.get(app);
  if (have) return have;
  const rec = build(app);
  instances.set(app, rec);
  return rec;
}

/** What a running recording holds until Stop. */
interface Active {
  kind: "audio" | "midi";
  trackId: string;
  startBeat: number;
  /** Loop pass length in seconds when each pass is its own take. */
  passSeconds: number | null;
  anchor: ReturnType<App["ws"]["takeAnchor"]>;
  stop(): Promise<void>;
  cancel(): void;
}

function build(app: App): Recording {
  const ws = app.ws;
  let active: Active | null = null;
  let countInCancel: (() => void) | null = null;
  let timer = 0;
  /** Temporary OPFS take files this session made; released when another project opens. */
  const ownedMedia = new Set<AudioMedia>();
  let checkpointName: string | undefined;
  let seenProject = app.project;
  effect(() => {
    const p = app.project;
    if (p === seenProject) return;
    seenProject = p;
    checkpointName = undefined;
    const old = [...ownedMedia];
    ownedMedia.clear();
    void Promise.all(old.map((m) => m.dispose().catch(() => undefined)));
  });

  /** Seconds of input-latency correction to apply to a new take. */
  const latencySeconds = () => recordLatencyMs.value / 1000;

  /** Stream a recoverable copy of the project to OPFS; returns the text to append to the status line. */
  async function checkpoint(): Promise<string> {
    try {
      await app.ws.flush();
      checkpointName ??= newCheckpointName(app.project.title);
      await checkpointTake(app.ws, checkpointName);
      refreshRecoveryList();
      return t("record.cpCreated");
    } catch (error) {
      console.error("checkpoint failed", error);
      return t("record.cpFailed", { error: error instanceof Error ? error.message : String(error) });
    }
  }

  // Stopping the transport from anywhere else ends the recording too.
  effect(() => {
    const state = ws.transport.state.value;
    if (state !== "playing" && recordPhase.value === "recording") void finish();
  });

  /** Where recording starts: the loop start when loop takes apply, else the nearest bar line at or after the playhead. */
  function startPlan(): { startBeat: number; passSeconds: number | null } {
    const p = app.project;
    const region = ws.loop.cells.region.value;
    if (ws.loop.cells.enabled.value && region && recordLoopTakes.value) {
      const passSeconds = p.tempoMap.beatToSeconds(region.endBeat) - p.tempoMap.beatToSeconds(region.startBeat);
      return { startBeat: region.startBeat, passSeconds };
    }
    const beat = Math.max(0, p.tempoMap.secondsToBeat(ws.position));
    const { bar, beatInBar } = p.meterMap.beatToBar(beat);
    const barBeats = p.meterMap.barBeatsAt(beat);
    return { startBeat: p.meterMap.barToBeat(beatInBar > barBeats / 2 ? bar + 1 : bar), passSeconds: null };
  }

  /** Seek to the start bar, play the count-in (settings bars of clicks) when it is on, then start the transport. Resolves false if cancelled. */
  async function runUp(startBeat: number): Promise<boolean> {
    const p = app.project;
    await app.ctx.resume();
    if (ws.transport.state.value === "playing") ws.pause();
    ws.seek(p.tempoMap.beatToSeconds(startBeat));
    const bars = settings.countInBars.value;
    if (bars > 0) {
      recordPhase.value = "count-in";
      const bpm = p.tempoMap.bpmAtBeat(startBeat);
      const { currentTime, sampleRate } = app.ctx;
      // On a whole frame, so the recorder and the transport begin on the same sample.
      const end = Math.ceil((currentTime + 0.12 + (bars * p.meterMap.barBeatsAt(startBeat) * 60) / bpm) * sampleRate) / sampleRate;
      const clicks = [...countInClicks(ws.transport.bars, startBeat, { when: end, bpm, bars })].map(({ when, downbeat }) =>
        click(app.ctx, when, downbeat),
      );
      const cancel = new Promise<boolean>((resolve) => (countInCancel = () => resolve(true)));
      // Wake up early and let the audio clock place the start exactly where the count-in ends.
      const cancelled = await Promise.race([cancel, sleep((end - app.ctx.currentTime) * 1000 - START_MARGIN_MS).then(() => false)]);
      countInCancel = null;
      if (cancelled) for (const silence of clicks) silence();
      if (cancelled) return false;
      await ws.play({ at: end });
      return true;
    }
    await ws.play();
    return true;
  }

  /** Audio time the transport sounds the start beat: play() leaves a short lead, and a take must not begin inside it. */
  const startTime = (startBeat: number) => Math.max(ws.transport.timeline.beatToTime(startBeat), app.ctx.currentTime);

  function tickElapsed(t0: number) {
    window.clearInterval(timer);
    timer = window.setInterval(() => (recordElapsed.value = app.ctx.currentTime - t0), 200);
  }

  // ------------------------------------------------------------ audio
  async function startAudio(trackId: string) {
    const plan = startPlan();
    const input = await openInput(app);
    const recorder = new AudioRecorder(app.ctx, { channels: 1 });
    let writer: AudioMediaWriter | undefined;
    try {
      writer = await createOpfsAudioMediaWriter(app.ctx.sampleRate, 1);
      await recorder.ready;
      input.connect(recorder);
      if (!(await runUp(plan.startBeat))) {
        input.dispose();
        recorder.dispose();
        await writer.abort().catch(() => undefined);
        recordPhase.value = "idle";
        return;
      }
      const when = startTime(plan.startBeat);
      const anchor = ws.takeAnchor(when);
      const w = writer;
      const latency = latencySeconds();
      const pending = recorder.record({ when, onChunk: (chunk) => w.writeChunk(chunk) });
      const settled = pending.then(
        (take) => ({ take }) as { take: RecordedAudioSpan },
        (error) => ({ error }) as { error: unknown },
      );
      recordPhase.value = "recording";
      tickElapsed(app.ctx.currentTime);
      recordNote.value = t("record.recordingInput", { input: input.label }) + (plan.passSeconds ? t("record.recordingLoopTakes") : "");
      active = {
        kind: "audio",
        trackId,
        startBeat: plan.startBeat,
        passSeconds: plan.passSeconds,
        anchor,
        async stop() {
          let result: { take: RecordedAudioSpan } | { error: unknown };
          try {
            await recorder.stop({ result: "span" });
            result = await settled;
          } catch (error) {
            result = { error };
          }
          ws.pause();
          input.dispose();
          recorder.dispose();
          if ("error" in result) {
            await w.abort().catch(() => undefined);
            if (isAbort(result.error)) toast(t("record.tooShort"));
            else toast(t("record.failed", { error: result.error instanceof Error ? result.error.message : String(result.error) }));
            return;
          }
          let media: AudioMedia | undefined;
          try {
            media = await w.finish(result.take);
            await placeAudioTake(trackId, media, result.take, anchor, plan.passSeconds, latency);
          } catch (error) {
            console.error("audio take placement failed", error);
            await media?.dispose().catch(() => undefined);
            await w.abort().catch(() => undefined);
            toast(placeFailed());
          }
        },
        cancel() {
          recorder.cancel();
          void w.abort().catch(() => undefined);
        },
      };
    } catch (err) {
      input.dispose();
      recorder.dispose();
      await writer?.abort().catch(() => undefined);
      throw err;
    }
  }

  async function placeAudioTake(
    trackId: string,
    media: AudioMedia,
    take: RecordedAudioSpan,
    anchor: Active["anchor"],
    passSeconds: number | null,
    latency: number,
  ) {
    const project = app.project;
    const track = project.tracks.find((t) => t.id === trackId);
    if (!track) return void (await media.dispose());
    const sr = media.sampleRate;
    // Input-latency correction moves the take earlier. Where that would cross project zero, the take is placed
    // at zero and its head is trimmed by the same amount: the same result as recording with preroll.
    let at: number;
    let trimFrames = 0;
    try {
      at = ws.takePosition(anchor, take, latency);
    } catch (error) {
      if (!(error instanceof RangeError) || latency <= 0) throw error;
      const base = ws.takePosition(anchor, take, 0);
      at = 0;
      trimFrames = Math.min(media.frameCount - 1, Math.max(0, Math.round((latency - base) * sr)));
    }
    let frames = media.frameCount - trimFrames;
    let passes = 1;
    if (passSeconds) {
      const passFrames = Math.round(passSeconds * sr);
      passes = Math.floor(frames / passFrames);
      if (passes >= 1) frames = passes * passFrames;
      else passes = 1;
    }
    const seconds = frames / sr;
    const startBar = project.meterMap.beatToBar(project.tempoMap.secondsToBeat(at)).bar;
    project.edit(
      passes > 1 ? t("record.edit.recordLoop", { passes }) : t("record.edit.record"),
      () => {
        const name = passes > 1 ? t("record.takeClipName", { n: passes, count: passes }) : t("record.edit.record");
        // the take wins: cut its range out of whatever was already on the track
        carve(project, trackId, project.tempoMap.secondsToBeat(at), project.tempoMap.secondsToBeat(at + seconds / passes));
        const clip = project.addAudioMediaClip(trackId, media, at, { name, startFrame: trimFrames, frameCount: frames });
        // The loop passes sit back to back in one recording; the clip plays the last pass and the picker moves its window.
        if (passes > 1) project.setClipSourceRange(clip.id, { start: (passes - 1) * (seconds / passes), end: seconds });
      },
      { author: app.author },
    );
    ownedMedia.add(media);
    const lost = take.dropouts?.reduce((n, g) => n + g.endFrame - g.startFrame, 0) ?? 0;
    const trimNote = trimFrames ? t("record.trimNote", { ms: ((trimFrames / sr) * 1000).toFixed(0) }) : "";
    recordNote.value =
      t("record.recorded", { name: track.name, bar: startBar, sec: seconds.toFixed(1) }) +
      (passes > 1 ? t("record.recordedPasses", { passes }) : "") +
      trimNote +
      (lost ? t("record.dropout", { sec: (lost / sr).toFixed(3) }) : "");
    recordNote.value += await checkpoint();
    toast(recordNote.value);
  }

  // ------------------------------------------------------------ midi
  async function startMidi(trackId: string) {
    const plan = startPlan();
    const live = await getLiveKeyboard(app);
    live.show(trackId);
    const recorder = new MidiRecorder(app.ctx, live.keyboard);
    const detach = ws.transport.attach(recorder);
    try {
      if (!(await runUp(plan.startBeat))) {
        detach();
        recorder.dispose();
        live.target.value = null;
        recordPhase.value = "idle";
        return;
      }
      const when = startTime(plan.startBeat);
      const anchor = ws.takeAnchor(when);
      const pending = recorder.record({ when });
      const settled = pending.then(
        (take) => ({ take }) as { take: MidiTake },
        (error) => ({ error }) as { error: unknown },
      );
      recordPhase.value = "recording";
      tickElapsed(app.ctx.currentTime);
      recordNote.value = t("record.recordingMidi", { n: live.midiInputs.value });
      active = {
        kind: "midi",
        trackId,
        startBeat: plan.startBeat,
        passSeconds: null,
        anchor,
        async stop() {
          let result: { take: MidiTake } | { error: unknown };
          try {
            await recorder.stop();
            result = await settled;
          } catch (error) {
            result = { error };
          }
          ws.pause();
          detach();
          recorder.dispose();
          live.target.value = null; // the keys follow 設定 > MIDI 路由 again (selected track or the fixed one)
          if ("error" in result) {
            if (!isAbort(result.error))
              toast(t("record.failed", { error: result.error instanceof Error ? result.error.message : String(result.error) }));
            return;
          }
          const take: MidiTake = { ...result.take, notes: result.take.notes.map((n) => ({ ...n, duration: Math.max(n.duration, 0.25) })) };
          if (!take.notes.length) {
            recordNote.value = t("record.noNotes");
            toast(t("record.noNotesHint"));
            return;
          }
          try {
            const project = app.project;
            const latency = latencySeconds();
            let beat: number;
            let placed: MidiTake = take;
            try {
              beat = project.tempoMap.secondsToBeat(ws.takePosition(anchor, take, latency));
            } catch (error) {
              if (!(error instanceof RangeError) || latency <= 0) throw error;
              // would cross project zero: place at zero and move the notes earlier by the remainder (same as preroll)
              const base = ws.takePosition(anchor, take, 0);
              const cut = (latency - base) * (project.tempoMap.bpmAtBeat(0) / 60);
              beat = 0;
              const notes = take.notes
                .map((n) => ({ ...n, start: Math.max(0, n.start - cut), duration: n.start - cut < 0 ? n.duration + (n.start - cut) : n.duration }))
                .filter((n) => n.duration > 1e-6);
              placed = { ...take, notes, events: take.events.map((e) => ({ ...e, beat: Math.max(0, e.beat - cut) })) };
              if (!notes.length) throw new RangeError("all notes fall before project zero");
            }
            if (!Number.isFinite(beat) || beat < 0) throw new RangeError(`bad take position ${beat}`);
            project.edit(t("record.edit.recordMidi"), () => void project.addMidiTake(trackId, placed, beat), { author: app.author });
            const bar = project.meterMap.beatToBar(beat).bar;
            const name = project.tracks.find((t) => t.id === trackId)?.name;
            recordNote.value = t("record.recordedMidi", { n: take.notes.length, name: name ?? "", bar });
            recordNote.value += await checkpoint();
            toast(recordNote.value);
          } catch (error) {
            console.error("midi take placement failed", error);
            toast(placeFailed());
          }
        },
        cancel() {
          recorder.cancel();
        },
      };
    } catch (err) {
      detach();
      recorder.dispose();
      live.target.value = null;
      throw err;
    }
  }

  async function finish() {
    const a = active;
    if (!a) return;
    active = null;
    window.clearInterval(timer);
    recordElapsed.value = 0;
    try {
      await a.stop();
    } finally {
      recordPhase.value = "idle";
    }
  }

  async function start() {
    const id = app.ui.selectedTrackId.value;
    const track = app.project.tracks.find((t) => t.id === id);
    if (!track) return void toast(t("record.selectTrack"));
    if (track.kind !== "audio" && track.kind !== "midi") return void toast(t("record.busNoRecord", { name: track.name }));
    recordPhase.value = "count-in";
    try {
      if (track.kind === "audio") await startAudio(track.id);
      else await startMidi(track.id);
    } catch (err) {
      console.error(err);
      toast(t("record.startFailed", { error: err instanceof Error ? err.message : String(err) }));
      recordPhase.value = "idle";
      active = null;
    }
  }

  return {
    async toggle() {
      const phase = recordPhase.value;
      if (phase === "idle") {
        // an audio-only reminder: MIDI tracks record from the keyboard, audio tracks from the input
        await start();
      } else if (phase === "count-in") {
        countInCancel?.();
        recordPhase.value = "idle";
      } else await finish();
    },
  };
}
