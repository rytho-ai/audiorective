/** MIDI demo: one piano roll over a MIDI clip, a playable keyboard that records into it, caller-owned audition, and an optional take from a MIDI keyboard. */
import { MidiRecorder } from "@audiorective/midi/web";
import { batch, cell } from "@audiorective/core";
import { MidiClip, midiGrid, parseMidi, type MidiPlaybackSource, type MidiTake } from "@audiorective/midi";
import { mountPianoRoll, pianoRollModel } from "@audiorective/widgets/piano-roll";
import type { Dependencies, MidiApp, Note, Range } from "./audition";
import { mountKeyboard } from "./keyboard";
import { BEATS_PER_BAR, noteOff as recordNoteOff, noteOn as recordNoteOn, soundingAt, type PendingNotes, type SnapMode } from "./live-record";

/** Four bars: the loop length while recording. */
const LOOP_BEATS = 4 * BEATS_PER_BAR;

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
      <button data-control="rec" type="button" aria-pressed="false">Rec</button>
      <button data-control="clear" type="button">Clear</button>
      <label>Snap <select data-control="snap"><option value="beat">Beat</option><option value="downbeat">Bar</option><option value="off">Off</option></select></label>
      <span class="demo-spacer"></span>
      <input data-control="source" type="file" accept=".mid,.midi,audio/midi" aria-label="Open a MIDI file">
    </div>
    <div data-app-view="0"></div>
    <div data-app-keys></div>
    <p class="demo-hint">Press Rec, then play the keys: notes land in the roll at the playhead, snapped to the grid, and the four bars loop so you can layer more. Drag a note to move it, double-click to add or delete.</p>
    <div class="demo-row">
      <button data-control="midi-access" type="button">Connect a MIDI keyboard</button>
      <select data-control="midi-input" aria-label="MIDI input" hidden disabled><option value="">No MIDI input</option></select>
      <button data-control="record" type="button" hidden disabled>Record take</button>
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
  const first = mountPianoRoll(firstRoot, {
    model,
    snap: "beat",
    label: "Piano roll",
    onNoteEdit,
    onNoteAdd: (note) => {
      sound.pause();
      clip.edit((draft) => void draft.push(note));
      fitPitches();
    },
    onNoteDelete: (note) => {
      sound.pause();
      clip.edit((draft) => {
        const at = draft.findIndex((value) => value.id === note.id);
        if (at >= 0) draft.splice(at, 1);
      });
    },
  });
  const views = () => [first];
  let snapMode: SnapMode = "beat";
  let recording = false;
  const pending: PendingNotes = new Map();
  const keyboard = mountKeyboard(host.querySelector<HTMLElement>("[data-app-keys]")!, { noteOn: pressKey, noteOff: releaseKey });
  const loopLength = () => Math.max(length.value, 1);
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
    releasePending();
    recording = false;
    sound.loop = false;
    control("rec").setAttribute("aria-pressed", "false");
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
    control("play").textContent = "Pause";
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
    for (const input of inputs) listenTo(input);
    const connected = !!midiAccess;
    control("midi-access").hidden = connected;
    for (const name of ["midi-input", "record", "stop-record", "cancel-record"]) control(name).hidden = !connected;
    midiInput.disabled = !!recorder || startingRecord || inputs.length === 0;
    control<HTMLButtonElement>("record").disabled = !!recorder || startingRecord || inputs.length === 0;
    control<HTMLButtonElement>("stop-record").disabled = !recorder;
    control<HTMLButtonElement>("cancel-record").disabled = !recorder;
    control<HTMLButtonElement>("play").disabled = !!recorder || startingRecord;
    control<HTMLButtonElement>("rec").disabled = !!recorder || startingRecord;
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
    snapMode = "off";
    fitPitches();
    updateSummary();
    refreshInputs();
    status.textContent = `Recorded ${take.notes.length} notes and ${take.events.length} messages. Edit, then Play to audition.`;
  }
  /** A key goes down: it sounds at once and, while Rec is on, is written into the clip at the playhead. */
  function pressKey(pitch: number, velocity = 0.8) {
    if (dead) return;
    sound.noteOn(pitch, velocity);
    if (!recording) return;
    recordNoteOn(clip, pending, pitch, velocity, sound.position, snapMode, loopLength());
    fitPitches();
  }
  function releaseKey(pitch: number) {
    if (dead) return;
    sound.noteOff(pitch);
    if (recording) recordNoteOff(clip, pending, pitch, sound.position, snapMode, loopLength());
  }
  function releasePending() {
    for (const pitch of [...pending.keys()]) recordNoteOff(clip, pending, pitch, sound.position, snapMode, loopLength());
  }
  function bars(beats: number) {
    const count = Math.ceil(beats);
    return {
      beats: Array.from({ length: count + 1 }, (_, i) => i),
      downbeats: Array.from({ length: Math.floor(count / BEATS_PER_BAR) + 1 }, (_, i) => i * BEATS_PER_BAR),
    };
  }
  async function setRecording(on: boolean) {
    alive();
    if (on === recording) return;
    if (on) {
      if (recorder || startingRecord) throw new Error("Stop MIDI recording before playback.");
      recording = true;
      recordedSource = null;
      batch(() => {
        length.value = Math.max(length.value, LOOP_BEATS);
        model.setSelection(null);
      });
      for (const view of views()) view.setGrid(bars(length.value));
      sound.loop = true;
      status.textContent = "Recording: play the keys.";
      control("rec").setAttribute("aria-pressed", "true");
      if (!sound.isPlaying) {
        try {
          await play();
        } catch (error) {
          recording = false;
          sound.loop = false;
          control("rec").setAttribute("aria-pressed", "false");
          throw error;
        }
      }
    } else {
      releasePending();
      recording = false;
      sound.loop = false;
      status.textContent = "Recorded. Play to hear it.";
    }
    control("rec").setAttribute("aria-pressed", String(recording));
    updateSummary();
  }
  function clear() {
    alive();
    releasePending();
    sound.pause();
    sound.seek(0);
    recordedSource = null;
    clip.setNotes([]);
    model.setSelection(null);
    updateSummary();
    status.textContent = "Cleared.";
  }
  /** MIDI keyboard keys feed the same keys as the on-screen ones (not while a take is being recorded). */
  const attached = new Set<MIDIInput>();
  function listenTo(input: MIDIInput) {
    if (attached.has(input)) return;
    attached.add(input);
    input.addEventListener(
      "midimessage",
      (event) => {
        if (recorder || startingRecord || dead) return;
        const data = (event as MIDIMessageEvent).data;
        if (!data || data.length < 3) return;
        const kind = data[0] & 0xf0;
        if (kind === 0x90 && data[2] > 0) pressKey(data[1], data[2] / 127);
        else if (kind === 0x80 || kind === 0x90) releaseKey(data[1]);
      },
      { signal: events.signal },
    );
    openedInputs.add(input);
    void input.open().catch(() => {});
  }
  listen("rec", "click", () => {
    void setRecording(!recording).catch(report);
  });
  listen("clear", "click", clear);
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
    if (sound.isPlaying) {
      void setRecording(false);
      sound.pause();
    } else void play().catch(report);
  });
  listen("snap", "change", () => {
    const mode = control<HTMLSelectElement>("snap").value;
    if (mode === "off" || mode === "beat" || mode === "downbeat") {
      snapMode = mode;
      for (const view of views()) view.setSnap(mode);
    }
  });
  /** Light the notes that sound at the playhead, in the roll and on the keyboard. */
  let lit = "";
  function lightSounding() {
    const playing = sound.isPlaying;
    const notes = playing ? soundingAt(model.getState().notes, sound.position) : [];
    const key = notes.map((note) => note.id).join();
    keyboard.setSounding(new Set(notes.map((note) => note.pitch)));
    if (key === lit && !notes.length) return;
    lit = key;
    const ids = new Set(notes.map((note) => note.id));
    for (const el of firstRoot.querySelectorAll<HTMLElement>("[data-note-id]")) {
      if (ids.has(el.dataset.noteId!)) el.dataset.sounding = "true";
      else delete el.dataset.sounding;
    }
  }
  let animation = 0;
  const tick = () => {
    if (dead) return;
    for (const view of views()) view.setPlayhead(sound.position);
    control<HTMLButtonElement>("play").textContent = sound.isPlaying ? "Pause" : "Play";
    lightSounding();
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
      keyboard.dispose();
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
