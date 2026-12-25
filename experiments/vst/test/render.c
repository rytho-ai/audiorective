/* Plays test/notes.txt through the plugin code itself and compares with test/reference.f32 (every 97th sample of the Linux render).
   render notes.txt reference.f32 [out.f32]; "--write" as the fourth argument makes the reference. */
#include "../plugin/plugin.c"
static const void *hx(const clap_host_t *h, const char *i) { (void)h; (void)i; return NULL; }
static void hn(const clap_host_t *h) { (void)h; }
static clap_event_midi_t ev[256]; static uint32_t first, count;
static uint32_t sz(const clap_input_events_t *l) { (void)l; return count; }
static const clap_event_header_t *gt(const clap_input_events_t *l, uint32_t i) { (void)l; return &ev[first + i].header; }
#define N 480000
static float L[N], R[N];
int main(int c, char **a) {
  if (c < 3) return 2;
  int at[256], n = 0, k, v; FILE *f = fopen(a[1], "r"); if (!f) return puts("no notes file"), 2;
  while (n < 256 && fscanf(f, "%d %d %d", &at[n], &k, &v) == 3) { ev[n] = (clap_event_midi_t){{sizeof *ev, 0, 0, CLAP_EVENT_MIDI, 0}, 0, {(uint8_t)(v ? 0x90 : 0x80), (uint8_t)k, (uint8_t)v}}; n++; } fclose(f);
  probe_init("");
  clap_host_t host = {CLAP_VERSION_INIT, NULL, "render", "", "", "", hx, hn, hn, hn};
  const clap_plugin_factory_t *fac = probe_factory(CLAP_PLUGIN_FACTORY_ID); const clap_plugin_t *p = fac->create_plugin(fac, &host, DESC.id);
  p->init(p);
#ifdef OWN_MAX
  /* OWN=<mono 48 kHz floats>: play this sound instead of the snacks */
  if (getenv("OWN")) { Own *o = calloc(1, sizeof *o); FILE *w = fopen(getenv("OWN"), "rb"); if (!o || !w) return 2; o->len = (int)fread(o->data, 4, OWN_MAX, w); fclose(w); strcpy(o->name, "test"); Plug *x = p->plugin_data; own_set(x, o); atomic_store(&x->want[0], KNOB[0].max); }
#endif
  p->activate(p, 48000, 1, 512); p->start_processing(p);
  clap_input_events_t in = {NULL, sz, gt}; int e = 0;
  for (int b = 0; b < N; b += 512) { int len = N - b < 512 ? N - b : 512; first = (uint32_t)e; count = 0; while (e < n && at[e] < b + len) { ev[e].header.time = (uint32_t)(at[e] - b); e++; count++; }
    float *ch[2] = {L + b, R + b}; clap_audio_buffer_t o = {ch, NULL, 2, 0, 0}; clap_process_t q = {b, (uint32_t)len, NULL, NULL, &o, 0, 1, &in, NULL}; p->process(p, &q); }
  p->destroy(p);
  if (c > 3 && strcmp(a[3], "--write")) { f = fopen(a[3], "wb"); if (f) { fwrite(L, 4, N, f); fwrite(R, 4, N, f); fclose(f); } }
  if (c > 4 && !strcmp(a[4], "--write")) { f = fopen(a[2], "wb"); for (int i = 0; i < N; i += 97) fwrite(&L[i], 4, 1, f); fclose(f); return 0; }
  float r, peak = 0; double max = 0; int m = 0; f = fopen(a[2], "rb"); if (!f) return puts("no reference file"), 2;
  for (int i = 0; i < N; i += 97) { if (fread(&r, 4, 1, f) != 1) return puts("reference too short"), 2; double d = fabs((double)r - L[i]); if (!(d <= max)) max = d; if (fabsf(L[i]) > peak) peak = fabsf(L[i]); m++; }
  const int ok = max <= 1e-5 && peak > 0.1f;
  printf("sound check: %s (largest difference %.2g over %d samples, limit 1e-05; peak %.2f)\n", ok ? "same as Linux" : "DIFFERENT", max, m, peak); return !ok;
}
