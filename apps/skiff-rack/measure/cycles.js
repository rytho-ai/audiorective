window.__cyc = null;
(async () => {
  const r = rack,
    sleep = (ms) => new Promise((x) => setTimeout(x, ms));
  const types = ["vco", "vcf", "env", "vca", "echo", "out", "seq"];
  const inJack = { vco: "voct", vcf: "in", env: "gate", vca: "in", echo: "in", out: "l", seq: "clock" };
  const res = [];
  for (let i = 0; i < 20; i++) {
    const t = types[i % types.length];
    const a = r.store.dispatch({ type: "addModule", moduleType: t });
    if (!a.ok) {
      res.push("add failed " + t + " " + a.why);
      continue;
    }
    const c = r.store.dispatch({ type: "connect", from: { module: "m1", jack: "cv" }, to: { module: a.id, jack: inJack[t] } });
    await sleep(150);
    r.store.dispatch({ type: "removeModule", id: a.id });
    await sleep(60);
  }
  return res;
})().then(
  (x) => (window.__cyc = JSON.stringify(x)),
  (e) => (window.__cyc = "ERR " + e),
);
("started");
