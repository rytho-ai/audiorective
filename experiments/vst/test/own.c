/* Your own sound under stress: swapped again and again while notes play, saved and loaded from another thread, and fed broken saved states.
   Build with plugin/view_linux.c and -DHAS_UI, and -fsanitize=address,undefined and with -fsanitize=thread. */
#include "../plugin/plugin.c"
#include <pthread.h>
#include <unistd.h>
static const void *hx(const clap_host_t *h, const char *i) { (void)h; (void)i; return NULL; } static void hn(const clap_host_t *h) { (void)h; }
static uint32_t none(const clap_input_events_t *l) { (void)l; return 0; }
static const clap_plugin_t *p; static _Atomic bool over; static _Atomic int bad; static float jump;
static void *audio(void *a) { (void)a; Plug *x = p->plugin_data; float L[128], R[128], was = 0; for (int n = 0; n < 6; n++) keys_on(&x->s.keys, 48 + n * 5, 0.8);
  while (!atomic_load(&over)) { float *c[2] = {L, R}; clap_audio_buffer_t o = {c, NULL, 2, 0, 0}; clap_input_events_t in = {NULL, none, NULL}; clap_process_t q = {0, 128, NULL, NULL, &o, 0, 1, &in, NULL}; p->process(p, &q); for (int i = 0; i < 128; i++) { if (!isfinite(L[i])) atomic_store(&bad, 1); jump = fmaxf(jump, fabsf(L[i] - was)); was = L[i]; } } return NULL; }
typedef struct { char *d; size_t n, at; } Mem;
static int64_t wr(const clap_ostream_t *s, const void *b, uint64_t n) { Mem *m = s->ctx; m->d = realloc(m->d, m->n + n); memcpy(m->d + m->n, b, n); m->n += n; return (int64_t)n; }
static int64_t rd(const clap_istream_t *s, void *b, uint64_t n) { Mem *m = s->ctx; if (n > m->n - m->at) n = m->n - m->at; if (n > 70000) n = 70000; memcpy(b, m->d + m->at, n); m->at += n; return (int64_t)n; }
static Own *tone(double f, int len) { Own *o = calloc(1, sizeof *o); o->len = len; strcpy(o->name, "a%20tone"); for (int i = 0; i < len; i++) o->data[i] = (float)(0.3 * sin(6.283185307 * f * i / 48000) * fmin(1, fmin(i, len - 1 - i) / 240.0)); return o; }
static bool load(char *d, size_t n) { Mem m = {d, n, 0}; clap_istream_t s = {&m, rd}; return STATE.load(p, &s); }
int main(void) {
  probe_init(""); clap_host_t host = {CLAP_VERSION_INIT, NULL, "t", "", "", "", hx, hn, hn, hn}; p = f_make(&FACTORY, &host, DESC.id); Plug *x = p->plugin_data; atomic_store(&x->want[0], KNOB[0].max);
  own_set(x, tone(220, OWN_MAX)); Mem big = {0}; clap_ostream_t os = {&big, wr}; if (!STATE.save(p, &os)) return puts("save failed"), 1;
  p->activate(p, 48000, 1, 128); pthread_t t; pthread_create(&t, NULL, audio, NULL);
  for (int i = 0; i < 60; i++) { own_set(x, tone(110 + i * 13, i % 7 ? 2000 + i * 3001 : OWN_MAX)); if (i % 3 == 0) usleep(20000); if (i % 10 == 0) { if (!load(big.d, big.n)) return puts("load failed"), 1; Mem m = {0}; clap_ostream_t o = {&m, wr}; STATE.save(p, &o); free(m.d); } }
  /* what a damaged project may hold */
  uint32_t r = 1; for (int i = 0; i < 300; i++) { size_t n = i % 2 ? 600 + r % 3000 : r % 700; char *d = malloc(n + 1); memcpy(d, big.d, n); for (int k = 0; k < 6 && n; k++) { r = r * 1664525u + 1013904223u; d[(r >> 8) % n] = (char)(r >> 24); } load(d, n); free(d); }
  char *lies[] = {"v1\nsound x 1048577\nab", "v1\nsound x -5\nab", "v1\nsound x 100\nab", "v1\nsound ../\"<b> 2\nabcd", "v1\nsound", "v1\n", "", "v2\n"}; for (int i = 0; i < 8; i++) { char *d = strdup(lies[i]); load(d, strlen(d)); free(d); }
  load(big.d, big.n); usleep(100000); const bool kept = x->own && x->own->len == OWN_MAX && !strcmp(x->own->name, "a%20tone"); atomic_store(&over, true); pthread_join(t, NULL);
  /* the red button: what comes back is what was played, and a take whose window closed is thrown away */
  int wrong = 0; for (int round = 0; round < 3; round++) {
    char start[] = "!1", end[] = "!0"; own_heard(x, start); float L[128], R[128], *c[2] = {L, R}; static float heard[OWN_MAX + 128]; const int blocks = round == 1 ? OWN_MAX / 128 + 50 : 700; int n = 0;
    keys_on(&x->s.keys, 60, 0.9); for (int b = 0; b < blocks; b++) { clap_audio_buffer_t o = {c, NULL, 2, 0, 0}; clap_input_events_t in = {NULL, none, NULL}; clap_process_t q = {0, 128, NULL, NULL, &o, 0, 1, &in, NULL}; p->process(p, &q); for (int i = 0; i < 128 && n < OWN_MAX; i++) heard[n++] = 0.5f * (L[i] + R[i]); }
    if (round == 2) atomic_store(&x->rec_drop, true); own_heard(x, end); clap_audio_buffer_t o = {c, NULL, 2, 0, 0}; clap_input_events_t in = {NULL, none, NULL}; clap_process_t q = {0, 128, NULL, NULL, &o, 0, 1, &in, NULL}; p->process(p, &q);
    size_t z = 0; char *j = rec_tell(x, &z); if (round == 2) { wrong += j != NULL || rec_tell(x, &z) != NULL; continue; } if (!j) { wrong++; continue; }
    /* read it back the way a page's sound is read */
    char *q1 = strchr(j, '"'); q1 = strchr(q1 + 1, '"'); char *b64 = strchr(q1 + 1, '"') + 1; *strchr(b64, '"') = 0; char *line = malloc(strlen(b64) + 40); sprintf(line, "take %d %s", n, b64); own_heard(x, line); own_lock(x); if (x->own->len != n || strcmp(x->own->name, "take")) wrong++; else for (int i = 0; i < n; i++) if (fabsf(x->own->data[i] - heard[i]) > 2e-5f) { wrong++; break; } own_unlock(x); free(line); free(j);
  }
  printf("recording its own voice: %s\n", wrong ? "BROKEN" : "exact, short and full length; a closed window's take is dropped");
  p->reset(p); p->deactivate(p); p->destroy(p); printf("own sound under stress: %s, largest step between samples %.3f, saved state %zu bytes\n", kept && !bad ? "ok" : "BROKEN", jump, big.n); free(big.d); return !kept || bad || wrong; }
