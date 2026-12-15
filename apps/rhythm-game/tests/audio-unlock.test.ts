import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { createGameEngine } from "../src/engine/engine";

// Chromium keeps a new AudioContext suspended until a real user gesture. The vitest config does not pass the autoplay
// flag, so this sees that for real (trusted input from Playwright). A page that has had one gesture lets later contexts
// start running, so this file holds the one test that can start from a locked page.

let engine: ReturnType<typeof createGameEngine> | null = null;
afterEach(() => {
  engine?.dispose();
  engine = null;
});

test("a click on the bare page (not on Start) resumes the audio; with no gesture it stays locked", async () => {
  engine = createGameEngine();
  expect(engine.ctx.state).toBe("suspended");
  await new Promise((r) => setTimeout(r, 150));
  expect(engine.ctx.state).toBe("suspended");
  await userEvent.click(document.body);
  await vi.waitFor(() => expect(engine!.ctx.state).toBe("running"), { timeout: 3000 });
});
