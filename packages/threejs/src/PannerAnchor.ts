import * as THREE from "three";
import { type AnchorOptions, checkSmoothing, PANNER_SMOOTHING, PoseWriter } from "./pose";

const _pos = new THREE.Vector3();
const _dir = new THREE.Vector3();

/**
 * An Object3D that keeps an externally-owned `PannerNode` (typically `Spatial.panner`) at its world position and
 * forward (+Z). It syncs during `renderer.render` and writes only when its world pose changed, so extra render passes
 * in a frame add no writes; each change glides over `smoothing` seconds so movement does not click. Does not own the
 * panner: construct the `Spatial` in your engine, pass `spatial.panner`, and let the engine own teardown. Removed from the scene, it
 * stops syncing and the sound stays at the last pose.
 *
 * A write jumps to the pose, without gliding, for the first write, the write after `snap()`, every write with `smoothing` 0, every
 * write while the context is not running, and the write after 0.25 s of context time without a sync (the anchor was out of the scene
 * or not rendered). It needs no per-frame code, because `renderer.render` calls its `updateMatrixWorld`. The default `smoothing` is 0.02.
 * To move a sounding object to another parent and keep its world pose, use three's `Object3D.attach(child)`; the anchor stays a child
 * of the object, so the sound does not restart or jump.
 */
export class PannerAnchor extends THREE.Object3D {
  readonly panner: PannerNode;
  private _smoothing: number;
  private readonly _writer: PoseWriter;

  constructor(panner: PannerNode, options: AnchorOptions = {}) {
    super();
    this.panner = panner;
    this._smoothing = checkSmoothing(options.smoothing ?? PANNER_SMOOTHING);
    this._writer = new PoseWriter(panner.context, [
      panner.positionX,
      panner.positionY,
      panner.positionZ,
      panner.orientationX,
      panner.orientationY,
      panner.orientationZ,
    ]);
  }

  /** Time constant in seconds; may be changed at any time. A negative or non-finite value throws a `RangeError`. */
  get smoothing(): number {
    return this._smoothing;
  }
  set smoothing(value: number) {
    this._smoothing = checkSmoothing(value);
  }

  /** Makes the next sync jump to the current pose instead of gliding (for a teleport, a respawn or a cut to another room). Walking afterwards glides again. */
  snap(): void {
    this._writer.snap();
  }

  override updateMatrixWorld(force?: boolean): void {
    super.updateMatrixWorld(force);
    this.getWorldPosition(_pos);
    this.getWorldDirection(_dir);
    this._writer.write([_pos.x, _pos.y, _pos.z, _dir.x, _dir.y, _dir.z], this._smoothing);
  }
}
