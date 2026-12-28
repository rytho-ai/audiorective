export function spirit() {
  const face = document.createElement("canvas");
  face.width = 26;
  face.height = 12;
  const g = face.getContext("2d");
  let x = 0.5,
    v = 0,
    prev = 0,
    held = false,
    release = -10,
    strain = 0,
    flow = 0,
    key = "";
  const eyes = {
    happy: ["01110", "11011", "10001"],
    open: ["0110", "1111", "1111", "1111", "0110"],
    wide: ["01110", "11011", "11011", "11011", "01110"],
    sleep: ["11111", "01110"],
    tight: ["11000", "01110", "00111", "01110", "11000"],
    angry: ["11000", "01111", "00111", "00110"],
    dizzy: ["11111", "10001", "10111", "10011", "11111"],
    shades: ["111111", "111111", "111111", "011110"],
  };
  const mouths = {
    smile: ["10001", "11111", "01110"],
    o: ["0110", "1111", "1111", "0110"],
    laugh: ["111111", "111111", "011110", "001100"],
    flat: ["1111"],
    frown: ["01110", "11011"],
    wave: ["01010", "10101"],
  };
  function stamp(pattern, left, top, mirror = false) {
    pattern.forEach((row, j) =>
      [...row].forEach((c, i) => {
        if (c === "1") g.fillRect(left + (mirror ? row.length - i - 1 : i), top + j, 1, 1);
      }),
    );
  }
  return function (t, id, hand, y, mix, D, R, power, playing, rate) {
    const dt = Math.min(0.09, t - prev);
    prev = t;
    const k = [1, 0.45, 1.34, 0.63, 1.6][id];
    flow += dt * k * (hand?.scratching ? hand.spin * 4 : (playing ? 1.38 : 0.77) * rate);
    if (hand) strain = Math.abs(hand.target) / R;
    if (!hand && held) release = t;
    held = !!hand;
    const since = t - release;
    const slope = (mix(y, x + 0.035) - mix(y, x - 0.035)) / (0.07 * D);
    const target = 0.5 + (hand?.shift || 0) * 1.5 + 0.095 * Math.sin(flow * 0.88);
    const downhill = Math.tanh(slope * 2.5);
    v += dt * ((target - x) * 9 * k + downhill * 1.42 * k - v * 4);
    x = Math.max(0.17, Math.min(0.83, x + v * dt));
    let eye = ["open", "sleep", "shades", "angry", "happy"][id],
      mouth = ["smile", "flat", "smile", "frown", "laugh"][id];
    let mood = "idle",
      look = 0;
    if (hand) {
      mood = strain > 0.95 ? "stretch" : "curious";
      look = Math.sign(hand.idx / 96 - x);
      eye = strain > 0.95 ? ["tight", "wide", "shades", "angry", "happy"][id] : "open";
      mouth = strain > 0.95 ? (id === 3 ? "frown" : "laugh") : "o";
    } else if (since < 0.35) {
      mood = "bounce";
      eye = "wide";
      mouth = "o";
    } else if (since < 1.3 && strain > 0.7) {
      mood = "dizzy";
      eye = "dizzy";
      mouth = "wave";
    } else if (since < 1.88) {
      mood = "rest";
      eye = "sleep";
      mouth = "smile";
    } else if (t % 3.7 < 0.13 && id !== 2) eye = "sleep";
    else if (power > 0.68 && id !== 1) mouth = "o";
    if (hand?.scratching && Math.abs(hand.spin) > 0.25) {
      eye = id === 2 ? "shades" : "wide";
      mouth = "o";
      look = Math.sign(hand.spin);
      mood = "scratch";
    }
    const state = [mood, id, eye, mouth, look].join();
    const changed = key !== state;
    if (changed) {
      key = state;
      g.clearRect(0, 0, 26, 12);
      g.fillStyle = "#ff749d";
      g.fillRect(0, 7, 5, 2);
      g.fillRect(21, 7, 5, 2);
      g.fillStyle = "#23143e";
      const e = eyes[eye],
        a = mouths[mouth];
      stamp(e, 3 + look, eye === "sleep" ? 5 : 2);
      stamp(e, 23 - e[0].length + look, eye === "sleep" ? 5 : 2, true);
      if (eye === "shades") g.fillRect(8, 2, 10, 1);
      stamp(a, Math.floor((26 - a[0].length) / 2), 6);
    }
    return { face, changed, x, flow, mood, arc: 0.53 + 0.06 * Math.sin(flow * 3) + power * 0.12 };
  };
}
