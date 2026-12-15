import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createShell, type CalibrationResult, type DrumNote, type HighwayNote, type Layout, type Shell, type Theme } from "../src/shell";

let host: HTMLElement;
let shell: Shell;
beforeEach(() => {
  localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  shell = createShell(host);
});
afterEach(() => {
  shell.destroy();
  host.remove();
});

const buttons = () => [...host.querySelectorAll<HTMLButtonElement>(".rg-card .btns button")].map((b) => b.textContent!.trim());
const click = (label: string) => {
  const b = [...host.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent!.trim() === label);
  if (!b) throw new Error(`no button "${label}" (have: ${buttons().join(", ")})`);
  b.click();
};
/** the calibration card with eight taps in, the result handed over by the engine */
function resultCard(r: CalibrationResult) {
  click("Calibrate latency");
  click("Start calibration");
  for (let i = 0; i < 8; i++) shell.calibrationTap(i, 30);
  shell.calibrationResult(r);
}

describe("calibration card", () => {
  const events: { name: string; payload: unknown }[] = [];
  beforeEach(() => {
    events.length = 0;
    for (const name of ["calibrate:apply", "calibrate:retry", "calibrate:start"] as const)
      shell.on(name, (payload) => events.push({ name, payload }));
  });

  test("a stable result offers Apply and Retry; Apply emits the result without a forced flag", () => {
    resultCard({ medianMs: 30, spreadMs: 1, stable: true, reason: "steady" });
    expect(buttons()).toEqual(["Apply", "Retry"]);
    expect(host.querySelector(".warn")).toBeNull();
    click("Apply");
    expect(events.at(-1)).toEqual({ name: "calibrate:apply", payload: { medianMs: 30, spreadMs: 1, stable: true, reason: "steady" } });
  });

  test("an unstable result shows the reason, offers no Apply, and applies only through Apply anyway", () => {
    resultCard({ medianMs: 31.5, spreadMs: 38.3, stable: false, reason: "stepped 120.4 ms, 0.2 s ago" });
    expect(host.querySelector(".warn")!.textContent).toContain("stepped 120.4 ms, 0.2 s ago");
    expect(host.querySelector(".status")!.textContent).toContain("Unstable");
    expect(buttons()).toEqual(["Retry", "Apply anyway"]);
    expect(events.filter((e) => e.name === "calibrate:apply")).toEqual([]); // nothing was applied silently
    click("Apply anyway");
    const apply = events.filter((e) => e.name === "calibrate:apply");
    expect(apply).toHaveLength(1);
    expect(apply[0]!.payload).toMatchObject({ medianMs: 31.5, stable: false, forced: true });
    expect(host.querySelector(".applied")!.textContent).toContain("unstable");
  });

  test("Retry on an unstable result starts a new run and clears the warning", () => {
    resultCard({ medianMs: 31.5, spreadMs: 38.3, stable: false, reason: "slewing 3.9 ms per second" });
    click("Retry");
    expect(events.at(-1)!.name).toBe("calibrate:retry");
    expect(host.querySelector(".warn")).toBeNull();
    expect(buttons()).toEqual(["Cancel"]);
  });
});

describe("both layouts, both themes", () => {
  const drum: DrumNote[] = [
    { id: "d1", time: 10, type: "centre" },
    { id: "d2", time: 10.5, type: "rim", big: true },
  ];
  const highway: HighwayNote[] = [
    { id: "h1", time: 10, lane: 0 },
    { id: "h2", time: 11, lane: 4, duration: 1 },
  ];
  for (const layout of ["drum", "highway"] as Layout[]) {
    for (const theme of ["night", "paper"] as Theme[]) {
      test(`${layout} / ${theme}: the layout and theme apply, and a note is on its strike target at its own time`, () => {
        shell.setChart(drum, "drum");
        shell.setChart(highway, "highway");
        shell.setLayout(layout);
        shell.setTheme(theme);
        expect(shell.getState()).toMatchObject({ layout, theme });
        expect(host.dataset.theme ?? host.getAttribute("data-theme")).toBe(theme);
        for (const n of layout === "drum" ? drum : highway) {
          shell.draw(n.time);
          const p = shell.debugNoteScreenPos(n.id, n.time)!;
          expect(p.layout).toBe(layout);
          expect(p.errPx).toBeLessThan(1e-6);
          shell.draw(n.time - 1);
          expect(shell.debugNoteScreenPos(n.id, n.time - 1)!.errPx).toBeGreaterThan(50);
        }
      });
    }
  }
});
