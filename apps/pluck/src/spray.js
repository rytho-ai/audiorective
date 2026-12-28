// Count full strokes, ignoring tiny reversals and slow drags.
export function strokes() {
  let edge, dir, at, count;
  function reset(x, t) {
    edge = x;
    at = t;
    dir = count = 0;
  }
  function move(x, t, width) {
    if (t - at > 400) {
      reset(x, t);
      return false;
    }
    const distance = x - edge;
    if (dir * distance > 0) {
      edge = x;
      return false;
    }
    if (Math.abs(distance) < Math.min(64, width * 0.13)) return false;
    dir = Math.sign(distance);
    edge = x;
    at = t;
    return ++count >= 3;
  }
  return { reset, move };
}
export function spray(canvas) {
  const ctx = canvas.getContext("2d"),
    meter = strokes();
  let budget = 0,
    start = -Infinity,
    where = 0.5,
    drops = [],
    last = 0,
    loss = 0;
  function begin(e) {
    meter.reset(e.clientX, e.timeStamp);
  }
  function move(e, hand, width) {
    if (!hand.scratching || !meter.move(e.clientX, e.timeStamp, width)) return;
    start = performance.now();
    where = hand.u;
  }
  function frame(ms, { W, H, L, D, R, m, y, mix }) {
    const dt = Math.min(0.05, (ms - last) / 1000);
    last = ms;
    const live = ms - start < 850;
    if (!live && !drops.length && !loss) return 0;
    loss = Math.max(0, Math.min(0.42, loss + dt * (live ? 0.78 : -0.24)));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    ctx.clearRect(0, 0, W, H);
    const unit = Math.max(2, Math.round(R / 15));
    if (live) {
      const x = L + where * D,
        h = H / 2 + mix(y, where) + R * 0.88;
      budget += dt * 84;
      for (; budget >= 1; budget--)
        drops.push({
          x,
          y: h,
          vx: (Math.random() - 0.5) * R * 6,
          vy: Math.random() * 90,
          r: unit * (1 + Math.floor(Math.random() * 2)),
          color: m[1],
        });
    }
    drops = drops.filter((d) => d.y < H + 20);
    for (const d of drops) {
      d.vy += 940 * dt;
      d.y += d.vy * dt;
      d.x += d.vx * dt;
      const x = Math.round(d.x),
        h = Math.round(d.y),
        r = d.r;
      ctx.fillStyle = "#392256";
      ctx.fillRect(x - r - 1, h - r - 1, r * 2 + 2, r * 3 + 2);
      ctx.fillStyle = d.color;
      ctx.fillRect(x - r, h - r, r * 2, r * 3);
      ctx.fillStyle = "#fff";
      ctx.fillRect(x - r, h - r, unit, unit);
    }
    canvas.dataset.leak = live ? "spray" : loss ? "refill" : "full";
    return loss;
  }
  return { begin, move, frame };
}
