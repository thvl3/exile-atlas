use atlas_core::{Atlas, NodeId, Passive, Progress};
use atlas_import::{
    change_schema, compare, parse_item, preview_change, Change, Comparison, Difference, Item, SLOTS,
};
use atlas_storage::Store;
use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};
use std::{borrow::Cow, path::PathBuf};

mod pob;

const NO_DATABASE: &str = "Could not open the local planner database. Open Exile Atlas and save a character first, or check the configured database.";
const NO_CHARACTER: &str = "No saved character. Create and save one in Exile Atlas first.";
const LOAD_FAILED: &str =
    "The saved local record could not be read or validated. Check it in Exile Atlas.";
const TREE_LIMIT: usize = 50;
const COMPARISON_LIMIT: usize = 20;
const RECOMMEND_LIMIT: usize = 10;
const SEARCH_LENGTH: usize = 80;

#[derive(Clone, Copy)]
enum Tool {
    Character,
    PobSnapshot,
    ActiveBuild,
    NextAction,
    PassiveTree,
    PassivePath,
    GemLoadout,
    Inventory,
    Compare,
    Upgrades,
    Preview,
    Queue,
}

impl Tool {
    const ALL: [Self; 12] = [
        Self::Character,
        Self::PobSnapshot,
        Self::ActiveBuild,
        Self::NextAction,
        Self::PassiveTree,
        Self::PassivePath,
        Self::GemLoadout,
        Self::Inventory,
        Self::Compare,
        Self::Upgrades,
        Self::Preview,
        Self::Queue,
    ];

    fn name(self) -> &'static str {
        match self {
            Self::Character => "get_character",
            Self::PobSnapshot => "get_pob_snapshot",
            Self::ActiveBuild => "get_active_build",
            Self::NextAction => "get_next_action",
            Self::PassiveTree => "get_passive_tree",
            Self::PassivePath => "find_passive_path",
            Self::GemLoadout => "get_gem_loadout",
            Self::Inventory => "get_inventory",
            Self::Compare => "compare_to_target",
            Self::Upgrades => "recommend_upgrades",
            Self::Preview => "preview_build_change",
            Self::Queue => "apply_build_change",
        }
    }

    fn description(self) -> &'static str {
        match self {
            Self::Character => "Read the manual planner record's level, allocations, checklist, and confirmed point inputs, with a separately labeled linked Path of Building summary if available. Unknown inputs are null; none are read from the game.",
            Self::PobSnapshot => "Read the desktop's last synced linked Path of Building snapshot, with Unix millisecond timestamps, observed values, unverified nodes, comparison conflicts and separate advice. Stats are PoB calculations, not live values. Page a section at a time and restart if generation or planner revision changes.",
            Self::ActiveBuild => "Read the active offline leveling guide, current stage, and recommended routes. An optional imported comparison target is separate.",
            Self::NextAction => "Read the active guide's next recommendation and any unmet prerequisites, based on the manual planner record. Linked Path of Building advice is separate. Does not perform the action.",
            Self::PassiveTree => "Search or page one embedded passive tree by exact numeric ID or text in a node name or stat. Nodes indicate local allocation and guide membership.",
            Self::PassivePath => "Find the fewest additional allocatable nodes from the saved tree to a target ID. This is topology, not a point budget check or an allocation.",
            Self::GemLoadout => "Read recorded skills, supports, gem levels and sockets, alongside the active guide's loadout and gem advice. These are not verified in-game.",
            Self::Inventory => "Read recorded gem inventory and copied equipment summaries. Pass a slot for bounded properties, requirements and modifiers; no inferred item scores.",
            Self::Compare => "Page through manual planner differences and warnings for the imported target, or the current guide stage if no target is imported. Use get_pob_snapshot for linked Path of Building differences. Does not include the raw build import.",
            Self::Upgrades => "Review prioritized manual planner differences and separate current-stage guide suggestions. Linked Path of Building advice is separate. Not a damage calculation, trade search, respec, or validated gear upgrade.",
            Self::Preview => "Validate a proposed change to local planner progress at baseRevision and return a read-only diff. Does not edit progress or queue anything.",
            Self::Queue => "Only after explicit player consent, queue a reviewed local change at baseRevision. The desktop must approve it visually. This does not change saved progress or the game.",
        }
    }

    fn input(self) -> Value {
        match self {
            Self::PobSnapshot => pob::input(),
            Self::PassiveTree => schema(
                json!({
                    "tree": { "type": "string", "enum": ["regular", "ascendancy"], "default": "regular" },
                    "query": { "type": "string", "maxLength": SEARCH_LENGTH },
                    "offset": offset_schema("Offset in matching nodes; use nextOffset from the previous page."),
                    "limit": limit_schema(TREE_LIMIT, default_tree_limit()),
                }),
                &[],
            ),
            Self::PassivePath => schema(
                json!({
                    "targetId": { "type": "integer", "minimum": 0, "maximum": u32::MAX },
                }),
                &["targetId"],
            ),
            Self::Inventory => schema(json!({ "slot": { "type": "string", "enum": SLOTS } }), &[]),
            Self::Compare => schema(
                json!({
                    "offset": offset_schema("Offset in differences; use differences.nextOffset."),
                    "warningOffset": offset_schema("Offset in warnings; use warnings.nextOffset."),
                    "limit": limit_schema(COMPARISON_LIMIT, default_comparison_limit()),
                }),
                &[],
            ),
            Self::Upgrades => schema(
                json!({ "limit": limit_schema(RECOMMEND_LIMIT, default_upgrades_limit()) }),
                &[],
            ),
            Self::Preview | Self::Queue => change_schema(),
            _ => schema(json!({}), &[]),
        }
    }

    fn includes_pob(self) -> bool {
        matches!(
            self,
            Self::Character | Self::NextAction | Self::Compare | Self::Upgrades
        )
    }

    fn read_only(self) -> bool {
        !matches!(self, Self::Queue)
    }

    fn definition(self) -> Value {
        json!({
            "name": self.name(),
            "description": self.description(),
            "inputSchema": self.input(),
            "annotations": {
                "readOnlyHint": self.read_only(),
                "destructiveHint": false,
                "idempotentHint": self.read_only(),
                "openWorldHint": false,
            },
        })
    }
}

