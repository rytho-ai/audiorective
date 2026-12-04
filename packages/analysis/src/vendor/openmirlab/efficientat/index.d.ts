/** Structural ORT subset: the consumer owns its runtime version and WASM setup. */
export interface TensorLike {readonly type:string;readonly dims:readonly number[];readonly data:unknown;dispose():void;}
export interface OrtLike {
  Tensor:new(type:'float32',data:Float32Array,dims:number[])=>TensorLike;
  InferenceSession:{create(bytes:Uint8Array,options:{executionProviders:string[]}):Promise<{
    readonly inputNames:readonly string[];readonly outputNames:readonly string[];
    run(feeds:Record<string,never>):Promise<Record<string,TensorLike>>;release():Promise<void>;
  }>;};
}
export interface Artifact {url:string;sha256:string;}
export interface Artifacts {model:Artifact;frontend:Artifact;labels:Artifact;mids:Artifact;}
export interface Progress {stage:'download'|'frontend'|'inference';asset?:keyof Artifacts;fraction:0|1;}
export interface Semantics {modelId:'mn04';scope:string;sampleRate:32000;scores:string;embedding:string;windowing:'none';timestamps:'not produced';}
export interface EfficientATResult {
  modelId:'mn04';scores:Float32Array;embedding:Float32Array;labels:string[];mids:string[];
  rankedTags:Array<{index:number;mid:string;label:string;score:number}>;
  artifactSha256:Record<keyof Artifacts,string>;
  audio:{sampleRate:32000;channels:1;inputSamples:number;inputDurationSeconds:number;modelSamples:number;paddingSamples:number;padToSeconds:number|null};
  semantics:Semantics;
}
export interface EfficientAT {
  readonly status:'idle'|'busy'|'ready';
  analyze(pcm32000:Float32Array,options?:{signal?:AbortSignal;padToSeconds?:number;onProgress?:(value:Progress)=>void}):Promise<EfficientATResult>;
  /** Releases resident resources; a later analyze call downloads and loads again. */
  dispose():Promise<void>;
}
export function createEfficientAT(options:{ort:OrtLike;artifacts?:Artifacts;fetch?:typeof globalThis.fetch;executionProviders?:string[];onProgress?:(value:Progress)=>void}):EfficientAT;
export function outputSemantics():Semantics;
export const SAMPLE_RATE:32000;
export const ARTIFACTS:Readonly<Artifacts>;
