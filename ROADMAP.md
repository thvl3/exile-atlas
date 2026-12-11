# Implementation status

## Phase 1.5 · Windows leveling preview

One local profile, manual reconciliation of level, rewards and trial pairs, separate 89-point Sorceress and eight-point Stormweaver guidance, original guide retention with opt-in migration, and an eight-stage guide to first maps. The main workspace and companion use the same Rust advice and transactional SQLite saves. Gem planning uses tracked totals and inventory rather than assuming drops. Session history is local to a window.

This is not a public release. Remaining gates: signed distribution, third-party and GGG redistribution clearance, fresh Windows-account testing, broader hardware and accessibility coverage, and verification during real gameplay. Not modeled: automatic quest reconciliation, every socket or skill interaction, item-granted levels, per-weapon-set trees and build effectiveness. Companion shortcuts are local to the focused app, not global game input.

## Phase 2 · local build review and assistant access

Implemented: experimental native PoE 2 comparison-target import, English clipboard equipment tracking, prioritized discrepancy reports, read-only stdio MCP, optional revision-bound proposal inbox, approval and undo. Codex can launch the installed server directly. ChatGPT requires a separately authorized private OpenAI tunnel; launchers do not create an account, register a plugin or run automatically.

Official character synchronization is blocked until GGG accepts an application registration and grants `account:characters` access. The documented API is a server snapshot, not a stream of active gameplay. No undocumented endpoints, game files, screen monitoring or memory access are used.

## Phase 2.1 · Path of Building bridge

Implemented local PoE 2 saved XML discovery, explicit preview and linking, automatic save detection, independent snapshot comparisons, companion advice and MCP inspection. This is not an automatic GGG account refresh. Custom PoB directories, unsaved edits, build codes, writing back and executing PoB calculations are outside this bridge.

## Subsequent phases

2. Remaining build management: multiple builds, migration between game versions, native export, PoB share codes and full equipment editing.
3. Rust combat calculations, validated fixtures and source-by-source explanations.
4. Official authorized character synchronization, progression reconciliation and supported trade integrations.
5. Deterministic optimization, Pareto comparisons and scenario analysis.
