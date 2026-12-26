import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

type Host = { handle(message: unknown): Promise<void> };
let HostClass: new () => Host;

beforeAll(async () => {
  vi.stubGlobal(
    "AudioWorkletProcessor",
    class {
      port = { postMessage() {}, onmessage: null };
    },
  );
  vi.stubGlobal("registerProcessor", (_name: string, processor: new () => Host) => (HostClass = processor));
  await import("../src/webclap-worklet.js");
});
afterEach(() => vi.restoreAllMocks());

const leb = (value: number): number[] => (value < 128 ? [value] : [value % 128 | 128, ...leb(Math.floor(value / 128))]);
/** A module that only imports `env.memory` with these limits, in pages of 64 KiB. */
const importing = (shared: boolean, initial: number, maximum: number): ArrayBuffer => {
  const name = (text: string) => [text.length, ...new TextEncoder().encode(text)];
  const entry = [1, ...name("env"), ...name("memory"), 2, shared ? 3 : 1, ...leb(initial), ...leb(maximum)];
  return new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 2, ...leb(entry.length), ...entry]).buffer;
};
/** The limits the worklet gives the module. Loading stops afterwards, because the module exports no plug-in. */
const given = async (bytes: ArrayBuffer, options: object = {}) => {
  const Memory = vi.spyOn(WebAssembly, "Memory").mockClear();
  await expect(new HostClass().handle({ type: "load", bytes, ...options })).rejects.toThrow("module lacks memory");
  expect(Memory).toHaveBeenCalledTimes(1);
  return Memory.mock.calls[0]![0];
};

describe("memory a plug-in may use", () => {
  it("is 256 MB for a shared memory that allows 2 GB, and the module accepts it", async () => {
    expect(await given(importing(true, 17, 32768))).toEqual({ initial: 17, maximum: 4096, shared: true });
  });

  it("follows maxMemoryMB", async () => {
    expect(await given(importing(true, 17, 32768), { maxMemoryMB: 1024 })).toMatchObject({ maximum: 16384 });
  });

  it("stays within the module's own maximum and never below what it starts with", async () => {
    expect(await given(importing(true, 17, 1024))).toMatchObject({ maximum: 1024 });
    expect(await given(importing(true, 8000, 32768))).toMatchObject({ initial: 8000, maximum: 8000 });
  });

  it("leaves a memory that is not shared as the module asks for it", async () => {
    expect(await given(importing(false, 17, 32768))).toEqual({ initial: 17, maximum: 32768 });
  });
});
