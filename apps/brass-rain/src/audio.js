import { AudioEngine, BufferPlayer } from "@audiorective/core";
import { Channel } from "@audiorective/effects";

// Each page owns one audio graph. Reset closes its context and all registered channels.
let engine;
export function openAudio() {
  if (!engine) engine = new AudioEngine();
  return engine.context;
}
export function channel(gain = 1) {
  return engine.register(new Channel(engine.context, { gain }));
}
export function closeAudio() {
  engine?.dispose();
  engine = undefined;
}
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) closeAudio();
});

export function startLoop(destination, buffer) {
  const player = engine.register(new BufferPlayer(engine.context, { buffer, loop: true }));
  player.output.connect(destination);
  player.start();
  return player;
}
export function attachRenderer(renderer, attach) {
  const detach = attach(engine, renderer);
  window.addEventListener("pagehide", detach, { once: true });
  return detach;
}
