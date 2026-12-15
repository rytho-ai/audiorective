import { BufferPlayer, batch, cell, effect, readonlyCell, untracked } from "@audiorective/core";

export type SampleRow = Readonly<{
  id: string;
  name: string;
  status: "loading" | "ready" | "error";
  duration?: number;
  error?: string;
}>;
export type SampleLibraryState = Readonly<{
  rows: readonly SampleRow[];
  decodedBytes: number;
  previewId: string | null;
  previewPlaying: boolean;
}>;
export type SampleLease = Readonly<{ buffer: AudioBuffer; release(): void }>;
export type SampleLibraryOptions = {
  /** Largest file `importFiles` accepts, in bytes. Default 64 MiB. A larger file gets an `error` row. */
  maxFileBytes?: number;
  /** Limit on retained decoded PCM, in bytes. Default 256 MiB. It counts every decoded buffer the library holds, including removed samples with outstanding leases. */
  maxDecodedBytes?: number;
  /** Aborting the signal calls `dispose()`. */
  signal?: AbortSignal;
};

type Resource = { buffer: AudioBuffer; bytes: number; hash?: string; owners: number };
/** Non-observable bookkeeping for a row. Everything a reader can see lives in `state`. */
type Job = { resource?: Resource; finish(id: string | null): void };

const empty = Object.freeze({ rows: Object.freeze([]), decodedBytes: 0, previewId: null, previewPlaying: false });

/**
 * A sequential File decoder and independent audition player. The caller owns the audio context.
 *
 * Connect `output` to an audition route and pass Files to `importFiles`. `state` is the only store of
 * `rows`, `decodedBytes`, `previewId` and `previewPlaying`, and each change commits in one write.
 * Inspect `state.value.rows` for per-file readiness and decoding errors. Imports decode one at a time.
 * In a secure browser context, identical file bytes share one row (matched by content hash) even when the names differ.
 * `dispose()` clears the rows and stops the preview; leases already acquired stay valid until released.
 * `[Symbol.dispose]()` is the same call, and aborting `options.signal` also calls it.
 * Projects can copy leased samples into their own clips with `Project.addAudioClip()`.
 */
export class SampleLibrary {
  readonly output: GainNode;
  private readonly source = cell<SampleLibraryState>(empty);
  readonly state = readonlyCell(this.source);
  private readonly jobs = new Map<string, Job>();
  private readonly resources = new Map<string, Resource>();
  private readonly queue: { id: string; file: File }[] = [];
  private readonly maxFileBytes: number;
  private readonly maxDecodedBytes: number;
  private nextId = 0;
  private working = false;
  private disposed = false;
  private readonly abortSignal?: AbortSignal;
  private readonly onAbort = () => this.dispose();
  private previewVoice?: { id: string; player: BufferPlayer; lease: SampleLease; unsubscribe(): void };

  private get snapshot(): SampleLibraryState {
    return untracked(() => this.source.value);
  }

  /** Commit a change to the observable state. */
  private patch(change: Partial<SampleLibraryState>): void {
    this.source.value = Object.freeze({ ...this.snapshot, ...change });
  }

  private setRow(row: SampleRow): void {
    const rows = this.snapshot.rows;
    const index = rows.findIndex(({ id }) => id === row.id);
    this.patch({ rows: Object.freeze(index === -1 ? [...rows, Object.freeze(row)] : rows.map((r, i) => (i === index ? Object.freeze(row) : r))) });
  }

  private dropRow(id: string): void {
    this.patch({ rows: Object.freeze(this.snapshot.rows.filter((row) => row.id !== id)) });
  }

  private fail(id: string, name: string, error: string): void {
    this.setRow({ id, name, status: "error", error });
  }

  constructor(
    private readonly context: AudioContext,
    options: SampleLibraryOptions = {},
  ) {
    this.maxFileBytes = options.maxFileBytes ?? 64 * 1024 * 1024;
    this.maxDecodedBytes = options.maxDecodedBytes ?? 256 * 1024 * 1024;
    if ([this.maxFileBytes, this.maxDecodedBytes].some((limit) => Number.isNaN(limit) || limit < 0))
      throw new RangeError("Sample Library byte limits must be non-negative.");
    this.output = context.createGain();
    this.abortSignal = options.signal;
    if (this.abortSignal?.aborted) this.dispose();
    else this.abortSignal?.addEventListener("abort", this.onAbort, { once: true });
  }

  /** Load files in order. The result holds one row id per input file, in input order. Duplicate bytes resolve to the current row; an import removed while pending resolves to `null`. */
  importFiles(files: readonly File[]): Promise<readonly (string | null)[]> {
    this.assertAlive();
    const results: Promise<string | null>[] = [];
    batch(() => {
      for (const file of files)
        results.push(
          new Promise<string | null>((finish) => {
            const id = `sample-${++this.nextId}`;
            this.jobs.set(id, { finish });
            if (file.size > this.maxFileBytes) {
              this.fail(id, file.name, "File byte limit exceeded.");
              finish(id);
            } else {
              this.setRow({ id, name: file.name, status: "loading" });
              this.queue.push({ id, file });
            }
          }),
        );
    });
    void this.decode();
    return Promise.all(results);
  }

