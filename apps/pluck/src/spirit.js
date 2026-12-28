function pixelPortrait(g) {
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
  return (eye, mouth, look) => {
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
  };
}
function glassPortrait(g) {
  g.scale(10, 10);
  function oval(x, y, w, h, color) {
    g.fillStyle = color;
    g.beginPath();
    g.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    g.fill();
  }
  function portrait(eye, mouth, look) {
    const ink = "#071422";
    g.clearRect(0, 0, 26, 12);
    g.lineWidth = 0.97;
    g.strokeStyle = ink;
    g.lineCap = "round";
    g.lineJoin = "round";
    for (const side of [-1, 1]) {
      g.save();
      g.translate(13 + side * 6.7 + look * 0.87, 5);
      g.scale(-side, 1);
      const cheek = g.createRadialGradient(-1, 2.8, 0, -1, 2.8, 2.9);
      cheek.addColorStop(0, "#ff9e9ac9");
      cheek.addColorStop(1, "#ff849000");
      oval(-1, 2.8, 3, 1.23, cheek);
      if (eye === "tight" || eye === "sleep" || eye === "happy" || eye === "angry") {
        const dy = eye === "happy" ? -2 : eye === "sleep" ? 1 : 0;
        g.beginPath();
        g.moveTo(-1.8, eye === "tight" ? -1.7 : eye === "angry" ? -1 : 0);
        g.quadraticCurveTo(0, dy, 1.8, eye === "angry" ? 1 : 0);
        if (eye === "tight") g.lineTo(-1.8, 1.5);
        g.stroke();
      } else if (eye === "dizzy") {
        g.beginPath();
        for (let a = 0; a < 11; a += 0.08) g.lineTo(0.18 * a * Math.cos(a), 0.18 * a * Math.sin(a));
        g.stroke();
      } else {
        const w = eye === "wide" ? 2.35 : eye === "shades" ? 3.5 : 1.56;
        oval(0, 0, w, 2.25, ink);
        oval(-w * 0.27, -1, 0.54, 0.46, "white");
        oval(0.4, 1, 0.31, 0.27, "#7fa4be");
      }
      g.restore();
    }
    if (eye === "shades") g.fillRect(7, 4, 12, 1);
    if (mouth === "o") oval(13, 8, 1.1, 1.35, ink);
    else {
      g.beginPath();
      g.moveTo(10.9, 7.4);
      if (mouth === "wave") g.bezierCurveTo(12, 4.3, 14, 10.4, 15.1, 7.4);
      else g.quadraticCurveTo(13, mouth === "flat" ? 7.4 : mouth === "frown" ? 4.8 : 10.6, 15.1, 7.4);
      g.stroke();
      if (mouth === "laugh") g.fill();
    }
  }
  return portrait;
}
export function spirit() {
  const pixelFace = document.createElement("canvas"),
    glassFace = document.createElement("canvas");
  pixelFace.width = 26;
  pixelFace.height = 12;
  glassFace.width = 260;
  glassFace.height = 120;
  const paintPixel = pixelPortrait(pixelFace.getContext("2d")),
    paintGlass = glassPortrait(glassFace.getContext("2d"));
  let x = 0.5,
    v = 0,
    prev = 0,
    held = false,
    release = -10,
    strain = 0,
    flow = 0,
    key = "";
  return function (t, id, hand, y, mix, D, R, power, playing, rate, pixel) {
    const face = pixel ? pixelFace : glassFace;
    const portrait = pixel ? paintPixel : paintGlass;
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
    const state = [pixel, mood, id, eye, mouth, look].join();
    const changed = key !== state;
    if (changed) {
      key = state;
      portrait(eye, mouth, look);
    }
    return { face, changed, x, flow, mood, arc: 0.53 + 0.06 * Math.sin(flow * 3) + power * 0.12 };
  };
}
