// node grade.mjs <folder>: hidden checks, written from CHANGE.md before any answer was read
import path from "node:path";
const { play } = await import(path.resolve(process.argv[2], "api.mjs"));
const note = (r, v, i) => Math.round(r.pitch[v][i] * 12 + 60),
  g = (r, v, i) => r.gate[v][i];
const sum = (r, i) =>
  r.gate
    .map((x, v) => (x[i] ? note(r, v, i) : 0))
    .filter(Boolean)
    .sort()
    .join();
const T = {
  "legato: gate never drops, pitch at once, no trigger, first velocity": () => {
    const r = play(
      { voices: 1, legato: 1 },
      [
        [10, "on", 60, 0.5],
        [1000, "on", 64, 1],
      ],
      2000,
    );
    let low = 0,
      trig = 0;
    for (let i = 990; i < 2000; i++) {
      low += !g(r, 0, i);
      trig += r.trig[0][i];
    }
    return !low && !trig && note(r, 0, 1001) === 64 && Math.abs(r.velocity[0][1900] - 0.5) < 1e-9;
  },
  "legato: glides": () => {
    const r = play(
      { voices: 1, legato: 1, glide: 0.1 },
      [
        [10, "on", 60, 1],
        [1000, "on", 72, 1],
      ],
      9000,
    );
    return r.pitch[0][1100] > 0.01 && r.pitch[0][1100] < 0.3 && r.pitch[0][8900] > 0.95;
  },
  "legato: back to the key below, then a new phrase starts anew": () => {
    const r = play(
      { voices: 1, legato: 1 },
      [
        [10, "on", 60, 0.5],
        [1000, "on", 64, 1],
        [2000, "off", 64],
        [3000, "off", 60],
        [4000, "on", 67, 0.9],
      ],
      5000,
    );
    return (
      note(r, 0, 2500) === 60 && g(r, 0, 2500) === 1 && g(r, 0, 3500) === 0 && r.trig[0][4100] === 1 && Math.abs(r.velocity[0][4100] - 0.9) < 1e-9
    );
  },
  "legato: the same key again is a normal strike": () => {
    const r = play(
      { voices: 1, legato: 1 },
      [
        [10, "on", 60, 0.5],
        [1000, "on", 60, 1],
      ],
      2000,
    );
    return g(r, 0, 1100) === 0 && r.trig[0][1250] === 1 && Math.abs(r.velocity[0][1900] - 1) < 1e-9;
  },
  "legato: nothing with several voices": () => {
    const r = play(
      { voices: 2, legato: 1 },
      [
        [10, "on", 60, 1],
        [500, "on", 62, 1],
        [1000, "on", 64, 1],
      ],
      2000,
    );
    return g(r, 0, 1100) === 0 && g(r, 0, 1300) === 1;
  },
  "legato: a strike while the last still waits": () => {
    const r = play(
      { voices: 1, legato: 1 },
      [
        [10, "on", 60, 0.5],
        [1000, "on", 60, 1],
        [1050, "on", 64, 1],
      ],
      3000,
    );
    return g(r, 0, 2500) === 1 && note(r, 0, 2500) === 64;
  },
  "sostenuto: keeps what is down, not what comes after": () => {
    const r = play(
      { voices: 4 },
      [
        [10, "on", 60, 1],
        [100, "sostenuto", 1],
        [200, "on", 64, 1],
        [500, "off", 60],
        [500, "off", 64],
        [2000, "sostenuto", 0],
      ],
      3000,
    );
    return sum(r, 1500) === "60" && sum(r, 2500) === "";
  },
  "sostenuto: a key still down stays when it comes up": () => {
    const r = play(
      { voices: 4 },
      [
        [10, "on", 60, 1],
        [100, "sostenuto", 1],
        [500, "sostenuto", 0],
        [1500, "off", 60],
      ],
      3000,
    );
    return sum(r, 1000) === "60" && sum(r, 2000) === "";
  },
  "sostenuto: not a key only the sustain pedal keeps": () => {
    const r = play(
      { voices: 4 },
      [
        [10, "pedal", 1],
        [20, "on", 60, 1],
        [100, "off", 60],
        [200, "sostenuto", 1],
        [500, "pedal", 0],
      ],
      1500,
    );
    return sum(r, 400) === "60" && sum(r, 1000) === "";
  },
  "sostenuto up, sustain still down": () => {
    const r = play(
      { voices: 4 },
      [
        [10, "on", 60, 1],
        [20, "sostenuto", 1],
        [30, "pedal", 1],
        [100, "off", 60],
        [500, "sostenuto", 0],
        [1000, "pedal", 0],
      ],
      2000,
    );
    return sum(r, 800) === "60" && sum(r, 1500) === "";
  },
  "sustain up, sostenuto still down": () => {
    const r = play(
      { voices: 4 },
      [
        [10, "on", 60, 1],
        [20, "sostenuto", 1],
        [30, "pedal", 1],
        [100, "off", 60],
        [500, "pedal", 0],
        [1000, "sostenuto", 0],
      ],
      2000,
    );
    return sum(r, 800) === "60" && sum(r, 1500) === "";
  },
  "let go before the sustain pedal goes down": () => {
    const r = play(
      { voices: 4 },
      [
        [10, "on", 60, 1],
        [20, "sostenuto", 1],
        [100, "off", 60],
        [200, "pedal", 1],
        [500, "sostenuto", 0],
        [1000, "pedal", 0],
      ],
      2000,
    );
    return sum(r, 300) === "60" && sum(r, 1500) === "";
  },
  "sostenuto: struck again, let go again, still kept": () => {
    const r = play(
      { voices: 4 },
      [
        [10, "on", 60, 1],
        [20, "sostenuto", 1],
        [100, "off", 60],
        [500, "on", 60, 1],
        [1000, "off", 60],
        [2000, "sostenuto", 0],
      ],
      3000,
    );
    return sum(r, 1500) === "60" && sum(r, 2500) === "";
  },
  "sostenuto up while a kept key is held again": () => {
    const r = play(
      { voices: 4 },
      [
        [10, "on", 60, 1],
        [20, "sostenuto", 1],
        [100, "off", 60],
        [500, "on", 60, 1],
        [1000, "sostenuto", 0],
        [2000, "off", 60],
      ],
      3000,
    );
    return sum(r, 1500) === "60" && sum(r, 2500) === "";
  },
  "sostenuto with one voice: a kept key comes back": () => {
    const r = play(
      { voices: 1 },
      [
        [10, "on", 60, 1],
        [20, "sostenuto", 1],
        [100, "off", 60],
        [500, "on", 64, 1],
        [1000, "off", 64],
        [2000, "sostenuto", 0],
      ],
      3000,
    );
    return note(r, 0, 800) === 64 && note(r, 0, 1500) === 60 && g(r, 0, 1500) === 1 && g(r, 0, 2500) === 0;
  },
  "all off forgets both pedals": () => {
    const r = play(
      { voices: 4 },
      [
        [10, "on", 60, 1],
        [20, "sostenuto", 1],
        [100, "off", 60],
        [200, "all"],
        [500, "on", 60, 1],
        [1000, "off", 60],
      ],
      2000,
    );
    return sum(r, 300) === "" && sum(r, 900) === "60" && sum(r, 1500) === "";
  },
  "pedal down twice changes nothing for later keys": () => {
    const r = play(
      { voices: 4 },
      [
        [10, "on", 60, 1],
        [20, "sostenuto", 1],
        [100, "off", 60],
        [200, "on", 64, 1],
        [500, "off", 64],
        [1500, "sostenuto", 0],
      ],
      2000,
    );
    return sum(r, 1000) === "60" && sum(r, 1800) === "";
  },
};
const bad = [];
for (const [k, f] of Object.entries(T)) {
  let ok = false,
    why = "";
  try {
    ok = f();
  } catch (e) {
    why = " (" + e.message.slice(0, 60) + ")";
  }
  if (!ok) bad.push(k + why);
}
// nothing old may change: random tunes against the rules as they were
const { play: was } = await import(path.resolve("ref", "api.mjs"));
let changed = 0;
for (let seed = 1; seed <= 60; seed++) {
  let s = seed * 7919;
  const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s / 2 ** 32),
    ev = [];
  let p = 0;
  for (let at = 50; at < 11000; at += 1 + Math.floor(r() * 500)) {
    const x = r(),
      n = 55 + Math.floor(r() * 7);
    ev.push(x < 0.5 ? [at, "on", n, r()] : x < 0.9 ? [at, "off", n] : x < 0.98 ? [at, "pedal", (p = 1 - p)] : [at, "all"]);
  }
  const set = { voices: 1 + (seed % 4), glide: seed % 3 ? 0 : 0.1 },
    a = play(set, ev, 12000),
    b = was(set, ev, 12000);
  let d = false;
  for (const k in a) a[k].forEach((x, v) => x.forEach((y, i) => (d ||= y !== b[k][v][i])));
  changed += d;
}
if (changed) bad.push(`old behaviour changed in ${changed} of 60 tunes`);
console.log(JSON.stringify({ passed: Object.keys(T).length + 1 - bad.length, of: Object.keys(T).length + 1, bad }));
