import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, test } from "vitest";
import { WebSocket } from "ws";
import { PageBridge, createMcpServer } from "../src/index";
import { audioBlockedResult, connectMcpBridge, paramTools, type McpBridgeSocket, type McpTool } from "../src/page";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const notStatus = (name: string) => name !== "audiorective_status";
const until = async (check: () => boolean) => {
  for (let i = 0; i < 300 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(check()).toBe(true);
};

/** Plain functions, no DAW: the kind of tool list a synth app writes by hand. */
function synthTools(state: { cutoff: number }): McpTool[] {
  return [
    {
      name: "get_cutoff",
      description: "Read the filter cutoff in Hz.",
      inputSchema: { type: "object", properties: {} },
      call: async () => ({ content: String(state.cutoff) }),
    },
    {
      name: "set_cutoff",
      description: "Set the filter cutoff in Hz (20 to 20000).",
      inputSchema: { type: "object", properties: { hz: { type: "number", minimum: 20, maximum: 20000 } }, required: ["hz"] },
      call: async (args) => {
        const hz = (args as { hz?: unknown }).hz;
        if (typeof hz !== "number" || hz < 20 || hz > 20000) return { content: "hz must be a number from 20 to 20000.", isError: true };
        state.cutoff = hz;
        return { content: `cutoff ${hz}`, data: { hz } };
      },
    },
    {
      name: "explode",
      description: "Always throws.",
      inputSchema: { type: "object" },
      call: async () => {
        throw new Error("tool exploded");
      },
    },
  ];
}

describe("connectMcpBridge through the relay", () => {
  /** A `ws` socket that sends the Origin a browser page on the dev server would send. */
  class DevPage extends WebSocket {
    constructor(url: string, protocols?: string[]) {
      super(url, protocols, { origin: "http://localhost:5173" });
    }
  }

  async function serve(
    tools: readonly McpTool[],
    bridgeOptions: { token?: string; onReplaced?: () => void } = {},
    serverOptions: { token?: string } = {},
  ) {
    const bridge = await PageBridge.listen({ port: 0, timeoutMs: 1000, waitMs: 2000, ...serverOptions });
    cleanups.push(() => bridge.close());
    const server = createMcpServer(bridge);
    const client = new Client({ name: "test", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    cleanups.push(() => client.close());
    const statuses: boolean[] = [];
    const page = connectMcpBridge(tools, `ws://127.0.0.1:${bridge.port}`, {
      WebSocket: DevPage as unknown as new (url: string, protocols?: string[]) => McpBridgeSocket,
      reconnectMs: 20,
      onStatus: (connected) => statuses.push(connected),
      ...bridgeOptions,
    });
    cleanups.push(() => page.close());
    return { bridge, client, page, statuses };
  }

  test("an SDK client lists and calls a tool list of plain functions, with no DAW anywhere", async () => {
    const state = { cutoff: 800 };
    const { client } = await serve(synthTools(state));
    const listed = (await client.listTools()).tools;
    expect(listed.map((tool) => tool.name).filter(notStatus)).toEqual(["get_cutoff", "set_cutoff", "explode"]);
    expect(listed[2].inputSchema).toMatchObject({ properties: { hz: { maximum: 20000 } } });
    expect(await client.callTool({ name: "get_cutoff", arguments: {} })).toMatchObject({ content: [{ type: "text", text: "800" }], isError: false });
    expect(await client.callTool({ name: "set_cutoff", arguments: { hz: 2400 } })).toMatchObject({ content: [{ text: "cutoff 2400" }] });
    expect(state.cutoff).toBe(2400);
    expect(await client.callTool({ name: "set_cutoff", arguments: { hz: 99999 } })).toMatchObject({ isError: true });
    expect(state.cutoff).toBe(2400);
  });

  test("paramTools alongside an own tool: an SDK client describes, sets, is refused with the range, and acts", async () => {
    let cutoff = 1200;
    const params = {
      cutoff: {
        label: "Cutoff",
        min: 20,
        max: 20000,
        get value() {
          return cutoff;
        },
        set value(next: number) {
          cutoff = next;
        },
      },
    };
    const changes: unknown[] = [];
    const own: McpTool = { name: "ping", description: "Pong.", inputSchema: { type: "object" }, call: async () => ({ content: "pong" }) };
    const { client } = await serve([
      ...paramTools(params, {
        onChange: (tool, list) => changes.push([tool, list]),
        actions: { darker: { description: "Lower the cutoff.", update: (c) => ({ cutoff: c.cutoff / 2 }) } },
      }),
      own,
    ]);
    expect((await client.listTools()).tools.map((tool) => tool.name).filter(notStatus)).toEqual(["describe_params", "set_params", "darker", "ping"]);
    const described = await client.callTool({ name: "describe_params", arguments: {} });
    expect(JSON.parse((described.content as { text: string }[])[0].text)).toEqual({
      params: [{ name: "cutoff", label: "Cutoff", value: 1200, min: 20, max: 20000 }],
    });
    expect(await client.callTool({ name: "set_params", arguments: { values: { cutoff: 50000 } } })).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining("cutoff: 50000 is outside 20 to 20000 (inclusive); nothing is clamped.") }],
    });
    expect(cutoff).toBe(1200);
    expect(await client.callTool({ name: "set_params", arguments: { values: { cutoff: 800 } } })).toMatchObject({ isError: false });
    await client.callTool({ name: "darker", arguments: {} });
    expect(cutoff).toBe(400);
    expect(await client.callTool({ name: "ping", arguments: {} })).toMatchObject({ content: [{ text: "pong" }] });
    expect(changes).toEqual([
      ["set_params", [{ name: "cutoff", before: 1200, after: 800 }]],
      ["darker", [{ name: "cutoff", before: 800, after: 400 }]],
    ]);
  });

  test("a tool that throws and a tool that does not exist come back as errors the agent can read", async () => {
    const { client } = await serve(synthTools({ cutoff: 1 }));
    await client.listTools();
    expect(await client.callTool({ name: "explode", arguments: {} })).toMatchObject({ isError: true, content: [{ text: "tool exploded" }] });
    expect(await client.callTool({ name: "nope", arguments: {} })).toMatchObject({
      isError: true,
      content: [{ text: 'No tool named "nope". This page serves: get_cutoff, set_cutoff, explode.' }],
    });
  });

  test("the pairing token travels as a subprotocol: the right one connects, a wrong one is refused", async () => {
    const token = "abcdefghijklmnopqrstuvwxyz012345";
    const { client, statuses } = await serve(synthTools({ cutoff: 5 }), { token }, { token });
    expect((await client.listTools()).tools.filter((tool) => notStatus(tool.name))).toHaveLength(3);
    expect(statuses[0]).toBe(true);

    const refused = await serve(synthTools({ cutoff: 5 }), { token: "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz" }, { token });
    await until(() => refused.statuses.length >= 2);
    expect(refused.statuses.every((connected) => connected === false)).toBe(true);
    expect(refused.bridge.connected).toBe(false);
  });

  test("a newer page replaces the older one, which stays closed until connect() is called", async () => {
    const replaced: number[] = [];
    const { bridge, client, page } = await serve(synthTools({ cutoff: 1 }), { onReplaced: () => replaced.push(1) });
    await client.listTools();
    const second = connectMcpBridge(synthTools({ cutoff: 2 }), `ws://127.0.0.1:${bridge.port}`, {
      WebSocket: DevPage as unknown as new (url: string, protocols?: string[]) => McpBridgeSocket,
      reconnectMs: 20,
    });
    cleanups.push(() => second.close());
    await until(() => replaced.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(replaced).toHaveLength(1);
    expect(await client.callTool({ name: "get_cutoff", arguments: {} })).toMatchObject({ content: [{ text: "2" }] });
    page.connect();
    let text = "";
    for (let i = 0; i < 100 && text !== "1"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      text = ((await client.callTool({ name: "get_cutoff", arguments: {} })).content as { text: string }[])[0].text;
    }
    expect(text).toBe("1");
  });
});

