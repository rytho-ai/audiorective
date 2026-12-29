import { expect, it } from "vitest";
import { desktopOS } from "../../src/download";

it.each([
  ["Macintosh; Intel Mac OS X 10_15_7", 0, "macos"],
  ["Windows NT 10.0; Win64; x64", 5, "windows"],
  ["X11; Linux x86_64", 0, "linux"],
  ["iPhone; CPU iPhone OS 18_0 like Mac OS X", 5, undefined],
  ["Macintosh; Intel Mac OS X 10_15_7", 1, undefined],
  ["Macintosh; Intel Mac OS X 10_15_7", 5, undefined],
  ["Linux; Android 14; Mobile", 5, undefined],
  ["X11; CrOS x86_64", 0, undefined],
  ["X11; Linux aarch64", 0, undefined],
  ["unknown", 0, undefined],
] as const)("recommends a desktop download for %s (%i touches) only when supported", (ua, touches, expected) => {
  expect(desktopOS(ua, touches)).toBe(expected);
});
