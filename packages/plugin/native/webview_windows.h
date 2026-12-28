#pragma once
#include <stddef.h>
#include <stdint.h>
#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif
void *browser_open(uintptr_t parent, int width, int height, const unsigned char *html, size_t size, void *context);
void browser_close(void *browser);
bool browser_visible(void *browser, bool visible);
void browser_send(void *browser, const char *json, size_t size);
bool editor_receive(void *context, char *line);
void editor_tick(void *context);
#ifdef __cplusplus
}
#endif
