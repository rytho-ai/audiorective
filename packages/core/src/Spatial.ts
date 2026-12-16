import { AudioProcessor } from "./AudioProcessor";
import type { Param } from "./Param";

export interface SpatialOptions {
  /** Distance attenuation law; defaults to "inverse". */
  distanceModel?: DistanceModelType;
  /** Reference distance in scene units, nonnegative; defaults to 1. */
  refDistance?: number;
  /** Maximum attenuation distance in scene units, nonnegative; defaults to 10000. */
  maxDistance?: number;
  /** Dimensionless distance attenuation strength, nonnegative; defaults to 1. */
  rolloffFactor?: number;
  /** Full-volume cone angle in degrees, 0..360; defaults to 360. */
  coneInnerAngle?: number;
  /** Outer cone angle in degrees, 0..360; defaults to 0. */
  coneOuterAngle?: number;
  /** Linear level outside the outer cone, 0..1; defaults to 0. */
  coneOuterGain?: number;
}

type SpatialParams = {
  refDistance: Param<number>;
  maxDistance: Param<number>;
  rolloffFactor: Param<number>;
  distanceModel: Param<DistanceModelType>;
  coneInnerAngle: Param<number>;
  coneOuterAngle: Param<number>;
  coneOuterGain: Param<number>;
};

/**
 * Positional audio: an HRTF `PannerNode` whose seven distance and cone properties are reactive `params`; `input` (a `GainNode`) feeds the panner and `output` is the panner. It lives in core, so audio works end to end without any 3D renderer.
 * Feed audio into `spatial.input` and connect `spatial.output` to `ctx.destination` or further. Writing to any of the seven params propagates to the `PannerNode` through a bind effect. Position and orientation are plain `AudioParam`s on `panner`.
 */
export class Spatial extends AudioProcessor<SpatialParams> {
  /**
   * The underlying HRTF `PannerNode`, for native properties the params do not cover, such as position and orientation. Hand it to `PannerAnchor` in `@audiorective/threejs` for automatic, smoothed world-transform sync.
   * If you drive position yourself from a render loop, glide each change (`setTargetAtTime`) rather than writing `.value`: a step per frame clicks on a moving source.
   */
  readonly panner: PannerNode;
  private readonly _input: GainNode;

  constructor(context: AudioContext, options: SpatialOptions = {}) {
    const panner = context.createPanner();
    panner.panningModel = "HRTF";
    const input = new GainNode(context);
    input.connect(panner);

    const setField = <K extends keyof PannerNode>(key: K) => ({
      set: (v: PannerNode[K]) => {
        panner[key] = v;
      },
    });

    super(context, ({ param }) => ({
      params: {
        refDistance: param<number>({ default: options.refDistance ?? 1, label: "Ref Distance", min: 0, bind: setField("refDistance") }),
        maxDistance: param<number>({ default: options.maxDistance ?? 10000, label: "Max Distance", min: 0, bind: setField("maxDistance") }),
        rolloffFactor: param<number>({ default: options.rolloffFactor ?? 1, label: "Rolloff", min: 0, bind: setField("rolloffFactor") }),
        distanceModel: param<DistanceModelType>({
          default: options.distanceModel ?? "inverse",
          label: "Distance Model",
          bind: setField("distanceModel"),
        }),
        coneInnerAngle: param<number>({
          default: options.coneInnerAngle ?? 360,
          label: "Cone Inner",
          min: 0,
          max: 360,
          bind: setField("coneInnerAngle"),
        }),
        coneOuterAngle: param<number>({
          default: options.coneOuterAngle ?? 0,
          label: "Cone Outer",
          min: 0,
          max: 360,
          bind: setField("coneOuterAngle"),
        }),
        coneOuterGain: param<number>({
          default: options.coneOuterGain ?? 0,
          label: "Cone Outer Gain",
          min: 0,
          max: 1,
          bind: setField("coneOuterGain"),
        }),
      },
    }));

    this.panner = panner;
    this._input = input;
  }

  /** The entry `GainNode` that feeds the panner. */
  override get input(): GainNode {
    return this._input;
  }

  /** The panner. */
  get output(): AudioNode {
    return this.panner;
  }

  override dispose(): void {
    super.dispose();
    this._input.disconnect();
    this.panner.disconnect();
  }
}
