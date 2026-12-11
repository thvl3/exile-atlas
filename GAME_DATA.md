# Game data

The [official GGG export](https://github.com/grindinggear/poe2-skilltree-export/tree/1.0.0) is the authoritative topology for this snapshot. See [developer exports](https://www.pathofexile.com/developer/docs/data) and [third-party requirements](https://www.pathofexile.com/developer/docs). Game content belongs to Grinding Gear Games; the export does not specify an open-source license. Do not assume permission to relicense the data or artwork. Check distribution rights before public release. No official artwork ships.

`node tools/data-importer/import-tree.mjs` fetches a hash-pinned export or takes a local export path. `data/manifests/tree.json` records the source and projection. `data/tree.json` contains 4,680 entries, including nonallocatable reference markers. Regular Sorceress allocation only: no Ascendancy, special unlocks or anointments. Straight edges indicate graph links, not a reproduction of in-game art. The 26-point route is editorial, not official or optimized. Generic Attribute nodes do not record a chosen attribute.

`data/guide.json` is an original, hand-authored eight-stage guide. [Patch notes](https://pathofexile2.com/news/683), individual gem records and cross-references are listed in `data/manifests/guide.json`. The referenced Stormweaver.html was not in the repository. Suggested stage levels are not availability checks. Support lists are a curated subset, not a full game database. No in-game validation is claimed.

For a new patch, preserve the original catalog and builds. Regenerate a separate snapshot, review graph and guide changes, run importer and Rust validation and design an explicit migration before allowing users to switch. Do not overwrite user state on a version mismatch.
