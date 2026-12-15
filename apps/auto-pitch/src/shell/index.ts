// The auto-pitch shell: draws, and emits. No audio, no AudioContext, no detection, no shifting, no measuring.
// API reference: ../../SHELL.md
import "./styles.css";
import { clamp, msToPos, noteName, NAMES, posToMs, SCALE_LABEL, scaleMask, signedText } from "./scale";
import { createStage } from "./stage";
import type { EventName, ErrorStat, Needles, Numbers, Scale, Shell, ShellEvents, ShellState, Source } from "./types";

export type * from "./types";

const SOURCES: [Source, string][] = [
  ["mic", "Microphone"],
  ["test", "Test voice"],
  ["vox", "Vocal recording"],
];
const SCALES: Scale[] = ["chromatic", "major", "minor"];
const WHITE: [number, string][] = [
  [0, "C"],
  [2, "D"],
  [4, "E"],
  [5, "F"],
  [7, "G"],
  [9, "A"],
  [11, "B"],
];
const BLACK: [number, string, number][] = [
  [1, "C#", 1],
  [3, "D#", 2],
  [6, "F#", 4],
  [8, "G#", 5],
  [10, "A#", 6],
];
const METER_SEGS = 14;
const FOOT_BASE = "Numbers are measured over the last 4 seconds (pitch is detected once on the input and once on the output).";

