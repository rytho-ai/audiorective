#include KERNEL
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
void host_report(int a, int b, int c, double d) {}
/* stdin: left, right, one drive per block */
int main(int c, char **a) { const int bl = atoi(a[2]), n = bl * 128; float *in = malloc((size_t)n * 8), *dr = malloc((size_t)bl * 4), *out = malloc((size_t)n * 8); if (fread(in, 4, (size_t)n * 2, stdin) != (size_t)n * 2 || fread(dr, 4, (size_t)bl, stdin) != (size_t)bl) return 1; d_tables(); d_init(&g, 2, atof(a[1])); double t = 0;
  for (int b = 0; b < bl; b++) { for (int k = 0; k < 2; k++) memcpy(g.in[0][k], in + (size_t)k * n + b * 128, 512); g.par[0] = dr[b]; struct timespec x, y; clock_gettime(CLOCK_MONOTONIC, &x); d_process(&g, 2, b * 128.0, 128); clock_gettime(CLOCK_MONOTONIC, &y); t += (y.tv_sec - x.tv_sec) * 1e3 + (y.tv_nsec - x.tv_nsec) / 1e6; for (int k = 0; k < 2; k++) memcpy(out + (size_t)k * n + b * 128, g.out[0][k], 512); }
  fwrite(out, 4, (size_t)n * 2, stdout); fprintf(stderr, "%.2f", t); return 0; }
