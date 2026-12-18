// The package ships no types; the public shapes are the player's `StretchFactory` and `StretchNode`.
declare module "signalsmith-stretch" {
  export default function SignalsmithStretch(
    ctx: BaseAudioContext,
    options?: AudioWorkletNodeOptions,
  ): Promise<import("@audiorective/player").StretchNode>;
}
