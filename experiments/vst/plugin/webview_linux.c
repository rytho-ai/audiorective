/* A web page inside another program's X11 window. stdin: "<window> <width> <height> <bytes>\n", the page, then one JSON message per line for
   window.fromPlugin. stdout: one line per window.webkit.messageHandlers.host.postMessage. Ends when stdin closes.
   The few GTK 3 and WebKitGTK 4.1 functions used are declared here, so building needs only the runtime libraries. */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
typedef struct _W W; typedef void (*Callback)(void);
extern int gtk_init_check(int *, char ***); extern void gtk_main(void); extern void gtk_main_quit(void);
extern W *gtk_plug_new(unsigned long); extern void gtk_container_add(W *, W *); extern void gtk_widget_show_all(W *); extern void gtk_widget_set_size_request(W *, int, int); extern void gtk_window_set_default_size(W *, int, int);
extern unsigned long g_signal_connect_data(void *, const char *, Callback, void *, void *, int); extern unsigned g_unix_fd_add(int, int, int (*)(int, int, void *), void *); extern void g_free(void *);
extern W *webkit_web_view_new(void); extern void *webkit_web_view_get_user_content_manager(W *); extern int webkit_user_content_manager_register_script_message_handler(void *, const char *);
extern void webkit_web_view_load_html(W *, const char *, const char *); extern void webkit_web_view_evaluate_javascript(W *, const char *, long, const char *, const char *, void *, void *, void *);
extern void *webkit_javascript_result_get_js_value(void *); extern char *jsc_value_to_string(void *);
static W *view; static char *buf; static size_t have, room;
static int no_menu(void) { return 1; }
static void said(void *m, void *result, void *d) { (void)m; (void)d; char *s = jsc_value_to_string(webkit_javascript_result_get_js_value(result)); if (s) { size_t n = strlen(s); s[n] = '\n'; for (size_t a = 0; a <= n;) { ssize_t k = write(1, s + a, n + 1 - a); if (k < 0 && errno == EAGAIN) { struct pollfd p = {1, POLLOUT, 0}; if (poll(&p, 1, 5000) > 0) continue; exit(1); } /* a sound is bigger than the pipe */ if (k < 0 && errno == EINTR) continue; if (k <= 0) exit(1); a += (size_t)k; } s[n] = 0; g_free(s); } }
static int more(int fd, int cond, void *d) {
  (void)d; (void)cond; if (room - have < 65536) { room = room * 2 + 131072; buf = realloc(buf, room); if (!buf) exit(1); }
  ssize_t n = read(fd, buf + have, room - have - 1); if (n < 0 && (errno == EAGAIN || errno == EINTR)) return 1; if (n <= 0) { gtk_main_quit(); return 0; }
  have += (size_t)n; char *l = buf, *e;
  while ((e = memchr(l, '\n', have - (size_t)(l - buf)))) { *e = 0; char *js; if (asprintf(&js, "window.fromPlugin&&fromPlugin(%s)", l) > 0) { webkit_web_view_evaluate_javascript(view, js, -1, NULL, NULL, NULL, NULL, NULL); free(js); } l = e + 1; }
  have -= (size_t)(l - buf); memmove(buf, l, have); return 1;
}
static int all(char *p, size_t n) { while (n) { ssize_t k = read(0, p, n); if (k < 0 && errno == EINTR) continue; if (k <= 0) return 0; p += k; n -= (size_t)k; } return 1; }
int main(int c, char **v) {
  for (int fd = 3; fd < 1024; fd++) close(fd); /* the DAW's files are not ours */
  char head[128]; size_t i = 0; while (i < sizeof head - 1 && all(head + i, 1) && head[i] != '\n') i++; head[i] = 0;
  unsigned long parent; int w, h; size_t n; if (sscanf(head, "%lu %d %d %zu", &parent, &w, &h, &n) != 4 || n > 1 << 24) return 1;
  char *page = calloc(1, n + 1); if (!page || !all(page, n)) return 1;
  if (!gtk_init_check(&c, &v)) return 1;
  W *plug = gtk_plug_new(parent); view = webkit_web_view_new(); void *m = webkit_web_view_get_user_content_manager(view);
  g_signal_connect_data(m, "script-message-received::host", (Callback)said, NULL, NULL, 0); webkit_user_content_manager_register_script_message_handler(m, "host");
  g_signal_connect_data(view, "context-menu", (Callback)no_menu, NULL, NULL, 0); g_signal_connect_data(plug, "destroy", (Callback)gtk_main_quit, NULL, NULL, 0);
  gtk_window_set_default_size(plug, w, h); gtk_widget_set_size_request(view, w, h); gtk_container_add(plug, view); const char *lang = getenv("LC_ALL"); if (!lang || !*lang) lang = getenv("LANG"); webkit_web_view_load_html(view, page, lang && !strncmp(lang, "zh", 2) ? "https://mochi.local/?lang=zh" : "https://mochi.local/"); gtk_widget_show_all(plug);
  fcntl(0, F_SETFL, fcntl(0, F_GETFL) | O_NONBLOCK); g_unix_fd_add(0, 1 | 16, more, NULL); /* in, hang-up */
  gtk_main(); return 0;
}
