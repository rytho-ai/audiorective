/* stdin: "name|v0 v1 ..." per flavour, in knob units and table order. Plays a chord with each and prints its loudness. */
#include "../plugin/plugin.c"
static const void *hx(const clap_host_t *h, const char *i) { (void)h; (void)i; return NULL; } static void hn(const clap_host_t *h) { (void)h; } static uint32_t none(const clap_input_events_t *l) { (void)l; return 0; }
int main(void) {
  probe_init(""); clap_host_t host = {CLAP_VERSION_INIT, NULL, "f", "", "", "", hx, hn, hn, hn}; char line[2048];
  while (fgets(line, sizeof line, stdin)) { char *v = strchr(line, '|'); if (!v) continue; *v++ = 0; const clap_plugin_t *p = f_make(&FACTORY, &host, DESC.id); Plug *x = p->plugin_data; for (int i = 0; i < KNOBS; i++) atomic_store(&x->want[i], strtod(v, &v)); p->activate(p, 48000, 1, 128);
    const int notes[] = {57, 60, 64, 69}; for (int i = 0; i < 4; i++) keys_on(&x->s.keys, notes[i], 0.8); double e = 0, tail = 0; float pk = 0; int quiet = 0;
    for (int b = 0; b < 1875; b++) { if (b == 1125) keys_all_off(&x->s.keys); float L[128], R[128], *c[2] = {L, R}; clap_audio_buffer_t o = {c, NULL, 2, 0, 0}; clap_input_events_t in = {NULL, none, NULL}; clap_process_t q = {0, 128, NULL, NULL, &o, 0, 1, &in, NULL}; p->process(p, &q); double s = 0; for (int i = 0; i < 128; i++) { s += L[i] * L[i] + R[i] * R[i]; pk = fmaxf(pk, fmaxf(fabsf(L[i]), fabsf(R[i]))); } if (b < 1125) { e += s; if (b > 200 && s / 256 < 1e-8) quiet++; } else if (b > 1860) tail += s; }
    printf("%s|%.1f|%.2f|%d|%.0f\n", line, 10 * log10(e / (1125 * 256) + 1e-12), pk, quiet, 10 * log10(tail / (14 * 256) + 1e-12)); p->destroy(p); }
  return 0;
}
