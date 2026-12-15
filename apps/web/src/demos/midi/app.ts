/** MIDI demo: one piano roll over a MIDI clip, caller-owned audition, and an optional take from a MIDI keyboard. */
import { MidiRecorder } from "@audiorective/midi/web";
import { batch, cell } from "@audiorective/core";
import { MidiClip, midiGrid, parseMidi, type MidiPlaybackSource, type MidiTake } from "@audiorective/midi";
import { mountPianoRoll, pianoRollModel } from "@audiorective/widgets/piano-roll";
import type { Dependencies, MidiApp, Note, Range } from "./audition";

export function mountMidiApp(root: HTMLElement, deps: Dependencies): MidiApp {
  const clip = new MidiClip();
  const length = cell(4);
  const model = pianoRollModel(clip, { duration: () => length.value });
  let recordedSource: MidiPlaybackSource | null = null;
  const sound = deps.makeAuditioner(() => ({ ...model.getState(), source: recordedSource }));
  const events = new AbortController();
  let midiAccess: MIDIAccess | null = null;
  let accessPromise: Promise<MIDIAccess> | null = null;
  let recorder: MidiRecorder | null = null;
  const openedInputs = new Set<MIDIInput>();
  let startingRecord = false;
  let recordRequest = 0;
  let dead = false,
    fileRequest = 0;
  const host = document.createElement("section");
  host.className = "demo-panel demo-panel--lead";
  host.innerHTML = `<div class="demo-panel-header"><span>Piano roll</span><span class="demo-tool">MidiClip · PianoRoll</span></div>
    <div class="demo-row">
      <button data-control="play" type="button" class="is-primary">Play</button>
      <label>Snap <select data-control="snap"><option value="beat">Beat</option><option value="downbeat">Bar</option><option value="off">Off</option></select></label>
      <span class="demo-spacer"></span>
      <input data-control="source" type="file" accept=".mid,.midi,audio/midi" aria-label="Open a MIDI file">
    </div>
    <div data-app-view="0"></div>
    <p class="demo-hint">Drag across the grid to select a range, then Play to hear it. Drag a note to move it, or its edge to resize it.</p>
    <div class="demo-row">
      <button data-control="midi-access" type="button">Record from a MIDI keyboard</button>
      <select data-control="midi-input" aria-label="MIDI input" hidden disabled><option value="">No MIDI input</option></select>
      <button data-control="record" type="button" hidden disabled>Record</button>
      <button data-control="stop-record" type="button" hidden disabled>Stop</button>
      <button data-control="cancel-record" type="button" hidden disabled>Discard take</button>
    </div>
    <div class="demo-readout"><output data-control="status" aria-live="polite"></output><output data-control="summary"></output></div>`;
  root.append(host);
  const control = <T extends HTMLElement>(name: string) => host.querySelector<T>(`[data-control="${name}"]`)!;
  const status = control<HTMLOutputElement>("status");
  const summary = control<HTMLOutputElement>("summary");
  const midiInput = control<HTMLSelectElement>("midi-input");
  const firstRoot = host.querySelector<HTMLElement>('[data-app-view="0"]')!;
  const onNoteEdit: NonNullable<Parameters<typeof mountPianoRoll>[1]["onNoteEdit"]> = ({ note }) =>
    editNote(note.id, { start: note.start, duration: note.duration, pitch: note.pitch });
  const first = mountPianoRoll(firstRoot, { model, snap: "beat", label: "Piano roll", onNoteEdit });
  const views = () => [first];
  function updateSummary() {
    const state = model.getState(),
      range = state.selection;
    summary.textContent = `${state.notes.length} notes · ${state.duration.toFixed(3)} beats · ${range ? `Selection ${range.start.toFixed(3)}–${range.end.toFixed(3)} beats` : recordedSource ? "Full take" : "Full file"}`;
  }
  const unsubscribe = model.subscribe(updateSummary);
  updateSummary();
  function alive() {
    if (dead) throw new Error("MIDI app is disposed");
  }
  function editNote(id: string, patch: Partial<Pick<Note, "pitch" | "velocity" | "start" | "duration">>) {
    alive();
    sound.pause();
    clip.edit((draft) => {
      const note = draft.find((value) => value.id === id);
      if (!note) throw new Error(`MIDI note ${id} does not exist.`);
      Object.assign(note, patch);
    });
    fitPitches();
  }
  function fitPitches() {
    const notes = model.getState().notes;
    let low = 48,
      high = 72;
    for (const note of notes) {
      low = Math.min(low, note.pitch);
      high = Math.max(high, note.pitch);
    }
    for (const view of views()) view.setPitchRange({ low: Math.max(0, low - 2), high: Math.min(127, high + 2) });
  }
  function load(bytes: ArrayBuffer | Uint8Array) {
    alive();
    cancelRecording();
    sound.pause();
    const parsed = parseMidi(bytes);
    batch(() => {
      clip.setNotes(parsed.notes);
      length.value = parsed.duration;
      model.setSelection(null);
    });
    recordedSource = null;
    sound.seek(0);
    const grid = midiGrid(parsed);
    for (const view of views()) {
      view.setGrid(grid);
      view.setPlayhead(0);
      view.scrollTo(0);
    }
    fitPitches();
    updateSummary();
    status.textContent = "MIDI loaded";
  }
  async function play() {
    alive();
    if (recorder || startingRecord) throw new Error("Stop MIDI recording before playback.");
    await sound.play();
  }
  function report(error: unknown) {
    status.textContent = error instanceof Error ? error.message : String(error);
  }
  function listen(name: string, type: string, callback: (event: Event) => void) {
    control(name).addEventListener(type, callback, { signal: events.signal });
  }
  function refreshInputs() {
    if (dead) return;
    const previous = midiInput.value;
    const inputs = [...(midiAccess?.inputs.values() ?? [])].filter((input) => input.state === "connected");
    midiInput.replaceChildren(
      ...inputs.map((input) => {
        const option = document.createElement("option");
        option.value = input.id;
        option.textContent = input.name || input.id;
        return option;
      }),
    );
    if (inputs.some((input) => input.id === previous)) midiInput.value = previous;
    if (recorder && !inputs.some((input) => input.id === (recorder?.input as MIDIInput | undefined)?.id)) {
      cancelRecording();
      status.textContent = "MIDI input disconnected; take discarded.";
    }
    const connected = !!midiAccess;
    control("midi-access").hidden = connected;
    for (const name of ["midi-input", "record", "stop-record", "cancel-record"]) control(name).hidden = !connected;
    midiInput.disabled = !!recorder || startingRecord || inputs.length === 0;
    control<HTMLButtonElement>("record").disabled = !!recorder || startingRecord || inputs.length === 0;
    control<HTMLButtonElement>("stop-record").disabled = !recorder;
    control<HTMLButtonElement>("cancel-record").disabled = !recorder;
    control<HTMLButtonElement>("play").disabled = !!recorder || startingRecord;
  }
  async function connectMidi() {
    if (!navigator.requestMIDIAccess) throw new Error("Web MIDI is unavailable in this browser or context.");
    if (!midiAccess) {
      let access: MIDIAccess;
      try {
        access = await (accessPromise ??= navigator.requestMIDIAccess());
      } catch (error) {
        accessPromise = null;
        throw error;
      }
      if (dead) return;
      if (!midiAccess) {
        midiAccess = access;
        access.addEventListener("statechange", refreshInputs, { signal: events.signal });
      }
    }
    refreshInputs();
    status.textContent = midiInput.options.length ? "Choose a MIDI input, then record." : "No connected MIDI input.";
  }
  function cancelRecording() {
    ++recordRequest;
    if (!recorder) return;
    recorder.cancel();
    recorder.dispose();
    recorder = null;
    refreshInputs();
  }
  async function startRecording() {
    alive();
    if (recorder || startingRecord) return;
    const input = midiAccess?.inputs.get(midiInput.value);
    if (!input || input.state !== "connected") throw new Error("Choose a connected MIDI input.");
    const token = ++recordRequest;
    startingRecord = true;
    refreshInputs();
    try {
      await deps.context.resume();
      await input.open();
      if (dead || token !== recordRequest) {
        void input.close().catch(() => {});
        return;
      }
      openedInputs.add(input);
      if (input.state !== "connected") throw new Error("MIDI input disconnected before recording.");
      sound.pause();
      const next = new MidiRecorder(deps.context, input);
      recorder = next;
      next.record().then(
        (take) => {
          if (recorder === next) finishRecording(next, take);
        },
        (error: unknown) => {
          if (recorder !== next || (error instanceof DOMException && error.name === "AbortError")) return;
          next.dispose();
          recorder = null;
          refreshInputs();
          report(error);
        },
      );
      status.textContent = "Recording MIDI take…";
    } finally {
      startingRecord = false;
      refreshInputs();
    }
  }
  function stopRecording() {
    alive();
    if (recorder) void recorder.stop().catch(report);
  }
  /** The take's notes are beats at the demo tempo (no clock is attached); its other messages keep the pedal in playback. */
  function finishRecording(finished: MidiRecorder, take: MidiTake) {
    if (dead) return;
    finished.dispose();
    recorder = null;
    sound.pause();
    recordedSource = { events: take.events };
    batch(() => {
      clip.setNotes(take.notes);
      length.value = take.duration;
      model.setSelection(null);
    });
    sound.seek(0);
    const emptyGrid = { beats: [], downbeats: [] };
    for (const view of views()) {
      view.setGrid(emptyGrid);
      view.setSnap("off");
      view.setPlayhead(0);
      view.scrollTo(0);
    }
    control<HTMLSelectElement>("snap").value = "off";
    fitPitches();
    updateSummary();
    refreshInputs();
    status.textContent = `Recorded ${take.notes.length} notes and ${take.events.length} messages. Edit, then Play to audition.`;
  }
  listen("midi-access", "click", () => {
    void connectMidi().catch(report);
  });
  listen("record", "click", () => {
    void startRecording().catch(report);
  });
  listen("stop-record", "click", () => {
    try {
      stopRecording();
    } catch (error) {
      report(error);
    }
  });
  listen("cancel-record", "click", () => {
    cancelRecording();
    status.textContent = "MIDI take discarded.";
  });
  listen("source", "change", () => {
    const file = control<HTMLInputElement>("source").files?.[0],
      token = ++fileRequest;
    if (file)
      void file
        .arrayBuffer()
        .then((bytes) => {
          if (!dead && token === fileRequest) load(bytes);
        })
        .catch((error: unknown) => {
          if (!dead && token === fileRequest) report(error);
        });
  });
  listen("play", "click", () => {
    if (sound.isPlaying) sound.pause();
    else void play().catch(report);
  });
  listen("snap", "change", () => {
    const mode = control<HTMLSelectElement>("snap").value;
    if (mode === "off" || mode === "beat" || mode === "downbeat") for (const view of views()) view.setSnap(mode);
  });
  let animation = 0;
  const tick = () => {
    if (dead) return;
    for (const view of views()) view.setPlayhead(sound.position);
    control<HTMLButtonElement>("play").textContent = sound.isPlaying ? "Pause" : "Play";
    animation = requestAnimationFrame(tick);
  };
  animation = requestAnimationFrame(tick);
  return {
    load,
    getState: () => model.getState(),
    setSelection(range: Range | null) {
      alive();
      model.setSelection(range);
    },
    editNote,
    play,
    pause() {
      if (!dead) sound.pause();
    },
    seek(beat: number) {
      alive();
      sound.seek(beat);
      for (const view of views()) view.setPlayhead(sound.position);
    },
    get position() {
      return sound.position;
    },
    get isPlaying() {
      return sound.isPlaying;
    },
    dispose() {
      if (dead) return;
      dead = true;
      fileRequest++;
      cancelAnimationFrame(animation);
      events.abort();
      cancelRecording();
      for (const input of openedInputs) void input.close().catch(() => {});
      openedInputs.clear();
      sound.dispose();
      first.dispose();
      unsubscribe();
      model.dispose();
      clip.dispose();
      host.remove();
    },
  };
}
