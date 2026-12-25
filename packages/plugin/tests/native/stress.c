/* Samples under stress, on Mochi: swapped again and again while notes play, saved and loaded from another thread, broken saved states, projects of the
   first Mochi, and recordings. Includes plugin.c to reach inside; needs the CLAP headers, view_linux.c and -DHAS_UI.
   Run under -fsanitize=address,undefined and under -fsanitize=thread. */
#include "plugin.c"
#include <pthread.h>
#include <unistd.h>
static const void *hx(const clap_host_t *h, const char *i) { (void)h; (void)i; return NULL; } static void hn(const clap_host_t *h) { (void)h; }
static uint32_t none(const clap_input_events_t *l) { (void)l; return 0; }
static const clap_plugin_t *p; static _Atomic bool over; static _Atomic int bad;
static void block(float *L, float *R) { float *c[2] = {L, R}; clap_audio_buffer_t o = {c, NULL, 2, 0, 0}; clap_input_events_t in = {NULL, none, NULL}; clap_process_t q = {0, 128, NULL, NULL, &o, 0, 1, &in, NULL}; p->process(p, &q); }
static void *audio(void *a) { (void)a; Plug *x = p->plugin_data; float L[128], R[128]; for (int n = 0; n < 6; n++) keys_on(&x->s.keys, 48 + n * 5, 0.8);
  while (!atomic_load(&over)) { block(L, R); for (int i = 0; i < 128; i++) if (!isfinite(L[i])) atomic_store(&bad, 1); } return NULL; }
