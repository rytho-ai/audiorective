/* Hosts the .clap at real-time pace (one 128-frame block every 2.67 ms) with 8 held voices, all knobs moving, and reports how long process() took. */
#include <clap/clap.h>
#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
static const void *hx(const clap_host_t *h, const char *i) { return 0; } static void hn(const clap_host_t *h) {}
static clap_event_midi_t mi[16]; static clap_event_param_value_t pv[10]; static const clap_event_header_t *ev[32]; static uint32_t ne;
static uint32_t sz(const clap_input_events_t *l) { return ne; } static const clap_event_header_t *gt(const clap_input_events_t *l, uint32_t i) { return ev[i]; }
static bool push(const clap_output_events_t *l, const clap_event_header_t *e) { return true; }
static double us(struct timespec a, struct timespec b) { return (b.tv_sec - a.tv_sec) * 1e6 + (b.tv_nsec - a.tv_nsec) / 1e3; }
static int cmp(const void *a, const void *b) { double x = *(double *)a, y = *(double *)b; return x < y ? -1 : x > y; }
int main(int c, char **a) {
  void *h = dlopen(a[1], RTLD_NOW); if (!h) return puts(dlerror()), 1; const clap_plugin_entry_t *e = dlsym(h, "clap_entry"); e->init(a[1]); const clap_plugin_factory_t *f = e->get_factory(CLAP_PLUGIN_FACTORY_ID);
  clap_host_t host = {CLAP_VERSION_INIT, 0, "rt", "", "", "", hx, hn, hn, hn}; const clap_plugin_t *p = f->create_plugin(f, &host, f->get_plugin_descriptor(f, 0)->id); p->init(p); p->activate(p, 48000, 128, 128); p->start_processing(p);
  const int secs = atoi(a[2]), N = secs * 375; double *t = malloc(N * 8), *late = malloc(N * 8), *cpu = malloc(N * 8); double wcpu = 0, wwall = 0; float L[128], R[128], *ch[2] = {L, R}; clap_audio_buffer_t o = {ch, 0, 2, 0, 0}; clap_input_events_t in = {0, sz, gt}; clap_output_events_t oe = {0, push};
  struct timespec s0, x, y, c0, c1; clock_gettime(CLOCK_MONOTONIC, &s0); float peak = 0;
  const int reps = c > 3 ? atoi(a[3]) : 0; double *best = malloc(N * 8), *raw = malloc((reps + 1) * 8); /* with a third argument: no pacing, the same input that many times, each block's fastest run kept */
  for (int rep = 0; rep < (reps ? reps : 1); rep++) { if (rep) { p->reset(p); wwall = 0; }
  for (int b = 0; b < N; b++) {
    ne = 0; int m = 0; if (b % 375 == 0) for (int v = 0; v < 8; v++) { mi[m] = (clap_event_midi_t){{sizeof *mi, (uint32_t)v, 0, CLAP_EVENT_MIDI, 0}, 0, {0x90, (uint8_t)(36 + v * 5 + b / 375 % 7), 100}}; ev[ne++] = &mi[m++].header; }
    for (int k = 0; k < 9; k++) { pv[k] = (clap_event_param_value_t){{sizeof *pv, 64, 0, CLAP_EVENT_PARAM_VALUE, 0}, (clap_id)k, 0, -1, -1, -1, -1, ((b * (k + 3)) % 1000) / 1000.0}; ev[ne++] = &pv[k].header; }
    struct timespec due = s0; long long ns = due.tv_nsec + (long long)b * 128000000000LL / 48000; due.tv_sec += ns / 1000000000; due.tv_nsec = ns % 1000000000; if (!reps) clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &due, 0);
    clap_process_t q = {b * 128, 128, 0, 0, &o, 0, 1, &in, &oe}; clock_gettime(CLOCK_MONOTONIC, &x); clock_gettime(CLOCK_THREAD_CPUTIME_ID, &c0); p->process(p, &q); clock_gettime(CLOCK_THREAD_CPUTIME_ID, &c1); clock_gettime(CLOCK_MONOTONIC, &y); t[b] = us(x, y); cpu[b] = us(c0, c1); if (t[b] > wwall) { wwall = t[b]; wcpu = cpu[b]; } late[b] = us(due, y); for (int i = 0; i < 128; i++) if (L[i] > peak) peak = L[i];
  }
  raw[rep] = wwall; if (reps) for (int b = 0; b < N; b++) if (!rep || t[b] < best[b]) best[b] = t[b]; }
  if (reps) { qsort(best, N, 8, cmp); printf("same input %d times: worst block when each keeps its fastest run %.0f us, 99.9%% %.0f, median %.0f | worst of each run:", reps, best[N - 1], best[(int)(N * .999)], best[N / 2]); for (int i = 0; i < reps; i++) printf(" %.0f", raw[i]); puts(""); return 0; }
  int over = 0, miss = 0; for (int b = 0; b < N; b++) { over += t[b] > 1333; miss += late[b] > 2667; } qsort(t, N, 8, cmp); qsort(late, N, 8, cmp); qsort(cpu, N, 8, cmp);
  printf("%d s, %d blocks, peak %.2f | process() us: median %.0f  99.9%% %.0f  worst %.0f (deadline 2667, limit 1333; over the limit: %d) | wake-up plus process worst %.0f, missed deadlines %d\n", secs, N, peak, t[N / 2], t[(int)(N * .999)], t[N - 1], over, late[N - 1], miss); printf("  CPU time of process() us: 99.9%% %.0f  worst %.0f | the slowest block took %.0f us, of which the plugin ran %.0f\n", cpu[(int)(N * .999)], cpu[N - 1], wwall, wcpu); return 0; }
