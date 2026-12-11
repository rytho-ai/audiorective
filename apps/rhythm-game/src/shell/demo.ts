// DEV-ONLY DEMO DRIVER (loaded only with ?shelldemo). THIS IS NOT AN ENGINE.
// It feeds a fake chart and a performance.now()-based clock so the shell can be looked at on its own.
// It makes no sound, judges nothing for real (every note is "hit" with a random offset) and must not be
// used as a starting point for the game engine: the engine needs audio-clock time and real key events.
import type { DrumNote, HighwayNote, Shell } from "./types";

const BPM = 120,
  BEAT = 60 / BPM,
  FIRST = 2,
  COUNT = 56,
  LEAD_IN = FIRST;

export function startDemo(shell: Shell) {
  const drum: DrumNote[] = [],
    highway: HighwayNote[] = [];
  const types = ["centre", "rim", "centre", "centre", "rim", "rim"] as const;
  for (let i = 0; i < COUNT; i++) {
    const time = FIRST + i * BEAT;
    drum.push({ id: `d${i}`, time, type: types[i % 6]!, big: i % 8 === 7 });
    highway.push({ id: `h${i}`, time, lane: (i * 2 + (i >> 2)) % 5, duration: i % 6 === 5 ? 0.75 : undefined });
  }
  const SONG_END = FIRST + COUNT * BEAT;
  shell.setChart(drum, "drum");
  shell.setChart(highway, "highway");
  shell.setTempo(BPM, FIRST);

  // fake clock: seconds since the demo "song" started; frozen while paused
  let clockBase = 0,
    frozen: number | null = null,
    running = false,
    idx = 0,
    combo = 0,
    score = 0,
    maxCombo = 0;
  const counts = { perfect: 0, good: 0, miss: 0 },
    offsets: number[] = [];
  const wall = () => performance.now() / 1000;
  const t = () => (frozen ?? wall()) - clockBase;
  const KEYS_BY_TYPE = { centre: ["F", "J"], rim: ["D", "K"] } as const;
  const hold = new Map<number, number>();

  const begin = () => {
    clockBase = wall();
    frozen = null;
    running = true;
    idx = 0;
    combo = 0;
    score = 0;
    maxCombo = 0;
    counts.perfect = counts.good = counts.miss = 0;
    offsets.length = 0;
    hold.clear();
    shell.setCombo(0);
    shell.setScore(0);
  };
  shell.on("start", begin);
  shell.on("restart", begin);
  shell.on("pause", () => {
    frozen = wall();
  });
  shell.on("resume", () => {
    if (frozen != null) {
      clockBase += wall() - frozen;
      frozen = null;
    }
  });
  shell.on("menu", () => {
    running = false;
  });

  // fake calibration: eight taps with random offsets, then a result
  const fakeCal = (visual: boolean) => {
    const offs: number[] = [];
    for (let i = 0; i < 8; i++)
      setTimeout(
        () => {
          const o = (visual ? 25 : 12) + (Math.random() - 0.5) * 24;
          offs.push(o);
          if (visual) shell.visualFlashAt(wall());
          shell.calibrationTap(i, o);
          shell.setCalibrationStatus(`第 ${i + 1} / 8 下`);
          if (i === 7) {
            const s = [...offs].sort((a, b) => a - b),
              med = (s[3]! + s[4]!) / 2,
              m = offs.reduce((a, b) => a + b, 0) / 8,
              sd = Math.sqrt(offs.reduce((a, b) => a + (b - m) ** 2, 0) / 8);
            shell.calibrationResult({ medianMs: med, spreadMs: sd });
          }
        },
        700 + i * 600,
      );
  };
  shell.on("calibrate:start", () => fakeCal(false));
  shell.on("calibrate:retry", () => fakeCal(false));
  shell.on("visual-calibrate:start", () => fakeCal(true));
  shell.on("visual-calibrate:retry", () => fakeCal(true));

  shell.setReadout([
    { label: "demo", value: "假資料（無引擎）" },
    { label: "輸出延遲", value: "— ms" },
    { label: "排程餘裕最小", value: "— ms" },
    { label: "按鍵到出聲", value: "— ms" },
  ]);
  const tag = document.createElement("div");
  tag.className = "rg-demo-tag";
  tag.textContent = "示範模式 · 非引擎 · 假時間";
  tag.style.cssText =
    "position:fixed;left:50%;bottom:3px;transform:translateX(-50%);right:auto;top:auto;z-index:9;pointer-events:none;font:700 11px monospace;letter-spacing:.12em;padding:2px 8px;border:1px dashed #888;color:#888";
  document.body.append(tag);

  function tick() {
    requestAnimationFrame(tick);
    const st = shell.getState();
    if (!running || st.phase === "start" || st.phase === "calibrate" || st.phase === "results") {
      shell.draw(st.phase === "results" ? SONG_END : wall());
      return;
    }
    const now = t();
    shell.setCountdown(now < LEAD_IN - 1 ? "準備" : now < LEAD_IN ? "就位" : null);
    shell.setProgress(clamp01((now - FIRST) / (COUNT * BEAT)));
    if (st.phase === "play") {
      const list = st.layout === "drum" ? drum : highway;
      while (idx < COUNT && now >= FIRST + idx * BEAT) {
        fire(idx, list[idx]!, st.layout);
        idx++;
      }
    }
    for (const [k, until] of hold)
      if (now >= until) {
        shell.keyUp(["D", "F", "J", "K", "L"][k]!);
        hold.delete(k);
      }
    shell.draw(now);
    if (st.phase === "play" && now > SONG_END + 0.6) {
      running = false;
      shell.showResults({ ...counts, maxCombo, offsetsMs: [...offsets], score });
    }
  }
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  function fire(i: number, n: DrumNote | HighwayNote, layout: "drum" | "highway") {
    const miss = i % 13 === 12,
      good = !miss && i % 5 === 4,
      off = miss ? null : (Math.random() - 0.5) * (good ? 150 : 60) + 4;
    // mirror every note in both layouts so a layout switch mid-play keeps the state
    shell.markNote(`d${i}`, miss ? "miss" : "hit");
    shell.markNote(`h${i}`, miss ? "miss" : "hit");
    if (miss) {
      combo = 0;
      counts.miss++;
      shell.showJudgment({ kind: "miss" });
    } else {
      combo++;
      maxCombo = Math.max(maxCombo, combo);
      counts[good ? "good" : "perfect"]++;
      offsets.push(off!);
      score += (good ? 150 : 300) * (1 + Math.min(combo, 40) / 20);
      shell.showJudgment({ kind: good ? "good" : "perfect", offsetMs: off });
      const dn = drum[i]!,
        hn = highway[i]!;
      if (layout === "drum") {
        const ks = KEYS_BY_TYPE[dn.type];
        const pressed = dn.big ? ks : [ks[0]];
        pressed.forEach((k) => {
          shell.keyDown(k!, { big: dn.big });
          setTimeout(() => shell.keyUp(k!), 110);
        });
        shell.hitFx(dn.type, { kind: good ? "good" : "perfect", big: dn.big });
      } else {
        shell.keyDown(["D", "F", "J", "K", "L"][hn.lane]!);
        const len = hn.duration ? hn.duration * 1000 : 110;
        setTimeout(() => shell.keyUp(["D", "F", "J", "K", "L"][hn.lane]!), len);
        shell.hitFx(hn.lane, { kind: good ? "good" : "perfect" });
      }
    }
    void n;
    shell.setCombo(combo);
    shell.setScore(score);
    shell.setEnergy(Math.min(1, combo / 30), combo >= 30 && t() % 10 > 5);
  }
  (window as unknown as Record<string, unknown>).__shell = shell;
  requestAnimationFrame(tick);
}
