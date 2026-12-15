import * as THREE from "three";
import { type AnchorOptions, checkSmoothing, LISTENER_SMOOTHING, type EngineOrWrapper, engineCore, PoseWriter } from "./pose";

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _up = new THREE.Vector3();

/**
 * An Object3D that drives the engine's audio listener from its world pose: position, forward (-Z, like a three.js
 * camera) and up (+Y). Add it to the object whose ears you hear through (an avatar's head), not necessarily the camera.
 * Syncs during `renderer.render`, only when its pose changed, gliding over `smoothing` seconds (default 0.01) by the same rule as
 * `PannerAnchor`, with `snap()` for a jump. Because it follows the object and not the rendering camera, switching cameras changes
 * nothing that is heard. Use one per context instead of `THREE.AudioListener`: three's listener also writes `AudioContext.listener`,
 * so two of them fight. A browser without listener AudioParams (older Firefox) gets the deprecated `setPosition` and
 * `setOrientation`, written instantly.
 */
export class ListenerAnchor extends THREE.Object3D {
  readonly listener: AudioListener;
  private _smoothing: number;
  private readonly _writer: PoseWriter | null;

  /** Drives `engine.core.context.listener`. */
  constructor(engine: EngineOrWrapper, options: AnchorOptions = {}) {
    super();
    const context = engineCore(engine).context;
    this.listener = context.listener;
    this._smoothing = checkSmoothing(options.smoothing ?? LISTENER_SMOOTHING);
    const l = this.listener;
    // A browser without listener AudioParams (older Firefox) gets the deprecated setters, written instantly.
    this._writer = l.positionX
      ? new PoseWriter(context, [l.positionX, l.positionY, l.positionZ, l.forwardX, l.forwardY, l.forwardZ, l.upX, l.upY, l.upZ])
      : null;
  }

  /** Time constant in seconds; may be changed at any time. A negative or non-finite value throws a `RangeError`. */
  get smoothing(): number {
    return this._smoothing;
  }
  set smoothing(value: number) {
    this._smoothing = checkSmoothing(value);
  }

  /** Makes the next sync jump to the current pose instead of gliding (for a teleport). */
  snap(): void {
    this._writer?.snap();
  }

  override updateMatrixWorld(force?: boolean): void {
    super.updateMatrixWorld(force);
    this.matrixWorld.decompose(_pos, _quat, _scale);
    _forward.set(0, 0, -1).applyQuaternion(_quat);
    _up.set(0, 1, 0).applyQuaternion(_quat);
    if (this._writer) {
      this._writer.write([_pos.x, _pos.y, _pos.z, _forward.x, _forward.y, _forward.z, _up.x, _up.y, _up.z], this._smoothing);
    } else {
      this.listener.setPosition(_pos.x, _pos.y, _pos.z);
      this.listener.setOrientation(_forward.x, _forward.y, _forward.z, _up.x, _up.y, _up.z);
    }
  }
}
