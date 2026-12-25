/* The window on Linux: webview_linux.c as a child process, with one socket as its stdin and stdout. */
#define _GNU_SOURCE
#include <clap/clap.h>
#include <dlfcn.h>
#include <errno.h>
#include <poll.h>
#include <pthread.h>
#include <signal.h>
#include <spawn.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
#include "view.h"
extern char **environ;

static bool put(View *v, const void *data, size_t n) {
  const char *p = data;
  while (n) {
    const ssize_t k = send(v->fd, p, n, MSG_NOSIGNAL);
    if (k < 0 && errno == EINTR) continue;
    if (k <= 0) return false;
    p += k; n -= (size_t)k;
  }
  return true;
}
static void asked(View *v, const char *line) {
  Ask a = {line[0], 0, 0};
  if (!line[0] || !strchr("bpeqno", a.type) || sscanf(line + 1, "%d %lf", &a.i, &a.v) < 1) return;
  const unsigned w = atomic_load_explicit(&v->ask_w, memory_order_relaxed);
  if (w - atomic_load_explicit(&v->ask_r, memory_order_acquire) >= RING) return;
  if ((a.type == 'n' || a.type == 'o') && a.i >= 0 && a.i < 128) { uint64_t *h = &v->held[a.i >> 6]; const uint64_t bit = 1ull << (a.i & 63); *h = a.type == 'n' ? *h | bit : *h & ~bit; }
  if ((a.type == 'b' || a.type == 'e') && v->hand && a.i >= 0 && a.i < v->knobs) v->hand[a.i] = a.type == 'b';
  v->ask[w % RING] = a;
  atomic_store_explicit(&v->ask_w, w + 1, memory_order_release);
  v->host->flush(v->plug);
}
/* one JSON object with whatever changed */
typedef struct { char *at; size_t n, room; } Text;
static void add(Text *t, const char *format, ...) {
  va_list a; va_start(a, format);
  const int k = vsnprintf(t->at + t->n, t->room - t->n, format, a);
  va_end(a);
  if (k > 0 && (size_t)k < t->room - t->n) t->n += (size_t)k;
}
static const char *comma(const Text *t) { return t->at[t->n - 1] == '{' || t->at[t->n - 1] == '[' ? "" : ","; }

