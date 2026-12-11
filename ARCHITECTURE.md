# Architecture

## Decision: a single offline profile for the first leveling slice

The installed app has no HTTP server or remote data dependencies. The Windows Tauri host in `apps/desktop/src-tauri` owns the SQLite connection. Local webviews can request `catalog`, `load`, `save` and `companion`; they have no filesystem, shell or external URL plugin. The second window shares the same database and listens for committed changes. SQLite serializes writes and stale revisions are rejected instead of overwriting another window. React Query owns the loaded snapshot; undo/redo is session-local and invalidated by external changes. Zustand stores UI preferences separately.

`atlas-core` loads a pinned catalog and validates the graph, guide and proposed progress. `atlas-storage` handles SQLite with bundled rusqlite so users need no SQLite installation. Neither depends on Tauri. The type boundary is `apps/desktop/src/contract.ts` and Serde wire types. The renderer can highlight candidate nodes but cannot authorize writes. A future multi-build library needs an explicit schema migration, not an implicit replacement of the current profile.

## Decision: ship a preprocessed tree

The importer projects GGG’s export to a Sorceress view during development. Rust embeds it with guide data; no raw art or live parser ships. This reduces runtime dependencies and makes an offline installation reproducible. Game patch updates require a reviewed dataset change; see GAME_DATA.md.

## Browser verification

`tools/preview` is a development-only adapter. Starting Vite with `ATLAS_PREVIEW=1` allows same-origin POSTs to three predefined commands backed by a short-lived Rust process and `target/preview.sqlite`. This exercises the same catalog and storage but not native window behavior. Do not expose the development server to the network. Production Vite builds do not include the server middleware.
