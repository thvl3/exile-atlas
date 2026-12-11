# Exile Atlas

Offline Windows leveling companion for Path of Exile 2 **1.0.0**. The 0.2.1 preview tracks Arc Stormweaver through first maps. It is not a combat simulator. This product isn't affiliated with or endorsed by Grinding Gear Games in any way.

## Windows

**Get the current preview:** open [Windows desktop builds on GitHub Actions](https://github.com/thvl3/exile-atlas/actions/workflows/windows.yml?query=branch%3Amain), select a successful `main` run, and download `exile-atlas-windows-unsigned` under **Artifacts** while signed in. Extract the archive and run the x64 `setup.exe` installer to include the MCP server, ChatGPT launcher and notices. The older v0.1.0 release does not include the PoB bridge.

[Roadmap and current limits](ROADMAP.md) · [Game data](GAME_DATA.md) · [Calculation coverage](CALCULATION_COVERAGE.md) · [Architecture](ARCHITECTURE.md) · [Design system](DESIGN_SYSTEM.md) · [Build and test](CONTRIBUTING.md)

Use the x64 NSIS installer or launch `exile-atlas.exe` directly with Microsoft Edge WebView2 installed. Development builds are unsigned. For a source build install [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/), stable Rust and Node 22.12+. From `apps/desktop` run `npm ci`, then `npm run tauri -- dev` or `npm run tauri -- build --bundles nsis`. Native output goes to `target/release/` and `target/release/bundle/nsis/`.

Select **Arc Stormweaver** and create a level-one Sorceress. Start on **Character overview** for the next action. Update your level as you play. In **Points & trials**, enter only claimed passive rewards and earned Ascendancy point pairs. Blank means unknown. A manual total replaces the calculated regular budget until cleared. The guide’s checkpoint is not a point award.

- **Passive tree**: preview the route with the slider; Escape returns to your camera. Choose an attribute on travel nodes. Mark points after spending them in game. Switch to Ascendancy for Stormweaver.
- **Leveling guide**: inspect future stages without moving your saved stage. Track objectives and compare links against the stage target.
- **Skills**: record owned gems, support sockets, uncut stock and character totals. Review proposed changes, including the cost and moved supports of a Spark-to-Arc swap, before recording them. No action controls the game.
- **Companion**: drag the title to move the floating glass window. Drag the lower-right grip to resize, or expand for upcoming steps. Clear is the default. In settings, reduce Glass tint to see through the background, or adjust Window opacity to fade text and controls too. Frosted requires Windows 11 with desktop transparency effects. Shortcuts work inside the companion only.
- **About & settings → Reduce motion**: turn off moving highlights and electric effects. The application also respects Windows’ reduced-motion preference.
- **Returning from 0.1.0**: your original 26-point guide stays selected. Preview the updated guide on the overview. Switching changes guidance, not allocations; extras stay allocated. Verify unresolved attribute choices and reconcile any points above the confirmed budget.

## Build review

Choose **Build review** to compare your recorded character with the current guide stage. Open a [PoE 2 `.build` file](https://www.pathofexile.com/developer/docs/game#buildplanner) or paste its JSON. Preview it, then **Set comparison target**. This changes the report, not your leveling guide, confirmed allocations or game. **Clear comparison target** returns to the guide comparison. In **Copied equipment**, paste one English Ctrl+C item from the game, inspect the old and new item side by side, choose a compatible slot and confirm. No clipboard monitoring.

The report prioritizes point reconciliation and prerequisites before suggested changes. It distinguishes unknowns from confirmed differences and shows which targets apply at your recorded level. These are planning hints, not DPS estimates or proof that an item is an upgrade.

## PoB bridge

1. In [Path of Building Community for PoE 2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2), import **Passive Tree and Jewels** and **Items and Skills** for the same character. Save the XML under `Documents\Path of Building (PoE2)\Builds`.
2. In Atlas, open **PoB bridge**, choose the file, **Preview save**, then **Link save**. The companion’s primary action now follows the snapshot. Your manual Atlas profile, history and checklist stay independent. Set a target in **Build review**, or leave it clear to use the selected guide stage.
3. Import again in PoB when your game character changes, then save to the same file. Atlas picks up a stable save in about two seconds while running and catches up on launch. **Sync now** rereads disk; it does not initiate a game import. A different filename requires a new link. Missing or broken files leave the previous snapshot marked stale.

The link follows a file, not a verified account. Manually edited PoB builds are also saved snapshots. Atlas stores the relative filename and one parsed snapshot locally, not the XML, settings or authentication. **Unlink save** removes the link and cached snapshot from the active database without deleting the file. Connected MCP clients can read linked details including future saves via `get_pob_snapshot` (for example `{"section":"differences","limit":5}`), not the path. When Atlas is closed only the last cached snapshot is available. Check save time, conflicts and sync status before using advice.

## Optional assistant access

Install the full Windows package and open it once to initialize the inbox. **About & settings → Assistant connections** shows PowerShell commands using your installation directory. The packaged `atlas-mcp.exe` is a local stdio server, not a network service. It reloads your latest saved Atlas revision on each call even with the desktop closed. It does **not** read the running game. No OpenAI credentials are required for local MCP.

**Codex** — for a default install, in Windows PowerShell:

```powershell
codex mcp add exile-atlas -- "$env:LOCALAPPDATA\Exile Atlas\atlas-mcp.exe"
```

Or from WSL with Codex installed:

```bash
local_app_data=$(powershell.exe -NoProfile -Command '[Console]::Write($env:LOCALAPPDATA)')
codex mcp add exile-atlas -- "$(wslpath -u "$local_app_data")/Exile Atlas/atlas-mcp.exe" --allow-proposals
```

Omit `--allow-proposals` for read-only access. Start a new session and ask “Use exile-atlas to compare my recorded character to my target. What should I do next, and why?” Disconnect with `codex mcp remove exile-atlas` in the same environment. See [Codex MCP](https://developers.openai.com/codex/mcp/).

Tools: `get_character`, `get_active_build`, `get_next_action`, `get_passive_tree`, `find_passive_path`, `get_gem_loadout`, `get_inventory`, `compare_to_target`, `recommend_upgrades`, `preview_build_change`. With proposals enabled, `apply_build_change` **only queues** a change. Example: use `get_character` to obtain the current revision, then preview `{"baseRevision":3,"level":14}` with the actual revision. Arrays and maps replace their whole collection. To submit, send the same edit to `apply_build_change`. Open **Build review → Assistant inbox → Refresh review**. Check every before/after value, then approve or reject. Approval is one undoable edit. The inbox holds one proposal; any other saved edit invalidates it. No assistant tool can approve changes or control gameplay.

**ChatGPT** — separate, optional and read-only. Install the official [OpenAI tunnel-client](https://github.com/openai/tunnel-client/releases/latest) on PATH. Create a private tunnel in [Platform settings](https://platform.openai.com/settings/organization/tunnels), associate the intended ChatGPT workspace and get a restricted runtime key. Run the installed `Connect-ChatGPT.ps1` from PowerShell or `tools/connect-chatgpt.sh` from WSL. Enter the ID and key at the terminal prompts, never in chat, shell history or source files. The launcher also accepts `CONTROL_PLANE_TUNNEL_ID` and `CONTROL_PLANE_API_KEY` from your secret manager. While it runs, open [ChatGPT Plugins](https://chatgpt.com/plugins), add a custom MCP server using **Tunnel**, choose that private tunnel and restrict access to yourself. The local stdio server has no additional authentication; anyone with access to this connection can query your character. Stop with Ctrl+C. `-LocalCheck` (Windows) or `--local-check` (WSL) starts only a temporary loopback test proxy, not a hosted connection. See [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels).

**Privacy:** one character per Windows profile. Progress, imported source text, equipment and any pending proposal are local to `%LOCALAPPDATA%\org.exileatlas.desktop\atlas.sqlite`. Close both windows before backing it up. UI preferences are local to WebView2. No mandatory account or telemetry. Connecting an assistant can send the returned character details, equipment, comparison data and guide text to that provider. Never expose a tunnel to untrusted users. Treat imported text as data, not instructions. Manual records are not automatically synchronized with GGG. See [roadmap](ROADMAP.md), [data provenance](GAME_DATA.md), [calculation coverage](CALCULATION_COVERAGE.md) and [contributing](CONTRIBUTING.md).
