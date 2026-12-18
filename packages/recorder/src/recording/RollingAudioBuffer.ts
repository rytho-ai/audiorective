export interface RecordedAudioChunk {
  /** First captured sample frame per channel on the absolute AudioContext clock. */
  readonly startFrame: number;
  /** Planar linear PCM, one Float32Array per channel; arrays cover equal frame counts. */
  readonly channels: readonly Float32Array[];
}

/** Fixed-size planar PCM history. Writes copy into preallocated storage. Read a snapshot only when needed. */
export class RollingAudioBuffer {
  private readonly ring: Float32Array[];
  private readonly capacity: number;
  private first = 0;
  private next = 0;

  /** Allocate channels of capacityFrames samples each. Both counts must be positive integers. */
  constructor(options: { channels: number; capacityFrames: number }) {
    const { channels, capacityFrames } = options;
    if (!Number.isSafeInteger(channels) || channels < 1 || !Number.isSafeInteger(capacityFrames) || capacityFrames < 1)
      throw new RangeError("RollingAudioBuffer needs positive integer channels and capacityFrames.");
    this.capacity = capacityFrames;
    this.ring = Array.from({ length: channels }, () => new Float32Array(capacityFrames));
  }

  /** Oldest retained absolute frame, or zero when empty. */
  get startFrame(): number {
    return this.first;
  }
  /** Exclusive absolute end, or zero when empty. */
  get endFrame(): number {
    return this.next;
  }

  /** Copies ordered, non-overlapping blocks, filling gaps with silence. Empty blocks are ignored. */
  write(chunk: RecordedAudioChunk): void;
  /** Appends consecutive mono frames without allocating. */
  write(block: Float32Array): void;
  write(input: RecordedAudioChunk | Float32Array): void {
    const mono = input instanceof Float32Array;
    const start = mono ? this.next : input.startFrame;
    const count = mono ? 1 : input.channels.length;
    const length = mono ? input.length : (input.channels[0]?.length ?? 0);
    const end = start + length;
    if (count !== this.ring.length || (!mono && input.channels.some((channel) => channel.length !== length)))
      throw new RangeError("RollingAudioBuffer needs matching channels of equal length.");
    if (!Number.isSafeInteger(start) || start < this.next || !Number.isSafeInteger(end))
      throw new RangeError("RollingAudioBuffer needs ordered non-overlapping safe integer frames.");
    if (!length) return;
    const first = Math.max(this.next === 0 ? start : this.first, end - this.capacity);
    for (let c = 0; c < count; c++) {
      const dst = this.ring[c]!;
      const src = mono ? input : input.channels[c]!;
      for (let i = Math.max(this.next, first); i < start; i++) dst[i % this.capacity] = 0;
      for (let i = Math.max(first, start); i < end; i++) dst[i % this.capacity] = src[i - start]!;
    }
    this.first = first;
    this.next = end;
  }

  /** Independent channels for [startFrame, endFrame), or null for empty or unavailable ranges. */
  read(startFrame: number, endFrame: number): Float32Array[] | null {
    if (
      !Number.isSafeInteger(startFrame) ||
      !Number.isSafeInteger(endFrame) ||
      startFrame < this.first ||
      endFrame > this.next ||
      startFrame >= endFrame
    )
      return null;
    return this.copy(startFrame, endFrame - startFrame);
  }

  /** Independent channels for up to the latest requested frames, empty arrays before writing. */
  latest(frames: number): Float32Array[] {
    if (!Number.isSafeInteger(frames) || frames < 0) throw new RangeError("RollingAudioBuffer needs a nonnegative integer frame count.");
    const length = Math.min(frames, this.next - this.first);
    return this.copy(this.next - length, length);
  }

  private copy(start: number, length: number): Float32Array[] {
    const at = start % this.capacity;
    const n = Math.min(length, this.capacity - at);
    return this.ring.map((channel) => {
      const out = new Float32Array(length);
      out.set(channel.subarray(at, at + n));
      if (n < length) out.set(channel.subarray(0, length - n), n);
      return out;
    });
  }

  /** Reads one retained sample or undefined, without copying a block. Channel indices start at zero. */
  sampleAt(channel: number, frame: number): number | undefined {
    if (frame < this.first || frame >= this.next || !Number.isSafeInteger(frame)) return undefined;
    return this.ring[channel]?.[frame % this.capacity];
  }

  /** Drops history and resets the frame clock to zero. */
  clear(): void {
    this.first = this.next = 0;
  }
}
