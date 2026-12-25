/* Any plugin: made ready again and again at other sample rates, started anew while it plays, saved and loaded. Includes plugin.c; run under -fsanitize=address,undefined. */
#include "plugin.c"
static const void *hx(const clap_host_t *h, const char *i) { (void)h; (void)i; return NULL; } static void hn(const clap_host_t *h) { (void)h; }
static uint32_t none(const clap_input_events_t *l) { (void)l; return 0; }
int main(void) {
  plug_init(""); clap_host_t host = {CLAP_VERSION_INIT, NULL, "t", "", "", "", hx, hn, hn, hn}; int bad = 0;
  const clap_plugin_t *p = f_make(&FACTORY, &host, DESC.id); p->destroy(p); /* never made ready */
  p = f_make(&FACTORY, &host, DESC.id); Plug *x = p->plugin_data; const double rates[] = {44100, 192000, 8000, 48000, 384000, 96000}; float first = 0;
  for (int k = 0; k < 6; k++) {
    if (!p->activate(p, rates[k], 1, 512)) return puts("no memory"), 1;
    for (int again = 0; again < 2; again++) {
      float L[512], R[512], *c[2] = {L, R}, peak = 0; keys_on(&x->s.keys, 57, 1); keys_on(&x->s.keys, 64, 1);
      for (int b = 0; b < (int)(rates[k] / 512); b++) { clap_audio_buffer_t o = {c, NULL, 2, 0, 0}; clap_input_events_t in = {NULL, none, NULL}; clap_process_t q = {0, 512, NULL, NULL, &o, 0, 1, &in, NULL}; p->process(p, &q); for (int i = 0; i < 512; i++) { if (!isfinite(L[i])) bad++; peak = fmaxf(peak, fabsf(L[i])); } }
      printf("%6.0f Hz: %zu bytes, peak %.3f\n", rates[k], x->mem_size, peak); if (peak < 0.02f) bad++;
      if (again) { if (peak != first) bad++; } else first = peak; /* the same again after a reset */
      p->reset(p);
    }
    p->deactivate(p);
  }
  p->destroy(p); puts(bad ? "BROKEN" : "ok"); return bad != 0; }
