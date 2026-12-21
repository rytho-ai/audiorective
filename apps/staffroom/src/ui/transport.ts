/**
 * Playback: play, pause, stop, the loop, the playback Project's refresh after an edit, the position readout and the playhead,
 * and the metronome and count-in switches (the ticks themselves are in metronome.ts).
 *
 * Reads: `state.workspace`, `state.playback`, `state.layout`.
 */

import { $ } from "../app/dom";
import { t } from "../i18n";
import { context, map } from "../app/model";
import { state } from "../app/state";
import type { Metronome } from "../metronome";
import { xAt } from "../render";
import { locate, TICKS_PER_BEAT, writtenAt } from "@audiorective/score";
import { toast } from "./toast";
import { focusFirstOnKey, navigateMenu } from "./menus";
import { renderTempoValue } from "./tempo";

/** The metronome's class, with the clock code behind it, fetched after the page is shown (the Workspace is not ready before it). */
let MetronomeClass: typeof Metronome | undefined;
export async function loadMetronome() {
  MetronomeClass = (await import("../metronome")).Metronome;
}

/** The metronome of the playing transport, made the first time it is needed (the Workspace appears after the sounds load). */
export function metronome(): Metronome | undefined {
  if (!state.metronome && state.workspace && MetronomeClass) {
    state.metronome = new MetronomeClass({ context, transport: state.workspace.transport });
    state.metronome.setEnabled(state.metronomeOn);
  }
  return state.metronome;
}

/** True from the moment play is pressed with count-in on until the transport has started or the count-in was cancelled. */
let starting = false;
/** True while play waits for the audio device to wake (a Bluetooth device can take a second); the button shows it at once. */
let waking = false;

/** Wake the audio device ahead of play: a sleeping output (often Bluetooth) can take a second to resume after the first gesture. */
async function wakeAudio() {
  if (context.state === "running") return;
  waking = true;
  const slow = setTimeout(() => waking && toast(t("transport.waking")), 300);
  try {
    await context.resume();
  } finally {
    clearTimeout(slow);
    waking = false;
  }
}

export async function togglePlay() {
  if (!state.workspace) return toast(t("transport.soundsLoading"));
  const click = metronome();
  if (click?.counting) return click.cancelCountIn(); // pressing play again during the count-in cancels it
  if (starting || waking) return;
  await wakeAudio();
  const workspace = state.workspace;
  if (workspace.transport.state.value === "playing") workspace.pause();
  else {
    syncLoop();
    workspace.loop.setEnabled(state.loopOn);
    if (state.countInOn && click && state.playback) {
      const tempo = state.playback.project.tempoMap;
      const beat = tempo.secondsToBeat(workspace.position);
      starting = true;
      try {
        await click.countIn(beat, tempo.bpmAtBeat(beat), (at) => workspace.play({ at }));
      } finally {
        starting = false;
      }
    } else await workspace.play();
  }
}
export function stopPlay() {
  state.metronome?.cancelCountIn();
  state.workspace?.stop();
}
/** The loop covers the whole unrolled piece. */
export function syncLoop() {
  if (state.workspace && state.playback) state.workspace.loop.setRegion({ startBeat: 0, endBeat: state.playback.plan().totalBeats });
}

/** Bring the playback Project in step with the written one (call after any change to it), and the loop with the new length. */
export function syncPlayback() {
  if (!state.playback) return;
  const before = state.playback.plan().totalBeats;
  const plan = state.playback.refresh();
  if (plan.totalBeats !== before) syncLoop();
}

/** Where playback is, as a beat of the written score: through the unrolled order, so a repeat sends it back. */
export function writtenBeatNow(): number | undefined {
  if (!state.workspace || !state.playback) return undefined;
  const plan = state.playback.plan();
  const beat = state.playback.project.tempoMap.secondsToBeat(state.workspace.position);
  const total = plan.totalBeats;
  const played = state.loopOn ? ((beat % total) + total) % total : Math.min(beat, total);
  return writtenAt(plan, played)?.writtenBeat ?? map().totalBeats;
}