const TEMPLATE = `
<main class="booth">
  <header class="top">
    <div class="brand">
      <span class="onair" data-r="lamp" role="status" aria-label="Standby"><i></i>ON AIR</span>
      <div class="ttl">
        <h1>Auto Pitch</h1>
        <span>Sing with headphones on. Every note snaps to your scale.</span>
      </div>
    </div>
    <div class="tools">
      <span class="phones" title="Use headphones: speaker sound gets picked up by the microphone">Headphones prevent feedback</span>
      <div class="inmeter"><span>Input</span><div class="segs" data-r="meter" role="meter" aria-label="Input level" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">${"<i></i>".repeat(METER_SEGS)}</div></div>
      <div class="pillseg" data-r="srcSeg" role="group" aria-label="Source">${SOURCES.map(([v, l]) => `<button data-src="${v}" aria-pressed="false">${l}</button>`).join("")}</div>
    </div>
  </header>

  <section class="stage" aria-label="Pitch trace">
    <canvas data-r="ribbon"></canvas>
    <div class="legend">
      <span><i class="l1"></i>Your pitch</span>
      <span><i class="l2"></i>Corrected target</span>
      <button data-r="stopBtn" class="ghost" hidden>Stop</button>
    </div>
    <div class="start" data-r="start">
      <p>Pick a source at the top right, or just start</p>
      <button class="go" data-src="test">Start: test voice<small>A synthetic, slightly out-of-tune vocal phrase</small></button>
      <div class="go-row"><button class="go-alt" data-src="vox">Vocal recording</button><button class="go-alt" data-src="mic">Microphone</button></div>
    </div>
    <div class="note-msg" data-r="msg" role="alert" hidden><span data-r="msgText"></span><button data-r="msgClose" aria-label="Dismiss message">×</button></div>
  </section>

  <aside class="panel" aria-label="Current pitch">
    <span class="cap">Current note</span>
    <div class="bigrow"><b data-r="noteBig" class="dim">—</b><span data-r="noteSub">Waiting for you to sing</span></div>
    <svg class="meter" viewBox="0 0 272 170" aria-hidden="true">
      <path d="M 26 150 A 110 110 0 0 1 246 150" fill="none" stroke="#3a2c46" stroke-width="14" stroke-linecap="round"/>
      <path d="M 102 45.4 A 110 110 0 0 1 170 45.4" fill="none" stroke="#ffb347" stroke-width="14" stroke-linecap="round" opacity=".55"/>
      <path data-r="ticks" fill="none" stroke="#bfae96" stroke-width="2"/>
      <line data-r="needleRaw" class="needle" x1="136" y1="150" x2="136" y2="58" stroke="#f4e6cf" stroke-width="3" stroke-linecap="round" opacity=".15"/>
      <line data-r="needleFix" class="needle" x1="136" y1="150" x2="136" y2="50" stroke="#ffb347" stroke-width="4" stroke-linecap="round" opacity=".25"/>
      <circle cx="136" cy="150" r="9" fill="#ffb347"/>
    </svg>
    <div class="mlabels"><span>−50 Flat</span><span>In tune</span><span>Sharp +50</span></div>
    <div class="legend2">
      <span><i class="r"></i> Raw <b data-r="rawTxt">—</b></span>
      <span class="amb"><i class="f"></i> Corrected <b data-r="fixTxt">—</b></span>
    </div>
    <div class="knobrow">
      <div class="knob" data-r="knob" role="slider" tabindex="0" aria-label="Correction speed (robotic to natural)" aria-valuemin="0" aria-valuemax="100" aria-valuenow="20"><div class="hand" data-r="hand"></div></div>
      <div class="kinfo">
        <span class="cap2">Correction speed</span>
        <output data-r="speedOut">25 ms</output>
        <span class="cap2">Robotic ←→ Natural</span>
      </div>
    </div>
  </aside>

  <section class="band">
    <div class="kcol">
      <span class="cap" data-r="scaleCap">Scale · C major</span>
      <div class="kbd" data-r="kbd" role="group" aria-label="Key (click a piano key)"></div>
    </div>
    <div class="ctrls">
      <div class="chips" data-r="scaleSeg" role="group" aria-label="Scale">${SCALES.map((s) => `<button data-v="${s}">${SCALE_LABEL[s]}</button>`).join("")}</div>
      <button class="bypass" data-r="bypass" aria-pressed="false">Bypass correction</button>
      <label class="wet" title="Dry/wet: 0% is the dry voice, 100% is fully corrected"><span>Dry/Wet</span><input type="range" data-r="wet" min="0" max="100" value="100" aria-label="Dry/wet mix"><output data-r="wetOut">100%</output></label>
    </div>
    <div class="nums">
      <div><span class="cap2">Error before</span><span class="num"><b data-r="bMed">–</b><small> cents</small></span><span class="sub" data-r="bSub">Median of last 4 s</span></div>
      <div><span class="cap2">Error after</span><span class="num amb"><b data-r="aMed">–</b><small> cents</small></span><span class="sub" data-r="aSub">Detected again on the output</span></div>
      <div><span class="cap2">Mic to headphones</span><span class="num"><b data-r="latTotal">–</b><small> ms</small></span><span class="sub" data-r="latSub">Measured after start</span></div>
    </div>
  </section>

  <p class="foot"><span>${FOOT_BASE}</span><span data-r="footExtra"></span></p>

  <details class="exam">
    <summary>How latency and the numbers are measured</summary>
    <ul>
      <li><b>Latency is measured</b>: pitch-shift latency is read in samples from an offline impulse test; input and output latency come from what the browser and device report.</li>
      <li><b>Error before and after</b>: pitch is detected on the input and on the output, each is compared with the nearest scale note in cents, and the median is shown.</li>
      <li><b>Clean target changes</b>: slower correction sounds more natural, faster sounds more robotic; changing the scale or key never interrupts monitoring.</li>
    </ul>
    <p class="fine" data-r="latDetail">Latency is measured after start.</p>
  </details>
</main>`;

