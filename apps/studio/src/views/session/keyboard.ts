import { Sampler, cell, effect, type Cell, type SoundFactory } from "@audiorective/core";
import { MidiKeyboard } from "@audiorective/midi/web";
import type { ProjectTrack } from "@audiorective/daw/project";
import { zoneNoteOn, type ZoneSampler } from "../editors/audition";
import type { App } from "../../app";
import { h } from "../../dom";
import { t, type MsgId } from "../../i18n";
import { liveOutput } from "../../live-bus";
import { midiService } from "../../midi/service";
import { settings } from "../../settings";
import { trackColor } from "../../colors";
import { isDrumTrack } from "../../music";
import "./session.css";

/**
 * The on-screen keyboard shared by the session slot recorder and the arrangement MIDI recorder.
 * One MidiKeyboard (on-screen keys + every Web MIDI input) plays into whichever track is the target.
 */
export interface LiveKeyboard {
  keyboard: MidiKeyboard;
  /** Track the keys sound like; null follows ui.selectedTrackId. */
  target: Cell<string | null>;
  /** Octave of the lowest key shown (MIDI note = (octave + 1) * 12). */
  octave: Cell<number>;
  shown: Cell<boolean>;
  midiInputs: Cell<number>;
  show(targetTrackId?: string | null): void;
  hide(): void;
  toggle(): void;
}

const IS_BLACK = new Set([1, 3, 6, 8, 10]);
/** Computer-key row: A W S E D F T G Y H U J K = C C# D D# E F F# G G# A A# B C. */
const KEY_ROW: Record<string, number> = {
  KeyA: 0,
  KeyW: 1,
  KeyS: 2,
  KeyE: 3,
  KeyD: 4,
  KeyF: 5,
  KeyT: 6,
  KeyG: 7,
  KeyY: 8,
  KeyH: 9,
  KeyU: 10,
  KeyJ: 11,
  KeyK: 12,
};
const KEY_LABEL: Record<number, string> = Object.fromEntries(Object.entries(KEY_ROW).map(([code, n]) => [n, code.replace("Key", "")]));

// ---------------------------------------------------------------- instruments (page side)

/** Fallback voice for a MIDI track that has no saved sampler: a soft triangle. */
const triangle: SoundFactory = (context) => {
  const osc = new OscillatorNode(context, { type: "triangle" });
  const gain = new GainNode(context, { gain: 0.5 });
  osc.connect(gain);
  // no `duration`: a live note is held until its noteOff (hit.duration is Infinity then, and a voice duration must be finite)
  return { output: gain, sources: [osc] };
};

interface Voice {
  noteOn(note: number, options?: { velocity?: number; when?: number }): unknown;
  noteOff(note: number, when?: number): unknown;
}

function zoneBuffer(ctx: AudioContext, audio: { sampleRate: number; channels: ReadonlyArray<ArrayLike<number>> }): AudioBuffer {
  const length = audio.channels[0]!.length;
  const buffer = new AudioBuffer({ numberOfChannels: audio.channels.length, length, sampleRate: audio.sampleRate });
  audio.channels.forEach((ch, i) => buffer.copyToChannel(Float32Array.from(ch as ArrayLike<number>), i));
  return buffer;
}

/** The track's saved sampler as live Samplers (one per zone), connected straight to the output. */
function buildVoice(app: App, track: ProjectTrack | undefined): Voice {
  // a WebCLAP device is the track's instrument (it plays instead of the sampler), and it already sits in the track's own strip
  const device = track?.devices[0];
  const host = device ? app.ws.host(device.id) : undefined;
  if (host) {
    return {
      noteOn: (note, options) => host.noteOn(note, options),
      noteOff: (note, when) => host.noteOff(note, when),
    };
  }
  const ctx = app.ctx;
  const out = liveOutput(app, track?.id);
  const samplers: Sampler[] = [];
  const live: ZoneSampler[] = [];
  const zones = track?.sampler?.zones ?? [];
  for (const z of zones) {
    const s = new Sampler(ctx, {
      sound: zoneBuffer(ctx, z.audio),
      rootNote: z.rootNote,
      lowNote: z.lowNote,
      highNote: z.highNote,
      release: z.release,
      volume: z.volume * 0.9,
    });
    s.connect(out);
    samplers.push(s);
    live.push({ sampler: s, lowNote: z.lowNote, highNote: z.highNote, chokeGroup: z.chokeGroup });
  }
  if (!samplers.length) {
    const s = new Sampler(ctx, { sound: triangle, rootNote: 60, release: 0.12, volume: 0.5 });
    s.connect(out);
    samplers.push(s);
  }
  return {
    noteOn: (note, options) => (live.length ? zoneNoteOn(live, note, options) : samplers.map((s) => s.noteOn(note, options))),
    noteOff: (note, when) => samplers.forEach((s) => s.noteOff(note, when)),
  };
}

