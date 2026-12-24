#!/bin/bash
# usage: test/reaper.sh <REAPER folder> <output folder>. Runs test/reaper.lua in a private HOME, on a virtual screen and a dummy JACK device (48 kHz, 128 samples).
D=$(cd "$(dirname "$0")/.." && pwd); A=$1; O=$2; H=$O/home; mkdir -p "$H/.config/REAPER" "$H/.vst3"; rm -rf "$O/Media" "$O/go"; rm -f "$O"/*.wav "$O"/*.rpp "$O"/*.log
rm -rf "$H/.vst3/probe.vst3"; cp -r "$D/build/cmake/out/Audiorective Probe Synth.vst3" "$H/.vst3/"
node -e 'import(process.argv[1]+"/test/notes.mjs").then(({notes})=>{const on=new Map,o=[];for(const [a,n,v] of notes){if(v){if(!on.has(n))on.set(n,[]);on.get(n).push([a,v])}else{const [s,w]=on.get(n).shift();o.push([s,a,n,w])}}o.sort((x,y)=>x[0]-y[0]);require("fs").writeFileSync(process.argv[2]+"/notes.txt",o.map(x=>x.join(" ")).join("\n")+"\n")})' "$D" "$O"
printf '[REAPER]\nprojsrate=48000\nnewprojdo=0\nsplashautoclose=1\nrenderclosewhendone=4\nverchk=0\nlinux_audio_mode=0\n' > "$H/.config/REAPER/reaper.ini"
export JACK_DEFAULT_SERVER=vstprobe JACK_NO_AUDIO_RESERVATION=1
jackd -n vstprobe -r -d dummy -r 48000 -p 128 > "$O/jackd.txt" 2>&1 & JP=$!
Xvfb :78 -screen 0 1400x900x24 > /dev/null 2>&1 & XP=$!
sleep 1
(cd "$O" && HOME=$H XDG_CONFIG_HOME=$H/.config PROBE_OUT=$O DISPLAY=:78 timeout -s KILL 50 "$A/reaper" -newinst -nosplash "$D/test/reaper.lua" > "$O/std.log" 2>&1) & RP=$!
sleep 9; ${PY:-python3} - <<'P'
from Xlib import X, display
from Xlib.ext import xtest
import time
d = display.Display(":78"); xtest.fake_input(d, X.MotionNotify, x=488, y=395); d.sync(); time.sleep(.2)
for k in (X.ButtonPress, X.ButtonRelease): xtest.fake_input(d, k, 1); d.sync(); time.sleep(.1)
P
sleep 1; touch "$O/go"
for i in $(seq 100); do kill -0 $RP 2>/dev/null || break; [ $i = 12 ] && ffmpeg -loglevel error -y -f x11grab -video_size 1400x900 -i :78 -frames:v 1 "$O/s.png"; grep -q ^done "$O/reaper.log" 2>/dev/null && { sleep 1; break; }; sleep .5; done
kill $RP $XP $JP 2>/dev/null; pkill -KILL -f "$A/reaper" ; cat "$O/reaper.log"