export function createShell(host: HTMLElement): Shell {
  host.innerHTML = TEMPLATE;
  const R = new Proxy({} as Record<string, HTMLElement>, {
    get: (_, k: string) => host.querySelector<HTMLElement>(`[data-r="${k}"]`)!,
  });

  const S: ShellState = { source: null, key: 0, scale: "major", speedMs: 25, mix: 1, bypass: false, running: false };

  // ---- events ----
  const handlers = new Map<EventName, Set<(p: never) => void>>();
  const emit = <E extends EventName>(event: E, payload: ShellEvents[E]) => {
    for (const h of [...(handlers.get(event) ?? [])]) {
      try {
        h(payload as never);
      } catch (e) {
        console.error(`[shell] handler for "${event}" threw`, e);
      }
    }
  };

  // ---- rendering of control state (never emits) ----
  const kbBtns: HTMLButtonElement[] = [];
  const mkKey = (pc: number, name: string, cls: "w" | "k", x: number) => {
    const b = document.createElement("button");
    b.className = cls;
    b.style.left = x + "px";
    b.textContent = name;
    b.dataset.pc = String(pc);
    b.setAttribute("aria-label", "Key " + name);
    b.onclick = () => {
      S.key = pc;
      render();
      emit("key", pc);
    };
    R.kbd.appendChild(b);
    kbBtns.push(b);
  };
  WHITE.forEach(([pc, n], i) => mkKey(pc, n, "w", i * 68));
  BLACK.forEach(([pc, n, i]) => mkKey(pc, n, "k", i * 68 - 20));

  const speedLabel = () => (S.speedMs <= 0 ? "Instant" : `${Math.round(S.speedMs)} ms`);
  function render() {
    const mask = scaleMask(S.key, S.scale);
    for (const b of kbBtns) {
      const pc = +b.dataset.pc!;
      b.classList.toggle("in", mask[pc]!);
      b.classList.toggle("tonic", pc === S.key && S.scale !== "chromatic");
      b.setAttribute("aria-pressed", String(pc === S.key));
    }
    R.kbd.classList.toggle("off", S.scale === "chromatic");
    R.scaleCap.textContent = S.scale === "chromatic" ? "Scale · Chromatic" : `Scale · ${NAMES[S.key]} ${SCALE_LABEL[S.scale]}`;
    for (const b of R.scaleSeg.children) b.classList.toggle("on", (b as HTMLElement).dataset.v === S.scale);
    for (const b of R.srcSeg.children) b.setAttribute("aria-pressed", String((b as HTMLElement).dataset.src === S.source));
    const pos = msToPos(S.speedMs);
    R.speedOut.textContent = speedLabel();
    R.hand.style.transform = `rotate(${-135 + 2.7 * pos}deg)`;
    R.knob.setAttribute("aria-valuenow", String(Math.round(pos)));
    R.knob.setAttribute("aria-valuetext", S.speedMs <= 0 ? "Instant (robotic)" : `about ${Math.round(S.speedMs)} ms`);
    (R.wet as HTMLInputElement).value = String(Math.round(S.mix * 100));
    R.wetOut.textContent = Math.round(S.mix * 100) + "%";
    R.bypass.setAttribute("aria-pressed", String(S.bypass));
    R.bypass.textContent = S.bypass ? "Bypassed: dry voice" : "Bypass correction";
    const lamp = R.lamp;
    lamp.classList.toggle("on", S.running);
    lamp.setAttribute("aria-label", S.running ? "Live" : "Standby");
    R.start.classList.toggle("hide", S.running);
    R.stopBtn.hidden = !S.running;
  }

  // ---- user controls ----
  host.querySelectorAll<HTMLElement>("[data-src]").forEach((b) => {
    b.onclick = () => {
      S.source = b.dataset.src as Source;
      render();
      emit("source", S.source);
    };
  });
  R.stopBtn.onclick = () => emit("stop", undefined);
  for (const b of R.scaleSeg.children)
    (b as HTMLElement).onclick = () => {
      S.scale = (b as HTMLElement).dataset.v as Scale;
      render();
      emit("scale", S.scale);
    };
  R.wet.oninput = () => {
    S.mix = +(R.wet as HTMLInputElement).value / 100;
    render();
    emit("mix", S.mix);
  };
  R.bypass.onclick = () => {
    S.bypass = !S.bypass;
    render();
    emit("bypass", S.bypass);
  };
  R.msgClose.onclick = () => (R.msg.hidden = true);

  // knob: drag, wheel, arrows, Home/End. A gesture moves the integer position 0..100; speed is emitted only when it changes.
  const knob = R.knob;
  let drag: { x: number; y: number; v: number } | null = null;
  const knobTo = (pos: number) => {
    const ms = posToMs(clamp(Math.round(pos), 0, 100));
    if (ms === S.speedMs) return;
    S.speedMs = ms;
    render();
    emit("speed", ms);
  };
  const curPos = () => Math.round(msToPos(S.speedMs));
  knob.addEventListener("pointerdown", (e) => {
    knob.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, v: curPos() };
    knob.focus();
  });
  knob.addEventListener("pointermove", (e) => {
    if (drag) knobTo(drag.v + (e.clientX - drag.x + (drag.y - e.clientY)) * 0.5);
  });
  const endDrag = () => (drag = null);
  knob.addEventListener("pointerup", endDrag);
  knob.addEventListener("pointercancel", endDrag);
  knob.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      knobTo(curPos() + (e.deltaY < 0 ? 2 : -2));
    },
    { passive: false },
  );
  knob.addEventListener("keydown", (e) => {
    const big = e.shiftKey ? 10 : 2,
      k = e.key;
    const d =
      k === "ArrowUp" || k === "ArrowRight" ? big : k === "ArrowDown" || k === "ArrowLeft" ? -big : k === "PageUp" ? 10 : k === "PageDown" ? -10 : 0;
    if (d) {
      e.preventDefault();
      knobTo(curPos() + d);
    } else if (k === "Home") {
      e.preventDefault();
      knobTo(0);
    } else if (k === "End") {
      e.preventDefault();
      knobTo(100);
    }
  });

  // ---- gauge ticks ----
  {
    const tip = (c: number, r: number) => {
      const t = ((c / 50) * Math.PI) / 2;
      return [136 + r * Math.sin(t), 150 - r * Math.cos(t)] as const;
    };
    const p: string[] = [];
    for (let c = -50; c <= 50; c += 10) {
      const A = tip(c, 96),
        B = tip(c, c % 50 === 0 ? 80 : 86);
      p.push(`M ${A[0].toFixed(1)} ${A[1].toFixed(1)} L ${B[0].toFixed(1)} ${B[1].toFixed(1)}`);
    }
    R.ticks.setAttribute("d", p.join(" "));
  }

  // ---- live data in (display only) ----
  const stage = createStage(R.ribbon as HTMLCanvasElement, () => ({ key: S.key, scale: S.scale, running: S.running }));
  const ease = { raw: 0, fix: 0, rawO: 0.15, fixO: 0.25, level: 0 };
  let needles: Needles = { raw: null, corrected: null };
  let level = 0;
  const segs = [...R.meter.children] as HTMLElement[];
  let lastLit = -1;

  let raf = 0,
    destroyed = false;
  const frame = () => {
    if (destroyed) return;
    stage.draw();
    const rawT = needles.raw === null ? 0 : clamp(needles.raw, -50, 50),
      fixT = needles.corrected === null ? 0 : clamp(needles.corrected, -50, 50);
    ease.raw += (rawT - ease.raw) * 0.25;
    ease.fix += (fixT - ease.fix) * 0.25;
    ease.rawO += ((needles.raw === null ? 0.15 : 0.55) - ease.rawO) * 0.2;
    ease.fixO += ((needles.corrected === null ? 0.25 : 1) - ease.fixO) * 0.2;
    R.needleRaw.style.transform = `rotate(${((ease.raw / 50) * 90).toFixed(2)}deg)`;
    R.needleRaw.style.opacity = ease.rawO.toFixed(2);
    R.needleFix.style.transform = `rotate(${((ease.fix / 50) * 90).toFixed(2)}deg)`;
    R.needleFix.style.opacity = ease.fixO.toFixed(2);
    // input meter: instant attack, slow release
    ease.level = level > ease.level ? level : ease.level * 0.9;
    const lit = Math.round(clamp(ease.level, 0, 1) * METER_SEGS);
    if (lit !== lastLit) {
      segs.forEach((s, i) => {
        s.classList.toggle("lit", i < lit);
        s.classList.toggle("hot", i >= METER_SEGS - 2);
      });
      R.meter.setAttribute("aria-valuenow", String(Math.round(ease.level * 100)));
      lastLit = lit;
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  const stat = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "–" : v.toFixed(0));
  const sub = (s: ErrorStat | undefined, idle: string) => (s && s.p90 !== null && Number.isFinite(s.p90) ? `P90 ${stat(s.p90)} cents` : idle);
  const ms1 = (v: number | null) => (v === null || !Number.isFinite(v) ? "–" : v.toFixed(1));

  const shell: Shell = {
    on(event, handler) {
      let set = handlers.get(event);
      if (!set) handlers.set(event, (set = new Set()));
      set.add(handler as (p: never) => void);
      return () => void set.delete(handler as (p: never) => void);
    },
    getState: () => ({ ...S }),
    setSource(s) {
      S.source = s;
      render();
    },
    setKey(pc) {
      S.key = ((Math.round(pc) % 12) + 12) % 12;
      render();
    },
    setScale(s) {
      S.scale = s;
      render();
    },
    setSpeed(ms) {
      S.speedMs = Math.max(0, ms);
      render();
    },
    setMix(v) {
      S.mix = clamp(v, 0, 1);
      render();
    },
    setBypass(b) {
      S.bypass = b;
      render();
    },
    pushPitch: (f) => stage.push(f),
    clearPitch: () => stage.clear(),
    setNote(n) {
      const big = R.noteBig;
      if (!n) {
        big.textContent = "—";
        big.classList.add("dim");
        R.noteSub.textContent = S.running ? "No pitch detected" : "Waiting for you to sing";
        R.rawTxt.textContent = "—";
        return;
      }
      big.textContent = noteName(n.detectedMidi);
      big.classList.remove("dim");
      R.noteSub.textContent =
        Math.abs(n.cents) < 3
          ? "Spot on"
          : `${n.cents < 0 ? "Flat" : "Sharp"} ${Math.abs(n.cents).toFixed(0)} cents · target ${noteName(n.targetMidi)}`;
      R.rawTxt.textContent = signedText(n.cents);
    },
    setNeedles(n) {
      needles = { raw: n.raw ?? null, corrected: n.corrected ?? null };
      R.rawTxt.textContent = needles.raw === null ? "—" : signedText(needles.raw);
      R.fixTxt.textContent = needles.corrected === null ? "—" : signedText(needles.corrected);
    },
    setNumbers(n: Partial<Numbers>) {
      if (n.before) {
        R.bMed.textContent = stat(n.before.median);
        R.bSub.textContent = sub(n.before, "Median of last 4 s");
      }
      if (n.after) {
        R.aMed.textContent = stat(n.after.median);
        R.aSub.textContent = sub(n.after, "Detected again on the output");
      }
      if (n.latency) {
        const L = n.latency;
        R.latTotal.textContent = ms1(L.totalMs);
        R.latSub.textContent = L.parts.length ? L.parts.map((p) => `${p.label} ${ms1(p.ms)} ms`).join(" + ") : "Measured after start";
        R.latDetail.textContent = L.detail ?? "Latency is measured after start.";
      }
    },
    setRunning(b) {
      if (b && !S.running) stage.clear();
      S.running = b;
      stage.freeze(!b);
      if (!b) {
        // nothing is being heard any more: clear the live read-outs so they do not look current
        needles = { raw: null, corrected: null };
        level = 0;
        R.noteBig.textContent = "—";
        R.noteBig.classList.add("dim");
        R.noteSub.textContent = "Waiting for you to sing";
        R.rawTxt.textContent = R.fixTxt.textContent = "—";
      }
      render();
    },
    setInputLevel(v) {
      level = clamp(Number.isFinite(v) ? v : 0, 0, 1);
    },
    showMessage(kind, text) {
      R.msg.dataset.kind = kind;
      R.msgText.textContent = text;
      R.msg.hidden = !text;
    },
    clearMessage() {
      R.msg.hidden = true;
    },
    setStageRange: (lo, hi) => stage.setRange(lo, hi),
    setStageAuto: () => stage.setAuto(),
    setFootnote(text) {
      R.footExtra.textContent = text ? " " + text : "";
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      stage.destroy();
      handlers.clear();
      host.innerHTML = "";
    },
  };
  render();
  return shell;
}
