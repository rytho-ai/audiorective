import { beforeAll, describe, expect, it, vi } from "vitest";
import { workletError } from "../src/worklet-error";

type Host = { handle(message: unknown): Promise<void>; fail(error: unknown): void; port: { postMessage(message: unknown): void } };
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

describe("WebCLAP worklet errors", () => {
  it("posts a one-line message and the stack apart", () => {
    const host = new HostClass();
    const posted: Record<string, unknown>[] = [];
    host.port = { postMessage: (message) => void posted.push(message as Record<string, unknown>) };
    host.fail(new Error("WebCLAP bundle has no plug-in with ID x."));
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe("error");
    expect(posted[0].message).toBe("WebCLAP bundle has no plug-in with ID x.");
    expect(String(posted[0].stack)).toContain("at ");
  });

  it("posts a thrown string as it is", () => {
    const host = new HostClass();
    const posted: Record<string, unknown>[] = [];
    host.port = { postMessage: (message) => void posted.push(message as Record<string, unknown>) };
    host.fail("boom");
    expect(posted[0]).toMatchObject({ type: "error", message: "boom" });
  });
});

describe("workletError", () => {
  it("keeps the message on one line and the worklet stack in stack and cause", () => {
    const error = workletError({ message: "no plug-in with ID x", stack: "Error: no plug-in with ID x\n    at load (worklet.js:1:1)" });
    expect(error.message).toBe("no plug-in with ID x");
    expect(error.stack).toContain("at load (worklet.js:1:1)");
    expect((error.cause as Error).stack).toContain("at load (worklet.js:1:1)");
  });

  it("splits a message that arrives with the stack inside it, as an older worklet posts it", () => {
    const error = workletError({ message: "Error: no plug-in with ID x\n    at load (worklet.js:1:1)" });
    expect(error.message).toBe("no plug-in with ID x");
    expect(error.stack).toContain("at load (worklet.js:1:1)");
  });

  it("keeps a plain one-line message", () => {
    expect(workletError({ message: "boom" }).message).toBe("boom");
  });
});
