/* The generated synth alone, no plugin SDK: replays notes (note -1: pitch wheel, -2: mod wheel, -3: pedal) and writes left, then right. usage: render <notes.txt> <frames> <rate> <out.f32> */
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include "synth.h"
void host_report(int key, int index, int isBool, double v) { (void)key; (void)index; (void)isBool; (void)v; }
int main(int c, char **a) {
  (void)c; const int frames = atoi(a[2]); FILE *f = fopen(a[1], "r"), *o = fopen(a[4], "wb"); static Synth s;
  float *l = malloc((size_t)frames * 4), *r = malloc((size_t)frames * 4); double want[KNOBS + 1], vel; int at, note;
  synth_tables(); { char *mem = malloc(synth_room(&s, atof(a[3])) + 1); synth_init(&s, atof(a[3]), mem); } for (int i = 0; i < KNOBS; i++) want[i] = KNOB[i].def;
  for (int i = 0; i < DATA_COUNT; i++) if (DATA[i].start) { float *t = calloc((size_t)DATA[i].max, 4); memcpy(t, DATA[i].start, (size_t)DATA[i].start_len * 4); data_table(&s, i)->a = t; data_length(&s, i, DATA[i].start_len); }
  bool more = fscanf(f, "%d %d %lf", &at, &note, &vel) == 3;
  for (int i = 0; i < frames;) {
    while (more && at <= i) { if (note == -1) s.keys.wheel = vel; else if (note == -2) s.keys.mod = vel; else if (note == -3) keys_pedal(&s.keys, vel > 0); else if (vel > 0) keys_on(&s.keys, note, vel); else if (note >= 0) keys_off(&s.keys, note); more = fscanf(f, "%d %d %lf", &at, &note, &vel) == 3; }
    int n = 128 - (i & 127); if (more && at - i < n) n = at - i; if (n > frames - i) n = frames - i;
    synth_process(&s, want, l + i, r + i, n); i += n;
  }
  fwrite(l, 4, (size_t)frames, o); fwrite(r, 4, (size_t)frames, o); fclose(o); return 0;
}
