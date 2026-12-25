/* Notes to per-voice pitch, gate and velocity: the rules of MidiToCv (packages/midi) for notes that arrive in order.
   Same note again takes its own voice, else the lowest free voice, else the oldest; a voice taken while it sounds drops its gate for 4 ms first. */
#ifndef AR_KEYS_H
#define AR_KEYS_H
typedef struct { int note, on, sus, dip; float next_pitch, next_vel; int next_gate; float pitch, gate, vel; int64_t tick; } Key;
typedef struct { float out[3][MAXV][128]; Key k[MAXV]; int n, pedal, dip; int64_t tick; } Keys;
static void keys_init(Keys *s, int n, double sr) { memset(s, 0, sizeof *s); s->n = n; s->dip = (int)ceil(0.004 * sr); for (int v = 0; v < n; v++) s->k[v].note = -1; }
static void keys_on(Keys *s, int note, double vel) {
  int same = -1, idle = -1, old = 0;
  for (int v = 0; v < s->n; v++) { Key *k = &s->k[v]; if (k->on) { if (same < 0 && k->note == note) same = v; if (!s->k[old].on || k->tick < s->k[old].tick) old = v; } else if (idle < 0) idle = v; }
  Key *k = &s->k[same >= 0 ? same : idle >= 0 ? idle : old];
  const float pitch = (float)((note - 60) / 12.0), vl = (float)(vel < 0 ? 0 : vel > 1 ? 1 : vel);
  if (k->on) { k->gate = 0; k->dip = s->dip + 1; k->next_pitch = pitch; k->next_vel = vl; k->next_gate = 1; }
  else { k->dip = 0; k->pitch = pitch; k->vel = vl; k->gate = 1; }
  k->on = 1; k->sus = 0; k->note = note; k->tick = ++s->tick;
}
static void key_release(Key *k) { k->on = 0; k->sus = 0; if (k->dip > 0) k->next_gate = 0; else k->gate = 0; }
static void keys_off(Keys *s, int note) { for (int v = 0; v < s->n; v++) { Key *k = &s->k[v]; if (k->on && k->note == note) { if (s->pedal) k->sus = 1; else key_release(k); } } }
static void keys_pedal(Keys *s, int down) { s->pedal = down; if (!down) for (int v = 0; v < s->n; v++) if (s->k[v].on && s->k[v].sus) key_release(&s->k[v]); }
static void keys_all_off(Keys *s) { for (int v = 0; v < s->n; v++) if (s->k[v].on) key_release(&s->k[v]); }
static void keys_render(Keys *s, int n) {
  for (int v = 0; v < s->n; v++) { Key *k = &s->k[v];
    for (int i = 0; i < n; i++) {
      if (k->dip > 0 && k->dip-- == 1) { k->dip = 0; k->pitch = k->next_pitch; k->vel = k->next_vel; k->gate = (float)k->next_gate; }
      s->out[0][v][i] = k->pitch; s->out[1][v][i] = k->gate; s->out[2][v][i] = k->vel;
    } }
}
#endif
