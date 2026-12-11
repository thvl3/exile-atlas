# Contributing

Use stable Rust, Node 22.12+ and npm. Install desktop packages with `npm ci` from `apps/desktop`. Use the Tauri 2 Windows prerequisites for native builds. Keep imports deterministic and data updates separate from UI work. Cite sources and applicable licenses. Never commit user databases, keys or signed credentials.

From the repository root run `cargo test -p atlas-core -p atlas-storage` and `node --test tools/data-importer/tree.test.mjs`. In `apps/desktop` run `npm test` and `npm run build`. For browser inspection build `cargo build -p atlas-preview` at the root, then run `ATLAS_PREVIEW=1 npm run dev` in the desktop directory. This uses an isolated local QA database, not the Windows profile.

For native release verification start on a clean Windows test account. Install the NSIS package, launch, select Arc Stormweaver and create a level-one Sorceress. Inspect the first passive, allocate twenty guided points, review stage skills and supports, switch from Spark to Arc, open the companion and check off an objective. Close both windows, relaunch and verify the saved character, allocations, loadout and checklist. Report blockers rather than assuming success.
