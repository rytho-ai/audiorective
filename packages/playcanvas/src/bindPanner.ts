import type { AppBase, Entity } from "playcanvas";
import { checkSmoothing, PANNER_SMOOTHING, PoseWriter } from "./pose";

/** Options for {@link bindPanner}. */
export interface BindPannerOptions {
  /** Time constant in seconds for gliding to each new pose, so movement does not click (settled within three of it). Defaults to 0.02. 0 writes poses instantly, which steps once per frame; use `snap()` for a single intended jump instead. */
  smoothing?: number;
}

/**
 * What `bindPanner` returns: a function that stops the sync (a plain disposer, so `const off = bindPanner(...); off()`
 * works), with members to jump and to tune the glide.
 */
export interface PannerBinding {
  /** Stops the per-frame sync. Never disconnects or disposes the panner; calling it again does nothing. */
  (): void;
  /** Makes the next sync jump to the entity's current pose instead of gliding (for a teleport or a respawn). */
  snap(): void;
  /** Time constant in seconds for gliding to each new pose; may be changed at any time. Setting a value that is not a finite number 0 or more throws a `RangeError`. */
  smoothing: number;
}

/**
 * Drives an externally-owned `PannerNode` from a PlayCanvas entity's world
 * transform, on the app's `update` event. The PlayCanvas counterpart to
 * `@audiorective/threejs`'s `PannerAnchor`.
 *
 * It writes only when the entity's world position or forward changed, and each
 * change glides over `smoothing` seconds (`setTargetAtTime`) so a moving entity
 * does not click. The first write, a write after `snap()`, writes with
 * `smoothing` 0, writes while the context is not running, and the first write
 * after 0.25 s of context time without an update jump instead. The call itself
 * writes once, as a jump, so the panner isn't silent-at-origin until the first
 * frame. On a running context, `panner.positionX.value` right after a move reads the gliding value, not the target; pass
 * `{ smoothing: 0 }` where code reads it back at once. There is no listener binding: add an `audiolistener` component to the camera.
 *
 * It does **not** own the panner's lifetime — it never disconnects or disposes
 * it. The `Spatial` (or whoever created the panner) owns teardown; this only
 * stops syncing when the returned disposer runs.
 *
 * Convention note: three.js's `getWorldDirection()` returns `+Z`, whereas
 * PlayCanvas's `entity.forward` is `-Z`. Both mean "the way the object faces",
 * so the panner orientation is consistent across renderers.
 */
export function bindPanner(app: AppBase, entity: Entity, panner: PannerNode, options: BindPannerOptions = {}): PannerBinding {
  let smoothing = checkSmoothing(options.smoothing ?? PANNER_SMOOTHING);
  const writer = new PoseWriter(panner.context, [
    panner.positionX,
    panner.positionY,
    panner.positionZ,
    panner.orientationX,
    panner.orientationY,
    panner.orientationZ,
  ]);
  const sync = () => {
    const p = entity.getPosition();
    const f = entity.forward;
    writer.write([p.x, p.y, p.z, f.x, f.y, f.z], smoothing);
  };
  sync();
  app.on("update", sync);
  const binding = (() => {
    app.off("update", sync);
  }) as PannerBinding;
  binding.snap = () => writer.snap();
  Object.defineProperty(binding, "smoothing", {
    get: () => smoothing,
    set: (value: number) => {
      smoothing = checkSmoothing(value);
    },
    enumerable: true,
  });
  return binding;
}
