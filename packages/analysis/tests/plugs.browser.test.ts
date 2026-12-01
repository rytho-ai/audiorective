import { expect, test } from "vitest";
import { AnalysisRequestError, AnalysisResultError, httpAnalyzer, staticAnalyzer, type Analyzer, type PCMData } from "../src/index";

const audio: PCMData = { sampleRate: 8000, channels: [new Float32Array(16000), new Float32Array(16000)] }; // 2 s stereo
const options = { url: "https://analysis.example/v1/onsets" };

type Captured = { url: string; init: RequestInit };
function stub(respond: () => Response | Promise<Response>): { fetch: typeof fetch; calls: Captured[] } {
  const calls: Captured[] = [];
  const impl = async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return respond();
  };
  return { fetch: impl as typeof fetch, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const envelope = (result: unknown, over: Record<string, unknown> = {}) => ({ version: 1, kind: "onsets", result, ...over });

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected a rejection");
}

test("httpAnalyzer posts the audio as audio/wav with its sample rate and channel count", async () => {
  const { fetch, calls } = stub(() => json(envelope({ times: [0.5, 0.25] })));
  const analyze: Analyzer<"onsets"> = httpAnalyzer("onsets", {
    ...options,
    fetch,
    headers: { Authorization: "Bearer t", "Content-Type": "text/plain" },
  });
  const result = await analyze(audio);
  expect(result).toEqual({ times: [0.25, 0.5] });
  expect(calls).toHaveLength(1);
  const { url, init } = calls[0]!;
  expect(url).toBe(options.url);
  expect(init.method).toBe("POST");
  const headers = new Headers(init.headers);
  expect(headers.get("content-type")).toBe("audio/wav");
  expect(headers.get("authorization")).toBe("Bearer t");
  const body = init.body as Uint8Array;
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  expect(new TextDecoder().decode(body.subarray(0, 4))).toBe("RIFF");
  expect(view.getUint16(22, true)).toBe(2);
  expect(view.getUint32(24, true)).toBe(8000);
  expect(view.getUint16(34, true)).toBe(16);
});

test("bitDepth reaches the WAV header", async () => {
  const { fetch, calls } = stub(() => json(envelope({ times: [] })));
  await httpAnalyzer("onsets", { ...options, fetch, bitDepth: 32 })(audio);
  const body = calls[0]!.init.body as Uint8Array;
  expect(new DataView(body.buffer, body.byteOffset).getUint16(34, true)).toBe(32);
});

test("httpAnalyzer checks the kind it was built for, and returns beats", async () => {
  const { fetch } = stub(() => json(envelope({ beats: [0, 0.5], downbeats: [0], bpm: 120 }, { kind: "beats" })));
  expect(await httpAnalyzer("beats", { ...options, fetch })(audio)).toEqual({ beats: [0, 0.5], downbeats: [0], bpm: 120 });
});

test("a 500 is an AnalysisRequestError with the status", async () => {
  const { fetch } = stub(() => new Response("boom", { status: 500 }));
  const error = (await failure(httpAnalyzer("onsets", { ...options, fetch })(audio))) as AnalysisRequestError;
  expect(error).toBeInstanceOf(AnalysisRequestError);
  expect(error.name).toBe("AnalysisRequestError");
  expect(error.status).toBe(500);
  expect(error.kind).toBe("onsets");
  expect(error.message).toContain("500");
});

test("a network failure keeps the cause and has no status", async () => {
  const cause = new TypeError("Failed to fetch");
  const { fetch } = stub(() => Promise.reject(cause));
  const error = (await failure(httpAnalyzer("onsets", { ...options, fetch })(audio))) as AnalysisRequestError;
  expect(error).toBeInstanceOf(AnalysisRequestError);
  expect(error.status).toBeUndefined();
  expect(error.cause).toBe(cause);
});

test("a body that is not JSON is an AnalysisRequestError with the parse error as cause", async () => {
  const { fetch } = stub(() => new Response("<html>", { status: 200 }));
  const error = (await failure(httpAnalyzer("onsets", { ...options, fetch })(audio))) as AnalysisRequestError;
  expect(error).toBeInstanceOf(AnalysisRequestError);
  expect(error.status).toBe(200);
  expect(error.cause).toBeInstanceOf(SyntaxError);
});

test.each([
  ["a wrong version", envelope({ times: [] }, { version: 2 })],
  ["a missing version", { kind: "onsets", result: { times: [] } }],
  ["a wrong kind", envelope({ times: [] }, { kind: "beats" })],
  ["a missing result", { version: 1, kind: "onsets" }],
  ["a non-object body", [1, 2]],
])("%s is an AnalysisRequestError", async (_name, body) => {
  const { fetch } = stub(() => json(body));
  const error = await failure(httpAnalyzer("onsets", { ...options, fetch })(audio));
  expect(error).toBeInstanceOf(AnalysisRequestError);
});

test("a result outside the audio fails the gate with AnalysisResultError", async () => {
  const { fetch } = stub(() => json(envelope({ times: [2.5] })));
  const error = await failure(httpAnalyzer("onsets", { ...options, fetch })(audio));
  expect(error).toBeInstanceOf(AnalysisResultError);
  expect((error as AnalysisResultError).field).toBe("times[0]");
});

test("abort surfaces as the platform AbortError and passes the signal to fetch", async () => {
  const controller = new AbortController();
  const { fetch, calls } = stub(
    () => new Promise<Response>((_resolve, reject) => controller.signal.addEventListener("abort", () => reject(controller.signal.reason))),
  );
  const pending = httpAnalyzer("onsets", { ...options, fetch })(audio, { signal: controller.signal });
  controller.abort();
  const error = await failure(pending);
  expect(calls[0]!.init.signal).toBe(controller.signal);
  expect(error).not.toBeInstanceOf(AnalysisRequestError);
  expect((error as DOMException).name).toBe("AbortError");
});

test("an already aborted signal rejects with its reason", async () => {
  const { fetch } = stub(() => json(envelope({ times: [] })));
  const controller = new AbortController();
  controller.abort();
  const error = await failure(httpAnalyzer("onsets", { ...options, fetch })(audio, { signal: controller.signal }));
  expect((error as DOMException).name).toBe("AbortError");
});

test("staticAnalyzer returns its result through the gate", async () => {
  expect(await staticAnalyzer("onsets", { times: [1, 0.5, 1] })(audio)).toEqual({ times: [0.5, 1] });
  expect(await staticAnalyzer("beats", { beats: [0, 1], bpm: 90 })(audio)).toEqual({ beats: [0, 1], bpm: 90 });
});

test("staticAnalyzer rejects a result that does not fit the audio at call time", async () => {
  const analyze = staticAnalyzer("onsets", { times: [5] });
  const error = await failure(analyze(audio));
  expect(error).toBeInstanceOf(AnalysisResultError);
});

test("staticAnalyzer honours an aborted signal", async () => {
  const controller = new AbortController();
  controller.abort();
  const error = await failure(staticAnalyzer("onsets", { times: [] })(audio, { signal: controller.signal }));
  expect((error as DOMException).name).toBe("AbortError");
});