const instances = new WeakMap<App, Promise<LiveKeyboard>>();

/** True once the shared keyboard is open: it already plays hardware notes, so another listener must not double them. */
export const liveKeyboardOpen = (app: App): boolean => instances.has(app);

/** Open (once) the shared keyboard. Call from a click: Web MIDI access may prompt. */
export function getLiveKeyboard(app: App): Promise<LiveKeyboard> {
  let p = instances.get(app);
  if (!p) {
    p = createLiveKeyboard(app);
    instances.set(app, p);
  }
  return p;
}

async function createLiveKeyboard(app: App): Promise<LiveKeyboard> {
  const ctx = app.ctx;
  const target = cell<string | null>(null);
  const octave = cell(3);
  const shown = cell(false);
  const midiInputs = cell(0);

  const voices = new Map<string, { sig: unknown; host: unknown; voice: Voice }>();
  const heldBy = new Map<number, Voice>();
  /** The track the keys sound like: an explicit target (a recording), else the 設定 > MIDI 路由 choice (selected track or a fixed one). */
  const targetId = () => {
    if (target.value) return target.value;
    const route = settings.midiRoute.value;
    return route === "follow" || !app.project.tracks.some((t) => t.id === route) ? app.ui.selectedTrackId.value : route;
  };
  const currentTrack = () => {
    const id = targetId();
    return app.project.tracks.find((t) => t.id === id && t.kind === "midi");
  };
  const voiceFor = (): Voice => {
    const track = currentTrack();
    const key = track?.id ?? "__fallback";
    const device = track?.devices[0];
    const sig = track?.sampler ?? null;
    const host = device ? app.ws.host(device.id) : null;
    const have = voices.get(key);
    if (have && have.sig === sig && have.host === host) return have.voice;
    const voice = buildVoice(app, track);
    voices.set(key, { sig, host, voice });
    return voice;
  };
  // the keyboard's one instrument: routes each note to the voice of the target track and remembers it for the release
  const router: Voice = {
    noteOn(note, options) {
      const voice = voiceFor();
      heldBy.set(note, voice);
      return voice.noteOn(note, options);
    },
    noteOff(note, when) {
      const voice = heldBy.get(note) ?? voiceFor();
      heldBy.delete(note);
      return voice.noteOff(note, when);
    },
  };

  // every hardware message arrives through the one MIDI service (enabled ports, channel filter, velocity curve already applied)
  const midi = midiService(app);
  // opened from a click (keyboard button, a MIDI take): ask for Web MIDI once, as 設定 > MIDI 裝置 would; a slow prompt does not hold the keys back
  if (midi.status.value === "idle") await Promise.race([midi.request(), new Promise<void>((r) => setTimeout(r, 1200))]);
  const keyboard = await MidiKeyboard.open(ctx, { instrument: router, access: midi.access });
  effect(() => void (midiInputs.value = midi.inputCount.value));

  const live: LiveKeyboard = {
    keyboard,
    target,
    octave,
    shown,
    midiInputs,
    show(trackId) {
      if (trackId !== undefined) target.value = trackId;
      shown.value = true;
      mountPanel();
    },
    hide() {
      shown.value = false;
      target.value = null;
    },
    toggle() {
      if (shown.value) live.hide();
      else live.show();
    },
  };

  // ---- the floating panel (lives on document.body so it survives view switches)
  let panel: HTMLElement | null = null;
  function mountPanel() {
    if (panel?.isConnected) return;
    const base = () => (octave.value + 1) * 12;
    const title = h("span", { class: "kbd-title" });
    const octLabel = h("span", { class: "kbd-oct counter" });
    const inputs = h("span", { class: "kbd-inputs" });
    const keysEl = h("div", { class: "kbd-keys" });
    const dot = h("span", { class: "kbd-dot" });
    // the keyboard panel outlives the shell's rebuilds, so its titles re-resolve in an effect (see `stops`)
    const titled: Array<() => void> = [];
    const btn = (text: string, titleId: MsgId, onclick: () => void) => {
      const b = h("button", { class: "pill sm", text, onclick });
      titled.push(() => (b.title = t(titleId)));
      return b;
    };
    panel = h(
      "div",
      { class: "kbd-panel", "data-role": "keyboard" },
      h(
        "div",
        { class: "kbd-head" },
        dot,
        title,
        h("span", { class: "spacer" }),
        inputs,
        btn("−", "session.kbd.octDown", () => (octave.value = Math.max(0, octave.value - 1))),
        octLabel,
        btn("+", "session.kbd.octUp", () => (octave.value = Math.min(7, octave.value + 1))),
        btn("✕", "session.kbd.hide", () => live.hide()),
      ),
      keysEl,
    );
    document.body.append(panel);

    const keyEls = new Map<number, HTMLElement>();
    const buildKeys = () => {
      keysEl.replaceChildren();
      keyEls.clear();
      const b = base();
      const whites: number[] = [];
      for (let n = 0; n <= 24; n++) if (!IS_BLACK.has(n % 12)) whites.push(n);
      const w = 100 / whites.length;
      whites.forEach((n, i) => {
        const el = h("div", { class: "kbd-key white", "data-note": String(b + n), style: { left: `${i * w}%`, width: `${w}%` } });
        if (KEY_LABEL[n] !== undefined) el.append(h("span", { class: "kbd-label" }, KEY_LABEL[n]!));
        if (n % 12 === 0) el.append(h("span", { class: "kbd-c" }, `C${octave.value + n / 12}`));
        keysEl.append(el);
        keyEls.set(n, el);
      });
      for (let n = 0; n <= 24; n++) {
        if (!IS_BLACK.has(n % 12)) continue;
        const whiteIdx = whites.indexOf(n - 1);
        const el = h("div", {
          class: "kbd-key black",
          "data-note": String(b + n),
          style: { left: `${(whiteIdx + 1) * w - w * 0.3}%`, width: `${w * 0.6}%` },
        });
        if (KEY_LABEL[n] !== undefined) el.append(h("span", { class: "kbd-label" }, KEY_LABEL[n]!));
        keysEl.append(el);
        keyEls.set(n, el);
      }
    };

    const pressNote = (rel: number, velocity = 0.8) => keyboard.press(base() + rel, { velocity });
    const releaseNote = (rel: number) => keyboard.release(base() + rel);
    const mouseDown = new Map<number, number>(); // pointerId -> rel note
    keysEl.addEventListener("pointerdown", (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>(".kbd-key");
      if (!el) return;
      const rel = Number(el.dataset.note) - base();
      mouseDown.set(e.pointerId, rel);
      pressNote(rel, e.offsetY > el.clientHeight * 0.6 ? 0.95 : 0.7);
    });
    const up = (e: PointerEvent) => {
      const rel = mouseDown.get(e.pointerId);
      if (rel === undefined) return;
      mouseDown.delete(e.pointerId);
      releaseNote(rel);
    };
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);

    const heldKeys = new Map<string, number>(); // computer key -> absolute note
    const onKeyDown = (e: KeyboardEvent) => {
      if (!shown.value || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.code === "KeyZ" || e.code === "KeyX") {
        if (!e.repeat) octave.value = Math.min(7, Math.max(0, octave.value + (e.code === "KeyX" ? 1 : -1)));
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      const rel = KEY_ROW[e.code];
      if (rel === undefined) return;
      e.preventDefault();
      e.stopImmediatePropagation(); // while the keyboard is open, letter keys play notes (S would split a clip)
      if (e.repeat || heldKeys.has(e.code)) return;
      const note = base() + rel;
      heldKeys.set(e.code, note);
      keyboard.press(note, { velocity: 0.8 });
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const note = heldKeys.get(e.code);
      if (note === undefined) return;
      heldKeys.delete(e.code);
      keyboard.release(note);
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);

    const stops = [
      effect(() => titled.forEach((fn) => fn())),
      effect(() => {
        octLabel.textContent = `C${octave.value}`;
        buildKeys();
      }),
      effect(() => {
        const held = new Set(keyboard.held.value);
        const b = base();
        for (const [rel, el] of keyEls) el.classList.toggle("down", held.has(b + rel));
      }),
      effect(() => {
        const id = targetId();
        const track = app.project.tracks.find((t) => t.id === id);
        const isMidi = track?.kind === "midi";
        title.textContent = isMidi ? t("session.kbd.titleTrack", { name: track!.name }) : t("session.kbd.titleDefault");
        dot.style.background = isMidi ? trackColor(app.project, track!.id) : "var(--muted)";
        if (isMidi && isDrumTrack(track!) && octave.value !== 2) octave.value = 2; // drum kits sit at C1-C3 (kick 36)
      }),
      effect(() => {
        const n = midiInputs.value;
        inputs.textContent = n ? t("session.kbd.inputs", { n }) : t("session.kbd.noMidi");
        inputs.classList.toggle("on", n > 0);
      }),
      effect(() => {
        if (!shown.value && panel) {
          window.removeEventListener("keydown", onKeyDown, true);
          window.removeEventListener("keyup", onKeyUp, true);
          window.removeEventListener("pointerup", up);
          window.removeEventListener("pointercancel", up);
          stops.forEach((s) => s());
          panel.remove();
          panel = null;
        }
      }),
    ];
  }
  return live;
}
