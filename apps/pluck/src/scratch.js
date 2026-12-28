export function scratch(player, canvas, engine) {
  let grab = null,
    slide = 0,
    velocity = 0,
    last = performance.now();
  function begin(e, width) {
    engine.resume();
    const x = e.clientX;
    grab = {
      x,
      start: x,
      y: e.clientY,
      scale: Math.min(280, Math.max(105, width * 0.26)),
      mode: "hold",
      goal: player.positionAt(),
      lastMove: performance.now(),
    };
    player.scrub(0);
  }
  function move(e, hand) {
    if (!grab) return;
    const dx = e.clientX - grab.x,
      distance = Math.abs(e.clientX - grab.start),
      dy = Math.abs(e.clientY - grab.y);
    if (grab.mode === "hold" && dy > 6 && dy > distance) {
      grab.mode = "pull";
      player.scrub(null);
      if (!player.cells.playing.value) player.play();
    }
    if (grab.mode !== "scratch" && distance > (grab.mode === "pull" ? Math.max(16, dy * 0.25) : 6)) {
      grab.mode = "scratch";
      grab.goal = player.positionAt();
    }
    if (grab.mode === "scratch" && dx) {
      const pitch = 1 - 0.46 * Math.tanh(hand.target / (canvas.clientHeight * 0.2));
      grab.goal = Math.min(player.duration, Math.max(0, grab.goal + (dx * pitch) / grab.scale));
      grab.lastMove = performance.now();
    }
    hand.scratching = grab.mode === "scratch";
    grab.x = e.clientX;
  }
  function end(cancel) {
    if (!grab) return;
    player.scrub(null);
    if (!cancel && !player.cells.playing.value) player.play();
    grab = null;
  }
  function tick(ms, hand, rate, width) {
    const dt = Math.max(0.001, Math.min(0.08, (ms - last) / 1000));
    last = ms;
    let speed = rate;
    if (grab && grab.mode !== "pull") {
      const diff = grab.goal - player.positionAt();
      speed =
        grab.mode === "hold" || Math.abs(diff) < 0.003 || ms - grab.lastMove > 130 ? 0 : Math.max(-4, Math.min(4, diff / Math.max(0.043, dt * 1.1)));
      player.scrub(speed);
      if (!speed) grab.goal = player.positionAt();
      hand.scratching = true;
      hand.spin = speed;
      velocity = (speed * grab.scale) / width;
      slide += velocity * dt;
    } else {
      velocity += (-slide * 105 - velocity * 17) * dt;
      slide += velocity * dt;
      if (hand) hand.scratching = false;
    }
    if (hand) hand.shift = slide;
    return { speed, slide, mode: grab?.mode };
  }
  return { begin, move, end, tick };
}
