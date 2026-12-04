/** Native EfficientAT evaluation frontend for canonical mono 32 kHz PCM.
 * Preserve pre-emphasis, reflect framing, complex64 rounding and Kaldi log-mel math.
 * Reads: spectral.js and integrity-verified generated native frontend constants.
 */
import {fft} from './spectral.js';
const f=Math.fround;
function reflect(i,n){const p=2*(n-1);i=((i%p)+p)%p;return i<n?i:p-i;}
export function createFrontend(assets){
  if(assets.sample_rate!==32000||assets.n_fft!==1024||assets.hop!==320||assets.window?.length!==800||assets.mel?.length!==128)throw new Error('Invalid EfficientAT frontend contract');
  if(!assets.window.every(Number.isFinite)||!assets.mel.every(row=>Array.isArray(row)&&row.every(pair=>Array.isArray(pair)&&pair.length===2&&Number.isInteger(pair[0])&&pair[0]>=0&&pair[0]<=512&&Number.isFinite(pair[1]))))throw new Error('Invalid EfficientAT frontend values');
  return function frontend(audio){
    const n=audio.length-1,pre=new Float32Array(n),frames=1+Math.floor(n/320),mel=new Float32Array(128*frames);
    for(let i=0;i<n;i++)pre[i]=f(audio[i+1]+f(f(-0.97)*audio[i]));
    const frame=new Float32Array(1024),pow=new Float32Array(513);
    for(let t=0;t<frames;t++){
      frame.fill(0);const offset=t*320-512;
      for(let i=0;i<800;i++)frame[i+112]=f(pre[reflect(offset+i+112,n)]*assets.window[i]);
      const {real,imag}=fft(frame);
      for(let k=0;k<513;k++)pow[k]=f(f(real[k]*real[k])+f(imag[k]*imag[k]));
      for(let m=0;m<128;m++){
        let sum=0;for(const [k,w]of assets.mel[m])sum+=pow[k]*w;
        mel[m*frames+t]=f(f(f(Math.log(f(f(sum)+f(0.00001))))+f(4.5))/f(5));
      }
    }
    return {data:mel,frames};
  };
}
