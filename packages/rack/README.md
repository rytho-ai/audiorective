# @audiorective/rack

A patch as plain JSON (`Patch`: modules, params, cables with an optional `depth`) and `createRack`, which keeps a live graph of `@audiorective/core` modules equal to it, also under a host that owns the patch (a DAW track, an app's own store, an offline render). `checkPatch` and `rackEdits` work on patch data without an engine, and `@audiorective/rack/mcp` has `rackTools`, the agent tools generated from the catalog and the rack. Depends only on `@audiorective/core`. See the [rack documentation](../../docs/rack.md).
