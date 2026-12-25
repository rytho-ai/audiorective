# Change to make

The rules file turns key strokes into pitch, gate, velocity and trigger for each voice of a synthesizer. Read it first. Then add two things. Everything else must behave exactly as before.

**1. Legato.** A setting `legato`, 0 or 1, 0 at the start, that counts only when there is one voice. With it on, striking a key while another key sounds moves the pitch at once (gliding when glide is set): the gate stays high, no 4 ms wait, no trigger, and the velocity stays that of the first key. The first key of a phrase starts as before. Striking the very key that sounds is a normal strike.

**2. Sostenuto.** The middle pedal: `setSostenuto(state, down)`, down 1 or 0. Keys that are physically down when it goes down keep sounding after they are let go, until it comes up. Keys struck afterwards are not affected by it, and neither is a key that at that moment only sounds because the sustain pedal keeps it. If a key it keeps is struck again and let go again while it is still down, it is still kept. A key sounds as long as the finger, the sustain pedal or this pedal keeps it. When it comes up, the keys it alone kept stop, in the order they were let go. "All notes off" ends everything and forgets what both pedals kept. It works with one voice (where the notes stack) and with several.

The file is turned into C by a small converter, so stay within the kind of code that is there: numbers and arrays, `for`, `while`, `if`, calls of functions in the file; no objects made, no closures, no strings.

`node test.mjs` checks what worked before; add checks of your own for the new behaviour. When done, reply with one paragraph.
