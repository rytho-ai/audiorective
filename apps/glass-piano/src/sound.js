// One stereo soundboard for the whole keyboard. Clock dates each strike and
// its release. Only the audio thread knows exactly when a queued key lifts.
import { AudioProcessor, registerWorklet } from "@audiorective/core";
// oxlint-disable-next-line import/default -- Vite loads the model as worklet source.
import model from "./piano-model.js?raw";
const source =
  model.replace(/^export /gm, "") +
  `
class Keyboard extends AudioWorkletProcessor {
 constructor(){
  super()
  this.keys=new Keys(sampleRate)
  this.pending=[]
  this.port.onmessage=({data:e})=>{
    if(e.type==="hush"){
      this.pending.length=0
      this.keys.event(e)
    } else if(e.type==="cancel"){
      this.pending=this.pending.filter(x=>x.id!==e.id)
      this.keys.event({type:"off",id:e.id})
    } else if(e.when==null) this.keys.event(e)
    else{
      e.frame=Math.round(e.when*sampleRate)
      let i=this.pending.length
      while(i&&this.pending[i-1].frame>e.frame)i--
      this.pending.splice(i,0,e)
    }
  }
 }
 process(_,outputs){
  const [left,right]=outputs[0], end=currentFrame+left.length
  let from=0
  while(this.pending.length && this.pending[0].frame<end){
    const e=this.pending.shift(), to=Math.max(from,e.frame-currentFrame)
    if(to>from)this.keys.processStereo(left,right,from,to)
    this.keys.event(e)
    if(e.type==="off")this.port.postMessage(e.id)
    from=to
  }
  this.keys.processStereo(left,right,from,left.length)
  return true
 }
}
registerProcessor("glass-piano",Keyboard);
`;

export class PianoSound extends AudioProcessor {
  static load(ctx) {
    return registerWorklet(ctx, "glass-piano", source);
  }
  constructor(ctx) {
    let node;
    super(ctx, ({ worklet }) => {
      node = worklet("glass-piano", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      return { latency: 0 };
    });
    this.node = node;
  }
  get output() {
    return this.node;
  }
  send(e) {
    this.node.port.postMessage(e);
  }
}
