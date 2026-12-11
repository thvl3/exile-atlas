# Game data · 1.0.0

**Local PoB XML:** [Community PoE 2 save format](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/tree/dev/src/Classes) is user-provided, not a verified game export. Read `PathOfBuilding2` UTF-8 XML up to 4 MiB, active item/skill sets and selected spec only. Preserve the spec’s `treeVersion` separately from the build format. Only matching `1_0` Sorceress / Stormweaver graphs qualify for Atlas passive guidance. Unclassified and weapon-specific nodes are not shortcuts. Discovery covers eight subfolder levels, up to 1,024 saves and 8,192 entries; use regular local files rather than links or reparse points.

The [official export](https://github.com/grindinggear/poe2-skilltree-export/tree/1.0.0) is the authoritative topology. See [developer exports](https://www.pathofexile.com/developer/docs/data) and [third-party requirements](https://www.pathofexile.com/developer/docs). No official artwork ships. The export has no separate open-source license. Do not assume permission to relicense GGG content or distribute derivatives commercially. Confirm redistribution rights before a public release.

## Graphs and routes

`node tools/data-importer/import-tree.mjs` uses the pinned export or a local export path. `data/manifests/tree.json` records the commit, digests and point-rule evidence. `data/tree.json` contains 4,680 regular entries and 21 Stormweaver entries including free markers. Regular root 54447 and Stormweaver root 40721 never cost points. The graphs do not share edges. Other classes, restricted unlocks, anointments, special jewel connections and weapon-specific passives are not allocation paths. Lines indicate connectivity, not the original artwork.

`data/routes.json` is editorial. All supplied prefixes are connected without corrections. Original and new regular routes share 17 nodes and agree through step 5. Step 6 changes from Cast Speed (29502) to Elemental Damage (22314). A union would cost 98 points, not 89. Guidance never selects a union or automatically refunds extras. `data/guide-legacy.json` retains the reviewed guide; the updated Stormweaver pairs end at Constant Gale, Strike Twice, Storm’s Recollection and Force of Will. The last pair branches from Constant Gale; Mana used to absorb incoming damage may leave too little for casting.

## Native comparison data

The [GGG Build Planner format](https://www.pathofexile.com/developer/docs/game#buildplanner) is experimental v1 JSON, not a character export. The importer limits UTF-8 inputs to 256 KiB per build and 16 KiB per English copied item. IDs resolve through `data/native-ids.json`; regenerate with `node tools/data-importer/native-ids.mjs <data.json> <Gems.lua>` using the source hashes in `data/manifests/native-ids.json`. The importer reads text fields from the pinned [Path of Building Community gem metadata](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/9a094f80853e72e5ca4a71530363dd5ea478dcb0/src/Data/Gems.lua), never executes Lua. Recognition is broader than verified gem compatibility. Unknown IDs, alternate weapon sets, unavailable class trees and unsupported links are called out. Level intervals are interpreted inclusively, with a scalar treated as the starting level.

`data/manifests/items.json` records clipboard samples and slot sources. Equipment slots are class candidates, not proof of pairing, capacity or eligibility. A copied item does not update recorded attributes, Spirit or defenses. Keep gear totals manually reconciled.

## Evidence, not automatic unlocks

The regular allowance is level minus one plus confirmed quest points unless manually overridden. Count default-tree quest points once, not per weapon set. Trial progress means confirmed point pairs, not trial completions. The campaign reward total and exact late trial thresholds are not established by the topology. Checkpoint totals 16, 39, 56, 69, 81 and 89 are planning targets, never awards. At level 65, 89 points would require 25 non-level points; do not assume those rewards are available.

`data/guide.json` carries eight stages. See [1.0 patch notes](https://pathofexile2.com/news/683), `data/manifests/guide.json` and `data/manifests/gems.json` for sources, confidence and conflicts. The linked gem records are community references, not in-game tests. `data/gem-levels.json` covers base requirements, not item-granted levels. Compatibility is a curated subset. Optional staff skills are not owned gems. Inventory is manual; unknown data is not evidence of an unlock. No recommendation is a verified damage or optimality claim.

For a new patch, preserve old catalogs and builds. Regenerate a separate snapshot, review graph and guide changes and require explicit migration before switching. Do not overwrite user state on version mismatch.
