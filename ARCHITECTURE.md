# Architecture

## Decision: read PoB saves, not its session

Use the Windows Documents known folder, never PoB settings or authorization. Native Rust lists regular XML descendants under `Path of Building (PoE2)\Builds`; the UI cannot provide a root. A SHA-256 check binds the link to the previewed bytes. The worker checks one selected path every second, waits for two matching metadata samples and periodically verifies content to catch same-size, same-time rewrites. Reopening the path handles replacement by rename. No process hooks or always-on network services. `quick-xml` supplies bounded event parsing; `sha2` supplies the digest. Both were already in the workspace dependency graph.

The watcher and link controls serialize on a separate SQLite connection. The singleton `pob_snapshot` row owns a separate generation, relative key, timestamps, parsed evidence and refresh error. A failed refresh preserves the last good evidence. Success invalidates both windows’ PoB queries but never writes planner progress or clears proposals. Reports use the current target or stage, independently of snapshot age. MCP reads the cache only and cannot link files. The QA browser adapter reads only `target/pob-qa`.

## Decision: a single offline profile for the first leveling slice

The installed app has no HTTP server or remote data dependencies. The Windows Tauri host in `apps/desktop/src-tauri` owns the SQLite connection. Local webviews request catalog, load, save, path preview and scoped navigation/window controls; they have no filesystem, shell or external URL plugin. The second window shares the database and listens for committed changes. A SQLite immediate transaction reads the previous snapshot, checks the revision and validates the edit before writing. Stale revisions cannot overwrite another window. React Query owns the loaded snapshot; undo/redo is session-local and invalidated by external changes. Zustand stores UI preferences separately.

Only the companion uses a transparent, undecorated WebView2 window. The default Clear mode needs no backdrop. Windows-wide acrylic extends beyond the rounded hit area, so Frosted uses a Windows Composition host backdrop with a matching geometric clip below WebView2. The `windows` and `windows-numerics` bindings already in the Tauri dependency graph expose the native compositor and DPI-aware hit region. No screen capture enters the application. Glass tint and content opacity are separate local display preferences. The companion has narrowly scoped permissions for dragging, resizing, minimizing and closing.

`atlas-core` loads a pinned catalog and validates the graph, guide and proposed progress. `atlas-storage` handles SQLite with bundled rusqlite so users need no SQLite installation. Neither depends on Tauri. The type boundary is `apps/desktop/src/contract.ts` and Serde wire types. The renderer can highlight candidate nodes but cannot authorize writes. A future multi-build library needs an explicit schema migration, not an implicit replacement of the current profile.

## Decision: ship a preprocessed tree

The importer projects GGG’s export to a Sorceress view during development. Rust embeds it with guide data; no raw art or live parser ships. This reduces runtime dependencies and makes an offline installation reproducible. Game patch updates require a reviewed dataset change; see GAME_DATA.md.

## Decision: version recommendations independently of the graph

The original guide is an immutable snapshot. Missing `guideVersion` decodes to 1; new profiles explicitly use 2. Old positional checklist keys are permanent IDs, not indices in the new guide. Newly worded objectives get new IDs. An explicit migration maps old stages 0–7 to 0, 0, 1, 2, 3, 4, 5, 7. The split Acts 4–6 stage starts at Act 4 rather than assuming further progress. Session undo restores the exact former stage. The migration preview and opening a profile do not write to SQLite.

The Rust `Snapshot` flattens saved progress and attaches freshly derived `Guidance` for that revision. Guidance is never an input to saves. An accepted gem suggestion edits the inventory and skills together. Unknown totals remain nullable; a missing attribute choice on an old allocation means unresolved. Load validation distinguishes a structurally invalid tree from an existing budget discrepancy. A refund that leaves a legal alternate path may require reordering the surviving points, never adding connecting nodes automatically.

## Decision: separate comparison targets and assistant proposals

`atlas-import` validates the experimental GGG build format and English Ctrl+C item text and compares them to saved local evidence. The leveling guide remains independent. Missing comparison fields in older saves mean no imported target and no tracked equipment. The same validation applies at desktop save and load boundaries. No imported markup, links or scripts are executed.

`atlas-mcp` is a standalone stdio process. It reopens SQLite read-only per tool call, has no network transport, and starts no background daemon. Codex launches it directly; the optional external OpenAI tunnel client can launch the same read-only executable. The database override is a process option for development, never a tool argument. Model calls have no arbitrary SQL, filesystem or game access. Sharing tool results with a model crosses the local privacy boundary.

Proposal mode uses a separate restricted storage capability to insert one validated change in the `proposals` table. There is no MCP approval command. The desktop shows a Rust-generated diff and approves by proposal ID and base revision, never by a client-supplied replacement snapshot. Approval revalidates under an immediate transaction and clears the inbox atomically. The new revision is propagated to the companion and undo uses the normal validated save path. A different save invalidates the proposal. The inbox refreshes on focus or explicit request rather than polling during play.

## Browser verification

`tools/preview` is a development-only adapter. Starting Vite with `ATLAS_PREVIEW=1` allows same-origin POSTs to explicitly named planner and review commands backed by a short-lived Rust process and `target/preview.sqlite`. This exercises the same catalog and storage but not native window behavior. Do not expose the development server to the network. Production Vite builds do not include the middleware.
