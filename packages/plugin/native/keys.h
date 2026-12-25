/* Notes to signals. The rules are generated from keyRules.ts of @audiorective/midi, which MidiToCv plays by too (ar_keys_*); here they meet the events and the audio. */
#ifndef AR_KEYS_H
#define AR_KEYS_H
enum { KEY_PITCH, KEY_GATE, KEY_VELOCITY, KEY_TRIG, KEY_BEND, KEY_MOD, KEY_OUTS };
/* wheel: -1 to 1; range: its reach in semitones; t: frames since the start */
typedef struct { float out[KEY_OUTS][MAXV][128]; ar_keys_state k; int room; double wheel, mod, range, t; } Keys;
static void keys_init(Keys *s, int voices, double sr) { memset(s, 0, sizeof *s); s->k = ar_keys_INIT; s->k.v_voices = s->room = voices; s->k.v_sampleRate = sr; s->range = 2; }
static void keys_on(Keys *s, int note, double vel) { if (note >= 0 && note < 128) ar_keys_h_noteOn_snnn(&s->k, note, (float)(vel < 0 ? 0 : vel > 1 ? 1 : vel), s->t); }
static void keys_off(Keys *s, int note) { if (note >= 0 && note < 128) ar_keys_h_noteOff_snn(&s->k, note, -1); }
static void keys_pedal(Keys *s, int down) { ar_keys_h_setPedal_sn(&s->k, down ? 1 : 0); }
static void keys_all_off(Keys *s) { ar_keys_h_allNotesOff_s(&s->k); }
static void keys_voices(Keys *s, double n) { n = js_round(n); ar_keys_h_setVoices_sn(&s->k, n < 1 ? 1 : n > s->room ? s->room : n); }
/* the note voice v plays, or -1 */
static int keys_note(const Keys *s, int v) { return s->k.v_held[v] > 0 ? (int)s->k.v_note[v] : -1; }
static void keys_render(Keys *s, int n) {
  const float bend = (float)(s->wheel * s->range / 12), mod = (float)s->mod;
  for (int i = 0; i < n; i++, s->t++) {
    for (int v = 0; v < s->room; v++) {
      ar_keys_h_settle_snn(&s->k, v, s->t);
      s->out[KEY_PITCH][v][i] = (float)s->k.v_pitch[v]; s->out[KEY_GATE][v][i] = (float)s->k.v_gate[v];
      s->out[KEY_VELOCITY][v][i] = (float)s->k.v_velocity[v]; s->out[KEY_TRIG][v][i] = s->k.v_triggerEnd[v] >= 0;
      ar_keys_h_advance_sn(&s->k, v);
    }
    s->out[KEY_BEND][0][i] = bend; s->out[KEY_MOD][0][i] = mod;
  }
}
#endif
