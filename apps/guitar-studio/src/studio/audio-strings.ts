import { AudioProcessor, registerWorklet } from "@audiorective/core";

// A modal plucked string: pick and pickup positions remove different harmonics.
// Keeping the oscillators alive lets fractional fret changes bend existing notes.
const SOURCE = `
class StudioStrings extends AudioWorkletProcessor {
 constructor() { super(); this.voices=Array.from({length:6},()=>({phase:0,hz:82,target:82,amp:0,age:0})); this.settings={pickup:.4,pluck:.23,damping:.3,mute:0};
 this.weights=new Float64Array(19);this.retune();
 this.queues=this.voices.map(()=>[]);
 this.port.onmessage=({data:m})=>{
 if(m.kind==='mute')this.queues.forEach(q=>q.length=0);
 if(!(m.when>currentTime))return this.apply(m);
 const q=this.queues[m.string];let i=q.length;while(i&&q[i-1].when>m.when)i--;q.splice(i,0,m);
 }; }
 apply(m){ if(m.kind==='set'){this.settings[m.key]=m.value;this.retune();}
 if(m.kind==='mute')this.voices.forEach(v=>v.release=true);
 if(m.kind==='pitch')this.voices[m.string].target=m.hz;
 if(m.kind==='pluck'){const v=this.voices[m.string];v.target=v.hz=m.hz;v.phase=0;v.amp=m.velocity*.45;v.age=0;v.release=false;}
 }
 retune(){
   const pick=.04+this.settings.pluck*.44, pickup=.04+this.settings.pickup*.42;
   for(let h=1;h<=18;h++)this.weights[h]=Math.sin(Math.PI*h*pick)*Math.sin(Math.PI*h*pickup)/Math.pow(h,1.1);
 }
 process(inputs,outputs){ const s=this.settings;
 for(let k=0;k<6;k++){const v=this.voices[k],q=this.queues[k],out=outputs[k][0];
 if(v.amp<1e-7&&!(q.length&&q[0].when*sampleRate<currentFrame+out.length)){out.fill(0);continue;}
 const fall=()=>Math.exp(-(0.6+s.damping*2+s.mute*28+(v.release?1200:0))/sampleRate);let release=fall();
 for(let i=0;i<out.length;i++){
 // A queued pluck or bend takes effect on its own sample, inside the block.
 while(q.length&&q[0].when*sampleRate<currentFrame+i+.5){this.apply(q.shift());release=fall();}
 v.hz+=(v.target-v.hz)*.003; v.phase=(v.phase+v.hz/sampleRate)%1;
 // The nth harmonic follows a sine recurrence and its envelope is decay^n.
 const decay=Math.exp(-v.age*(.28+s.damping*2+s.mute*16));
 const w=2*Math.PI*v.phase,twiceCos=2*Math.cos(w);
 let prev=0,sine=Math.sin(w),envelope=decay,y=0;
 for(let h=1;h<=18&&h*v.hz<sampleRate*.45;h++){
   y+=sine*this.weights[h]*envelope;
   const next=twiceCos*sine-prev;prev=sine;sine=next;envelope*=decay;
 }
 out[i]=y*v.amp;v.age+=1/sampleRate;v.amp*=release;
 } }return true; }
}registerProcessor('studio-strings',StudioStrings);`;

export class StudioStrings extends AudioProcessor<{}, {}> {
  readonly node: AudioWorkletNode;
  readonly outputs: GainNode[];
  static load(ctx: BaseAudioContext) {
    return registerWorklet(ctx, "studio-strings", SOURCE);
  }
  constructor(ctx: BaseAudioContext) {
    let node!: AudioWorkletNode;
    super(ctx, ({ worklet }) => {
      node = worklet("studio-strings", { numberOfInputs: 0, numberOfOutputs: 6, outputChannelCount: [1, 1, 1, 1, 1, 1] });
      return { latency: 0 };
    });
    this.node = node;
    this.outputs = Array.from({ length: 6 }, (_, i) => {
      const g = new GainNode(ctx);
      node.connect(g, i);
      return g;
    });
  }
  get output() {
    return this.outputs[0];
  }
  /** Applies at once. A pluck or pitch with `when` (AudioContext seconds) waits for that sample; a mute drops the ones still waiting. */
  send(message: object) {
    this.node.port.postMessage(message);
  }
}
