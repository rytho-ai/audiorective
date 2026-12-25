/* The window without a DAW: opens it in a plain X11 window, kills the page's process, closes, reopens; the audio must not notice. usage: view <plugin.clap> */
#include <X11/Xlib.h>
#include <clap/clap.h>
#include <dlfcn.h>
#include <math.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
static const void *hx(const clap_host_t *h, const char *i) { return 0; } static void hn(const clap_host_t *h) {}
static uint32_t none(const clap_input_events_t *l) { return 0; } static bool push(const clap_output_events_t *l, const clap_event_header_t *e) { return true; }
static const clap_plugin_t *p; static float L[512], R[512]; static clap_event_midi_t on; static int first = 1;
static uint32_t one(const clap_input_events_t *l) { return 1; } static const clap_event_header_t *get(const clap_input_events_t *l, uint32_t i) { return &on.header; }
static float play(double sec) { float *c[2] = {L, R}, m = 0; clap_audio_buffer_t o = {c, 0, 2, 0, 0}; clap_output_events_t oe = {0, push}; for (int b = 0; b < sec * 48000 / 512; b++) { clap_input_events_t in = {0, first ? one : none, get}; first = 0; clap_process_t q = {0, 512, 0, 0, &o, 0, 1, &in, &oe}; p->process(p, &q); for (int i = 0; i < 512; i++) { if (!isfinite(L[i])) return -1; m = fmaxf(m, fabsf(L[i])); } usleep(10666); } return m; }
static int children(void) { FILE *f = popen("pgrep -c -P $PPID mochi-webview", "r"); int n = 0; if (fscanf(f, "%d", &n) != 1) n = -1; pclose(f); return n; }
int main(int c, char **a) {
  void *h = dlopen(a[1], RTLD_NOW); if (!h) return puts(dlerror()), 1; const clap_plugin_entry_t *e = dlsym(h, "clap_entry"); e->init(a[1]); const clap_plugin_factory_t *f = e->get_factory(CLAP_PLUGIN_FACTORY_ID);
  clap_host_t host = {CLAP_VERSION_INIT, 0, "t", "", "", "", hx, hn, hn, hn}; p = f->create_plugin(f, &host, f->get_plugin_descriptor(f, 0)->id); p->init(p); p->activate(p, 48000, 1, 512); p->start_processing(p);
  on = (clap_event_midi_t){{sizeof on, 0, 0, CLAP_EVENT_MIDI, 0}, 0, {0x90, 60, 100}}; const clap_plugin_gui_t *g = p->get_extension(p, CLAP_EXT_GUI); if (!g) return puts("no window"), 1;
  Display *d = XOpenDisplay(0); Window w = XCreateSimpleWindow(d, DefaultRootWindow(d), 0, 0, 860, 600, 0, 0, 0); XMapWindow(d, w); XSync(d, 0); clap_window_t cw = {CLAP_WINDOW_API_X11, {.x11 = w}};
  for (int k = 0; k < 3; k++) { bool ok = g->create(p, CLAP_WINDOW_API_X11, false) && g->set_parent(p, &cw) && g->show(p); float m = play(1.6); int n = children(); if (k == 1) { system("pkill -KILL -P $PPID mochi-webview"); m = play(1); } g->destroy(p); printf("open %d: %s, page processes %d, sound %.2f%s, after closing %d\n", k + 1, ok ? "ok" : "FAILED", n, m, k == 1 ? " (page killed while playing)" : "", children()); }
  p->stop_processing(p); p->deactivate(p); p->destroy(p); puts("plugin gone cleanly"); return 0; }
