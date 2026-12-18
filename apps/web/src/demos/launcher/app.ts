import { effect } from "@audiorective/core";
import { BPM, type LauncherSession } from "./session";
import { SCENE_NAMES, SLOTS, TRACK_KEYS, TRACK_LABELS } from "./audio/clips";

/** Builds the panel inside `root` and keeps it in step with the session. Returns a cleanup. */
export function mountLauncherApp(root: HTMLElement, session: LauncherSession): () => void {
  root.innerHTML = `
    <div class="demo-panel-header"><span>Clip launcher</span><span class="demo-tool">ClipLauncher · Clock</span></div>
    <div class="demo-row">
      <button type="button" class="is-primary" data-control="play"></button>
      <span class="demo-tool">${BPM} BPM · launch on next bar</span>
      <span class="lc-beats" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
    </div>
    <div class="lc-grid" data-grid></div>
    <p class="demo-hint">Tap a clip to queue it; it blinks until the next bar. Use a track's Stop to end it on the bar, or a scene to switch a whole row.</p>
    <div class="demo-readout"><span data-status></span><span data-position></span></div>`;

  const grid = root.querySelector<HTMLElement>("[data-grid]")!;
  const playButton = root.querySelector<HTMLButtonElement>("[data-control=play]")!;
  const status = root.querySelector<HTMLElement>("[data-status]")!;
  const position = root.querySelector<HTMLElement>("[data-position]")!;
  const pips = [...root.querySelectorAll<HTMLElement>(".lc-beats i")];
  const clipButtons: HTMLButtonElement[][] = TRACK_KEYS.map(() => []);
  const bars: HTMLElement[][] = TRACK_KEYS.map(() => []);

  const head = (text: string, extra = "") => {
    const cell = document.createElement("div");
    cell.className = `lc-head ${extra}`.trim();
    cell.textContent = text;
    return cell;
  };
  for (const key of TRACK_KEYS) grid.append(head(TRACK_LABELS[key]));
  grid.append(head("Scenes", "lc-scene-col"));

  for (let slot = 0; slot < SLOTS; slot++) {
    TRACK_KEYS.forEach((key, track) => {
      const clip = session.clip(track, slot);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "lc-clip";
      button.innerHTML = `<b></b><small>1 bar</small><i class="lc-bar"></i>`;
      button.querySelector("b")!.textContent = clip.options.value.name;
      button.addEventListener("click", () => session.launchClip(track, slot));
      grid.append(button);
      clipButtons[track]![slot] = button;
      bars[track]![slot] = button.querySelector<HTMLElement>(".lc-bar")!;
    });
    const scene = document.createElement("button");
    scene.type = "button";
    scene.className = "lc-scene lc-scene-col";
    scene.innerHTML = `<b></b><small>▶ whole row</small>`;
    scene.querySelector("b")!.textContent = SCENE_NAMES[slot]!;
    scene.setAttribute("aria-label", `Launch scene ${SCENE_NAMES[slot]}`);
    scene.addEventListener("click", () => session.launchScene(slot));
    grid.append(scene);
  }
  TRACK_KEYS.forEach((key, track) => {
    const stop = document.createElement("button");
    stop.type = "button";
    stop.className = "lc-stop";
    stop.textContent = "■ Stop";
    stop.setAttribute("aria-label", `Stop ${TRACK_LABELS[key]} on the next bar`);
    stop.addEventListener("click", () => session.stopTrack(track));
    grid.append(stop);
  });
  playButton.addEventListener("click", () => session.toggle());

  // Launcher state -> DOM. The effect re-runs when any cell it read changes: nothing polls.
  const stopEffect = effect(() => {
    playButton.textContent = session.clock.state.value === "playing" ? "Stop ■" : "Play ▶";
    clipButtons.forEach((row, track) =>
      row.forEach((button, slot) => {
        const state = session.state(track, slot);
        button.dataset.state = state;
        button.setAttribute("aria-label", `${TRACK_LABELS[TRACK_KEYS[track]!]}: ${session.clip(track, slot).options.value.name}, ${state}`);
      }),
    );
    const waiting = session.waiting;
    if (waiting.length === 1) {
      const change = waiting[0]!;
      status.textContent = `${TRACK_LABELS[change.track.name as (typeof TRACK_KEYS)[number]]}: ${change.clip ? `${change.clip.options.value.name} queued` : "stop queued"}`;
    } else if (waiting.length > 1) status.textContent = `${waiting.length} queued`;
    else status.textContent = session.running ? `${session.playingCount} of ${TRACK_KEYS.length} playing` : "stopped";
  });

  // Progress and the beat pips change every frame, so they are read, not tracked.
  let frame = 0;
  const paint = () => {
    const at = session.position();
    position.textContent = at ? `bar ${at.bar} · beat ${at.beat}` : "bar 1 · beat 1";
    pips.forEach((pip, i) => pip.classList.toggle("is-on", at?.beat === i + 1));
    bars.forEach((row, track) =>
      row.forEach((bar, slot) => {
        const progress = session.tracks[track]!.playing.value === session.clip(track, slot) ? session.progress(track, slot) : null;
        bar.style.width = progress === null ? "0" : `${(progress * 100).toFixed(1)}%`;
      }),
    );
    frame = requestAnimationFrame(paint);
  };
  paint();

  return () => {
    cancelAnimationFrame(frame);
    stopEffect();
    root.replaceChildren();
  };
}