typedef struct { char *d; size_t n, at; } Mem;
static int64_t wr(const clap_ostream_t *s, const void *b, uint64_t n) { Mem *m = s->ctx; m->d = realloc(m->d, m->n + n); memcpy(m->d + m->n, b, n); m->n += n; return (int64_t)n; }
static int64_t rd(const clap_istream_t *s, void *b, uint64_t n) { Mem *m = s->ctx; if (n > m->n - m->at) n = m->n - m->at; if (n > 70000) n = 70000; memcpy(b, m->d + m->at, n); m->at += n; return (int64_t)n; }
static Samples *tone(double f, int len) { Samples *o = samples_new(0, "a%20tone", len); for (int i = 0; i < len; i++) o->data[i] = (float)(0.3 * sin(6.283185307 * f * i / 48000)); return o; }
static bool load(const char *d, size_t n) { Mem m = {(char *)d, n, 0}; clap_istream_t s = {&m, rd}; return STATE.load(p, &s); }
static int knob(const char *id) { for (int i = 0; i < KNOBS; i++) if (!strcmp(KNOB[i].id, id)) return i; return -1; }
#define CHECK(c) do { if (!(c)) { printf("line %d: %s\n", __LINE__, #c); return 1; } } while (0)
int main(void) {
  synth_tables(); clap_host_t host = {CLAP_VERSION_INIT, NULL, "t", "", "", "", hx, hn, hn, hn}; p = f_make(&FACTORY, &host, DESC.id); Plug *x = p->plugin_data; const int max = DATA[0].max, snd = knob("sound"), pos = knob("position");
  CHECK(snd >= 0 && pos >= 0);
  atomic_store(&x->want[snd], KNOB[snd].max); atomic_store(&x->want[pos], 0.77); samples_set(x, 0, tone(220, max)); page_set(x, strdup("{\"a\":1}"), 7); Mem big = {0}; clap_ostream_t os = {&big, wr}; CHECK(STATE.save(p, &os));
  p->activate(p, 48000, 1, 128); pthread_t t; pthread_create(&t, NULL, audio, NULL);
  for (int i = 0; i < 60; i++) { samples_set(x, 0, tone(110 + i * 13, i % 7 ? 2000 + i * 3001 : max)); if (i % 3 == 0) usleep(20000); if (i % 10 == 0) { CHECK(load(big.d, big.n)); Mem m = {0}; clap_ostream_t o = {&m, wr}; STATE.save(p, &o); free(m.d); } }
  uint32_t r = 1; for (int i = 0; i < 300; i++) { size_t n = i % 2 ? 600 + r % 3000 : r % 700; char *d = malloc(n + 1); memcpy(d, big.d, n); for (int k = 0; k < 6 && n; k++) { r = r * 1664525u + 1013904223u; d[(r >> 8) % n] = (char)(r >> 24); } load(d, n); free(d); }
  const char *lies[] = {"v1\nsound x 1048577\nab", "v1\nsound x -5\nab", "v1\nsound x 100\nab", "v1\nsound ../\"<b> 2\nabcd", "v1\ndata own x 100 16\nab", "v1\ndata own x 2 7\nabcd", "v1\ndata gone x 2 16\nabcd", "v1\npage json 9\nab", "v1\npage json -1\nab", "v1\nsound", "v1\n", "", "v2\n"}; for (int i = 0; i < 13; i++) load(lies[i], strlen(lies[i]));
  CHECK(load(big.d, big.n)); usleep(100000);
  CHECK(x->slot[0].now->len == max && !strcmp(x->slot[0].now->name, "a%20tone") && atomic_load(&x->want[snd]) == KNOB[snd].max && atomic_load(&x->want[pos]) == 0.77 && x->page_size == 7 && !memcmp(x->page, "{\"a\":1}", 7));
  /* a project of the first Mochi: knobs by path, samples under "sound", and a knob after them is still read */
  static const char old[] = "v1\ngrains.sound 4\ngrains.position 0.25\nsound riff.wav 3\n\x00\x40\x00\xc0\x01\x00space.volume 0.5\n"; CHECK(load(old, sizeof old - 1));
  CHECK(atomic_load(&x->want[pos]) == 0.25 && atomic_load(&x->want[snd]) == 4 && atomic_load(&x->want[knob("volume")]) == 0.5 && x->slot[0].now->len == 3 && !strcmp(x->slot[0].now->name, "riff.wav") && !x->page && fabsf(x->slot[0].now->data[1] + 0.5f) < 1e-3f);
  CHECK(load(big.d, big.n)); atomic_store(&over, true); pthread_join(t, NULL); CHECK(!bad);
  /* a recording is what was played, stops by itself when full, and one whose window closed is thrown away */
  for (int round = 0; round < 3; round++) {
    char start[] = "R 1", end[] = "R 0"; unsigned seen[DATA_COUNT + 1]; for (int i = 0; i < DATA_COUNT; i++) seen[i] = atomic_load(&x->slot[i].changes); seen[DATA_COUNT] = atomic_load(&x->page_changes);
    view_line(x, start, seen); float L[128], R[128]; static float heard[48000 + 128]; const int blocks = round == 1 ? 400 : 200; int n = 0; keys_on(&x->s.keys, 60, 0.9);
    for (int b = 0; b < blocks; b++) { block(L, R); for (int i = 0; i < 128 && n < 48000; i++) heard[n++] = 0.5f * (L[i] + R[i]); }
    if (round == 2) GUI.destroy(p); else view_line(x, end, seen);
    block(L, R); size_t z = 0; char *j = view_news(x, seen, &z);
    if (round == 2) { CHECK(!j && !view_news(x, seen, &z)); continue; }
    CHECK(j); int rate = 0, at = 0; CHECK(sscanf(j, "{\"r\":[%d,\"%n", &rate, &at) == 1 && at && rate == 48000); char *q = strchr(j + at, '"'); CHECK(q); *q = 0;
    int16_t *d = malloc(200000); CHECK(b64_get(j + at, (unsigned char *)d, 200000) == (size_t)n * 2); float peak = 0; for (int i = 0; i < n; i++) { peak = fmaxf(peak, fabsf(heard[i])); CHECK(fabsf((float)d[i] / 32767.0f - heard[i]) < 2e-5f); } CHECK(peak > 0.01f); free(d); free(j);
  }
  p->deactivate(p); p->destroy(p); free(big.d); puts("ok"); return 0; }
