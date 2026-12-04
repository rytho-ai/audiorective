// The package ships no types; the public shapes are the exported interfaces in ../stretch-types.ts.
declare module "signalsmith-stretch" {
  export default function SignalsmithStretch(
    ctx: BaseAudioContext,
    options?: AudioWorkletNodeOptions,
  ): Promise<import("../stretch-types").StretchNode>;
}
