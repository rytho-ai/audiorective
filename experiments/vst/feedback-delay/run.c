#include KERNEL
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
void host_report(int a, int b, int c, double d) {}
int main(int c, char **a) { const int bl = atoi(a[3]), n = bl * 128; float *in = malloc((size_t)n * 16), *out = malloc((size_t)n * 8); if (fread(in, 4, (size_t)n * 4, stdin) != (size_t)n * 4) return 1; init(1, atof(a[1])); ptr_par()[0] = (float)atof(a[2]); double t = 0;
  for (int b = 0; b < bl; b++) { for (int k = 0; k < 4; k++) memcpy(ptr_in() + k * 16 * 128, in + (size_t)k * n + b * 128, 512); struct timespec x, y; clock_gettime(CLOCK_MONOTONIC, &x); process(1, b * 128.0); clock_gettime(CLOCK_MONOTONIC, &y); t += (y.tv_sec - x.tv_sec) * 1e3 + (y.tv_nsec - x.tv_nsec) / 1e6; for (int k = 0; k < 2; k++) memcpy(out + (size_t)k * n + b * 128, ptr_out() + k * 16 * 128, 512); }
  fwrite(out, 4, (size_t)n * 2, stdout); fprintf(stderr, "%.2f", t); return 0; }
