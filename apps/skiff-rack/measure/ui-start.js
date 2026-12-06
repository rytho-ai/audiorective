(async () => {
  const r = rack,
    ctx = r.engine.ctx;
  window.__ev = [];
  if (!window.__wrapped) {
    const o = r.store.dispatch.bind(r.store);
    r.store.dispatch = (c) => {
      const t = ctx.currentTime;
      const res = o(c);
      window.__ev.push({ type: c.type, t, ok: res.ok, why: res.why || "" });
      return res;
    };
    window.__wrapped = true;
  }
  await r.capture.start();
  return "recording";
})();
