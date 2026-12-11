# Exile Atlas

Offline Windows leveling companion for Path of Exile 2 **1.0.0**. This is the first playable planning slice, not a combat simulator. This product isn't affiliated with or endorsed by Grinding Gear Games in any way.

## Windows

Use the x64 NSIS installer or launch `exile-atlas.exe` directly with Microsoft Edge WebView2 installed. Development builds are unsigned. For a source build install [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/), stable Rust and Node 22.12+. From `apps/desktop` run `npm ci`, then `npm run tauri -- dev` or `npm run tauri -- build --bundles nsis`. Native output goes to `target/release/` and `target/release/bundle/nsis/`.

Select **Arc Stormweaver**, enter a character name and create a level-one Sorceress. Open **Passive tree** to inspect Spell Damage and mark each point as you spend it. The slider previews without saving. **Leveling guide** tracks objectives by stage. In **Skills**, add Spark and supports; when you can cut Arc, remove Spark and add Arc with your chosen supports. **Companion** opens a separate always-on-top checklist and next point view.

One character per Windows profile. Progress is stored in `%LOCALAPPDATA%\org.exileatlas.desktop\atlas.sqlite` and retained across launches; close both windows before backing it up. UI preferences are local to WebView2. No account, telemetry, game access or remote sync. Guide stages, character level and earned points are manually tracked, not automatically reconciled. See [roadmap](ROADMAP.md), [data provenance](GAME_DATA.md), [calculation coverage](CALCULATION_COVERAGE.md) and [contributing](CONTRIBUTING.md).
