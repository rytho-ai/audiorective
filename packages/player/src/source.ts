/**
 * Source I/O behind WavePlayer's loading lifecycle, published as `cells.loadProgress`; no playback or view state. It is null when idle, and before a custom adapter reports its first phase.
 * URL streams report `download` and File streams report `read`. `totalBytes: null` means the size is unknown, including encoded HTTP bodies whose Content-Length describes compressed bytes: show the bytes received and an indeterminate indicator.
 * A trustworthy positive total supports a download fraction; `decode` and `peaks` have no percentage. Peaks reduction is synchronous, so observers see its phase but the browser need not paint it. An `AudioBuffer` source skips I/O and decode.
 * A successful load, a failure, `cancelLoad()` and disposal clear it.
 */
export type WaveLoadProgress =
  | Readonly<{
      /** Loading-stage discriminator; byte totals exist only during download or read. */
      phase: "download" | "read";
      /** Bytes received or read so far, starting at 0. */
      loadedBytes: number;
      /** Expected byte count; null when the source does not report its size. */
      totalBytes: number | null;
    }>
  | Readonly<{
      /** Loading-stage discriminator; byte totals exist only during download or read. */
      phase: "decode";
    }>
  | Readonly<{
      /** Loading-stage discriminator; byte totals exist only during download or read. */
      phase: "peaks";
    }>;

/** A source adapter may borrow a shared decode cache. Respect the signal for this
 * consumer; shared work may continue. The block discards stale progress/results. */
export type WaveSourceLoader = (
  url: string,
  options: {
    /** Audio context used to decode the source; borrowed from the player. */
    context: AudioContext;
    /** Cancellation for this consumer; shared cache work may continue independently. */
    signal: AbortSignal;
    /** Reports download/read/decode progress; the player owns peak-summary progress. */
    onProgress: (
      progress: Exclude<
        WaveLoadProgress,
        {
          /** Peak generation is excluded from adapter progress and owned by the player. */
          phase: "peaks";
        }
      >,
    ) => void;
  },
) => Promise<AudioBuffer>;

async function readStream(
  stream: ReadableStream<Uint8Array>,
  total: number | null,
  signal: AbortSignal,
  report: (loaded: number) => void,
): Promise<ArrayBuffer> {
  const reader = stream.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  let loaded = 0;
  try {
    signal.throwIfAborted();
    const target = total === null ? null : new Uint8Array(total);
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (target) {
        if (loaded + value.length > target.length) throw new Error("Audio download size does not match Content-Length.");
        target.set(value, loaded);
      } else chunks.push(value);
      loaded += value.length;
      report(loaded);
    }
    if (total !== null && loaded !== total) throw new Error("Audio download size does not match Content-Length.");
    if (target) return target.buffer;
    const merged = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    return merged.buffer;
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

export const loadSource = async (source: string | File, { context, signal, onProgress }: Parameters<WaveSourceLoader>[1]): Promise<AudioBuffer> => {
  let bytes: ArrayBuffer;
  if (typeof source === "string") {
    if (!source.trim()) throw new Error("Enter an audio URL.");
    onProgress({ phase: "download", loadedBytes: 0, totalBytes: null });
    const response = await fetch(source, { signal });
    signal.throwIfAborted();
    if (!response.ok || response.headers.get("content-type")?.startsWith("text/")) {
      void response.body?.cancel().catch(() => {});
      throw new Error(!response.ok ? `Audio request failed: HTTP ${response.status}.` : "Audio request returned text instead of audio.");
    }
    const length = response.headers.get("content-length");
    const encoded = response.headers.get("content-encoding");
    const parsed = length !== null && /^\d+$/.test(length) ? Number(length) : NaN;
    const total = (!encoded || encoded === "identity") && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
    const report = (loadedBytes: number) => onProgress({ phase: "download", loadedBytes, totalBytes: total });
    report(0);
    if (response.body) bytes = await readStream(response.body, total, signal, report);
    else {
      bytes = await response.arrayBuffer();
      signal.throwIfAborted();
      if (total !== null && bytes.byteLength !== total) throw new Error("Audio download size does not match Content-Length.");
      report(bytes.byteLength);
    }
  } else {
    const report = (loadedBytes: number) => onProgress({ phase: "read", loadedBytes, totalBytes: source.size });
    report(0);
    bytes = await readStream(source.stream(), source.size, signal, report);
  }
  signal.throwIfAborted();
  onProgress({ phase: "decode" });
  const buffer = await context.decodeAudioData(bytes);
  signal.throwIfAborted();
  return buffer;
};
