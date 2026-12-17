import { AudioEngine } from "@audiorective/core";

// Each page owns one audio graph. Reset closes its context and all registered channels.
let engine;
export function openAudio() {
  if (!engine) engine = new AudioEngine();
  return engine.context;
}

function closeAudio() {
  engine?.dispose();
  engine = undefined;
}
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) closeAudio();
});

export function attachRenderer(renderer, attach) {
  const detach = attach(engine, renderer);
  window.addEventListener("pagehide", detach, { once: true });
  return detach;
}
