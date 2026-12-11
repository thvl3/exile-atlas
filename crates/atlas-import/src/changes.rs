use atlas_core::{Atlas, Inventory, NodeId, Progress, Skill, MAX_REVISION};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashSet};

/// Only explicitly supplied fields replace recorded values. Omit an optional
/// counter to keep it, or send null to clear it. Arrays and maps replace the
/// corresponding collection, not the entire character.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Change {
    pub base_revision: u64,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub level: Option<u32>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub stage: Option<usize>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub allocated: Option<Vec<NodeId>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub ascendancy: Option<Vec<NodeId>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub choices: Option<BTreeMap<String, String>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub checked: Option<Vec<String>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub skills: Option<Vec<ChangeSkill>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub inventory: Option<ChangeInventory>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub quest_points: Option<Option<u32>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub manual_points: Option<Option<u32>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub trials: Option<Option<u32>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChangeSkill {
    pub name: String,
    pub supports: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChangeInventory {
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub skill_gems: Option<BTreeMap<String, u32>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub support_gems: Option<BTreeMap<String, u32>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub levels: Option<BTreeMap<String, u32>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub sockets: Option<BTreeMap<String, u32>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub intelligence: Option<Option<u32>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub dexterity: Option<Option<u32>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub strength: Option<Option<u32>>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub spirit: Option<Option<u32>>,
}

fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(de: D) -> Result<Option<T>, D::Error> {
    T::deserialize(de).map(Some)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub revision: u64,
    pub changes: Vec<Delta>,
    // Persistence uses this exact validated state; assistants and the approval UI
    // only receive the visual diff, not a second copy of imported character data.
    #[serde(skip)]
    pub next: Progress,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Delta {
    pub label: String,
    pub before: String,
    pub after: String,
}

pub fn change_schema() -> Value {
    let uint = json!({"type": "integer", "minimum": 0, "maximum": u32::MAX});
    let counter = json!({"type": ["integer", "null"], "minimum": 0, "maximum": u32::MAX});
    let text_list = json!({"type": "array", "items": {"type": "string"}, "uniqueItems": true});
    let nodes = json!({
        "type": "array", "items": uint, "uniqueItems": true,
        "description": "Full allocation list in recorded order. Every point must connect to the start or an earlier point."
    });
    let counts = json!({"type": "object", "additionalProperties": uint});
    json!({
        "type": "object",
        "description": "Propose recorded progress edits at the current revision. Omit fields to keep them. Supplied arrays and maps replace that collection. Null clears a nullable counter. The desktop user must approve the Rust-generated diff.",
        "required": ["baseRevision"],
        "additionalProperties": false,
        "properties": {
            "baseRevision": {"type": "integer", "minimum": 0, "maximum": MAX_REVISION - 2},
            "level": {"type": "integer", "minimum": 1, "maximum": 100},
            "stage": {"type": "integer", "minimum": 0, "description": "Zero-based guide stage index."},
            "allocated": nodes,
            "ascendancy": nodes,
            "choices": {
                "type": "object",
                "description": "Attribute names keyed by allocated passive ID (decimal string).",
                "additionalProperties": {"enum": ["Intelligence", "Strength", "Dexterity"]}
            },
            "checked": text_list,
            "skills": {
                "type": "array",
                "items": {
                    "type": "object", "required": ["name", "supports"], "additionalProperties": false,
                    "properties": {"name": {"type": "string"}, "supports": text_list}
                }
            },
            "inventory": {
                "type": "object", "additionalProperties": false,
                "properties": {
                    "skillGems": counts, "supportGems": counts,
                    "levels": {"type": "object", "additionalProperties": {"type": "integer", "minimum": 1, "maximum": 20}},
                    "sockets": {"type": "object", "additionalProperties": {"type": "integer", "minimum": 2, "maximum": 5}},
                    "intelligence": counter, "strength": counter, "dexterity": counter, "spirit": counter
                }
            },
            "questPoints": counter, "manualPoints": counter,
            "trials": {"type": ["integer", "null"], "minimum": 0, "maximum": 4, "description": "Confirmed earned Ascendancy point pairs."}
        }
    })
}

fn assign<T: Clone>(field: &mut T, change: &Option<T>) {
    if let Some(change) = change {
        field.clone_from(change);
    }
}

impl ChangeInventory {
    fn apply(&self, inventory: &mut Inventory) {
        assign(&mut inventory.skill_gems, &self.skill_gems);
        assign(&mut inventory.support_gems, &self.support_gems);
        assign(&mut inventory.levels, &self.levels);
        assign(&mut inventory.sockets, &self.sockets);
        assign(&mut inventory.intelligence, &self.intelligence);
        assign(&mut inventory.dexterity, &self.dexterity);
        assign(&mut inventory.strength, &self.strength);
        assign(&mut inventory.spirit, &self.spirit);
    }
}

pub fn preview_change(atlas: &Atlas, p: &Progress, change: &Change) -> Result<Preview, String> {
    if change.base_revision != p.revision {
        return Err(format!(
            "Change is based on revision {}, but the current revision is {}",
            change.base_revision, p.revision
        ));
    }
    if p.revision > MAX_REVISION - 2 {
        return Err("Not enough revisions remain to apply and undo a change".into());
    }
    atlas.validate_progress(p)?;
    let mut next = p.clone();
    assign(&mut next.level, &change.level);
    assign(&mut next.stage, &change.stage);
    assign(&mut next.allocated, &change.allocated);
    assign(&mut next.ascendancy, &change.ascendancy);
    assign(&mut next.choices, &change.choices);
    assign(&mut next.checked, &change.checked);
    if let Some(skills) = &change.skills {
        next.skills = skills
            .iter()
            .map(|skill| Skill {
                name: skill.name.clone(),
                supports: skill.supports.clone(),
            })
            .collect();
    }
    if let Some(inventory) = &change.inventory {
        inventory.apply(&mut next.inventory);
    }
    assign(&mut next.quest_points, &change.quest_points);
    assign(&mut next.manual_points, &change.manual_points);
    assign(&mut next.trials, &change.trials);

    atlas.normalize_refund(p, &mut next)?;
    atlas.validate_progress(&next)?;
    atlas.validate_edit(Some(p), &next)?;
    atlas
        .validate_edit(Some(&next), p)
        .map_err(|err| format!("Change cannot be undone: {err}"))?;
    if p.checked != next.checked {
        // Checklist ordering is not meaningful; retain the order of untouched
        // entries rather than silently applying a reorder the UI cannot review.
        let previous: HashSet<_> = p.checked.iter().collect();
        let proposed: HashSet<_> = next.checked.iter().collect();
        next.checked = p
            .checked
            .iter()
            .filter(|key| proposed.contains(key))
            .chain(next.checked.iter().filter(|key| !previous.contains(key)))
            .cloned()
            .collect();
    }
    if next == *p {
        return Err("Change does not alter recorded progress".into());
    }
    let changes = diff(atlas, p, &next)?;
    Ok(Preview {
        revision: p.revision,
        changes,
        next,
    })
}

const MAX_ROWS: usize = 128;
const MAX_TEXT_BYTES: usize = 4096;
const MAX_DIFF_BYTES: usize = 24 * 1024;

#[derive(Default)]
struct Diff {
    bytes: usize,
    rows: Vec<Delta>,
}

impl Diff {
    fn push(&mut self, label: String, before: String, after: String) -> Result<(), String> {
        if before == after {
            return Ok(());
        }
        self.bytes += label.len() + before.len() + after.len();
        if self.rows.len() >= MAX_ROWS
            || self.bytes > MAX_DIFF_BYTES
            || [label.len(), before.len(), after.len()]
                .into_iter()
                .any(|len| len > MAX_TEXT_BYTES)
        {
            return Err("Change is too large to review in full; propose smaller edits".into());
        }
        self.rows.push(Delta {
            label,
            before,
            after,
        });
        Ok(())
    }

    fn number(
        &mut self,
        label: &str,
        before: Option<u32>,
        after: Option<u32>,
    ) -> Result<(), String> {
        if before != after {
            self.push(
                label.into(),
                recorded(before.as_ref()),
                recorded(after.as_ref()),
            )?;
        }
        Ok(())
    }

    fn map<T: Eq + ToString>(
        &mut self,
        before: &BTreeMap<String, T>,
        after: &BTreeMap<String, T>,
        label: impl Fn(&str) -> String,
    ) -> Result<(), String> {
        if before != after {
            for key in before
                .keys()
                .chain(after.keys().filter(|key| !before.contains_key(*key)))
            {
                let (before, after) = (before.get(key), after.get(key));
                if before != after {
                    self.push(label(key), recorded(before), recorded(after))?;
                }
            }
        }
        Ok(())
    }

    fn allocations(
        &mut self,
        atlas: &Atlas,
        kind: &str,
        before: &[NodeId],
        after: &[NodeId],
    ) -> Result<(), String> {
        if before == after {
            return Ok(());
        }
        let old: HashSet<_> = before.iter().collect();
        let new: HashSet<_> = after.iter().collect();
        let position = |i| format!("Point {}", i + 1);
        for (i, &id) in before
            .iter()
            .enumerate()
            .filter(|(_, id)| !new.contains(id))
        {
            self.push(
                format!("{kind} · {}", passive(atlas, id)),
                position(i),
                "Not allocated".into(),
            )?;
        }
        for (i, &id) in after.iter().enumerate().filter(|(_, id)| !old.contains(id)) {
            self.push(
                format!("{kind} · {}", passive(atlas, id)),
                "Not allocated".into(),
                position(i),
            )?;
        }
        let old_retained = before.iter().filter(|id| new.contains(id));
        let new_retained = after.iter().filter(|id| old.contains(id));
        if !old_retained.clone().eq(new_retained.clone()) {
            self.push(
                format!("{kind} order of retained points"),
                passive_order(atlas, old_retained),
                passive_order(atlas, new_retained),
            )?;
        }
        Ok(())
    }
}

fn recorded<T: ToString>(value: Option<&T>) -> String {
    value.map_or_else(|| "Not recorded".into(), ToString::to_string)
}

fn passive(atlas: &Atlas, id: NodeId) -> String {
    atlas
        .catalog()
        .nodes
        .iter()
        .chain(&atlas.catalog().ascendancy.nodes)
        .find(|node| node.id == id)
        .map_or_else(|| id.to_string(), |node| format!("{} ({id})", node.name))
}

fn passive_order<'a>(atlas: &Atlas, ids: impl Iterator<Item = &'a NodeId>) -> String {
    ids.map(|&id| passive(atlas, id))
        .collect::<Vec<_>>()
        .join(" → ")
}

fn diff(atlas: &Atlas, before: &Progress, after: &Progress) -> Result<Vec<Delta>, String> {
    let mut diff = Diff::default();
    diff.number("Character level", Some(before.level), Some(after.level))?;
    if before.stage != after.stage {
        let stage = |p: &Progress| format!("{} · {}", p.stage + 1, atlas.stages(p)[p.stage].title);
        diff.push("Guide stage".into(), stage(before), stage(after))?;
    }
    diff.number(
        "Earned quest passive points",
        before.quest_points,
        after.quest_points,
    )?;
    diff.number(
        "Manual passive point total",
        before.manual_points,
        after.manual_points,
    )?;
    diff.number("Earned Ascendancy point pairs", before.trials, after.trials)?;
    diff.allocations(atlas, "Passive", &before.allocated, &after.allocated)?;
    diff.allocations(
        atlas,
        "Ascendancy passive",
        &before.ascendancy,
        &after.ascendancy,
    )?;
    diff.map(&before.choices, &after.choices, |key| {
        // validate_progress has already checked every choice key.
        let id = NodeId(key.parse().expect("validated passive choice ID"));
        format!("Attribute choice · {}", passive(atlas, id))
    })?;
    if before.checked != after.checked {
        let old: BTreeSet<_> = before.checked.iter().collect();
        let new: BTreeSet<_> = after.checked.iter().collect();
        for key in old.symmetric_difference(&new).copied() {
            let label = atlas
                .catalog()
                .stages
                .iter()
                .chain(&atlas.catalog().legacy_stages)
                .find_map(|stage| {
                    stage
                        .objective_ids
                        .iter()
                        .position(|id| id == key)
                        .and_then(|i| stage.objectives.get(i))
                })
                .map_or_else(
                    || format!("Checklist · {key}"),
                    |name| format!("Checklist · {name} ({key})"),
                );
            let state = |checked| if checked { "Complete" } else { "Incomplete" }.into();
            diff.push(label, state(old.contains(key)), state(new.contains(key)))?;
        }
    }
    if before.skills != after.skills {
        let old: BTreeMap<_, _> = before
            .skills
            .iter()
            .map(|skill| (skill.name.as_str(), &skill.supports))
            .collect();
        let new: BTreeMap<_, _> = after
            .skills
            .iter()
            .map(|skill| (skill.name.as_str(), &skill.supports))
            .collect();
        let supports = |names: Option<&&Vec<String>>| match names {
            None => "Not tracked".into(),
            Some(names) if names.is_empty() => "No linked supports".into(),
            Some(names) => names.join(", "),
        };
        for name in old
            .keys()
            .chain(new.keys().filter(|name| !old.contains_key(*name)))
        {
            let (before, after) = (old.get(name), new.get(name));
            if before != after {
                diff.push(format!("Skill · {name}"), supports(before), supports(after))?;
            }
        }
        let order = |skills: &[Skill]| {
            if skills.is_empty() {
                "None".into()
            } else {
                skills
                    .iter()
                    .map(|skill| skill.name.as_str())
                    .collect::<Vec<_>>()
                    .join(" → ")
            }
        };
        if !before
            .skills
            .iter()
            .map(|skill| &skill.name)
            .eq(after.skills.iter().map(|skill| &skill.name))
        {
            diff.push(
                "Skill loadout order".into(),
                order(&before.skills),
                order(&after.skills),
            )?;
        }
    }
    let (old, new) = (&before.inventory, &after.inventory);
    diff.map(&old.skill_gems, &new.skill_gems, |key| {
        format!("Uncut Skill Gems · level {key}")
    })?;
    diff.map(&old.support_gems, &new.support_gems, |key| {
        format!("Uncut Support Gems · tier {key}")
    })?;
    diff.map(&old.levels, &new.levels, |key| format!("Gem level · {key}"))?;
    diff.map(&old.sockets, &new.sockets, |key| {
        format!("Support sockets · {key}")
    })?;
    diff.number("Intelligence", old.intelligence, new.intelligence)?;
    diff.number("Strength", old.strength, new.strength)?;
    diff.number("Dexterity", old.dexterity, new.dexterity)?;
    diff.number("Spirit", old.spirit, new.spirit)?;
    Ok(diff.rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn character() -> Progress {
        Progress {
            name: "Stormweaver".into(),
            revision: 3,
            level: 50,
            ..Progress::default()
        }
    }

    fn request(value: Value) -> Change {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn schema_and_deserializer_reject_unreviewable_fields_and_missing_revision() {
        let schema = change_schema();
        assert_eq!(schema["required"], json!(["baseRevision"]));
        assert_eq!(schema["additionalProperties"], false);
        assert_eq!(
            schema["properties"]["inventory"]["additionalProperties"],
            false
        );
        for invalid in [
            json!({"level": 51}),
            json!({"baseRevision": 3, "level": null}),
            json!({"baseRevision": 3, "allocated": [-1]}),
            json!({"baseRevision": 3, "revision": 4}),
            json!({"baseRevision": 3, "name": "Override"}),
            json!({"baseRevision": 3, "guideVersion": 1}),
            json!({"baseRevision": 3, "target": null}),
            json!({"baseRevision": 3, "equipment": {}}),
            json!({"baseRevision": 3, "rationale": "Override the diff"}),
            json!({"baseRevision": 3, "skills": [{"name": "Spark", "supports": [], "extra": true}]}),
            json!({"baseRevision": 3, "inventory": {"sockets": null}}),
            json!({"baseRevision": 3, "inventory": {"gold": 100}}),
        ] {
            assert!(
                serde_json::from_value::<Change>(invalid.clone()).is_err(),
                "{invalid}"
            );
        }
    }

    #[test]
    fn stale_exhausted_and_noop_proposals_cannot_be_previewed() {
        let atlas = Atlas::embedded().unwrap();
        let mut p = character();
        let change = request(json!({"baseRevision": 2, "level": 51}));
        assert!(preview_change(atlas, &p, &change)
            .unwrap_err()
            .contains("current revision is 3"));

        let change = request(json!({"baseRevision": 3, "level": 50, "inventory": {}}));
        assert!(preview_change(atlas, &p, &change)
            .unwrap_err()
            .contains("does not alter"));

        let objectives: Vec<_> = atlas
            .stages(&p)
            .iter()
            .flat_map(|stage| &stage.objective_ids)
            .take(2)
            .cloned()
            .collect();
        p.checked.clone_from(&objectives);
        let change =
            request(json!({"baseRevision": 3, "checked": [&objectives[1], &objectives[0]]}));
        assert!(preview_change(atlas, &p, &change)
            .unwrap_err()
            .contains("does not alter"));

        p.revision = MAX_REVISION - 1;
        let change = request(json!({"baseRevision": p.revision, "level": 51}));
        assert!(preview_change(atlas, &p, &change)
            .unwrap_err()
            .contains("apply and undo"));
    }

    #[test]
    fn related_edits_preview_exact_state_without_exposing_snapshots() {
        let atlas = Atlas::embedded().unwrap();
        let mut p = character();
        p.inventory.dexterity = Some(25);
        p.inventory.spirit = Some(60);
        p.target = Some("existing target".into());
        p.equipment.insert("Helm".into(), "existing item".into());
        let regular = &atlas.route(&p)[..3];
        let ascendancy = &atlas.catalog().ascendancy.route[..1];
        let choices: BTreeMap<_, _> = atlas
            .catalog()
            .nodes
            .iter()
            .filter(|node| regular.contains(&node.id) && node.kind == "attribute")
            .map(|node| (node.id.to_string(), "Intelligence"))
            .collect();
        let objective = &atlas.stages(&p)[1].objective_ids[0];
        let edit = json!({
            "baseRevision": p.revision,
            "level": 51,
            "stage": 1,
            "allocated": regular,
            "ascendancy": ascendancy,
            "choices": choices,
            "checked": [objective],
            "questPoints": 2,
            "trials": 1,
            "skills": [{"name": "Spark", "supports": []}],
            "inventory": {"skillGems": {"1": 2}, "spirit": null}
        });
        let change = request(edit.clone());
        // The stored proposal must retain the distinction between missing and
        // null fields so that review and approval compute the same edit.
        assert_eq!(serde_json::to_value(&change).unwrap(), edit);

        let preview = preview_change(atlas, &p, &change).unwrap();
        assert_eq!(preview.next.level, 51);
        assert_eq!(preview.next.allocated, regular);
        assert_eq!(preview.next.ascendancy, ascendancy);
        assert_eq!(preview.next.inventory.dexterity, Some(25));
        assert_eq!(preview.next.inventory.spirit, None);
        assert_eq!(preview.next.target, p.target);
        assert_eq!(preview.next.equipment, p.equipment);
        assert_eq!(preview.next.revision, p.revision);
        let row = |label: &str| {
            preview
                .changes
                .iter()
                .find(|delta| delta.label.starts_with(label))
                .unwrap()
        };
        assert_eq!(
            (
                &*row("Character level").before,
                &*row("Character level").after
            ),
            ("50", "51")
        );
        assert_eq!(
            row("Guide stage").after,
            format!("2 · {}", atlas.stages(&p)[1].title)
        );
        assert_eq!(row("Passive ·").before, "Not allocated");
        assert_eq!(row("Ascendancy passive ·").after, "Point 1");
        assert_eq!(row("Checklist ·").after, "Complete");
        assert_eq!(row("Skill · Spark").after, "No linked supports");
        assert_eq!(row("Uncut Skill Gems · level 1").after, "2");
        assert_eq!(row("Spirit").before, "60");
        assert!(serde_json::to_value(preview).unwrap().get("next").is_none());
    }

    #[test]
    fn invalid_point_spend_and_irreversible_refund_are_rejected() {
        let atlas = Atlas::embedded().unwrap();
        let mut p = character();
        let id = atlas.route(&p)[0];
        p.manual_points = Some(0);
        let allocate = request(json!({"baseRevision": 3, "allocated": [id]}));
        assert!(preview_change(atlas, &p, &allocate)
            .unwrap_err()
            .contains("Not enough confirmed"));

        p.allocated.push(id); // A previously recorded spend can now be over budget.
        let refund = request(json!({"baseRevision": 3, "allocated": []}));
        assert!(preview_change(atlas, &p, &refund)
            .unwrap_err()
            .contains("cannot be undone"));

        p.manual_points = Some(1);
        let preview = preview_change(atlas, &p, &refund).unwrap();
        assert!(preview.next.allocated.is_empty());
        assert_eq!(preview.changes[0].before, "Point 1");
        assert_eq!(preview.changes[0].after, "Not allocated");
    }

    #[test]
    fn oversized_visual_diff_is_rejected_instead_of_partially_presented() {
        let atlas = Atlas::embedded().unwrap();
        let p = character();
        let allocated = atlas.route(&p);
        let choices: BTreeMap<_, _> = atlas
            .catalog()
            .nodes
            .iter()
            .filter(|node| allocated.contains(&node.id) && node.kind == "attribute")
            .map(|node| (node.id.to_string(), "Intelligence"))
            .collect();
        let checked: BTreeSet<_> = atlas
            .stages(&p)
            .iter()
            .flat_map(|stage| &stage.objective_ids)
            .collect();
        let skill_gems: BTreeMap<_, _> = (1..=20).map(|tier| (tier.to_string(), 1)).collect();
        let support_gems: BTreeMap<_, _> = (1..=5).map(|tier| (tier.to_string(), 1)).collect();
        let change = request(json!({
            "baseRevision": 3,
            "level": 100,
            "allocated": allocated,
            "ascendancy": atlas.catalog().ascendancy.route,
            "trials": 4,
            "choices": choices,
            "checked": checked,
            "inventory": {"skillGems": skill_gems, "supportGems": support_gems}
        }));
        assert!(preview_change(atlas, &p, &change)
            .unwrap_err()
            .contains("too large to review in full"));
    }
}
