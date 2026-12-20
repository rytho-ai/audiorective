import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { firstPlay } from "../../first-play";

// The shared guided tour: a step that asked the person to start something (playback) is told when the tour leaves it.
describe("the first-play tour leaves its steps cleanly", () => {
  let tour: ReturnType<typeof firstPlay> | undefined;
  let playing = false;
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  beforeEach(() => {
    localStorage.clear();
    playing = false;
  });
  afterEach(() => {
    tour?.dispose();
    tour = undefined;
  });

  /** Three steps: the second one is "play"; it ends when `playing` is true and stops playback when left. */
  const make = (log: string[]) =>
    firstPlay(
      "test",
      "#a08bff",
      [
        { target: "body", title: "one", hint: "", done: () => log.includes("go-1"), leave: () => log.push("leave-one") },
        {
          target: "body",
          title: "play",
          hint: "",
          done: () => playing,
          enter: () => log.push("enter-play"),
          leave: () => {
            log.push("leave-play");
            playing = false; // the step's own undo: stop what it started
          },
        },
        { target: "body", title: "three", hint: "", done: () => log.includes("go-3"), leave: () => log.push("leave-three") },
      ],
      false,
      { open: "open", skip: "skip" },
    );
  const title = () => document.querySelector(".first-play strong")?.textContent ?? "";

  it("stops what a step started when the person moves on past it", async () => {
    const log: string[] = [];
    tour = make(log);
    log.push("go-1");
    await frame();
    expect(title()).toContain("2 / 3");
    playing = true; // the person pressed play
    await frame();
    expect(title()).toContain("3 / 3");
    expect(log).toContain("leave-play");
    expect(playing).toBe(false);
  });

  it("stops it when the person skips the tour", async () => {
    const log: string[] = [];
    tour = make(log);
    log.push("go-1");
    await frame();
    expect(title()).toContain("2 / 3");
    playing = true;
    // skipped before the next frame notices the step is done
    (document.querySelector(".first-play .fp-skip") as HTMLButtonElement).click();
    expect(log.filter((x) => x === "leave-play")).toHaveLength(1);
    expect(playing).toBe(false);
    expect(localStorage.getItem("first-play:test")).toBe("seen");
  });

  it("stops it when the guide ends on the last step, and leaves each step once", async () => {
    const log: string[] = [];
    tour = make(log);
    log.push("go-1", "go-3");
    await frame();
    playing = true;
    await frame();
    await frame();
    expect(document.querySelector<HTMLElement>(".first-play aside")!.hidden).toBe(true);
    expect(log).toEqual(["go-1", "go-3", "leave-one", "enter-play", "leave-play", "leave-three"]);
  });

  it("words the open card again when asked (a language switch)", async () => {
    let word = "uno";
    tour = firstPlay("test", "#fff", [{ target: "body", title: () => word, hint: () => `${word}!`, done: () => false }], false, () => ({
      open: word,
      skip: `skip ${word}`,
    }));
    await frame();
    expect(title()).toContain("uno");
    word = "one";
    tour.refresh();
    expect(title()).toContain("one");
    expect(document.querySelector(".first-play p")!.textContent).toBe("one!");
    expect(document.querySelector(".first-play .fp-skip")!.textContent).toBe("skip one");
    expect(document.querySelector(".first-play .fp-open")!.getAttribute("aria-label")).toBe("one");
  });
});
