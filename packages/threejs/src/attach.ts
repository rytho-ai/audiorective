import * as THREE from "three";
import { type EngineOrWrapper, engineCore } from "./pose";

/**
 * One-call setup: shares the engine's context with three.js (`THREE.AudioContext.setContext`, before any `THREE.AudioListener`
 * exists) and arms `engine.core.autoStart(renderer.domElement)`. Returns a detach function that unhooks the auto-start listener.
 */
export function attach(engine: EngineOrWrapper, renderer: THREE.WebGLRenderer): () => void {
  const core = engineCore(engine);
  THREE.AudioContext.setContext(core.context);
  return core.autoStart(renderer.domElement);
}
