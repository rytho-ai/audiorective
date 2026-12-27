import { afterEach, expect, it, vi } from "vitest";
import { pictureButton, type Picture } from "../src/picture";

afterEach(() => vi.unstubAllGlobals());

/** A visit to a page: its button, and what the picture was told. */
function visit(): { press: () => void; pressed: () => string | null; told: Picture[] } {
  const told: Picture[] = [];
  let pressed: string | null = null;
  const button = { onclick: null as (() => void) | null, setAttribute: (_: string, v: string) => void (pressed = v) };
  pictureButton(button as unknown as HTMLButtonElement, (p) => told.push(p));
  return { press: () => button.onclick!(), pressed: () => pressed, told };
}

it("starts high, changes only by the button, and remembers the choice", () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
  const first = visit();
  expect([first.told, first.pressed()]).toEqual([["high"], "true"]);
  first.press();
  expect([first.told, first.pressed()]).toEqual([["high", "low"], "false"]);
  const second = visit();
  expect([second.told, second.pressed()]).toEqual([["low"], "false"]);
  second.press();
  expect(visit().told).toEqual(["high"]);
});

it("works for the visit when the browser remembers nothing", () => {
  const refuse = () => {
    throw new Error("no storage");
  };
  vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse });
  const page = visit();
  page.press();
  expect(page.told).toEqual(["high", "low"]);
});
