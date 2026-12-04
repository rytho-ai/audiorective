/** Native Beat This! DBN on finite, equal-length 50 Hz logits. */
export declare function dbnBeatsFromLogits(
  beat: ArrayLike<number>,
  downbeat: ArrayLike<number>,
): { beats: number[]; downbeats: number[] };