static void *run(void *arg) {
  View *v = arg;
  Text t = {NULL, 0, RING * 160 + (size_t)v->knobs * 16 + 2048};
  size_t have = 0, room = 8192;
  char *in = malloc(room); t.at = malloc(t.room);
  double *last = malloc(sizeof *last * (size_t)(v->knobs + 1));
  unsigned seen[64] = {0};
  uint64_t was[2] = {~0ull, ~0ull};
  float level = -1; bool ready = false;
  for (int i = 0; last && i < v->knobs; i++) last[i] = -1;
  while (in && t.at && last && !atomic_load(&v->stop)) {
    struct pollfd p = {v->fd, POLLIN, 0};
    const int got = poll(&p, 1, 33);
    if (got > 0) {
      if (room - have < 4096) { /* samples arrive as one long line */
        if (room > 1u << 26) break;
        char *g = realloc(in, room *= 2);
        if (!g) break;
        in = g;
      }
      const ssize_t n = recv(v->fd, in + have, room - 1 - have, 0);
      if (n <= 0) break;
      char *line = in, *from = in + have, *e; bool lines = false;
      have += (size_t)n; in[have] = 0;
      while ((e = strchr(from, '\n'))) {
        *e = 0;
        if (!strcmp(line, "r")) ready = true;
        else if (*line == 'd' || *line == 'R' || *line == 'm') v->host->line(v->plug, line, seen);
        else asked(v, line);
        from = line = e + 1; lines = true;
      }
      have -= (size_t)(line - in);
      memmove(in, line, have + 1);
      if (!lines) continue;
    }
    if (!ready) continue;
    t.n = 0; add(&t, "{");
    bool moved = false;
    for (int i = 0; i < v->knobs; i++) { const double k = v->host->knob(v->plug, i); if (k != last[i]) { last[i] = k; moved = true; } }
    if (moved) { add(&t, "\"p\":["); for (int i = 0; i < v->knobs; i++) add(&t, "%s%.7f", comma(&t), last[i]); add(&t, "]"); }
    const uint64_t on[2] = {atomic_load(&v->notes[0]), atomic_load(&v->notes[1])};
    if (on[0] != was[0] || on[1] != was[1]) {
      was[0] = on[0]; was[1] = on[1];
      add(&t, "%s\"n\":[", comma(&t));
      for (int i = 0; i < 128; i++) if (on[i >> 6] >> (i & 63) & 1) add(&t, "%s%d", comma(&t), i);
      add(&t, "]");
    }
    unsigned r = atomic_load_explicit(&v->said_r, memory_order_relaxed);
    const unsigned w = atomic_load_explicit(&v->said_w, memory_order_acquire);
    if (r != w) {
      add(&t, "%s\"g\":[", comma(&t));
      for (; r != w; r++) { char one[256]; v->host->report(one, sizeof one, &v->said[r % RING]); add(&t, "%s%s", comma(&t), one); }
      atomic_store_explicit(&v->said_r, r, memory_order_release);
      add(&t, "]");
    }
    const float l = atomic_exchange(&v->peak, 0.0f);
    if (l != level) { level = l; add(&t, "%s\"l\":%.4f", comma(&t), l); }
    if (t.n > 1) { add(&t, "}\n"); if (!put(v, t.at, t.n)) break; }
    size_t size = 0;
    char *news = v->host->news(v->plug, seen, &size);
    const bool sent = !news || put(v, news, size);
    free(news);
    if (!sent) break;
    if (got > 0) usleep(16000); /* a dragging hand sends often; the picture still needs no more than this */
  }
  /* a window closed, or a page gone, with a key or a knob still held: let go of it */
  char off[64];
  for (int i = 0; i < 128; i++) if (v->held[i >> 6] >> (i & 63) & 1) { snprintf(off, sizeof off, "o %d 0", i); asked(v, off); }
  for (int i = 0; v->hand && i < v->knobs; i++) if (v->hand[i]) { snprintf(off, sizeof off, "e %d %.7f", i, v->host->knob(v->plug, i)); asked(v, off); }
  free(v->hand); v->hand = NULL;
  free(in); free(t.at); free(last);
  atomic_store(&v->open, false);
  return NULL;
}
bool view_open(View *v, unsigned long parent, int knobs, const ViewHost *host, void *plug) {
  view_close(v);
  Dl_info me; char exe[4096];
  if (!dladdr((void *)view_open, &me) || !me.dli_fname) return false;
  snprintf(exe, sizeof exe - 32, "%s", me.dli_fname);
  /* a VST3 is a folder and holds the program; a .clap is one file, so its program carries its name */
  char *cut = strrchr(exe, '/');
  if (!cut) return false;
  strcat(exe, ".webview");
  if (access(exe, X_OK)) strcpy(cut + 1, "plugin-webview");
  int s[2], n = 0, m = 0;
  if (access(exe, X_OK) || socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, s)) return false;
  while (environ[n]) n++;
  char **env = malloc(sizeof *env * (size_t)(n + 3)), *argv[] = {exe, NULL};
  if (!env) { close(s[0]); close(s[1]); return false; }
  for (int i = 0; i < n; i++) if (strncmp(environ[i], "GDK_BACKEND=", 12) && strncmp(environ[i], "LD_LIBRARY_PATH=", 16)) env[m++] = environ[i];
  env[m++] = "GDK_BACKEND=x11"; env[m++] = "WEBKIT_DISABLE_DMABUF_RENDERER=1"; env[m] = NULL;
  posix_spawn_file_actions_t f;
  posix_spawn_file_actions_init(&f);
  posix_spawn_file_actions_adddup2(&f, s[1], 0); posix_spawn_file_actions_adddup2(&f, s[1], 1);
  pid_t pid;
  const int bad = posix_spawn(&pid, exe, &f, NULL, argv, env);
  posix_spawn_file_actions_destroy(&f); free(env); close(s[1]);
  if (bad) { close(s[0]); return false; }
  v->fd = s[0]; v->pid = pid; v->knobs = knobs; v->host = host; v->plug = plug; v->held[0] = v->held[1] = 0; v->hand = calloc((size_t)knobs + 1, 1);
  atomic_store(&v->stop, false); atomic_store(&v->said_r, atomic_load(&v->said_w)); atomic_store(&v->open, true);
  char head[128];
  const int k = snprintf(head, sizeof head, "%lu %d %d %zu\n", parent, UI_W, UI_H, sizeof UI_HTML);
  pthread_t *t = v->thread = malloc(sizeof *t);
  if (!t || !put(v, head, (size_t)k) || !put(v, UI_HTML, sizeof UI_HTML) || pthread_create(t, NULL, run, v)) { free(t); v->thread = NULL; view_close(v); return false; }
  return true;
}
void view_close(View *v) {
  if (!v->pid) return;
  atomic_store(&v->stop, true); atomic_store(&v->open, false);
  shutdown(v->fd, SHUT_RDWR);
  if (v->thread) { pthread_join(*(pthread_t *)v->thread, NULL); free(v->thread); v->thread = NULL; }
  close(v->fd);
  for (int i = 0; i < 50; i++) { if (waitpid(v->pid, NULL, WNOHANG) == v->pid) { v->pid = 0; return; } usleep(10000); } /* it leaves when the line closes */
  kill(v->pid, SIGKILL); waitpid(v->pid, NULL, 0); v->pid = 0;
}
