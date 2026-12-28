/* A page that goes away with a key and a knob still held: both are let go of. Includes view_linux.c, with any plugin's ui.h. */
#include "view_linux.c"
static double knob(void *p, int i) { (void)p; (void)i; return 0.25; } static void flush(void *p) { (void)p; }
static char *news(void *p, unsigned *seen, size_t *n) { (void)p; (void)seen; (void)n; return NULL; }
int main(void) {
  static const ViewHost host = {knob, flush, NULL, news, NULL}; static View v; int s[2]; char got[256] = ""; Ask a;
  if (socketpair(AF_UNIX, SOCK_STREAM, 0, s)) return 1;
  v.fd = s[0]; v.knobs = 3; v.host = &host; v.hand = calloc(4, 1);
  const char say[] = "n 60 0.8\nn 64 0.8\no 64 0\nb 1 0.5\nb 2 0.5\ne 2 0.5\n"; if (write(s[1], say, sizeof say - 1) < 0) return 1;
  shutdown(s[1], SHUT_WR); run(&v);
  while (view_ask(&v, &a)) snprintf(got + strlen(got), sizeof got - strlen(got), "%c%d ", a.type, a.i);
  const bool ok = !strcmp(got, "n60 n64 o64 b1 b2 e2 o60 e1 "); printf("%s: %s\n", ok ? "ok" : "BROKEN", got); return !ok; }
