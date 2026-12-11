use super::{
    bounded_text, check_limit, difference, limit_schema, offset_schema, page, page_iter, schema,
};
use atlas_storage::{PobReport, Store};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const LIMIT: usize = 20;
const SOURCE: &str = "pathOfBuilding";
const UNAVAILABLE: &str =
    "The linked Path of Building report could not be read. Check it in Exile Atlas.";

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Section {
    #[default]
    Summary,
    Items,
    ItemProperties,
    ItemModifiers,
    Groups,
    GroupGems,
    Stats,
    Nodes,
    WeaponNodes,
    RegularNodes,
    AscendancyNodes,
    UnknownNodes,
    Choices,
    Differences,
    Conflicts,
    Warnings,
}

impl Section {
    const ALL: [Self; 16] = [
        Self::Summary,
        Self::Items,
        Self::ItemProperties,
        Self::ItemModifiers,
        Self::Groups,
        Self::GroupGems,
        Self::Stats,
        Self::Nodes,
        Self::WeaponNodes,
        Self::RegularNodes,
        Self::AscendancyNodes,
        Self::UnknownNodes,
        Self::Choices,
        Self::Differences,
        Self::Conflicts,
        Self::Warnings,
    ];

    fn has_parent(self) -> bool {
        matches!(
            self,
            Self::ItemProperties | Self::ItemModifiers | Self::GroupGems
        )
    }
}

