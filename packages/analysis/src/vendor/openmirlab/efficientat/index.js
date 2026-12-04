/** Standalone EfficientAT mn04 browser entry with package-owned native DSP.
 * A caller supplies ORT/WASM setup; this entry owns integrity, reuse and disposal.
 * Reads: artifacts.js, frontend.js; no Python, DOM, Node or consumer-specific types.
 */
import {ARTIFACTS} from './artifacts.js';
import {createFrontend} from './frontend.js';
export {ARTIFACTS};
export const SAMPLE_RATE=32000;
const ASSET_KEYS=['model','frontend','labels','mids'];
const SHA=/^[0-9a-f]{64}$/i;
const SEMANTICS=Object.freeze({modelId:'mn04',scope:'whole supplied input including explicit right padding',sampleRate:32000,
  scores:'527 independent sigmoid outputs in Google AudioSet MID CSV order; not calibrated confidence',
  embedding:'384 unnormalized pooled backbone features; not text aligned',windowing:'none',timestamps:'not produced'});
export function outputSemantics(){return {...SEMANTICS};}
function abort(signal){if(signal?.aborted)throw new DOMException('Analysis aborted','AbortError');}
function roundHalfEven(x){const lo=Math.floor(x),frac=x-lo;return frac<.5?lo:frac>.5?lo+1:lo%2?lo+1:lo;}
function validateArtifacts(assets){
  if(!assets)throw new TypeError('Supply the complete verified artifact manifest');
  for(const key of ASSET_KEYS)if(!assets[key]||typeof assets[key].url!=='string'||!assets[key].url||!SHA.test(assets[key].sha256??''))throw new TypeError(`Artifact ${key} requires URL and matching SHA-256`);
  return Object.fromEntries(ASSET_KEYS.map(key=>[key,Object.freeze({...assets[key]})]));
}
function prepare(audio,padToSeconds){
  if(!(audio instanceof Float32Array)||!audio.length)throw new TypeError('audio must be nonempty Float32Array mono PCM at 32000 Hz');
  for(const sample of audio)if(!Number.isFinite(sample))throw new TypeError('audio must be finite');
  let samples=audio.length;
  if(padToSeconds!==undefined){
    if(typeof padToSeconds!=='number'||!Number.isFinite(padToSeconds)||padToSeconds<=0)throw new TypeError('padToSeconds must be positive and finite');
    samples=roundHalfEven(padToSeconds*SAMPLE_RATE);
    if(!Number.isSafeInteger(samples)||samples<audio.length)throw new RangeError('padToSeconds is shorter than input or not representable');
  }
  if(samples<=513)throw new RangeError('Audio is too short for native frontend; pad explicitly');
  if(samples===audio.length)return audio;
  const pcm=new Float32Array(samples);pcm.set(audio);return pcm;
}
function copyOutput(output,width,name){
  if(output?.type!=='float32'||output.dims?.length!==2||output.dims[0]!==1||output.dims[1]!==width||!(output.data instanceof Float32Array)||output.data.length!==width)throw new Error(`Invalid EfficientAT ${name} tensor`);
  const result=new Float32Array(output.data);
  for(const x of result)if(!Number.isFinite(x))throw new Error(`Nonfinite EfficientAT ${name}`);
  if(name==='scores')for(const x of result)if(x<0||x>1)throw new Error('EfficientAT scores must be sigmoid values');
  return result;
}
export function createEfficientAT({ort,artifacts=ARTIFACTS,fetch:fetchAsset=globalThis.fetch,executionProviders=['wasm'],onProgress}={}){
  if(typeof ort?.InferenceSession?.create!=='function'||typeof ort?.Tensor!=='function')throw new TypeError('Pass the caller-owned onnxruntime-web module as ort');
  if(typeof fetchAsset!=='function')throw new TypeError('fetch must be a function');
  if(!Array.isArray(executionProviders)||!executionProviders.length||!executionProviders.every(x=>typeof x==='string'&&x.length>0))throw new TypeError('executionProviders must be nonempty provider names');
  if(onProgress!==undefined&&typeof onProgress!=='function')throw new TypeError('onProgress must be a function');
  const config=validateArtifacts(artifacts),providers=[...executionProviders];
  let session=null,frontend=null,labels=null,mids=null,busy=false;
  async function read(key,signal,progress){
    progress?.({stage:'download',asset:key,fraction:0});abort(signal);
    const response=await fetchAsset(config[key].url,{signal});
    if(!response.ok)throw new Error(`EfficientAT ${key} download failed: HTTP ${response.status}`);
    const bytes=await response.arrayBuffer();abort(signal);
    if(!globalThis.crypto?.subtle)throw new Error('SHA-256 requires Web Crypto (HTTPS or localhost)');
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    const actual=[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
    if(actual!==config[key].sha256.toLowerCase())throw new Error(`EfficientAT ${key} SHA-256 mismatch`);
    abort(signal);progress?.({stage:'download',asset:key,fraction:1});return bytes;
  }
  async function load(signal,progress){
    const model=await read('model',signal,progress);
    const decode=bytes=>JSON.parse(new TextDecoder().decode(bytes));
    const nextFrontend=createFrontend(decode(await read('frontend',signal,progress)));
    const nextLabels=decode(await read('labels',signal,progress)),nextMids=decode(await read('mids',signal,progress));
    if(nextLabels.length!==527||nextMids.length!==527||!nextLabels.every(x=>typeof x==='string')||!nextMids.every(x=>typeof x==='string')||new Set(nextMids).size!==527)throw new Error('Invalid AudioSet labels/MIDs');
    abort(signal);const created=await ort.InferenceSession.create(new Uint8Array(model),{executionProviders:providers});
    try{
      abort(signal);
      if(created.inputNames.length!==1||created.inputNames[0]!=='mel'||created.outputNames.length!==2||created.outputNames[0]!=='scores'||created.outputNames[1]!=='embedding')throw new Error('EfficientAT model must expose mel -> scores, embedding');
      session=created;frontend=nextFrontend;labels=Object.freeze([...nextLabels]);mids=Object.freeze([...nextMids]);
    }catch(error){await created.release();throw error;}
  }
  return {
    get status(){return busy?'busy':session?'ready':'idle';},
    async analyze(audio,{signal,padToSeconds,onProgress:progress=onProgress}={}){
      if(busy)throw new Error('EfficientAT is busy; serialize analyze and dispose calls');
      if(progress!==undefined&&typeof progress!=='function')throw new TypeError('onProgress must be a function');
      const pcm=prepare(audio,padToSeconds);busy=true;let input,outputs;
      try{
        abort(signal);if(!session)await load(signal,progress);abort(signal);
        progress?.({stage:'frontend',fraction:0});abort(signal);const mel=frontend(pcm);abort(signal);
        progress?.({stage:'frontend',fraction:1});abort(signal);
        input=new ort.Tensor('float32',mel.data,[1,128,mel.frames]);
        progress?.({stage:'inference',fraction:0});abort(signal);
        outputs=await session.run({mel:input});abort(signal);
        const scores=copyOutput(outputs.scores,527,'scores'),embedding=copyOutput(outputs.embedding,384,'embedding');
        const rankedTags=Array.from(scores,(_,index)=>index).sort((a,b)=>scores[b]-scores[a]||a-b).map(index=>({index,mid:mids[index],label:labels[index],score:scores[index]}));
        progress?.({stage:'inference',fraction:1});abort(signal);
        return {modelId:'mn04',scores,embedding,labels:[...labels],mids:[...mids],rankedTags,
          artifactSha256:Object.fromEntries(ASSET_KEYS.map(key=>[key,config[key].sha256.toLowerCase()])),
          audio:{sampleRate:SAMPLE_RATE,channels:1,inputSamples:audio.length,inputDurationSeconds:audio.length/SAMPLE_RATE,modelSamples:pcm.length,paddingSamples:pcm.length-audio.length,padToSeconds:padToSeconds??null},
          semantics:outputSemantics()};
      }finally{input?.dispose?.();if(outputs)for(const output of Object.values(outputs))output?.dispose?.();busy=false;}
    },
    async dispose(){
      if(busy)throw new Error('EfficientAT is busy; serialize analyze and dispose calls');
      busy=true;const previous=session;session=frontend=labels=mids=null;
      try{if(previous)await previous.release();}finally{busy=false;}
    },
  };
}