describe("connectMcpBridge socket behaviour", () => {
  class FakeSocket implements McpBridgeSocket {
    static instances: FakeSocket[] = [];
    static protocols: (string[] | undefined)[] = [];
    onopen: McpBridgeSocket["onopen"] = null;
    onmessage: McpBridgeSocket["onmessage"] = null;
    onclose: McpBridgeSocket["onclose"] = null;
    onerror: McpBridgeSocket["onerror"] = null;
    sent: any[] = [];
    status: any[] = [];
    closed = false;
    constructor(
      readonly url: string,
      protocols?: string[],
    ) {
      FakeSocket.instances.push(this);
      FakeSocket.protocols.push(protocols);
    }
    send(data: string) {
      const frame = JSON.parse(data);
      // Status frames are the bridge's own and are tested below; the older assertions count only the answers.
      (frame.type === "status" ? this.status : this.sent).push(frame);
    }
    close() {
      this.closed = true;
    }
  }
  const reset = () => {
    FakeSocket.instances = [];
    FakeSocket.protocols = [];
  };
  const tools: McpTool[] = [
    { name: "ping", description: "Ping", inputSchema: { type: "object" }, call: async (args) => ({ content: `pong ${JSON.stringify(args)}` }) },
  ];

  test("answers list and call frames, reports unknown tools and reconnects with backoff", async () => {
    reset();
    const states: boolean[] = [];
    const bridge = connectMcpBridge(tools, "ws://test", {
      WebSocket: FakeSocket,
      reconnectMs: 10,
      maxReconnectMs: 20,
      onStatus: (c) => states.push(c),
    });
    cleanups.push(() => bridge.close());
    const first = FakeSocket.instances[0];
    first.onopen?.({});
    first.onmessage?.({ data: JSON.stringify({ id: 1, method: "list" }) });
    await until(() => first.sent.length === 1);
    expect(first.sent[0].result.map((tool: McpTool) => tool.name)).toEqual(["ping"]);
    expect(first.sent[0].result[0].call).toBeUndefined();
    first.onmessage?.({ data: JSON.stringify({ id: 2, method: "call", name: "ping", args: { a: 1 } }) });
    first.onmessage?.({ data: JSON.stringify({ id: 3, method: "call", name: "nope" }) });
    first.onmessage?.({ data: JSON.stringify({ id: 4, method: "wat" }) });
    first.onmessage?.({ data: "not json" });
    await until(() => [2, 3, 4].every((id) => first.sent.some((frame) => frame.id === id)));
    expect(first.sent.find((frame) => frame.id === 2).result.content).toBe('pong {"a":1}');
    expect(first.sent.find((frame) => frame.id === 3).error).toContain("nope");
    expect(first.sent.find((frame) => frame.id === 4).error).toContain("wat");
    first.onclose?.({});
    await until(() => FakeSocket.instances.length === 2);
    FakeSocket.instances[1].onopen?.({});
    expect(states).toEqual([true, false, true]);
    bridge.close();
    FakeSocket.instances[1].onclose?.({});
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(FakeSocket.instances).toHaveLength(2);
  });

  test("does not reconnect after the server replaced this page, until connect() is called", async () => {
    reset();
    const replaced: unknown[] = [];
    const bridge = connectMcpBridge(tools, "ws://test", { WebSocket: FakeSocket, reconnectMs: 10, onReplaced: () => replaced.push(1) });
    cleanups.push(() => bridge.close());
    FakeSocket.instances[0].onopen?.({});
    FakeSocket.instances[0].onclose?.({ code: 4000, reason: "replaced by another page" });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(FakeSocket.instances).toHaveLength(1);
    expect(replaced).toHaveLength(1);
    bridge.connect();
    expect(FakeSocket.instances).toHaveLength(2);
    FakeSocket.instances[1].onclose?.({ code: 1006 });
    await until(() => FakeSocket.instances.length === 3);
  });

  test("a throwing WebSocket constructor is retried and reported", async () => {
    let attempts = 0;
    class Throwing {
      constructor() {
        attempts++;
        throw new SyntaxError("bad url");
      }
    }
    const states: boolean[] = [];
    const bridge = connectMcpBridge(tools, "nope", {
      WebSocket: Throwing as unknown as new (url: string) => McpBridgeSocket,
      reconnectMs: 10,
      maxReconnectMs: 20,
      onStatus: (c) => states.push(c),
    });
    cleanups.push(() => bridge.close());
    await until(() => attempts >= 3);
    expect(states.length).toBeGreaterThanOrEqual(1);
    expect(states.every((c) => c === false)).toBe(true);
  });

  test("offers the token as subprotocols, and none without one", () => {
    reset();
    const token = "abcdefghijklmnopqrstuvwxyz012345";
    const withToken = connectMcpBridge([], "ws://x", { WebSocket: FakeSocket, token });
    const without = connectMcpBridge([], "ws://x", { WebSocket: FakeSocket });
    cleanups.push(
      () => withToken.close(),
      () => without.close(),
    );
    expect(FakeSocket.protocols[0]).toEqual(["audiorective.v1", `audiorective.token.${token}`]);
    expect(FakeSocket.protocols[1]).toBeUndefined();
    expect(() => connectMcpBridge([], "ws://x", { WebSocket: FakeSocket, token: "short" })).toThrow(/token must be at least 22/);
  });

  test("a call for a tool the app does not serve answers with a sentence that lists what is served", async () => {
    reset();
    const bridge = connectMcpBridge(tools, "ws://x", { WebSocket: FakeSocket });
    cleanups.push(() => bridge.close());
    FakeSocket.instances[0].onmessage?.({ data: JSON.stringify({ id: 1, method: "call", name: "apply_edits", args: {} }) });
    await until(() => FakeSocket.instances[0].sent.length === 1);
    expect(FakeSocket.instances[0].sent[0]).toEqual({ id: 1, error: 'No tool named "apply_edits". This page serves: ping.' });
  });
});

