import { AudioEngine } from "@audiorective/core";

// Each page owns one audio graph. Reset closes its context and all registered channels.
let engine;
export function openAudio() {
  if (!engine) engine = new AudioEngine();
  return engine.context;
}

export function instrument(Module) {
  return engine.register(new Module(engine.context));
}
function closeAudio() {
  engine?.dispose();
  engine = undefined;
}
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) closeAudio();
});

/** The audio-context time of what the listener hears now: behind the clock by the output's latency. */
export const heard = () => engine.time.heard;

export function attachRenderer(renderer, attach) {
  const detach = attach(engine, renderer);
  window.addEventListener("pagehide", detach, { once: true });
  return detach;
}
