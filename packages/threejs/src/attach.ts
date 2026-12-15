import * as THREE from "three";
import { type EngineOrWrapper, engineCore } from "./pose";

/**
 * One-call setup: shares the engine's context with three.js (`THREE.AudioContext.setContext`, before any `THREE.AudioListener`
 * exists) and arms `engine.core.autoStart(renderer.domElement)`, so the first pointer or key gesture inside the canvas starts the engine.
 * Call it before you construct any `THREE.AudioListener`. `engine` is a bare `AudioEngine` or the `{ core: AudioEngine }` wrapper that
 * `createEngine` returns. Returns a detach function that unhooks the auto-start listener.
 */
export function attach(engine: EngineOrWrapper, renderer: THREE.WebGLRenderer): () => void {
  const core = engineCore(engine);
  THREE.AudioContext.setContext(core.context);
  return core.autoStart(renderer.domElement);
}
