// The package ships no types; the public shapes are `StretchFactory` and `StretchNode` of ../stretch.
declare module "signalsmith-stretch" {
  export default function SignalsmithStretch(ctx: BaseAudioContext, options?: AudioWorkletNodeOptions): Promise<import("../stretch").StretchNode>;
}
