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
  click("校準延遲");
  click("開始校準");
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

  test("a stable result offers 套用 and 重試; 套用 emits the result without a forced flag", () => {
    resultCard({ medianMs: 30, spreadMs: 1, stable: true, reason: "steady" });
    expect(buttons()).toEqual(["套用", "重試"]);
    expect(host.querySelector(".warn")).toBeNull();
    click("套用");
    expect(events.at(-1)).toEqual({ name: "calibrate:apply", payload: { medianMs: 30, spreadMs: 1, stable: true, reason: "steady" } });
  });

  test("an unstable result shows the reason, offers no 套用, and applies only through 仍要套用", () => {
    resultCard({ medianMs: 31.5, spreadMs: 38.3, stable: false, reason: "stepped 120.4 ms, 0.2 s ago" });
    expect(host.querySelector(".warn")!.textContent).toContain("stepped 120.4 ms, 0.2 s ago");
    expect(host.querySelector(".status")!.textContent).toContain("不穩");
    expect(buttons()).toEqual(["重試", "仍要套用"]);
    expect(events.filter((e) => e.name === "calibrate:apply")).toEqual([]); // nothing was applied silently
    click("仍要套用");
    const apply = events.filter((e) => e.name === "calibrate:apply");
    expect(apply).toHaveLength(1);
    expect(apply[0]!.payload).toMatchObject({ medianMs: 31.5, stable: false, forced: true });
    expect(host.querySelector(".applied")!.textContent).toContain("不穩");
  });

  test("重試 on an unstable result starts a new run and clears the warning", () => {
    resultCard({ medianMs: 31.5, spreadMs: 38.3, stable: false, reason: "slewing 3.9 ms per second" });
    click("重試");
    expect(events.at(-1)!.name).toBe("calibrate:retry");
    expect(host.querySelector(".warn")).toBeNull();
    expect(buttons()).toEqual(["取消"]);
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