fn schema(properties: Value, required: &[&str]) -> Value {
    json!({ "type": "object", "properties": properties, "required": required, "additionalProperties": false })
}

fn offset_schema(description: &str) -> Value {
    json!({ "type": "integer", "minimum": 0, "maximum": u32::MAX, "default": 0, "description": description })
}

fn limit_schema(max: usize, default: usize) -> Value {
    json!({ "type": "integer", "minimum": 1, "maximum": max, "default": default })
}

fn default_tree_limit() -> usize {
    25
}
fn default_comparison_limit() -> usize {
    10
}
fn default_upgrades_limit() -> usize {
    5
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Tree {
    #[default]
    Regular,
    Ascendancy,
}

impl Tree {
    fn name(&self) -> &'static str {
        match self {
            Self::Regular => "regular",
            Self::Ascendancy => "ascendancy",
        }
    }

    fn allocated<'a>(&self, progress: &'a Progress) -> &'a [NodeId] {
        match self {
            Self::Regular => &progress.allocated,
            Self::Ascendancy => &progress.ascendancy,
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Empty {}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TreeArgs {
    #[serde(default)]
    tree: Tree,
    #[serde(default)]
    query: String,
    #[serde(default)]
    offset: u32,
    #[serde(default = "default_tree_limit")]
    limit: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PathArgs {
    target_id: NodeId,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InventoryArgs {
    #[serde(default, deserialize_with = "optional_slot")]
    slot: Option<String>,
}

fn optional_slot<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<String>, D::Error> {
    String::deserialize(deserializer).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CompareArgs {
    #[serde(default)]
    offset: u32,
    #[serde(default)]
    warning_offset: u32,
    #[serde(default = "default_comparison_limit")]
    limit: usize,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UpgradeArgs {
    #[serde(default = "default_upgrades_limit")]
    limit: usize,
}

fn args<T: DeserializeOwned>(args: Value) -> Result<T, String> {
    serde_json::from_value(args)
        .map_err(|_| "Invalid arguments; use the advertised tool schema.".into())
}

fn check_limit(limit: usize, max: usize) -> Result<(), String> {
    (1..=max)
        .contains(&limit)
        .then_some(())
        .ok_or_else(|| format!("limit must be between 1 and {max}."))
}

pub struct Tools {
    database: PathBuf,
    allow_proposals: bool,
}

impl Tools {
    pub fn new(database: PathBuf, allow_proposals: bool) -> Self {
        Self {
            database,
            allow_proposals,
        }
    }

    fn enabled(&self) -> impl Iterator<Item = Tool> + '_ {
        Tool::ALL
            .into_iter()
            .filter(|tool| tool.read_only() || self.allow_proposals)
    }

    pub fn list(&self) -> Vec<Value> {
        self.enabled().map(Tool::definition).collect()
    }

    pub fn call(&self, name: &str, arguments: Value) -> Option<Result<Value, String>> {
        let tool = self.enabled().find(|tool| tool.name() == name)?;
        Some(self.run(tool, arguments))
    }

    fn run(&self, tool: Tool, arguments: Value) -> Result<Value, String> {
        if matches!(tool, Tool::Queue) {
            let change = args::<Change>(arguments)?;
            let mut store = Store::open_for_proposals(&self.database).map_err(|_| NO_DATABASE)?;
            let pending = store.queue(&change).map_err(|error| {
                if error.starts_with("Could not") || error.starts_with("Invalid saved") {
                    "Could not queue the proposal. Check the saved record and review inbox in Exile Atlas.".into()
                } else {
                    bounded_text(&error, 480).into_owned()
                }
            })?;
            return Ok(envelope(
                store.atlas(),
                pending.preview.revision,
                json!({
                    "proposalId": pending.id,
                    "status": "awaitingDesktopApproval",
                }),
            ));
        }
        let store = Store::open_read_only(&self.database).map_err(|_| NO_DATABASE)?;
        let atlas = store.atlas();
        let progress = store.load().map_err(|_| LOAD_FAILED)?;
        if matches!(tool, Tool::PobSnapshot) {
            return Ok(envelope(
                atlas,
                progress.as_ref().map(|p| p.revision),
                pob::snapshot(&store, args(arguments)?)?,
            ));
        }
        let progress = progress.ok_or(NO_CHARACTER)?;
        let stage = || &atlas.stages(&progress)[progress.stage];
        let mut data = match tool {
            Tool::Character => {
                args::<Empty>(arguments)?;
                json!({
                    "name": bounded_text(&progress.name, 256),
                    "level": progress.level,
                    "guideVersion": progress.guide_version,
                    "stageIndex": progress.stage,
                    "allocatedPassives": progress.allocated,
                    "allocatedAscendancy": progress.ascendancy,
                    "passiveChoices": progress.choices,
                    "checkedObjectives": progress.checked,
                    "confirmedQuestPoints": progress.quest_points,
                    "manualRegularPointTotal": progress.manual_points,
                    "confirmedAscendancyPointPairs": progress.trials,
                })
            }
            Tool::ActiveBuild => {
                args::<Empty>(arguments)?;
                json!({
                    "name": atlas.catalog().build,
                    "guideVersion": progress.guide_version,
                    "stageIndex": progress.stage,
                    "stageCount": atlas.stages(&progress).len(),
                    "stage": stage(),
                    "regularRoute": atlas.route(&progress),
                    "ascendancyRoute": ascendancy_route(atlas, &progress),
                    "hasSeparateComparisonTarget": progress.target.is_some(),
                })
            }
            Tool::NextAction => {
                args::<Empty>(arguments)?;
                let guidance = atlas.guidance(&progress);
                json!({
                    "source": "levelingGuide",
                    "action": guidance.action,
                    "targetId": guidance.target_id,
                    "reason": guidance.reason,
                    "prerequisite": guidance.prerequisite,
                    "desktopDestination": guidance.destination,
                    "regular": guidance.regular,
                    "ascendancy": guidance.ascendancy,
                })
            }
            Tool::PassiveTree => passive_tree(atlas, &progress, args(arguments)?)?,
            Tool::PassivePath => passive_path(atlas, &progress, args(arguments)?)?,
            Tool::GemLoadout => {
                args::<Empty>(arguments)?;
                let advice = atlas.gem_advice(&progress);
                json!({
                    "recordedSkills": progress.skills,
                    "recordedGemLevels": progress.inventory.levels,
                    "recordedSupportSockets": progress.inventory.sockets,
                    "guideLoadout": stage().loadout,
                    "guideGrantedSkills": stage().granted,
                    "guideAdvice": {
                        "action": advice.action,
                        "target": advice.target,
                        "reason": advice.reason,
                        "prerequisite": advice.prerequisite,
                        "swapReason": advice.swap_reason,
                        "changes": advice.changes,
                    },
                })
            }
            Tool::Inventory => inventory(&progress, args(arguments)?)?,
            Tool::Compare => {
                let args: CompareArgs = args(arguments)?;
                check_limit(args.limit, COMPARISON_LIMIT)?;
                let comparison = compare(atlas, &progress).map_err(|_| "The local record could not be compared. Check the comparison target in Exile Atlas.")?;
                comparison_page(&comparison, args)
            }
            Tool::Upgrades => {
                let args: UpgradeArgs = args(arguments)?;
                check_limit(args.limit, RECOMMEND_LIMIT)?;
                let comparison = compare(atlas, &progress).map_err(|_| "The local record could not be compared. Check the comparison target in Exile Atlas.")?;
                let gem = atlas.gem_advice(&progress);
                json!({
                    "comparisonSource": comparison.source,
                    "comparisonName": bounded_text(&comparison.name, 240),
                    "comparisonPriorities": page(&comparison.differences, 0, args.limit, difference),
                    "comparisonWarnings": page(&comparison.warnings, 0, args.limit, |warning| json!(bounded_text(warning, 320))),
                    "separateLevelingGuideSuggestions": {
                        "stageTitle": stage().title,
                        "gear": stage().gear,
                        "upgrades": stage().upgrades,
                        "requirements": stage().requirements,
                        "shopping": stage().shopping,
                        "gemAction": gem.action,
                        "gemTarget": gem.target,
                        "gemReason": gem.reason,
                        "gemPrerequisite": gem.prerequisite,
                    },
                })
            }
            Tool::Preview => {
                let change = args::<Change>(arguments)?;
                let preview = preview_change(atlas, &progress, &change)
                    .map_err(|error| bounded_text(&error, 480).into_owned())?;
                // The next snapshot contains raw imports. Only return the visual deltas.
                json!({ "status": "previewOnly", "changes": preview.changes })
            }
            Tool::PobSnapshot | Tool::Queue => unreachable!(),
        };
        if tool.includes_pob() {
            if let Some(summary) = pob::linked_summary(&store) {
                data["linkedPob"] = summary;
            }
        }
        Ok(envelope(atlas, progress.revision, data))
    }
}

fn envelope(atlas: &Atlas, revision: impl Into<Option<u64>>, data: Value) -> Value {
    json!({
        "source": "localPlanner",
        "gameVersion": atlas.catalog().version,
        "revision": revision.into(),
        "data": data,
    })
}

fn ascendancy_route<'a>(atlas: &'a Atlas, progress: &Progress) -> &'a [NodeId] {
    if progress.guide_version == 2 {
        &atlas.catalog().ascendancy.route
    } else {
        &[]
    }
}

fn bounded_text(text: &str, max_bytes: usize) -> Cow<'_, str> {
    let mut end = text.len().min(max_bytes);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    let prefix = &text[..end];
    let is_control =
        |c: char| c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}');
    if end == text.len() && !prefix.contains(is_control) {
        return Cow::Borrowed(prefix);
    }
    let mut cleaned: String = prefix
        .chars()
        .map(|c| if is_control(c) { ' ' } else { c })
        .collect();
    if end < text.len() {
        cleaned.push('…');
    }
    Cow::Owned(cleaned)
}