  private async decode(): Promise<void> {
    if (this.working) return;
    this.working = true;
    try {
      while (!this.disposed && this.queue.length) {
        const { id, file } = this.queue.shift()!;
        try {
          const data = await file.arrayBuffer();
          if (!this.jobs.has(id)) continue;
          const digest = await globalThis.crypto?.subtle?.digest("SHA-256", data);
          const hash = digest && Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
          if (!this.jobs.has(id)) continue;
          const job = this.jobs.get(id)!;
          const existing = hash ? this.resources.get(hash) : undefined;
          if (existing) {
            const owner = [...this.jobs].find(([, candidate]) => candidate.resource === existing);
            if (owner) {
              this.jobs.delete(id);
              this.dropRow(id);
              job.finish(owner[0]);
              continue;
            }
            existing.owners++;
            job.resource = existing;
          } else {
            const buffer = await this.context.decodeAudioData(data);
            if (!this.jobs.has(id)) continue;
            const bytes = buffer.length * buffer.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
            if (bytes > this.maxDecodedBytes - this.snapshot.decodedBytes) throw new Error("Decoded PCM budget exceeded.");
            const resource = { buffer, bytes, hash, owners: 1 };
            if (hash) this.resources.set(hash, resource);
            job.resource = resource;
            batch(() => {
              this.patch({ decodedBytes: this.snapshot.decodedBytes + bytes });
              this.setRow({ id, name: file.name, status: "ready", duration: buffer.duration });
            });
            job.finish(id);
            continue;
          }
          this.setRow({ id, name: file.name, status: "ready", duration: job.resource.buffer.duration });
          job.finish(id);
        } catch (error) {
          const job = this.jobs.get(id);
          if (job) {
            this.fail(id, file.name, error instanceof Error ? error.message : String(error));
            job.finish(id);
          }
        }
      }
    } finally {
      this.working = false;
    }
  }

  /** Borrow a ready sample's decoded `AudioBuffer` until `release()`, including after its row has been removed. Treat the PCM as read-only. Throws `Sample Library needs a ready sample.` for an unknown or unready id. */
  acquire(id: string): SampleLease {
    this.assertAlive();
    const resource = this.jobs.get(id)?.resource;
    if (!resource) throw new Error("Sample Library needs a ready sample.");
    resource.owners++;
    let reference: Resource | undefined = resource;
    return {
      get buffer() {
        if (!reference) throw new Error("Sample lease is released.");
        return reference.buffer;
      },
      release: () => {
        if (!reference) return;
        this.release(reference);
        reference = undefined;
      },
    };
  }

  /** Removes the row, drops a queued import and stops a running preview of that sample (`state.previewId` goes null); a lease already acquired stays valid until released. Unknown ids do nothing. */
  remove(id: string): void {
    const job = this.jobs.get(id);
    if (!job) return;
    batch(() => {
      this.jobs.delete(id);
      const queued = this.queue.findIndex((item) => item.id === id);
      if (queued !== -1) this.queue.splice(queued, 1);
      if (this.previewVoice?.id === id) this.stopPreview();
      this.dropRow(id);
      if (job.resource) this.release(job.resource);
      job.finish(null);
    });
  }

  /**
   * Starts auditioning a ready sample through `output` and resolves once it has started, not when it ends: follow `state.previewPlaying` for the end.
   * It plays independently of any transport and is safe to call from inside an effect.
   * A preview replaces the one running (which stops silently; nothing rejects with `AbortError`). Rejects when the sample is not ready or unknown (`Sample Library needs a ready sample.`).
   */
  async preview(id: string): Promise<void> {
    const lease = this.acquire(id);
    this.stopPreview();
    let player: BufferPlayer | undefined;
    try {
      player = untracked(() => new BufferPlayer(this.context, { buffer: lease.buffer }));
      player.output.connect(this.output);
    } catch (error) {
      player?.dispose();
      lease.release();
      throw error;
    }
    const voice = {
      id,
      player,
      lease,
      // Detached from any effect that called `preview`, which would otherwise dispose this on its next run.
      unsubscribe: untracked(() =>
        effect(() => {
          const playing = player.cells.isPlaying.value;
          if (this.previewVoice?.player === player) untracked(() => this.patch({ previewPlaying: playing }));
        }),
      ),
    };
    this.previewVoice = voice;
    batch(() => this.patch({ previewId: id }));
    try {
      player.start();
    } catch (error) {
      this.stopPreview();
      throw error;
    }
  }

  /** Stops the running preview and releases its lease; does nothing when none is running. */
  stopPreview(): void {
    const voice = this.previewVoice;
    if (!voice) return;
    this.previewVoice = undefined;
    batch(() => {
      voice.unsubscribe();
      voice.player.dispose();
      voice.lease.release();
      this.patch({ previewId: null, previewPlaying: false });
    });
  }

  private release(resource: Resource): void {
    if (--resource.owners !== 0) return;
    this.patch({ decodedBytes: this.snapshot.decodedBytes - resource.bytes });
    if (resource.hash) this.resources.delete(resource.hash);
  }

  private assertAlive(): void {
    if (this.disposed) throw new Error("Sample Library is disposed.");
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abortSignal?.removeEventListener("abort", this.onAbort);
    batch(() => {
      this.stopPreview();
      for (const id of [...this.jobs.keys()]) this.remove(id);
    });
    this.output.disconnect();
  }

  [Symbol.dispose](): void {
    this.dispose();
  }
}
