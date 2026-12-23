import { useText } from "./useText";
import { useCallback, useEffect, useRef, useState } from "react";
import { useValue } from "@audiorective/react";
import { useEngine } from "./audio/engine";
import { patternToNotes } from "./notationSource";
import { stepFromPattern } from "../../demos/sequencer/audio/stepFromPattern";
import type { DrawnScore } from "./notationDraw";

/** A staff is wide: below this the host scrolls sideways rather than squeezing the notes. */
const MIN_WIDTH = 560;
const TICKS_PER_STEP = 12;

/**
 * 07 / Notation: the live pattern as a drum staff. VexFlow and `@audiorective/score` load the first time the
 * section nears the screen (like the PixiJS pad), so the landing's first paint does not carry them.
 */
export function Notation() {
  const t = useText();
  const { machine, core } = useEngine();
  const state = useValue(machine.state);
  useValue(machine.currentPattern);

  // One string for what the score depends on: which steps are on, and which voices are muted.
  const signature = useValue(
    useCallback(
      () => machine.tracks.map((t) => `${t.id}${t.muted.value ? "-" : ":"}${t.pattern.value.map((on) => (on ? 1 : 0)).join("")}`).join("|"),
      [machine],
    ),
  );

  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [draw, setDraw] = useState<typeof import("./notationDraw") | null>(null);
  const [drawn, setDrawn] = useState<DrawnScore | null>(null);
  const [width, setWidth] = useState(MIN_WIDTH);
  const [status, setStatus] = useState("Loading the score…");

  useEffect(() => {
    const target = root.current!;
    let cancelled = false;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        import("./notationDraw")
          .then(async (mod) => {
            await mod.fontsReady;
            if (!cancelled) setDraw(mod);
          })
          .catch(() => {
            if (!cancelled) setStatus("The score is unavailable. The pattern above still plays.");
          });
      },
      { rootMargin: "300px" },
    );
    observer.observe(target);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const target = scroller.current!;
    const measure = () => setWidth(Math.max(MIN_WIDTH, Math.floor(target.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!draw || !stage.current) return;
    const { notes, bars } = patternToNotes(machine.tracks.map((t) => ({ id: t.id, pattern: t.pattern.value, muted: t.muted.value })));
    try {
      const ink = getComputedStyle(document.documentElement).getPropertyValue("--fg").trim() || "#ebece6";
      setDrawn(draw.drawDrumScore(stage.current, notes, bars, { width, ink }));
      setStatus("");
    } catch {
      setStatus("The score could not be drawn. The pattern above still plays.");
    }
  }, [draw, signature, width, machine]);

  const point = state === "playing" ? machine.patternAt(core.time.heard) : null;
  const heardStep = point ? stepFromPattern(point, machine.patternLength) : null;
  let playhead: { left: number; width: number } | null = null;
  if (drawn && heardStep !== null) {
    const tick = heardStep * TICKS_PER_STEP;
    const at = drawn.columns.findLastIndex((c) => c.tick <= tick);
    if (at >= 0) {
      const x = drawn.columns[at].x;
      const bar = drawn.bars.find((b) => x >= b.x && x < b.end) ?? drawn.bars[drawn.bars.length - 1];
      const next = drawn.columns[at + 1]?.x ?? bar.end;
      playhead = { left: x - 9, width: Math.max(18, Math.min(next, bar.end) - x) };
    }
  }

  return (
    <div className="effects-console notation-console" ref={root}>
      <div className="console-panel-header">
        <span>{t("Drum staff / live pattern", "鼓譜")}</span>
        <span className="tool-label">@audiorective/score</span>
      </div>
      <div
        className="score-scroll"
        ref={scroller}
        role="img"
        aria-label={t("The groovebox pattern written as a drum staff. It changes when you edit the pattern.", "節奏機的鼓譜會隨節奏編輯即時更新。")}
      >
        <div className="score-stage" style={{ width }}>
          <div className="score-svg" ref={stage} />
          {playhead && <div className="score-playhead" style={{ left: playhead.left, width: playhead.width }} />}
          {status && <p className="pad-status">{t(status)}</p>}
        </div>
      </div>
      <p className="console-note">
        {t(
          "Clap is a triangle, hat a cross; snare and kick sit on the staff. Muted voices drop out of the score.",
          "三角形是拍手聲，叉號是 Hi-hat，另外兩種是小鼓和大鼓。把某一軌靜音，譜上就會隱藏那一軌。",
        )}
      </p>
      <div className="console-readout">
        <span>{state === "playing" ? t("PLAYING", "播放中") : state === "paused" ? t("PAUSED", "已暫停") : t("READY", "就緒")}</span>
        <span>
          4/4 · {Math.ceil(machine.patternLength / 16)} {t("BAR · DRUM STAFF", "小節 · 鼓譜")}
        </span>
      </div>
    </div>
  );
}