const fn default_limit() -> usize {
    10
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct SnapshotArgs {
    #[serde(default)]
    section: Section,
    #[serde(default, deserialize_with = "index")]
    index: Option<u32>,
    #[serde(default)]
    offset: u32,
    #[serde(default = "default_limit")]
    limit: usize,
}

fn index<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Option<u32>, D::Error> {
    u32::deserialize(deserializer).map(Some)
}

pub(super) fn input() -> Value {
    schema(
        json!({
            "section": {
                "type": "string",
                "enum": Section::ALL,
                "default": Section::Summary,
                "description": "nodes and weaponNodes are raw exported IDs; only regularNodes and ascendancyNodes are classified against the verified Atlas tree. Stats are PoB calculations."
            },
            "index": {
                "type": "integer", "minimum": 0, "maximum": u32::MAX,
                "description": "Parent index from items or groups; required only for itemProperties, itemModifiers or groupGems."
            },
            "offset": offset_schema("Offset in the section; use page.nextOffset from the same generation and planner revision."),
            "limit": limit_schema(LIMIT, default_limit()),
        }),
        &[],
    )
}

pub(super) fn linked_summary(store: &Store) -> Option<Value> {
    match store.pob_report() {
        Ok(Some(report)) => Some(summary(&report)),
        Ok(None) => None,
        Err(_) => Some(json!({ "source": SOURCE, "state": "unavailable", "error": UNAVAILABLE })),
    }
}

fn summary(report: &PobReport) -> Value {
    let snapshot = &report.snapshot;
    let analysis = &report.analysis;
    let advice = &analysis.advice;
    let stale = report.error.is_some();
    json!({
        "source": SOURCE,
        "state": if stale { "stale" } else { "synced" },
        "savedAt": report.saved_at,
        "syncedAt": report.synced_at,
        "generation": report.generation,
        "error": stale.then_some("The desktop could not refresh the link; this is the last successfully synced snapshot."),
        "className": bounded_text(&snapshot.class_name, 120),
        "ascendancy": snapshot.ascendancy.as_deref().map(|value| bounded_text(value, 120)),
        "level": snapshot.level,
        "autoLevel": snapshot.auto_level,
        "treeVersion": snapshot.tree_version.as_deref().map(|value| bounded_text(value, 80)),
        "target": bounded_text(&analysis.target, 240),
        "conflictCount": analysis.conflicts.len(),
        "differenceCount": analysis.differences.len(),
        "unknownNodeCount": analysis.unknown.len(),
        "advice": (!stale).then(|| json!({
            "action": bounded_text(&advice.action, 240),
            "reason": bounded_text(&advice.reason, 320),
            "prerequisite": bounded_text(&advice.prerequisite, 320),
            "nodeId": advice.node,
        })),
    })
}

pub(super) fn snapshot(store: &Store, args: SnapshotArgs) -> Result<Value, String> {
    check_limit(args.limit, LIMIT)?;
    if args.section.has_parent() != args.index.is_some() {
        return Err("index is required for itemProperties, itemModifiers and groupGems, and is not accepted by other sections.".into());
    }
    let Some(report) = store.pob_report().map_err(|_| UNAVAILABLE)? else {
        return Ok(json!({
            "source": SOURCE,
            "state": "unlinked",
            "savedAt": null,
            "syncedAt": null,
            "generation": null,
        }));
    };
    let snapshot = &report.snapshot;
    let analysis = &report.analysis;
    let mut data = summary(&report);
    data["section"] = json!(args.section);
    let offset = args.offset as usize;
    let limit = args.limit;
    let text_page = |entries: &[String]| {
        page(entries, offset, limit, |text| {
            json!(bounded_text(text, 320))
        })
    };
    let node_page = |entries: &[atlas_core::NodeId]| page(entries, offset, limit, |id| json!(id));
    let section_page = match (args.section, args.index) {
        (Section::Summary, _) => {
            data["counts"] = json!({
                "items": snapshot.items.len(),
                "groups": snapshot.groups.len(),
                "stats": snapshot.stats.len(),
                "nodes": snapshot.nodes.len(),
                "weaponNodes": snapshot.weapon_nodes.len(),
                "regularNodes": analysis.regular.len(),
                "ascendancyNodes": analysis.ascendancy.len(),
                "unknownNodes": analysis.unknown.len(),
                "choices": snapshot.choices.len(),
                "differences": analysis.differences.len(),
                "conflicts": analysis.conflicts.len(),
                "warnings": snapshot.warnings.len(),
            });
            return Ok(data);
        }
        (Section::Items, _) => page_iter(
            snapshot.items.iter().enumerate(),
            offset,
            limit,
            |(index, item)| {
                json!({
                    "index": index,
                    "slot": bounded_text(&item.slot, 80),
                    "name": bounded_text(&item.name, 160),
                    "base": bounded_text(&item.base, 160),
                    "rarity": bounded_text(&item.rarity, 80),
                    "propertyCount": item.properties.len(),
                    "modifierCount": item.modifiers.len(),
                })
            },
        ),
        (Section::ItemProperties | Section::ItemModifiers, Some(index)) => {
            let item = snapshot
                .items
                .get(index as usize)
                .ok_or("No item at that index; page items first.")?;
            data["index"] = json!(index);
            text_page(if matches!(args.section, Section::ItemProperties) {
                &item.properties
            } else {
                &item.modifiers
            })
        }
        (Section::Groups, _) => page_iter(
            snapshot.groups.iter().enumerate(),
            offset,
            limit,
            |(index, group)| {
                json!({
                    "index": index,
                    "slot": group.slot.as_deref().map(|slot| bounded_text(slot, 80)),
                    "enabled": group.enabled,
                    "granted": group.granted,
                    "gemCount": group.gems.len(),
                })
            },
        ),
        (Section::GroupGems, Some(index)) => {
            let group = snapshot
                .groups
                .get(index as usize)
                .ok_or("No group at that index; page groups first.")?;
            data["index"] = json!(index);
            page(&group.gems, offset, limit, |gem| {
                json!({
                    "name": bounded_text(&gem.name, 160),
                    "level": gem.level,
                    "quality": gem.quality,
                    "enabled": gem.enabled,
                    "support": gem.support,
                })
            })
        }
        (Section::Stats, _) => {
            data["statSource"] = json!("pathOfBuildingCalculations");
            page_iter(
                snapshot.stats.iter(),
                offset,
                limit,
                |(name, value)| json!({ "name": bounded_text(name, 160), "value": value }),
            )
        }
        (Section::Nodes, _) => node_page(&snapshot.nodes),
        (Section::WeaponNodes, _) => node_page(&snapshot.weapon_nodes),
        (Section::RegularNodes, _) => node_page(&analysis.regular),
        (Section::AscendancyNodes, _) => node_page(&analysis.ascendancy),
        (Section::UnknownNodes, _) => node_page(&analysis.unknown),
        (Section::Choices, _) => page_iter(
            snapshot.choices.iter(),
            offset,
            limit,
            |(name, value)| json!({ "name": bounded_text(name, 160), "value": bounded_text(value, 320) }),
        ),
        (Section::Differences, _) => page(&analysis.differences, offset, limit, difference),
        (Section::Conflicts, _) => text_page(&analysis.conflicts),
        (Section::Warnings, _) => text_page(&snapshot.warnings),
        (Section::ItemProperties | Section::ItemModifiers | Section::GroupGems, None) => {
            unreachable!()
        }
    };
    data["page"] = section_page;
    Ok(data)
}
