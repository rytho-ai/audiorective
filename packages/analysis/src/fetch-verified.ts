import { AnalysisRequestError, type AnalysisKind } from "./socket";

/** Options of `fetchVerified`. */
export interface FetchVerifiedOptions {
  /** The `fetch` to use; defaults to the global one, looked up at call time. */
  readonly fetch?: typeof fetch;
  /** Aborting rejects with the signal's reason. */
  readonly signal?: AbortSignal;
  /** Fraction downloaded, 0 to 1, while the size is known (a `Content-Length` header). Called with 1 when the bytes are verified. */
  readonly onProgress?: (fraction: number) => void;
}

const hex = (bytes: ArrayBuffer): string => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * Downloads a file and checks its SHA-256 before returning the bytes, so a session is never created from unverified bytes. A failed
 * download, a non-2xx answer or a wrong checksum rejects with `AnalysisRequestError(kind, ...)` (`status` is the HTTP status when there was
 * one); nothing is kept on failure, so a later call downloads again. `sha256` is lowercase hex.
 */
export async function fetchVerified(kind: AnalysisKind, url: string | URL, sha256: string, options: FetchVerifiedOptions = {}): Promise<Uint8Array> {
  const { signal, onProgress } = options;
  signal?.throwIfAborted();
  const send = options.fetch ?? ((input, init) => fetch(input, init));
  let bytes: Uint8Array;
  let status: number | undefined;
  try {
    const response = await send(url, { signal });
    status = response.status;
    if (!response.ok) throw new AnalysisRequestError(kind, `Download of ${String(url)} for "${kind}" answered HTTP ${status}.`, { status });
    const total = Number(response.headers.get("content-length"));
    if (response.body && Number.isFinite(total) && total > 0 && onProgress) {
      const reader = response.body.getReader();
      const parts: Uint8Array[] = [];
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        received += value.length;
        onProgress(Math.min(1, received / total));
      }
      bytes = new Uint8Array(received);
      let at = 0;
      for (const part of parts) {
        bytes.set(part, at);
        at += part.length;
      }
    } else {
      bytes = new Uint8Array(await response.arrayBuffer());
    }
  } catch (cause) {
    if (signal?.aborted) throw signal.reason;
    if (cause instanceof AnalysisRequestError) throw cause;
    throw new AnalysisRequestError(
      kind,
      `Download of ${String(url)} for "${kind}" failed: ${cause instanceof Error ? cause.message : String(cause)}`,
      {
        status,
        cause,
      },
    );
  }
  const actual = hex(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  if (actual !== sha256.toLowerCase())
    throw new AnalysisRequestError(kind, `Download of ${String(url)} for "${kind}" has SHA-256 ${actual}, expected ${sha256.toLowerCase()}.`, {
      status,
    });
  onProgress?.(1);
  return bytes;
}
