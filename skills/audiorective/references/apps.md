# App implementation index

Choose an interaction below. Read **How it works** in that README for the signal path, then open the pattern and follow its source links relative to the README. Check which part the package owns before adapting local code. A link to `../../docs/<guide>.md` in a repository README maps to `references/<guide>.md` in an installed skill. Use public package imports in your own app.

For example, to preview a track privately, open [DJ Booth](./apps/dj-booth/README.md), trace the branch in [Strip](./apps/dj-booth/src/engine/strip.ts), the main mix in [createDjEngine](./apps/dj-booth/src/engine/engine.ts) and the device output in [createPhones](./apps/dj-booth/src/engine/phones.ts). Check the [headphone routing example](./effects-mixing.md#headphone-cue-a-second-output-device) before adapting it.

- [DJ Booth](./apps/dj-booth/README.md) — Line up the downbeats · Scratch at the speed of your hand · Show what the EQ controls · Preview the next track privately · Record a long set in chunks
- [Glass Piano](./apps/glass-piano/README.md) — Cover a keyboard with fewer samples · Let the pedal outlive a key press · Keep a duet in time across slow frames
- [Music Pinball](./apps/music-pinball/README.md) — Catch collisions between frames · Make hard hits sound different · Loop the hits independently of the ball
- [Sound Loom](./apps/sound-loom/README.md) — Let the song draw the pattern · Accelerate independently of the keyboard · Make one material control sound and texture
- [Guitar Studio](./apps/guitar-studio/README.md) — Bend a ringing string · Move a microphone across a speaker · Rebuild a pedal from its settings
- [Singing Garden](./apps/singing-garden/README.md) — Move a singer without changing the tune · Keep the choir together · Animate a note when it sounds
- [DAW Studio](./apps/daw-studio/README.md) — Sync the playhead with what listeners hear · Turn live loops into an editable arrangement · Preview timing edits as you drag · Keep the last good take recoverable · Make agent actions visible to the musician
- [Slab Sampler](./apps/slab-sampler/README.md) — Recover a riff after playing it · Find slice points in a drum loop · Restore a kit and its performance
- [Skiff Rack](./apps/skiff-rack/README.md) — Let a cable carry a chord · Undo a knob turn in one step · Validate a patch before connecting it
- [Draw Synth](./apps/draw-synth/README.md) — Turn a drawing into a playable waveform · Edit one harmonic without redrawing the wave · Change the sound of a held note
- [Auto Pitch](./apps/auto-pitch/README.md) — Choose a note from a scale · Keep vibrato in a corrected phrase · Measure the delay introduced by an effect
- [Rhythm Game](./apps/rhythm-game/README.md) — Generate two games from one score · Judge the tap against what the player heard · Calibrate with a series of taps
- [Earshot Gallery](./apps/earshot-gallery/README.md) — Move a sound with its object · Dive underwater without losing the beat · Keep the mix alive across views
- [Draw to Music](./apps/draw-to-music/README.md) — Read a melody from a curve · Erase part of a phrase · Keep a drawing stable during edits
- [Sound Clay](./apps/sound-clay/README.md) — Turn a mesh into an instrument · Make the rim sound different from the center · Preserve a sound alongside its shape
- [Brass Rain](./apps/brass-rain/README.md) — Let both sides of a collision ring · Turn a gesture into a repeating force · Make a connection audible
- [Light Table](./apps/light-table/README.md) — Give each cable its own sound · Draw the signal inside the wire · Keep a canceled gesture reversible
- [No-Input Mixer](./apps/no-input-mixer/README.md) — Start a note without a recording · Shape a self-sustaining tone · Put a cut switch inside the loop
- [Tape Decay](./apps/tape-decay/README.md) — Accumulate two kinds of wear · Compare versions without copying the audio · Show the loss of high frequencies
- [Glass Trumpet](./apps/glass-trumpet/README.md) — Make breath a continuous control · Glide between registers · Bend a note without a second attack
- [Glassblower](./apps/glassblower/README.md) — Tune a glass with water · Let shape color the ring · Give a held gesture a physical limit
- [Sonic Kaleidoscope](./apps/sonic-kaleidoscope/README.md) — Give a sound fragment a material · Play a reflection backward · Use the collection as a sequencer
