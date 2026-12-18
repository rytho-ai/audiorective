import { useLayoutEffect, useRef } from "react";
import { Vector3 } from "three";
import { LAYOUT, type GalleryInternal } from "./types";
import { maxNotes } from "../remix";

export function Recorder({ g, recording, count }: { g: GalleryInternal; recording: boolean; count: number }) {
  const label = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const button = label.current!;
    const ctx = strip.current!.getContext("2d")!;
    const deck = LAYOUT.turntable,
      point = new Vector3();
    let x = Infinity,
      y = Infinity;
    return g.on("afterRender", () => {
      point.set(deck.x + 0.32, 1.35, deck.z - 0.08).project(g.activeCamera());
      if (point.x !== x || point.y !== y) {
        x = point.x;
        y = point.y;
        button.style.left = (1 + x) * 50 + "%";
        button.style.top = (1 - y) * 50 + "%";
      }
      const { notes, phase } = g.loopDisplay;
      if (!notes.length) return;
      ctx.clearRect(0, 0, 320, 56);
      ctx.fillStyle = "#ffffff2b";
      for (let i = 1; i < 4; i++) ctx.fillRect(10 + 75 * i, 0, 2, 56);
      ctx.fillStyle = "#ffffff95";
      ctx.fillRect(10 + 300 * phase, 0, 3, 56);
      for (const note of notes) {
        ctx.fillStyle = note.level > 0.2 ? "white" : recording ? "#ff836a" : "#7affd2";
        ctx.beginPath();
        ctx.arc(10 + note.phase * 300, 48 - note.index * 10, 5 + note.level * 3, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }, [g, recording]);
  const total = count === 1 ? "1 note" : count + " notes";
  return (
    <button
      className="sg-tape"
      data-mode={recording ? "record" : count ? "play" : "idle"}
      ref={label}
      onClick={() => g.visit("radio")}
      disabled={count >= maxNotes}
      aria-label={recording ? "Stop recording keys" : count >= maxNotes ? "Loop full" : count ? "Add notes to loop" : "Record a key loop"}
    >
      <span>{recording ? (count ? "● REC · " + total : "● REC · Play keys 5–9") : count ? "▶ Playing · " + total : "● Record keys"}</span>
      <canvas ref={strip} hidden={!count} width={320} height={56} aria-hidden="true" />
    </button>
  );
}
