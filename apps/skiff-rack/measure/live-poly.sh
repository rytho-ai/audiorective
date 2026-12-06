#!/bin/bash
# P4 live polyphony check with real keys (CDP key events) and the OUT capture: hold 8 keys, release one, read the spectra.
# Needs the dev server on :5394 and the agent-browser session modrack-p4. Prints the pitches found before and after the release.
S="agent-browser --session modrack-p4"
D="$(cd "$(dirname "$0")" && pwd)"
$S open http://127.0.0.1:5394/ >/dev/null 2>&1; sleep 1.5
$S click "#tb-run" >/dev/null 2>&1; sleep 0.5
$S eval "window.POLY_VOICES=8; window.POLY_WAVE='sin'; $(cat $D/setup-poly.js)" >/dev/null
$S eval "window.__ev=[]; document.addEventListener('keydown',e=>__ev.push(['d',e.key,rack.engine.ctx.currentTime]),true); document.addEventListener('keyup',e=>__ev.push(['u',e.key,rack.engine.ctx.currentTime]),true); 'ok'" >/dev/null
$S eval "rack.capture.start().then(()=>'rec')" | tail -1
node $D/cdp4.mjs '[["keydown","a"],["wait",40],["keydown","s"],["wait",40],["keydown","d"],["wait",40],["keydown","f"],["wait",40],["keydown","g"],["wait",40],["keydown","h"],["wait",40],["keydown","j"],["wait",40],["keydown","k"],["wait",1800],["eval","JSON.stringify({gated:rack.engine.modules.get(\"m1\").gatedMask,held:rack.player.held})"],["keyup","d"],["wait",3000]]'
$S eval "(async()=>{const dsp=await import('/src/measure/dsp.ts');const take=await rack.capture.stop();const fs=take.sampleRate,x=take.channels[0],t0=take.startTime;const rel=__ev.find(e=>e[0]=='u'&&e[1]=='d')[2];const n=1<<16,win=dsp.bh(n);const at=t=>Math.round((t-t0)*fs);const pk=(s)=>{const m=dsp.spectrum(x,s,n,win);const top=Math.max(...Array.from(m));const out=[];for(let k=2;k<m.length-2;k++){if(m[k]<m[k-1]||m[k]<m[k+1]||m[k]<=m[k-2]||m[k]<=m[k+2])continue;const d=20*Math.log10(m[k]/top);if(d>-45){const a=Math.log(m[k-1]),b=Math.log(m[k]),c=Math.log(m[k+1]);out.push([+(((k+0.5*(a-c)/(a-2*b+c))*fs/n).toFixed(1)),+d.toFixed(1)])}}return out.sort((p,q)=>q[1]-p[1]).slice(0,14).sort((p,q)=>p[0]-q[0])};const before=pk(at(rel-1.3));const after=pk(at(rel+0.8));return JSON.stringify({seconds:x.length/fs,releaseAt:+(rel-t0).toFixed(2),before,after})})()" | tail -1
$S console 2>&1 | grep -i "error" | head