fn page<T>(entries: &[T], offset: usize, limit: usize, project: impl Fn(&T) -> Value) -> Value {
    page_iter(entries.iter(), offset, limit, project)
}

fn page_iter<T>(
    entries: impl ExactSizeIterator<Item = T>,
    offset: usize,
    limit: usize,
    project: impl Fn(T) -> Value,
) -> Value {
    let total = entries.len();
    let items: Vec<_> = entries.skip(offset).take(limit).map(project).collect();
    let next = offset.saturating_add(items.len());
    json!({ "items": items, "total": total, "nextOffset": (next < total).then_some(next) })
}

fn passive_tree(atlas: &Atlas, progress: &Progress, args: TreeArgs) -> Result<Value, String> {
    check_limit(args.limit, TREE_LIMIT)?;
    if args.query.chars().take(SEARCH_LENGTH + 1).count() > SEARCH_LENGTH {
        return Err(format!("query must be at most {SEARCH_LENGTH} characters."));
    }
    let catalog = atlas.catalog();
    let (root, nodes, route) = match args.tree {
        Tree::Regular => (catalog.start, &catalog.nodes, atlas.route(progress)),
        Tree::Ascendancy => (
            catalog.ascendancy.start,
            &catalog.ascendancy.nodes,
            ascendancy_route(atlas, progress),
        ),
    };
    let query = args.query.trim().to_lowercase();
    let numeric_id = query.parse::<u32>().ok();
    let offset = args.offset as usize;
    let allocated = args.tree.allocated(progress);
    let mut items = Vec::new();
    let mut total = 0;
    for node in nodes {
        if matches_passive(node, &query, numeric_id) {
            if total >= offset && items.len() < args.limit {
                items.push(json!({
                    "id": node.id,
                    "name": node.name,
                    "stats": node.stats,
                    "kind": node.kind,
                    "links": node.links,
                    "allocatable": node.allocatable,
                    "allocated": allocated.contains(&node.id),
                    "onGuideRoute": route.contains(&node.id),
                }));
            }
            total += 1;
        }
    }
    let next = offset.saturating_add(items.len());
    Ok(json!({
        "tree": args.tree.name(), "rootId": root, "items": items,
        "total": total, "nextOffset": (next < total).then_some(next),
    }))
}

