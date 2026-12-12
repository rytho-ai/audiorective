// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const CAP_SRC = `
class P3Cap extends AudioWorkletProcessor {
  constructor(o){ super(); const n=o.processorOptions.n; this.a=new Float32Array(n); this.nq=Math.ceil(n/128); this.tw=new Float64Array(this.nq); this.fr=new Float64Array(this.nq); this.q=0; this.on=false; this.f0=-1; this.hasPerf=(typeof performance!=='undefined'&&performance.now)?1:0;
    this.port.onmessage=(e)=>{ const d=e.data; if(d.t==='start'){this.on=true;this.q=0;this.f0=-1;} else if(d.t==='stop'){this.on=false;} else if(d.t==='dump'){ const q=this.q; const a=this.a.slice(0,q*128), tw=this.tw.slice(0,q), fr=this.fr.slice(0,q); this.port.postMessage({t:'dump',id:d.id,a,tw,fr,q,hasPerf:this.hasPerf},[a.buffer,tw.buffer,fr.buffer]); this.a=new Float32Array(this.nq*128); this.tw=new Float64Array(this.nq); this.fr=new Float64Array(this.nq); this.q=0;} };
  }
  process(inp){ if(this.on && this.q<this.nq){ const x=inp[0]&&inp[0][0]; const b=this.q*128; if(x) this.a.set(x,b); this.tw[this.q]=this.hasPerf?performance.now():Date.now(); this.fr[this.q]=currentFrame; this.q++; } return true; }
}
registerProcessor('p3-cap',P3Cap);`;
  const ctx = window.__exam.app.ctx;
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([CAP_SRC], { type: "text/javascript" })));
  P3.cap = (src, seconds = 130) => {
    const n = new AudioWorkletNode(ctx, "p3-cap", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      processorOptions: { n: Math.ceil(seconds * 48000) },
    });
    src.connect(n);
    const z = new GainNode(ctx, { gain: 0 });
    n.connect(z);
    z.connect(ctx.destination); // keep pulled, silent
    let id = 0;
    return {
      node: n,
      start() {
        n.port.postMessage({ t: "start" });
      },
      stop() {
        n.port.postMessage({ t: "stop" });
      },
      dump() {
        return new Promise((res) => {
          const i = ++id;
          const h = (e) => {
            if (e.data.t === "dump" && e.data.id === i) {
              n.port.removeEventListener("message", h);
              res(e.data);
            }
          };
          n.port.addEventListener("message", h);
          n.port.start && n.port.start();
          n.port.postMessage({ t: "dump", id: i });
        });
      },
      off() {
        try {
          src.disconnect(n);
        } catch (e) {}
      },
    };
  };
  const app = window.__exam.app;
  P3.taps = { voices: app.processors.voices.voicesOut, drums: app.processors.voices.drumsOut, master: app.processors.master.output };
  return JSON.stringify({ keys: Object.keys(P3.taps).map((k) => [k, P3.taps[k] && P3.taps[k].constructor.name]) });
})();
