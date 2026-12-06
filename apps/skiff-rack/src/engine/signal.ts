/**
 * The one signal convention of the whole rack (also written in the app README).
 *
 *  - Every cable carries a plain sample value. One volt is `V` sample units.
 *  - Audio is +-5 V, which is +-1.0 in samples, so a full-scale audio cable is full scale for the speakers.
 *  - Pitch is 1 V per octave, 0 V = C4. A pitch input of `v` volts multiplies the oscillator's own frequency by 2^v.
 *  - Gates and triggers are 0 V (low) and 10 V (high). A gate reads high above 1 V and low below 0.5 V (Schmitt trigger),
 *    so any source that crosses those levels triggers a module, not only the app's own sequencer.
 *  - Envelopes and other CV run 0..10 V.
 */
export const V = 0.2;
export const AUDIO_PEAK = 5 * V;
export const GATE_HIGH = 10 * V;
export const GATE_ON = 1 * V;
export const GATE_OFF = 0.5 * V;
export const C4_HZ = 261.6255653005986;

/** The same constants as a JavaScript prelude, put in front of every worklet source (worklets cannot import). */
export const MAX_VOICES = 8;
/** quanta per CPU report from a worklet: 188 quanta are 0.5 s at 48 kHz */
export const CPU_WINDOW = 188;

/**
 * The same constants as a JavaScript prelude, put in front of every worklet source (worklets cannot import), and `monoSum`.
 * It also wraps `registerProcessor` once per worklet scope so every processor times its own `process()` (see `RackModule.cpu`):
 *  - `monoSum(input, scratch)`: the SCOPE reads the sum of all the channels that reach an input (the voices of a polyphonic cable).
 */
export const WORKLET_PRELUDE = `const V=${V},GATE_HIGH=${GATE_HIGH},GATE_ON=${GATE_ON},GATE_OFF=${GATE_OFF},C4_HZ=${C4_HZ},MAXV=${MAX_VOICES};
function monoSum(input,scratch){const c=input.length;if(c===0)return undefined;if(c===1)return input[0];scratch.fill(0);for(let k=0;k<c;k++){const x=input[k];for(let i=0;i<x.length;i++)scratch[i]+=x[i]}return scratch}
if(!globalThis.__rackCpu){globalThis.__rackCpu=1;const reg=registerProcessor;globalThis.registerProcessor=function(name,Cls){reg(name,class extends Cls{constructor(o){super(o);this._cpuOn=!!(o&&o.processorOptions&&o.processorOptions.cpu);this._cpuN=0;this._cpuMs=0}process(a,b,c){if(!this._cpuOn)return super.process(a,b,c);const t=Date.now();const r=super.process(a,b,c);this._cpuMs+=Date.now()-t;if(++this._cpuN>=${CPU_WINDOW}){this.port.postMessage({cpu:{n:this._cpuN,ms:this._cpuMs}});this._cpuN=0;this._cpuMs=0}return r}})}}
`;