export function frame() {
  const ph = document.getElementById("playhead");
  const pos = $("#pos");
  if (state.workspace && state.layout) {
    // The Workspace plays the unrolled Project: map its position back to the written measure.
    const written = writtenBeatNow();
    const b = written ?? 0;
    const here = locate(map(), b);
    pos.textContent = here ? `${here.measure.index + 1}.${Math.floor(here.meterBeat + 1e-9) + 1}` : "1.1";
    renderTempoValue();
    const running = state.workspace.transport.state.value === "playing";
    const playing = running || !!state.metronome?.counting; // the button shows "pause" during a count-in; the playhead waits
    $("#playBtn").setAttribute("aria-label", playing ? t("top.pause") : t("top.play"));
    $("#playBtn").toggleAttribute("data-starting", waking && !playing); // pressed, waiting for the audio device
    $("#playIcon").innerHTML = playing
      ? '<rect x="2.5" y="2" width="3.4" height="10" rx=".8" fill="currentColor"/><rect x="8.1" y="2" width="3.4" height="10" rx=".8" fill="currentColor"/>'
      : '<path d="M3 1.5v11l9.5-5.5z" fill="currentColor"/>';
    if (ph) {
      const at = running || b > 0 ? xAt(state.layout, b * TICKS_PER_BEAT) : undefined;
      if (at) {
        ph.style.display = "block";
        ph.style.transform = `translate(${at.x - 1}px, ${at.system.top + 22}px)`;
        ph.style.height = `${at.system.bottom - at.system.top + 12}px`;
      } else ph.style.display = "none";
    }
  }
  requestAnimationFrame(frame);
}

const KEYS = { metronome: "staffroom.metronome", countIn: "staffroom.countIn" } as const;
const read = (key: string) => {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
};
const write = (key: string, on: boolean) => {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch {
    /* a private window may refuse storage: the switch still works for this visit */
  }
};

/** Wire the metronome switch and its options popover (count-in): restore them from localStorage and keep them there. */
export function bindTransport() {
  // The first press or key anywhere on the page starts waking the audio device, so play is usually instant by the time it is pressed.
  const early = () => {
    if (context.state !== "running") void context.resume().catch(() => {});
    else {
      document.removeEventListener("pointerdown", early, true);
      document.removeEventListener("keydown", early, true);
    }
  };
  document.addEventListener("pointerdown", early, true);
  document.addEventListener("keydown", early, true);
  state.metronomeOn = read(KEYS.metronome);
  state.countInOn = read(KEYS.countIn);
  const metro = $("#metroBtn");
  const countIn = $("#countInBtn");
  const arrow = $("#metroMenuBtn");
  const menu = $("#metroMenu");
  const showCountIn = () => {
    countIn.setAttribute("aria-checked", String(state.countInOn));
    arrow.dataset.on = state.countInOn ? "1" : ""; // a dot on the arrow: the count-in is on, though the popover is closed
  };
  metro.setAttribute("aria-pressed", String(state.metronomeOn));
  showCountIn();
  metro.addEventListener("click", () => {
    state.metronomeOn = !state.metronomeOn;
    metro.setAttribute("aria-pressed", String(state.metronomeOn));
    write(KEYS.metronome, state.metronomeOn);
    metronome()?.setEnabled(state.metronomeOn);
  });
  countIn.addEventListener("click", () => {
    state.countInOn = !state.countInOn;
    showCountIn();
    write(KEYS.countIn, state.countInOn);
  });
  const setOpen = (open: boolean) => {
    menu.classList.toggle("on", open);
    arrow.setAttribute("aria-expanded", String(open));
  };
  arrow.addEventListener("click", (ev) => {
    setOpen(!menu.classList.contains("on"));
    focusFirstOnKey(ev, arrow, () => menu);
  });
  document.addEventListener("click", (ev) => {
    if (!(ev.target as HTMLElement).closest(".metrowrap")) setOpen(false);
  });
  $(".metrowrap").addEventListener("keydown", (ev) => {
    if (menu.classList.contains("on")) navigateMenu(ev, menu, arrow, () => setOpen(false));
  });
}