describe("page status", () => {
  const ORIGIN = "http://localhost:5173";
  const fakeCtx = (state: string) => {
    const listeners = new Set<() => void>();
    return {
      state,
      addEventListener: (_: "statechange", fn: () => void) => void listeners.add(fn),
      removeEventListener: (_: "statechange", fn: () => void) => void listeners.delete(fn),
      set(next: string) {
        this.state = next;
        for (const fn of listeners) fn();
      },
      listeners,
    };
  };
  class OriginSocket extends WebSocket {
    constructor(url: string, protocols?: string[]) {
      super(url, protocols, { origin: ORIGIN });
    }
  }
  async function setup() {
    const bridge = await PageBridge.listen({ port: 0, timeoutMs: 1000, waitMs: 200 });
    cleanups.push(() => bridge.close());
    const server = createMcpServer(bridge);
    const client = new Client({ name: "test", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    cleanups.push(() => client.close());
    return { bridge, client };
  }
  const text = (result: unknown) => (result as { content: { text: string }[] }).content[0]!.text;
  const data = (result: unknown) => (result as { structuredContent: any }).structuredContent;

  test("reports URL, title and audio state, and keeps the state current", async () => {
    const { bridge, client } = await setup();
    const ctx = fakeCtx("suspended");
    const page = connectMcpBridge(synthTools({ cutoff: 1 }), `ws://127.0.0.1:${bridge.port}`, {
      WebSocket: OriginSocket as never,
      audio: ctx,
      info: () => ({ url: "http://localhost:5173/a", title: "Booth A" }),
    });
    cleanups.push(() => page.close());
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names[0]).toBe("audiorective_status");
    expect(names).toContain("get_cutoff");
    const first = await client.callTool({ name: "audiorective_status", arguments: {} });
    expect(data(first).current.page).toMatchObject({ url: "http://localhost:5173/a", title: "Booth A" });
    expect(data(first).current.audio).toBe("suspended");
    expect(text(first)).toContain("silent until the person clicks");
    ctx.set("running");
    await until(() => bridge.connected);
    const second = await client.callTool({ name: "audiorective_status", arguments: {} });
    expect(data(second).current.audio).toBe("running");
    expect(data(second).changedSinceLastCheck).toBe(false);
  });

  test("the agent sees that a second page replaced the first", async () => {
    const { bridge, client } = await setup();
    const url = `ws://127.0.0.1:${bridge.port}`;
    const one = connectMcpBridge([], url, {
      WebSocket: OriginSocket as never,
      audio: fakeCtx("running"),
      info: () => ({ url: "http://localhost:5173/old", title: "Old" }),
    });
    cleanups.push(() => one.close());
    await until(() => bridge.connected);
    const before = await client.callTool({ name: "audiorective_status", arguments: {} });
    expect(data(before).current.page.url).toContain("/old");
    const idOne = data(before).current.page.id;
    const two = connectMcpBridge([], url, {
      WebSocket: OriginSocket as never,
      audio: fakeCtx("suspended"),
      info: () => ({ url: "http://localhost:5173/new", title: "New" }),
    });
    cleanups.push(() => two.close());
    await until(() => bridge.connected);
    await new Promise((r) => setTimeout(r, 100));
    const after = await client.callTool({ name: "audiorective_status", arguments: {} });
    expect(data(after).current.page.url).toContain("/new");
    expect(data(after).current.page.id).not.toBe(idOne);
    expect(data(after).changedSinceLastCheck).toBe(true);
    expect(data(after).previous).toMatchObject({ endedBy: "replaced", page: { id: idOne } });
    expect(text(after)).toContain("The page changed since you last checked");
  });

  test("an older page that reports nothing is still served and says so", async () => {
    const { bridge, client } = await setup();
    const socket = new WebSocket(`ws://127.0.0.1:${bridge.port}`, ["audiorective.v1"], { origin: ORIGIN });
    cleanups.push(() => socket.close());
    socket.on("message", (d) => {
      const f = JSON.parse(String(d));
      socket.send(JSON.stringify(f.method === "list" ? { id: f.id, result: [] } : { id: f.id, error: "Unknown method" }));
    });
    await new Promise((r) => socket.once("open", r));
    await until(() => bridge.connected);
    const result = await client.callTool({ name: "audiorective_status", arguments: {} });
    expect(data(result).current.reported).toBe(false);
    expect(text(result)).toContain("older page");
  });

  test("status works without a page and the tool list stays empty", async () => {
    const { client } = await setup();
    expect((await client.listTools()).tools).toEqual([]);
    const result = await client.callTool({ name: "audiorective_status", arguments: {} });
    expect(data(result).connected).toBe(false);
    expect(text(result)).toContain("No audiorective page is connected");
  });

  test("audioBlockedResult: null when running, a standard error when suspended, null after a successful resume", async () => {
    expect(await audioBlockedResult(fakeCtx("running"))).toBeNull();
    expect(await audioBlockedResult(undefined)).toBeNull();
    const stuck = await audioBlockedResult(fakeCtx("suspended"), { waitMs: 5 });
    expect(stuck).toMatchObject({ isError: true, data: { audio: "suspended" } });
    expect(stuck?.content).toContain("Ask the person to click");
    const resumable = { state: "suspended", resume: async () => void (resumable.state = "running") };
    expect(await audioBlockedResult(resumable, { waitMs: 5 })).toBeNull();
  });

  test("closing the bridge stops listening to the context", async () => {
    const { bridge } = await setup();
    const ctx = fakeCtx("running");
    const page = connectMcpBridge([], `ws://127.0.0.1:${bridge.port}`, { WebSocket: OriginSocket as never, audio: ctx });
    // The server counts the page as connected before the page's own `onopen` has run, which is where it starts listening.
    await until(() => ctx.listeners.size === 1);
    page.close();
    expect(ctx.listeners.size).toBe(0);
  });
});
