import { expect, it } from "vitest";
import { checkInstaller } from "../src/build/installer";
import beep from "./fixtures/beep";

it("packages only desktop targets on supported systems", () => {
  expect(() => checkInstaller(beep, ["webclap"], "darwin")).toThrow(/desktop format/);
  expect(() => checkInstaller(beep, ["vst3"], "linux")).toThrow(/macOS or Windows/);
  expect(() => checkInstaller(beep, ["clap", "webclap"], "win32")).not.toThrow();
});

it("rejects unsafe installer paths and invalid receipt metadata", () => {
  for (const fields of [{ id: "../beep" }, { version: "latest" }, { name: "../Beep" }, { vendor: 'Bad"Publisher' }, { name: "Beep$0" }]) {
    expect(() => checkInstaller({ ...beep, ...fields }, ["vst3"], "win32")).toThrow(/installer/i);
  }
});
