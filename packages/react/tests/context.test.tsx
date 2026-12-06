/* eslint-disable @typescript-eslint/no-explicit-any */
import { vi } from "vitest";

// Mock AudioContext before any imports that construct engines
class MockGainNode {
  gain = { value: 0 };
  connect() {}
  disconnect() {}
}

class MockAudioContext extends EventTarget {
  state = "suspended" as AudioContextState;
  onstatechange: ((this: BaseAudioContext, ev: Event) => any) | null = null;

  async resume() {
    this.state = "running";
    this.emitStateChange();
  }
  async suspend() {
    this.state = "suspended";
    this.emitStateChange();
  }
  async close() {
    this.state = "closed" as AudioContextState;
    this.emitStateChange();
  }
  private emitStateChange() {
    const ev = new Event("statechange");
    this.onstatechange?.call(this as any, ev);
    this.dispatchEvent(ev);
  }
  createGain() {
    return new MockGainNode();
  }
  createConstantSource() {
    return { offset: { value: 0 }, connect() {}, start() {}, disconnect() {} };
  }
  get destination() {
    return {};
  }
  get currentTime() {
    return 0;
  }
}

vi.stubGlobal("AudioContext", MockAudioContext);
vi.stubGlobal("GainNode", MockGainNode);
vi.stubGlobal("AudioParam", class {});

import { describe, test, expect, afterEach } from "vitest";
import { render, screen, act, cleanup } from "@testing-library/react";
import { fireEvent } from "@testing-library/react";
import { createEngine, AudioProcessor, type Param } from "@audiorective/core";
import { createEngineContext } from "../src/context";
import React from "react";

afterEach(() => {
  cleanup();
});

class DummyProcessor extends AudioProcessor<{ vol: Param<number> }> {
  constructor(ctx: AudioContext) {
    super(ctx, (b) => ({
      params: { vol: b.param({ default: 0.5 }) },
    }));
  }
  get output(): AudioNode | undefined {
    return undefined;
  }
}

// Chromium (autoplay flag) starts a context running; these tests need one that waits for a gesture.
async function makeEngine() {
  const context = new AudioContext();
  await context.suspend();
  return createEngine(
    (ctx) => {
      const processor = new DummyProcessor(ctx);
      return { processor };
    },
    { context },
  );
}

describe("createEngineContext", () => {
  describe("EngineProvider", () => {
    test("always renders children regardless of engine state", async () => {
      const engine = await makeEngine();
      const { EngineProvider } = createEngineContext(engine);

      render(
        <EngineProvider>
          <div data-testid="child">hello</div>
        </EngineProvider>,
      );

      expect(screen.getByTestId("child")).toBeTruthy();
      expect(engine.core.state.value).toBe("suspended");
      engine.core.dispose();
    });

    test("useEngine() returns typed engine", async () => {
      const engine = await makeEngine();
      const { EngineProvider, useEngine } = createEngineContext(engine);

      function Inner() {
        const e = useEngine();
        return <div data-testid="processor">{e.processor.params.vol.value}</div>;
      }

      render(
        <EngineProvider>
          <Inner />
        </EngineProvider>,
      );

      expect(screen.getByTestId("processor").textContent).toBe("0.5");
      engine.core.dispose();
    });
  });

  describe("useEngine", () => {
    test("throws outside provider", async () => {
      const engine = await makeEngine();
      const { useEngine } = createEngineContext(engine);

      function Bad() {
        useEngine();
        return null;
      }

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      expect(() => render(<Bad />)).toThrow("useEngine must be used within an EngineProvider");
      consoleSpy.mockRestore();
      engine.core.dispose();
    });
  });

  describe("autoStart", () => {
    test("calls engine.resume() on first gesture", async () => {
      const engine = await makeEngine();
      const startSpy = vi.spyOn(engine.core, "resume");
      const { EngineProvider } = createEngineContext(engine);

      render(
        <EngineProvider>
          <div data-testid="child">hello</div>
        </EngineProvider>,
      );

      await act(async () => {
        fireEvent.click(document);
      });

      expect(startSpy).toHaveBeenCalled();
      engine.core.dispose();
    });

    test("removes listeners after first gesture", async () => {
      const engine = await makeEngine();
      const startSpy = vi.spyOn(engine.core, "resume");
      const { EngineProvider } = createEngineContext(engine);

      render(
        <EngineProvider>
          <div>hello</div>
        </EngineProvider>,
      );

      await act(async () => {
        fireEvent.click(document);
      });

      startSpy.mockClear();
      await act(async () => {
        fireEvent.click(document);
      });

      expect(startSpy).not.toHaveBeenCalled();
      engine.core.dispose();
    });

    test("autoStart={false} disables gesture listener", async () => {
      const engine = await makeEngine();
      const startSpy = vi.spyOn(engine.core, "resume");
      const { EngineProvider } = createEngineContext(engine);

      render(
        <EngineProvider autoStart={false}>
          <div>hello</div>
        </EngineProvider>,
      );

      await act(async () => {
        fireEvent.click(document);
      });

      expect(startSpy).not.toHaveBeenCalled();
      engine.core.dispose();
    });

    test("re-arms listeners when engine state drops from running", async () => {
      const engine = await makeEngine();
      const { EngineProvider } = createEngineContext(engine);

      render(
        <EngineProvider>
          <div>hello</div>
        </EngineProvider>,
      );

      // First gesture starts the engine
      await act(async () => {
        fireEvent.click(document);
      });
      expect(engine.core.state.value).toBe("running");

      // Simulate mobile background suspend
      await act(async () => {
        await engine.core.context.suspend();
      });
      expect(engine.core.state.value).toBe("suspended");

      // Next gesture should re-start
      await act(async () => {
        fireEvent.click(document);
      });
      expect(engine.core.state.value).toBe("running");

      engine.core.dispose();
    });
  });
});