fn matches_passive(node: &Passive, query: &str, numeric_id: Option<u32>) -> bool {
    match numeric_id {
        Some(id) => node.id.0 == id,
        None => {
            query.is_empty()
                || node.name.to_lowercase().contains(query)
                || node
                    .stats
                    .iter()
                    .any(|stat| stat.to_lowercase().contains(query))
        }
    }
}

fn passive_path(atlas: &Atlas, progress: &Progress, args: PathArgs) -> Result<Value, String> {
    let path = atlas.connector(progress, args.target_id)?;
    let tree = if atlas
        .catalog()
        .ascendancy
        .nodes
        .iter()
        .any(|node| node.id == args.target_id)
    {
        Tree::Ascendancy
    } else {
        Tree::Regular
    };
    Ok(json!({
        "tree": tree.name(),
        "targetId": args.target_id,
        "alreadyAllocated": tree.allocated(progress).contains(&args.target_id),
        "additionalPoints": path.len(),
        "nodesToAllocateInOrder": path,
        "topologyOnly": true,
    }))
}

fn inventory(progress: &Progress, args: InventoryArgs) -> Result<Value, String> {
    let copy_error = |_| "A copied equipment record could not be read. Check it in Exile Atlas.";
    if let Some(slot) = args.slot {
        if !SLOTS.contains(&slot.as_str()) {
            return Err("Unknown equipment slot; use a slot from the advertised schema.".into());
        }
        let item = progress
            .equipment
            .get(&slot)
            .map(|raw| parse_item(raw).map_err(copy_error))
            .transpose()?;
        return Ok(json!({ "slot": slot, "recordedItem": item.as_ref().map(item_details) }));
    }
    let mut equipment = Vec::with_capacity(progress.equipment.len());
    for (slot, raw) in &progress.equipment {
        let item = parse_item(raw).map_err(copy_error)?;
        equipment.push(json!({ "slot": slot, "item": item_summary(&item) }));
    }
    Ok(json!({ "recordedGemInventory": progress.inventory, "recordedEquipment": equipment }))
}

