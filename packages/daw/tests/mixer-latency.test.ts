import { describe, expect, it } from "vitest";
import { solveLatency, type LatencyEdge } from "../src/mixer-latency";

const solve = (own: Record<string, number>, edges: LatencyEdge[]) => solveLatency({ own: new Map(Object.entries(own)), edges });
const out = (from: string): LatencyEdge => ({ id: `${from}>`, from, to: null });
const to = (from: string, bus: string, kind = ""): LatencyEdge => ({ id: `${from}>${kind}${bus}`, from, to: bus });

describe("solveLatency", () => {
  it("adds nothing when no track is latent", () => {
    const { delays, total } = solve({ a: 0, b: 0, bus: 0 }, [out("a"), to("b", "bus"), out("bus")]);
    expect([...delays.values()]).toEqual([0, 0, 0]);
    expect(total).toBe(0);
  });

  it("delays the other track's output when one of two is latent", () => {
    const { delays, total } = solve({ a: 256, b: 0 }, [out("a"), out("b")]);
    expect(delays.get("a>")).toBe(0);
    expect(delays.get("b>")).toBe(256);
    expect(total).toBe(256);
  });

  it("aligns direct tracks beside a latent bus", () => {
    const { delays, total } = solve({ a: 0, b: 0, bus: 300 }, [to("a", "bus"), out("bus"), out("b")]);
    expect(delays.get("a>bus")).toBe(0);
    expect(delays.get("bus>")).toBe(0);
    expect(delays.get("b>")).toBe(300);
    expect(total).toBe(300);
  });

  it("aligns a send into a latent bus with the direct track", () => {
    // `a` feeds the master directly and also sends into a bus that is 200 late; the bus outputs to the master.
    const { delays, total } = solve({ a: 0, bus: 200 }, [out("a"), to("a", "bus", "send:"), out("bus")]);
    expect(delays.get("a>send:bus")).toBe(0);
    expect(delays.get("a>")).toBe(200);
    expect(delays.get("bus>")).toBe(0);
    expect(total).toBe(200);
  });

  it("carries latency along a chain of buses", () => {
    const { delays, total } = solve({ track: 100, bus1: 50, bus2: 25, other: 0 }, [
      to("track", "bus1"),
      to("bus1", "bus2"),
      out("bus2"),
      out("other"),
    ]);
    expect(delays.get("track>bus1")).toBe(0);
    expect(delays.get("bus1>bus2")).toBe(0);
    expect(delays.get("bus2>")).toBe(0);
    expect(delays.get("other>")).toBe(175);
    expect(total).toBe(175);
  });

  it("delays the faster inputs of one bus to the slowest", () => {
    const { delays, total } = solve({ a: 100, b: 40, c: 0, bus: 10 }, [to("a", "bus"), to("b", "bus"), to("c", "bus"), out("bus")]);
    expect(delays.get("a>bus")).toBe(0);
    expect(delays.get("b>bus")).toBe(60);
    expect(delays.get("c>bus")).toBe(100);
    expect(total).toBe(110);
  });

  it("treats a node with no incoming edge as arriving at 0 and an unlisted node as 0 latency", () => {
    const { delays, total } = solve({ a: 5 }, [out("a"), out("ghost")]);
    expect(delays.get("a>")).toBe(0);
    expect(delays.get("ghost>")).toBe(5);
    expect(total).toBe(5);
  });

  it("has no total without edges", () => {
    expect(solve({}, []).total).toBe(0);
  });
});

describe("solveLatency with keys", () => {
  const key = (from: string, node: string, offset = 0) => ({ id: `${from}~${node}`, from, to: node, offset });
  const solveKeyed = (own: Record<string, number>, edges: LatencyEdge[], keys: ReturnType<typeof key>[]) =>
    solveLatency({ own: new Map(Object.entries(own)), edges, keys });

  it("changes nothing when the keys line up already", () => {
    const { delays, leads, total } = solveKeyed({ kick: 0, pad: 0 }, [out("kick"), out("pad")], [key("kick", "pad")]);
    expect(delays.get("kick~pad")).toBe(0);
    expect(leads.size).toBe(0);
    expect(total).toBe(0);
  });

  it("delays a key that comes from a faster source than the audio it steers", () => {
    // the pad's audio has met 300 samples (an insert before the ducker) when the key would arrive
    const { delays, leads, total } = solveKeyed({ kick: 0, pad: 300 }, [out("kick"), out("pad")], [key("kick", "pad", 300)]);
    expect(delays.get("kick~pad")).toBe(300);
    expect(leads.size).toBe(0);
    expect(delays.get("kick>")).toBe(300);
    expect(total).toBe(300);
  });

  it("holds the audio back ahead of its inserts when the key would arrive late, so the key is never late", () => {
    // the kick reports 256 samples; the pad has none: its audio waits 256 before the ducker, the key is not delayed
    const { delays, leads, total } = solveKeyed({ kick: 256, pad: 0 }, [out("kick"), out("pad")], [key("kick", "pad")]);
    expect(leads.get("pad")).toBe(256);
    expect(delays.get("kick~pad")).toBe(0);
    // both reach the master together: the lead already delayed the pad
    expect(delays.get("pad>")).toBe(0);
    expect(delays.get("kick>")).toBe(0);
    expect(total).toBe(256);
  });

  it("counts what the audio has already met when it asks for a lead", () => {
    const { delays, leads } = solveKeyed({ kick: 256, pad: 100 }, [out("kick"), out("pad")], [key("kick", "pad", 100)]);
    expect(leads.get("pad")).toBe(156);
    expect(delays.get("kick~pad")).toBe(0);
  });

  it("follows a key through a latent bus and into the master's total", () => {
    // kick -> bus (50 late) and the pad is keyed by the bus
    const { delays, leads, total } = solveKeyed({ kick: 100, bus: 50, pad: 0 }, [to("kick", "bus"), out("bus"), out("pad")], [key("bus", "pad")]);
    expect(leads.get("pad")).toBe(150);
    expect(delays.get("bus~pad")).toBe(0);
    expect(total).toBe(150);
  });

  it("stops on a loop that got here instead of recursing for ever (loops are refused where they are written)", () => {
    expect(() => solveKeyed({ a: 10, b: 10 }, [to("a", "b"), to("b", "a")], [key("a", "b")])).not.toThrow();
  });
});
