import { useState, useEffect, useLayoutEffect, useRef, useReducer } from "react";
import { createBeat, colors, voices, type Beat } from "./engine";
import { orbit, point, width, height, type Scene } from "./views";
import { connect } from "./transition";
import "./faces.css";

const modes = ["Machine", "Orbit", "Sculpture", "Resonator", "All four", "No UI"];
function warmResonator() {
  void import("./resonator").catch(() => {});
}
const platforms = ["React", "Canvas 2D", "Three.js", "PlayCanvas"];
const slots = Array.from({ length: 64 }, (_, i) => i);
type Props = { beat: Beat; face: number; step: number; update: () => void };
function Panel({ beat, face, step, update }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(false);
  useEffect(() => {
    const canvas = ref.current;
    if (!face || !canvas) return;
    let done = false,
      scene: Scene | undefined,
      frame = 0;
    async function init(target: HTMLCanvasElement) {
      const build = face === 1 || fallback ? orbit : face === 2 ? (await import("./sculpture")).sculpture : (await import("./resonator")).resonator;
      if (done) return;
      scene = build(target, beat);
      function draw() {
        scene?.render();
        frame = requestAnimationFrame(draw);
      }
      draw();
    }
    init(canvas).catch((err) => {
      if (!done) {
        console.warn(err);
        setFallback(true);
      }
    });
    return () => {
      done = true;
      cancelAnimationFrame(frame);
      scene?.destroy();
    };
  }, [face, beat, fallback]);
  const kind = fallback ? 1 : face;
  return (
    <section className={"face face" + kind} aria-label={modes[face]}>
      <div className="plate">
        <span>
          {String(face + 1).padStart(2, "0")} / {modes[face]}
        </span>
        <span>{fallback ? "Canvas fallback" : platforms[face]}</span>
      </div>
      <div className="surface">
        {!kind ? (
          <>
            <div className="screenprint">
              <b>
                AR<span>–</span>16
              </b>
              <span>RHYTHM COMPUTER</span>
              <div className="counter">
                <span>{beat.clock.bpm.value}</span>
                {String(Math.max(0, step + 1)).padStart(2, "0")}
              </div>
              <em />
              <em />
              <i />
            </div>
            <div className="numbers">
              {slots.slice(0, 16).map((i) => (
                <span key={i} className={step === i ? "lit" : ""}>
                  {String(i + 1).padStart(2, "0")}
                </span>
              ))}
            </div>
            <div className="tracks">
              {voices.map((id, i) => (
                <span key={id} style={{ borderColor: colors[i] }}>
                  {id}
                </span>
              ))}
            </div>
          </>
        ) : (
          <canvas ref={ref} key={kind} />
        )}
        <div className="cells">
          {slots.map((i) => {
            const v = i >> 4,
              n = i % 16;
            const [x, y, size] = point(kind, v, n);
            return (
              <button
                key={i}
                aria-label={voices[v] + " " + (n + 1)}
                aria-pressed={beat.active(i)}
                className={step === n ? "lit" : ""}
                style={{ left: (x / width) * 100 + "%", top: (y / height) * 100 + "%", width: (size / width) * 100 + "%", color: colors[v] }}
                onClick={() => {
                  beat.toggle(i);
                  update();
                }}
              />
            );
          })}
        </div>
      </div>
    </section>
  );
}
export default function Faces() {
  const [beat, setBeat] = useState<Beat>();
  const [mode, setMode] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [film, setFilm] = useState(() => new URLSearchParams(location.search).has("film"));
  const [tour, setTour] = useState(false);
  const last = useRef(0);
  const startBeat = useRef(0);
  useLayoutEffect(() => {
    const prev = last.current;
    last.current = mode;
    if (beat && main.current) return connect(main.current, beat, prev, mode);
  }, [beat, mode]);
  function select(next: number) {
    setTour(false);
    setMode(next);
  }
  async function take() {
    if (!beat || busy.current) return;
    if (tour) {
      setTour(false);
      return;
    }
    warmResonator();
    setFilm(true);
    setMode(0);
    if (!playing) await play();
    startBeat.current = playing ? Math.ceil(beat.clock.beat / 4) * 4 : 0;
    setTour(true);
  }
  useEffect(() => {
    if (!beat || !tour || !playing) return;
    let frame = 0;
    function follow() {
      if (!beat) return;
      const bar = Math.floor((beat.clock.beat - startBeat.current) / 4);
      if (bar >= 0) setMode(Math.min(5, Math.floor(bar / 2)));
      if (bar >= 12) {
        setTour(false);
        return;
      }
      frame = requestAnimationFrame(follow);
    }
    follow();
    return () => cancelAnimationFrame(frame);
  }, [beat, playing, tour]);
  const [step, setStep] = useState(-1);
  const [error, setError] = useState("");
  const [, update] = useReducer((x) => x + 1, 0);
  const busy = useRef(false);
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    const engine = createBeat();
    setBeat(engine);
    return () => engine.dispose();
  }, []);
  async function play() {
    if (!beat || busy.current) return;
    busy.current = true;
    try {
      if (playing) {
        setTour(false);
        beat.clock.stop();
      } else await beat.start();
      setPlaying(!playing);
      setError("");
    } catch {
      setError("Audio unavailable. Check browser permissions.");
    } finally {
      busy.current = false;
    }
  }
  useEffect(() => {
    if (!beat || !playing) {
      setStep(-1);
      return;
    }
    let id = 0;
    function tick() {
      if (beat) setStep(Math.floor(beat.phase));
      id = requestAnimationFrame(tick);
    }
    tick();
    return () => cancelAnimationFrame(id);
  }, [beat, playing]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey || e.repeat || (e.target instanceof HTMLInputElement && e.code === "Space")) return;
      if (/^[1-6]$/.test(e.key)) select(+e.key - 1);
      if (e.code === "KeyF" || e.code === "Escape") {
        setFilm(e.code === "KeyF" && !film);
        setTour(false);
      }
      if (e.code === "KeyT") void take();
      if (e.code === "Space" && (film || !(e.target instanceof HTMLButtonElement))) {
        e.preventDefault();
        void play();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  if (!beat) return null;
  return (
    <main ref={main} className={film ? "faces film" : "faces"}>
      {film && (
        <button
          className="exit-film"
          onClick={() => {
            setFilm(false);
            setTour(false);
          }}
        >
          Exit film · F
        </button>
      )}
      <header>
        <div>
          <h1>
            One Engine<span>.</span> Four Faces<span>.</span>
          </h1>
          <p>Change the interface. Keep the music.</p>
        </div>
        <div className="transport">
          <button className="go" onClick={play}>
            {playing ? "■  Stop" : "▶  Play"}
          </button>
          <label>
            {beat.clock.bpm.value} BPM
            <input
              type="range"
              aria-label="Tempo"
              min="65"
              max="165"
              value={beat.clock.bpm.value}
              onChange={(e) => {
                beat.clock.bpm.value = +e.target.value;
                update();
              }}
            />
          </label>
          <button
            title="Restore initial beat"
            onClick={() => {
              beat.reset();
              update();
            }}
          >
            Reset
          </button>
          <button title="Clean stage (F), Space to play, T for an automatic tour" onClick={() => setFilm(true)}>
            Film
          </button>
          <button onClick={() => void take()} title="Play the six views in sequence (T)">
            Tour
          </button>
          {document.fullscreenEnabled && (
            <button
              aria-label="Toggle fullscreen"
              onClick={() => (document.fullscreenElement ? document.exitFullscreen() : main.current?.requestFullscreen())}
            >
              ⛶
            </button>
          )}
        </div>
      </header>
      {error && <p role="alert">{error}</p>}
      <div className="modes">
        {modes.map((name, i) => (
          <button
            key={name}
            aria-pressed={mode === i}
            onPointerEnter={i === 3 || i === 4 ? warmResonator : undefined}
            onFocus={i === 3 || i === 4 ? warmResonator : undefined}
            onClick={() => select(i)}
          >
            <small>0{i + 1}</small> {name}
          </button>
        ))}
      </div>
      <div className={mode === 4 ? "stage quad" : "stage"}>
        {mode === 5 ? (
          <div className="empty">{playing ? "Still playing." : "Press Play."}</div>
        ) : (
          (mode === 4 ? [0, 1, 2, 3] : [mode]).map((face) => <Panel key={face} {...{ beat, step, face, update }} />)
        )}
      </div>
      <footer>
        <div>
          {voices.map((id, i) => (
            <span key={id}>
              <i style={{ background: colors[i] }} />
              {id}
            </span>
          ))}
        </div>
        <span>Tap to edit · 1–6 views · F film · T tour</span>
        <a href="/docs/sequencer/">Sequencer guide ↗</a>
        <a href="https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/faces">Source ↗</a>
      </footer>
    </main>
  );
}
