export function stage(canvas) {
  const g = canvas.getContext("2d");
  return {
    resize(w, h, d, pixel) {
      if (pixel) d = w < 600 ? 0.62 : 0.34;
      canvas.width = w * d;
      canvas.height = h * d;
      g.setTransform(d, 0, 0, d, 0, 0);
    },
    draw({ t, p, W, H, D, L, R, m, power, wave, y, water, mix, flow, id, slide, pet }) {
      const clamp = (x, l, h) => Math.max(l, Math.min(h, x));
      const grad = (a, b, stops) => {
        let f = g.createLinearGradient(0, a, 0, b);
        for (const [x, c] of stops) f.addColorStop(x, c);
        return f;
      };
      function cap(x, dir) {
        g.save();
        g.translate(x, H / 2);
        g.scale(dir, 1);
        const metal = grad(
          -R * 1.17,
          R * 1.17,
          pet
            ? [
                [0, "#33205e"],
                [0.18, "#fff2ca"],
                [0.28, "#ffb6cb"],
                [0.59, "#fc87b7"],
                [0.78, "#c056a6"],
                [1, "#342054"],
              ]
            : [
                [0, "#13171e"],
                [0.035, "#a2abba"],
                [0.09, "#303e4a"],
                [0.19, "#828b96"],
                [0.29, "#363c43"],
                [0.49, "#181b21"],
                [0.71, "#06090d"],
                [0.88, "#333840"],
                [0.96, "#626974"],
                [1, "#11151c"],
              ],
        );
        function ring(a, w, r, c) {
          g.fillStyle = c;
          g.beginPath();
          g.roundRect(a, -r, w, r * 2, Math.min(4, w / 3));
          g.fill();
        }
        ring(-L - 2, L + 3, R * 0.78, metal);
        ring(-L * 0.67, L * 0.72, R * 1.01, "#050609");
        ring(-L * 0.65, L * 0.54, R * 1.17, metal);
        for (let i = 0; i < 9; i++) ring(-L * (0.61 - i * 0.047), 1, R * 1.12, "#0005");
        ring(-L * 0.13, L * 0.21, R * 1.09, metal);
        ring(-L * 0.16, Math.max(2, L * 0.028), R * 1.04, m[1]);
        ring(L * 0.06, 1, R, "#ffffff80");
        g.restore();
      }

      g.clearRect(0, 0, W, H);
      const hue = m[2],
        sat = id === 2 ? 13 : 96,
        col = (l, a = 1) => "hsla(" + hue + "," + sat + "%," + l + "%," + a + ")";
      const n = Math.floor(D / 1.25),
        points = [];
      for (let i = 0; i <= n; i++) {
        const u = i / n,
          x = L + D * u,
          h = mix(y, u),
          slope = (mix(y, u + 0.012) - mix(y, u - 0.012)) / (0.024 * D);
        const r = R / Math.pow(1 + slope * slope, 0.15);
        const w = wave[Math.floor(((((u - slide) % 1) + 1) % 1) * (wave.length - 1))] || 0;
        const swirl = 0.105 * Math.sin(u * 18 - flow * 2) + 0.062 * Math.sin(u * 33 + flow * 2.6);
        const raw = clamp(0.25 - w * (0.79 + power * 0.5) + swirl + Math.tanh((mix(water, u) - h * 0.35) / R) * 0.49, -0.88, 0.84);
        let level = raw;
        if (pet) {
          const dist = (Math.abs(u - pet.x) * D) / R;
          level += (-pet.arc + 0.18 * dist * dist - raw) * Math.exp(-((dist / 1.24) ** 6));
        }
        points.push({ x, y: H / 2 + h, r, level });
      }
      function line(f, c, width, blur = 0) {
        g.beginPath();
        for (const a of points) g.lineTo(a.x, a.y + a.r * f(a));
        g.strokeStyle = c;
        g.lineWidth = width;
        g.shadowColor = m[1];
        g.shadowBlur = blur;
        g.stroke();
        g.shadowBlur = 0;
      }
      function band(top, bot, c) {
        g.beginPath();
        for (const a of points) g.lineTo(a.x, a.y + a.r * top(a));
        for (let i = n; i >= 0; i--) {
          const a = points[i];
          g.lineTo(a.x, a.y + a.r * bot(a));
        }
        g.fillStyle = c;
        g.fill();
      }
      line(() => 0.19, col(44, 0.22), R * 1.46, 36);
      band(
        () => -1,
        () => 1,
        "#101621",
      );
      band(
        () => -0.96,
        () => 0.96,
        col(65, 0.09),
      );
      for (let i = 0; i < 13; i++) {
        const a = i / 13,
          b = (i + 1.2) / 13;
        band(
          () => -1 + a * 0.74,
          () => -1 + b * 0.74,
          col(88, 0.23 * (1 - a) ** 2),
        );
      }
      band(
        (a) => a.level,
        () => 0.92,
        col(32),
      );
      for (let i = 0; i < 28; i++) {
        const a = i / 28,
          b = (i + 1.35) / 28;
        const light = 46 - 24 * Math.sin(a * Math.PI * 1.52) + 14 * Math.exp(-((a - 0.81) ** 2) / 0.012);
        band(
          (q) => q.level + (0.92 - q.level) * a,
          (q) => q.level + (0.92 - q.level) * b,
          col(light, 0.85),
        );
      }
      line((a) => a.level, col(64, 0.88), 3, 8);
      line((a) => a.level, "#ffffffbd", 0.9);
      g.fillStyle = "#ffffff83";
      for (let i = 0; i < 95; i++) {
        const a = points[Math.floor(n * ((((i * 0.618 + flow * 0.075) % 1) + 1) % 1))];
        const z = (i * 0.387 + t * m[5] * (0.05 + 0.01 * (i % 7))) % 1;
        g.globalAlpha = Math.sin(z * Math.PI) * 0.78;
        g.beginPath();
        g.arc(a.x, a.y + a.r * (0.88 - (0.88 - a.level) * z), ((0.45 + (i % 5) * 0.25) * R) / 44, 0, 7);
        g.fill();
      }
      g.globalAlpha = 1;
      line(() => -1, "#e9faffaa", 1.3);
      line(() => -0.94, "#dff5ff45", 2);
      line(() => -0.74, "#faffff48", R * 0.11);
      line(() => -0.79, "#ffffffad", 1.2);
      line(() => -0.53, "#ffffff18", R * 0.15);
      line(() => 0.91, col(87, 0.75), 1.8);
      line(() => 0.98, "#d5f3ff88", 1);
      line(() => 0.75, "#ffffff29", R * 0.065);
      const a = points[Math.floor(p * n)];
      g.shadowColor = m[1];
      g.shadowBlur = 12;
      g.fillStyle = "white";
      g.fillRect(a.x - 1, a.y - a.r, 2, 2 * a.r);
      g.beginPath();
      g.arc(a.x, a.y + a.level * a.r, 4, 0, 7);
      g.fill();
      g.shadowBlur = 0;
      if (pet) {
        g.imageSmoothingEnabled = false;
        for (let i = 0; i < 26; i++) {
          const q = points[Math.round(n * (pet.x + ((i - 12.5) * R * 0.067) / D))];
          if (q) g.drawImage(pet.face, i, 0, 1, 12, q.x - R * 0.034, q.y - 0.29 * q.r, R * 0.067 + 1, 0.87 * q.r);
        }
      }
      cap(L, 1);
      cap(W - L, -1);
    },
  };
}
