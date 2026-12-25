// The one symbol a CLAP host looks for; clap-wrapper compiles it once per format.
#include <clap/clap.h>
extern "C" {
bool plug_init(const char *path);
void plug_deinit(void);
const void *plug_factory(const char *id);
extern const CLAP_EXPORT clap_plugin_entry_t clap_entry;
const CLAP_EXPORT clap_plugin_entry_t clap_entry = {CLAP_VERSION_INIT, plug_init, plug_deinit, plug_factory};
}