fn item_summary(item: &Item) -> Value {
    json!({
        "name": bounded_text(&item.name, 160),
        "base": bounded_text(&item.base, 160),
        "rarity": bounded_text(&item.rarity, 80),
        "itemClass": bounded_text(&item.item_class, 120),
    })
}

fn item_details(item: &Item) -> Value {
    let lines = |values: &[String]| {
        let entries: Vec<_> = values
            .iter()
            .take(32)
            .map(|value| bounded_text(value, 320))
            .collect();
        let truncated =
            values.len() > entries.len() || values.iter().take(32).any(|value| value.len() > 320);
        json!({ "items": entries, "total": values.len(), "truncated": truncated })
    };
    json!({
        "summary": item_summary(item),
        "properties": lines(&item.properties),
        "requirements": lines(&item.requirements),
        "modifiers": lines(&item.modifiers),
        "flags": lines(&item.flags),
        "compatibleSlots": item.slots,
    })
}

fn comparison_page(comparison: &Comparison, args: CompareArgs) -> Value {
    let imported = comparison.build.as_ref().map(|build| {
        json!({
            "ascendancy": build.ascendancy.as_deref().map(|text| bounded_text(text, 160)),
            "passiveEntryCount": build.passives.len(),
            "skillEntryCount": build.skills.len(),
            "equipmentEntryCount": build.slots.len(),
        })
    });
    json!({
        "name": bounded_text(&comparison.name, 240),
        "comparisonSource": comparison.source,
        "importedTargetSummary": imported,
        "differences": page(&comparison.differences, args.offset as usize, args.limit, difference),
        "warnings": page(&comparison.warnings, args.warning_offset as usize, args.limit, |text| json!(bounded_text(text, 320))),
    })
}

fn difference(difference: &Difference) -> Value {
    json!({
        "priority": difference.priority,
        "kind": bounded_text(&difference.kind, 80),
        "subject": bounded_text(&difference.subject, 160),
        "current": bounded_text(&difference.current, 200),
        "target": bounded_text(&difference.target, 200),
        "reason": bounded_text(&difference.reason, 320),
        "nodeId": difference.node,
    })
}
