import { beforeAll, expect, it, vi } from "vitest";

type Host = {
  ready: boolean;
  plugin: number;
  webview: number;
  memory: { buffer: ArrayBuffer };
  scratch: number;
  malloc(size: number): number;
  free?(pointer: number): void;
  fn(pointer: number): (...args: number[]) => unknown;
  afterMainThreadCall(): void;
  handle(message: { type: string; bytes?: ArrayBuffer }): Promise<void>;
};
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

const MB = 1 << 20;
/** A host whose plug-in notes the first and last byte of each page message. */
const receiving = (memoryMB: number) => {
  const host = new HostClass();
  const got: number[][] = [];
  const freed: number[] = [];
  let next = MB;
  host.ready = true;
  host.plugin = 1;
  host.webview = 100;
  host.memory = { buffer: new ArrayBuffer(memoryMB * MB) };
  host.scratch = 0;
  host.malloc = (size) => {
    if (next + size > host.memory.buffer.byteLength) return 0;
    const at = next;
    next += size;
    return at;
  };
  host.free = (pointer) => void freed.push(pointer);
  host.afterMainThreadCall = () => undefined;
  host.fn = () => (_plugin, at, size) => {
    const bytes = new Uint8Array(host.memory.buffer);
    got.push([bytes[at!]!, bytes[at! + size! - 1]!, size!]);
  };
  const send = (size: number) => {
    const bytes = new Uint8Array(size);
    bytes[0] = 7;
    bytes[size - 1] = 9;
    return host.handle({ type: "receive", bytes: bytes.buffer });
  };
  return { got, freed, send };
};

it("hands the plug-in a page message larger than 1 MB, such as an imported sound", async () => {
  const { got, freed, send } = receiving(16);
  await send(3 * MB);
  await send(2 * MB);
  await send(10);
  expect(got).toEqual([
    [7, 9, 3 * MB],
    [7, 9, 2 * MB],
    [7, 9, 10],
  ]);
  expect(freed).toEqual([0]); // one larger buffer took the first one's place and stayed
});

it("says so when the plug-in has no memory for the message", async () => {
  const { got, send } = receiving(2);
  await expect(send(3 * MB)).rejects.toThrow(`message too large: ${3 * MB}`);
  expect(got).toEqual([]);
});
