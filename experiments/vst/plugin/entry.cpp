#include <clap/clap.h>
extern "C" {
bool probe_init(const char *path);
void probe_deinit(void);
const void *probe_factory(const char *id);
extern const CLAP_EXPORT clap_plugin_entry_t clap_entry;
const CLAP_EXPORT clap_plugin_entry_t clap_entry = {CLAP_VERSION_INIT, probe_init, probe_deinit, probe_factory};
}
