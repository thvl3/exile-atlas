use super::{PobAdvice, PobAnalysis, PobGroup, PobSnapshot};
use crate::{parse_build, Build, BuildEntry, BuildSlot, Difference};
use atlas_core::{support_family, Atlas, NodeId, Passive, Progress};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

const ENABLE_SKILL: u32 = 20;
const REVIEW_LINK: u32 = 25;
const REVIEW_ITEM: u32 = 30;
const REVIEW_SKILL: u32 = 35;
const REVIEW_PASSIVE: u32 = 40;
const VERIFY: u32 = 60;
const CONTEXT: u32 = 70;
const REIMPORT: &str = "In PoB Character Import, select the same character for Passive Tree and Jewels and Items and Skills, then save the linked build.";

#[derive(Default)]
struct Review {
    result: PobAnalysis,
    next: Option<(u32, PobAdvice)>,
}

impl Review {
    fn difference(
        &mut self,
        priority: u32,
        kind: &str,
        subject: &str,
        current: impl Into<String>,
        target: impl Into<String>,
        reason: impl Into<String>,
    ) {
        self.result.differences.push(Difference {
            priority,
            kind: kind.into(),
            subject: subject.into(),
            current: current.into(),
            target: target.into(),
            reason: reason.into(),
            node: None,
        });
    }

    fn suggest(
        &mut self,
        priority: u32,
        action: impl Into<String>,
        reason: impl Into<String>,
        prerequisite: impl Into<String>,
        node: Option<NodeId>,
    ) {
        if self
            .next
            .as_ref()
            .is_none_or(|(first, _)| priority < *first)
        {
            self.next = Some((
                priority,
                PobAdvice {
                    action: action.into(),
                    reason: reason.into(),
                    prerequisite: prerequisite.into(),
                    node,
                },
            ));
        }
    }

    fn conflict(&mut self, reason: String) {
        self.suggest(
            0,
            "Verify the linked character in PoB",
            &reason,
            REIMPORT,
            None,
        );
        self.result.conflicts.push(reason);
    }
}

/// Reviews saved PoB evidence without turning it into a manual profile or assuming
/// that a saved planner is a complete, current in-game character export.
pub fn analyze_pob(
    atlas: &Atlas,
    p: &Progress,
    snapshot: &PobSnapshot,
) -> Result<PobAnalysis, String> {
    let native = p.target.as_deref().map(parse_build).transpose()?;
    let catalog = atlas.catalog();
    let stage = atlas
        .stages(p)
        .get(p.stage)
        .ok_or("The selected guide stage is not in the catalog")?;
    let mut review = Review::default();
    let target_ascendancy = native
        .as_ref()
        .and_then(|build| build.ascendancy.as_deref());
    let stormweaver_target = native.is_none() || target_ascendancy == Some("Stormweaver");
    let sorceress = snapshot.class_name.eq_ignore_ascii_case("Sorceress");
    let stormweaver = snapshot
        .ascendancy
        .as_deref()
        .is_some_and(|name| name.eq_ignore_ascii_case("Stormweaver"));
    review.result.target = native.as_ref().map_or_else(
        || format!("{} — {}", catalog.build, stage.title),
        |build| build.name.clone(),
    );
    if stormweaver_target && !sorceress {
        review.conflict(format!("PoB shows {} but this target starts as a Sorceress. Check whether this save is the character you want to compare.", snapshot.class_name));
    }
    if let (Some(current), Some(expected)) = (
        snapshot.ascendancy.as_deref(),
        if native.is_none() {
            Some("Stormweaver")
        } else {
            target_ascendancy
        },
    ) {
        if !current.eq_ignore_ascii_case(expected) {
            review.conflict(format!("PoB shows the {current} Ascendancy; the target specifies {expected}. This does not establish that you should change Ascendancy."));
        }
    }
    let level = (!snapshot.auto_level).then_some(snapshot.level);
    if let Some(level) = level.filter(|&level| level != p.level) {
        let source = if native.is_some() {
            " Native target windows use the saved PoB level."
        } else {
            ""
        };
        // The manual profile does not track PoB automatically. A routine level-up
        // should be visible without displacing the next actionable recommendation.
        review.result.conflicts.push(format!(
            "PoB is set to level {level}; the separate Atlas profile records level {}.{source}",
            p.level
        ));
    }
    if snapshot.auto_level {
        review.difference(CONTEXT, "level", "Character level", format!("PoB auto level: {}", snapshot.level), "Confirmed character level",
            "An automatic PoB level is not a confirmed in-game level. It is not used to select level-gated native targets or to judge gem eligibility.");
    }
    let version = catalog
        .version
        .strip_suffix(".0")
        .and_then(|minor| minor.split_once('.'));
    // PoB's GameVersions.lua uses major_minor for a passive spec (e.g. 1_0),
    // independently of the Build element's targetVersion.
    let tree_matches = version.is_some_and(|(major, minor)| {
        snapshot
            .tree_version
            .as_deref()
            .and_then(|raw| raw.split_once('_'))
            == Some((major, minor))
    });
    if !tree_matches {
        review.difference(VERIFY, "tree_version", "Passive tree version", snapshot.tree_version.as_deref().unwrap_or("Not specified by PoB"), &catalog.version,
            "The version is not verified against the Atlas graph. Saved IDs remain visible but are not matched to target passives.");
        review.suggest(VERIFY, "Check the passive tree version in PoB", "The linked tree does not match the Atlas graph; gear and gem observations are still separate evidence.",
            "Check the character’s game version before selecting or converting the passive spec in PoB. Reimport the tree if needed; save it before comparing allocations.", None);
    }

    let weapon: HashSet<_> = snapshot.weapon_nodes.iter().copied().collect();
    let regular = Tree::new(
        &catalog.nodes,
        catalog.start,
        &snapshot.nodes,
        &weapon,
        tree_matches && sorceress,
    );
    let ascendancy = Tree::new(
        &catalog.ascendancy.nodes,
        catalog.ascendancy.start,
        &snapshot.nodes,
        &weapon,
        tree_matches && sorceress && stormweaver,
    );
    let mut seen = HashSet::new();
    let mut unresolved = 0;
    let mut other_start = false;
    let mut wrong_ascendancy_start = false;
    for &id in snapshot.nodes.iter().chain(&snapshot.weapon_nodes) {
        if !seen.insert(id) {
            continue;
        }
        if weapon.contains(&id) {
            review.result.unknown.push(id);
        } else if regular.held.contains(&id) && id != regular.root {
            review.result.regular.push(id);
        } else if ascendancy.held.contains(&id) && id != ascendancy.root {
            review.result.ascendancy.push(id);
        } else if tree_matches {
            let node = regular.nodes.get(&id).or_else(|| ascendancy.nodes.get(&id));
            if node.is_some_and(|node| node.kind == "start") {
                // Start markers are free, not shared allocations. They remain in snapshot.nodes.
                other_start |= regular.nodes.contains_key(&id) && id != regular.root;
                wrong_ascendancy_start |= id == ascendancy.root && !stormweaver;
            } else {
                review.result.unknown.push(id);
                unresolved += 1;
            }
        } else {
            review.result.unknown.push(id);
        }
    }
    let wrong_start =
        wrong_ascendancy_start || (sorceress && other_start && !seen.contains(&regular.root));
    if wrong_start {
        review.conflict("A free start marker in the saved tree does not match the class or Ascendancy shown by PoB. Atlas has not used that tree to propose passive changes.".into());
    }
    if tree_matches && (unresolved > 0 || !weapon.is_empty()) {
        review.difference(VERIFY, "passive_scope", "Comparison coverage", format!("{unresolved} unresolved shared ID(s), {} weapon-set ID(s)", weapon.len()), "Verified shared allocations only",
            "Disconnected, restricted, unrecognized and weapon-set IDs are not used as shared points or path connectors. Inspect those separately in PoB.");
    }
    if tree_matches && sorceress && review.result.regular.is_empty() {
        review.difference(VERIFY, "passive_scope", "Shared passive tree", "No verified regular allocations", "Character’s current passive tree",
            "A new character may only have a free start marker. This save does not establish any missing guide passives or available points.");
        if level.is_some_and(|level| level > 1) {
            review.suggest(VERIFY, "Confirm the saved passive tree", "The save reports a higher level but shows no verified regular allocations. This could be an incomplete import or an unspent tree.", REIMPORT, None);
        }
    }
    if tree_matches && (!sorceress || (snapshot.ascendancy.is_some() && !stormweaver)) {
        review.difference(CONTEXT, "passive_scope", "Catalog coverage", &snapshot.class_name,
            "Atlas tracks Sorceress and Stormweaver paths", "Atlas cannot compare untracked class or Ascendancy allocations. Independent items and skill links can still be inspected.");
    }

    let target_class_matches = stormweaver_target
        || target_ascendancy.is_none()
        || target_ascendancy
            .zip(snapshot.ascendancy.as_deref())
            .is_some_and(|(target, current)| target.eq_ignore_ascii_case(current));
    let passive_targets = PassiveTargets {
        regular: &regular,
        ascendancy: &ascendancy,
        use_regular: !wrong_start
            && unresolved == 0
            && regular.held.len() > 1
            && target_class_matches,
        use_ascendancy: !wrong_start
            && unresolved == 0
            && ascendancy.held.len() > 1
            && (stormweaver_target || target_ascendancy.is_none()),
        weapon: &weapon,
    };
    let skills = Skills {
        atlas,
        snapshot,
        level,
    };
    if let Some(build) = &native {
        native_passives(&mut review, &passive_targets, build, level);
        native_skills(&mut review, &skills, build);
        native_items(&mut review, snapshot, &build.slots, level);
        let entries = || {
            build
                .passives
                .iter()
                .chain(build.skills.iter().map(|skill| &skill.gem))
        };
        let compare_any = entries().any(|entry| active(entry.from, entry.to, level))
            || build
                .slots
                .iter()
                .any(|slot| active(slot.from, slot.to, level));
        let conditional = level.is_none()
            && (entries().any(|entry| !active(entry.from, entry.to, level))
                || build
                    .skills
                    .iter()
                    .flat_map(|skill| &skill.supports)
                    .any(|entry| !active(entry.from, entry.to, level))
                || build
                    .slots
                    .iter()
                    .any(|slot| !active(slot.from, slot.to, level)));
        if conditional || !compare_any {
            review.difference(VERIFY, "target_window", "Native target level windows", level.map_or_else(|| "PoB auto level".into(), |level| format!("PoB level {level}")),
                "Applicable native target entries", if conditional { "Level-gated entries are deferred until the character level is confirmed; only all-level entries are compared." } else { "No main entries apply at this level. An empty target window does not mean the build is complete." });
            review.suggest(VERIFY, "Check native target level windows", "Some or all native entries cannot be evaluated for the current PoB level.",
                "Verify the character’s level in game and inspect the target’s intervals. If PoB uses auto level, reimport the character and save before comparing level-gated entries.", None);
        }
    } else {
        if let Some(level) = level.filter(|&level| level < stage.level) {
            review.difference(CONTEXT, "guide_stage", &stage.title, format!("PoB level {level}"), format!("Guide starts around level {}", stage.level),
                "Atlas compares the manually selected stage. Its gear and skill suggestions are planning context, not an instruction to switch early.");
        }
        let route = atlas.route(p);
        let checkpoint = (stage.checkpoint as usize).min(route.len());
        if passive_targets.use_regular {
            regular.compare(&mut review, &route[..checkpoint], &weapon, false);
        }
        if passive_targets.use_ascendancy && p.guide_version == 2 {
            // Only review pairs already started in PoB, not trials checked in the manual profile.
            let route = &catalog.ascendancy.route;
            let observed = review
                .result
                .ascendancy
                .len()
                .next_multiple_of(2)
                .min(route.len());
            ascendancy.compare(&mut review, &route[..observed], &weapon, true);
        }
        if stage.loadout.is_empty() {
            for name in &stage.skills {
                skills.compare(&mut review, name, &BTreeSet::new(), false);
            }
        } else {
            for skill in &stage.loadout {
                skills.compare(
                    &mut review,
                    &skill.name,
                    &skill.supports.iter().map(String::as_str).collect(),
                    false,
                );
            }
        }
        if !stage.gear.is_empty() {
            let weapon = snapshot.items.iter().find(|item| item.slot == "Weapon");
            let current = weapon.map_or_else(
                || "No active main-hand item shown".into(),
                |item| format!("Active main hand: {}", item.name),
            );
            review.difference(CONTEXT, "equipment_hint", "Guide gear", current, stage.gear.join(" "),
                "These are editorial priorities, not item requirements. Inspect the saved equipment and compare in game; the save does not establish a DPS or defensive upgrade.");
        }
    }
    if review.result.regular.is_empty()
        && review.result.ascendancy.is_empty()
        && snapshot.items.is_empty()
        && !snapshot.groups.iter().any(|group| !group.gems.is_empty())
    {
        review.suggest(10, "Import both character sections in PoB", "This save does not provide enough tree, gear or skill evidence to compare the character.", REIMPORT, None);
    }
    review
        .result
        .differences
        .sort_by_key(|difference| difference.priority);
    review.result.advice = review.next.map_or_else(|| PobAdvice {
        action: "Verify this snapshot in game".into(),
        reason: "No specific change is supported by the comparable evidence. Unshown or unsupported entries do not mean the target is complete.".into(),
        prerequisite: "Confirm the intended character and active sets before acting on any saved planner data.".into(),
        node: None,
    }, |(_, advice)| advice);
    Ok(review.result)
}

struct Tree<'a> {
    root: NodeId,
    nodes: HashMap<NodeId, &'a Passive>,
    held: HashSet<NodeId>,
}

impl<'a> Tree<'a> {
    fn new(
        nodes: &'a [Passive],
        root: NodeId,
        snapshot: &[NodeId],
        scoped: &HashSet<NodeId>,
        compatible: bool,
    ) -> Self {
        let nodes: HashMap<_, _> = nodes.iter().map(|node| (node.id, node)).collect();
        let mut held = HashSet::new();
        if compatible {
            let mut candidates: HashSet<_> = snapshot
                .iter()
                .copied()
                .filter(|id| !scoped.contains(id))
                .collect();
            // The root is implicit. Only follow observed allocatable nodes from it;
            // disconnected IDs might depend on jewels or other unsupported rules.
            let mut pending = vec![root];
            held.insert(root);
            while let Some(id) = pending.pop() {
                if let Some(node) = nodes.get(&id) {
                    for &link in &node.links {
                        if candidates.remove(&link)
                            && nodes.get(&link).is_some_and(|node| node.allocatable)
                        {
                            held.insert(link);
                            pending.push(link);
                        }
                    }
                }
            }
        }
        Self { root, nodes, held }
    }

    fn compare(
        &self,
        review: &mut Review,
        target: &[NodeId],
        weapon: &HashSet<NodeId>,
        ascendancy: bool,
    ) {
        for &id in target {
            let Some(node) = self.nodes.get(&id).filter(|node| node.allocatable) else {
                continue;
            };
            if self.held.contains(&id) || weapon.contains(&id) {
                continue;
            }
            let adjacent = node.links.iter().any(|link| self.held.contains(link));
            let priority = if adjacent { REVIEW_PASSIVE } else { VERIFY };
            let kind = if ascendancy {
                "ascendancy_passive"
            } else {
                "passive"
            };
            let reason = if adjacent {
                "Adjacent in the verified shared PoB tree. Confirm the path and unspent points in game; the save does not establish point availability."
            } else {
                "No adjacency to the verified shared PoB tree. Check the intended route in PoB; Atlas does not assume available connectors or refunds."
            };
            review.difference(
                priority,
                kind,
                &node.name,
                "Not shown in the saved shared tree",
                format!("Target passive {id}"),
                reason,
            );
            review.result.differences.last_mut().unwrap().node = Some(id);
            if adjacent {
                let prerequisite = if node.kind == "attribute" {
                    "Confirm an unspent point and the intended attribute choice in game. Do not refund existing passives based on this comparison."
                } else if ascendancy {
                    "Confirm a connected route and an unspent Ascendancy point in game."
                } else {
                    "Confirm a connected route and an unspent regular passive point in game."
                };
                review.suggest(
                    priority,
                    format!("Check {} on the passive tree", node.name),
                    reason,
                    prerequisite,
                    Some(id),
                );
            } else {
                review.suggest(VERIFY, format!("Check the path to {}", node.name), reason,
                    "Verify the target route and how it connects to your saved tree in PoB before allocating or refunding anything.", Some(id));
            }
        }
    }
}

struct PassiveTargets<'a> {
    regular: &'a Tree<'a>,
    ascendancy: &'a Tree<'a>,
    use_regular: bool,
    use_ascendancy: bool,
    weapon: &'a HashSet<NodeId>,
}

fn active(from: u32, to: u32, level: Option<u32>) -> bool {
    level.map_or(from <= 1 && to == 100, |level| (from..=to).contains(&level))
}

fn entry_name(entry: &BuildEntry) -> &str {
    entry.name.as_deref().unwrap_or(&entry.id)
}

fn native_passives(
    review: &mut Review,
    trees: &PassiveTargets<'_>,
    build: &Build,
    level: Option<u32>,
) {
    let mut seen = HashSet::new();
    let mut regular = Vec::new();
    let mut ascendancy = Vec::new();
    for entry in build
        .passives
        .iter()
        .filter(|entry| active(entry.from, entry.to, level))
    {
        if !seen.insert((entry.node, entry.id.as_str(), entry.weapon_set)) {
            continue;
        }
        let name = entry_name(entry);
        if let Some(set) = entry.weapon_set {
            review.difference(VERIFY, "weapon_set", name, "Set membership not verified", format!("Native weapon-set index {set}"),
                "Check this allocation on the intended set in PoB. Atlas does not use weapon-set passives as shared path connectors.");
        } else if let Some(id) = entry.node.filter(|id| {
            trees
                .regular
                .nodes
                .get(id)
                .or_else(|| trees.ascendancy.nodes.get(id))
                .is_some_and(|node| node.allocatable)
        }) {
            if trees.weapon.contains(&id) && (trees.use_regular || trees.use_ascendancy) {
                review.difference(VERIFY, "weapon_set", name, "Shown on a PoB weapon set", "Shared native target allocation",
                    "Compare the active allocation mode in PoB; a weapon-specific record is not proof of a shared allocation.");
            } else if trees.regular.nodes.contains_key(&id) {
                regular.push(id);
            } else {
                ascendancy.push(id);
            }
        } else {
            review.difference(VERIFY, "unknown_passive", name, "No verified allocatable Atlas ID", &entry.id,
                "Inspect the native target in its planner; this entry cannot be matched to a shared PoB allocation.");
        }
    }
    if trees.use_regular {
        trees.regular.compare(review, &regular, trees.weapon, false);
    }
    if trees.use_ascendancy {
        trees
            .ascendancy
            .compare(review, &ascendancy, trees.weapon, true);
    }
}

struct Skills<'a> {
    atlas: &'a Atlas,
    snapshot: &'a PobSnapshot,
    level: Option<u32>,
}

fn group_has(group: &PobGroup, name: &str, support: bool, enabled: bool) -> bool {
    group.gems.iter().any(|gem| {
        gem.support == support && (!enabled || gem.enabled) && gem.name.eq_ignore_ascii_case(name)
    })
}

impl Skills<'_> {
    fn compare(
        &self,
        review: &mut Review,
        name: &str,
        supports: &BTreeSet<&str>,
        multiple_target_groups: bool,
    ) {
        if !self
            .snapshot
            .groups
            .iter()
            .any(|group| !group.gems.is_empty())
        {
            if !review
                .result
                .differences
                .iter()
                .any(|diff| diff.kind == "skill_coverage")
            {
                review.difference(VERIFY, "skill_coverage", "Items and Skills", "No saved gems shown", "Current target loadout",
                    "No skill comparison is possible. This does not establish that any target skill is missing in game.");
                review.suggest(
                    VERIFY,
                    "Confirm the saved skill groups",
                    "This save does not show any gems to compare with the target.",
                    REIMPORT,
                    None,
                );
            }
            return;
        }
        let mut best = None;
        let mut ties = false;
        let mut disabled = false;
        let mut granted = false;
        for group in &self.snapshot.groups {
            if !group_has(group, name, false, false) {
                continue;
            }
            if group.granted {
                granted |= group.enabled && group_has(group, name, false, true);
                continue;
            }
            if !group.enabled || !group_has(group, name, false, true) {
                disabled = true;
                continue;
            }
            let matched = supports
                .iter()
                .filter(|&&support| group_has(group, support, true, true))
                .count();
            if matched == supports.len() {
                return;
            }
            match best {
                Some((_, count)) if count > matched => {}
                Some((_, count)) if count == matched => {
                    ties = true;
                }
                _ => {
                    best = Some((group, matched));
                    ties = false;
                }
            }
        }
        if let Some((group, _)) = best {
            if ties || multiple_target_groups {
                review.difference(REVIEW_LINK, "support_groups", name, "Several link groups or target variants", supports.iter().copied().collect::<Vec<_>>().join(", "),
                    "Choose the intended copy in PoB and compare its links. Supports on different copies are not combined.");
                review.suggest(REVIEW_LINK, format!("Check the intended {name} group"), "The expected links are not shown together on a clearly identified enabled copy.",
                    "Verify which copy of the skill and weapon set the planned links belong to.", None);
                return;
            }
            for &support in supports {
                if group_has(group, support, true, true) {
                    continue;
                }
                let linked = group.gems.iter().find(|gem| {
                    gem.enabled
                        && gem.support
                        && support_family(&gem.name).eq_ignore_ascii_case(support_family(support))
                });
                let disabled = group_has(group, support, true, false);
                let current = if disabled {
                    "Support is shown but disabled".into()
                } else if let Some(linked) = linked {
                    format!("{} is enabled in the same family", linked.name)
                } else {
                    "Support is not shown on this enabled copy".into()
                };
                let verified = self.atlas.catalog().gems.iter().any(|gem| {
                    gem.support
                        && gem.name.eq_ignore_ascii_case(support)
                        && gem
                            .compatible
                            .iter()
                            .any(|skill| skill.eq_ignore_ascii_case(name))
                });
                let reason = if disabled {
                    "Check whether this link should be enabled for this skill and weapon set."
                } else if linked.is_some() {
                    "Compare the intended rank; do not assume both ranks can be linked."
                } else if verified {
                    "This is a verified pairing in the Atlas catalog. The save does not show spare sockets, inventory or in-game eligibility."
                } else {
                    "Atlas has not verified this pairing; confirm compatibility in game before changing links."
                };
                let priority = if disabled || linked.is_some() || verified {
                    REVIEW_LINK
                } else {
                    VERIFY
                };
                review.difference(priority, "support", name, &current, support, reason);
                review.suggest(priority, format!("Review {support} on {name}"), format!("{current} in PoB. {reason}"),
                    "Check the intended skill copy, available sockets, compatibility and requirements in game.", None);
            }
        } else {
            let current = if disabled {
                "Shown only in disabled or inactive gem groups"
            } else if granted {
                "Shown as an enabled item-granted skill, not a socketed gem"
            } else {
                "Gem is not shown in the saved groups"
            };
            let mut prerequisite = "Check the intended skill in game; a saved layout does not show which gems you own.".to_owned();
            let mut priority = if disabled { ENABLE_SKILL } else { REVIEW_SKILL };
            if let Some(gem) = self
                .atlas
                .catalog()
                .gems
                .iter()
                .find(|gem| !gem.support && gem.name.eq_ignore_ascii_case(name))
            {
                if self.level.is_some_and(|level| level < gem.level) {
                    priority = VERIFY;
                    prerequisite = format!("The Atlas catalog lists level {} at unlock. Check the actual gem’s level and tooltip before changing the loadout.", gem.level);
                } else if !disabled && gem.tier > 0 {
                    let kind = if gem.spirit > 0 {
                        "Uncut Spirit Gem"
                    } else {
                        "Uncut Skill Gem"
                    };
                    prerequisite = format!("Check for the gem in game. Engraving it requires an {kind} of at least level {}; confirm the gem’s actual requirements before spending anything.", gem.tier);
                }
            }
            review.difference(
                priority,
                "skill",
                name,
                current,
                "Target skill gem",
                &prerequisite,
            );
            review.suggest(
                priority,
                format!("Check {name} in {}", if disabled { "PoB" } else { "game" }),
                current,
                prerequisite,
                None,
            );
        }
    }
}

fn native_skills(review: &mut Review, skills: &Skills<'_>, build: &Build) {
    let mut groups = BTreeMap::<&str, BTreeSet<BTreeSet<&str>>>::new();
    let mut unknown = HashSet::new();
    for skill in build
        .skills
        .iter()
        .filter(|skill| active(skill.gem.from, skill.gem.to, skills.level))
    {
        let Some(name) = skill.gem.name.as_deref() else {
            if unknown.insert((&skill.gem.id, None)) {
                review.difference(
                    VERIFY,
                    "unknown_skill",
                    &skill.gem.id,
                    "Native skill ID not resolved",
                    "Target skill",
                    "Check its name and links in the native target before comparing it to PoB.",
                );
            }
            continue;
        };
        let mut supports = BTreeSet::new();
        for entry in skill
            .supports
            .iter()
            .filter(|entry| active(entry.from, entry.to, skills.level))
        {
            if let Some(support) = entry.name.as_deref() {
                supports.insert(support);
            } else if unknown.insert((&entry.id, Some(name))) {
                review.difference(VERIFY, "unknown_support", name, "Native support ID not resolved", &entry.id, "Inspect this link in the native target; Atlas cannot match it to a saved support.");
            }
        }
        groups.entry(name).or_default().insert(supports);
    }
    for (name, variants) in groups {
        if variants.len() > 1 {
            review.difference(VERIFY, "support_groups", name, "Link groups are evaluated separately", "Multiple applicable target groups", "Confirm whether the native target intends separate skill copies or alternative links.");
        }
        for supports in &variants {
            skills.compare(review, name, supports, variants.len() > 1);
        }
    }
}

fn native_items(
    review: &mut Review,
    snapshot: &PobSnapshot,
    slots: &[BuildSlot],
    level: Option<u32>,
) {
    let mut targets = BTreeMap::<&str, BTreeSet<&str>>::new();
    for entry in slots
        .iter()
        .filter(|entry| active(entry.from, entry.to, level))
    {
        if let Some(slot) = entry.slot.as_deref() {
            targets
                .entry(slot)
                .or_default()
                .extend(entry.unique.as_deref());
        } else {
            review.difference(VERIFY, "unknown_slot", &entry.id, "Native slot could not be matched", entry.unique.as_deref().unwrap_or("Native gear hint"),
                "Check the intended slot in the native target before comparing it to PoB equipment.");
        }
    }
    if snapshot.items.is_empty() && !targets.is_empty() {
        review.difference(VERIFY, "equipment_coverage", "Items and Skills", "No equipped items shown", "Native equipment hints",
            "No equipment comparison is possible. An empty save does not establish that these slots are empty in game.");
        review.suggest(
            VERIFY,
            "Confirm the saved equipment",
            "This save does not show any equipped items to compare with the target.",
            REIMPORT,
            None,
        );
        return;
    }
    for (slot, uniques) in targets {
        let item = snapshot.items.iter().find(|item| item.slot == slot);
        let current = item.map_or("No item shown in this slot", |item| item.name.as_str());
        if uniques.len() > 1 {
            review.difference(VERIFY, "equipment_hint", slot, current, uniques.into_iter().collect::<Vec<_>>().join(" / "),
                "Multiple named hints apply in this window. Verify which one the author intends rather than assuming an upgrade.");
        } else if let Some(&expected) = uniques.first() {
            match item {
                Some(item)
                    if item
                        .properties
                        .iter()
                        .chain(&item.modifiers)
                        .any(|text| text.eq_ignore_ascii_case("Unidentified")) =>
                {
                    review.difference(VERIFY, "equipment_hint", slot, current, expected,
                        "The item is saved as unidentified. Verify its identity before calling it a mismatch.");
                }
                Some(item)
                    if item.rarity.eq_ignore_ascii_case("Unique")
                        && item.name.eq_ignore_ascii_case(expected) => {}
                Some(item) => {
                    let observed = format!("{} · {}", item.name, item.rarity);
                    let reason = "The item saved in this slot differs from the target’s named Unique. This is an identity comparison, not an upgrade calculation.";
                    review.difference(REVIEW_ITEM, "equipment", slot, &observed, expected, reason);
                    review.suggest(REVIEW_ITEM, format!("Compare {expected} with your saved {slot} item"), format!("PoB shows {observed} here. {reason}"),
                        "Confirm the active item set, then compare requirements and trade-offs in game before replacing anything.", None);
                }
                None => {
                    let reason = "The item is not shown in this PoB slot. Check the active item set and actual slot before treating it as a gap.";
                    review.difference(VERIFY, "equipment", slot, current, expected, reason);
                    review.suggest(VERIFY, format!("Check the {slot} slot against the target"), reason,
                        format!("Confirm the equipped item in game before comparing it with {expected}; the save does not establish that the slot is empty."), None);
                }
            }
        } else {
            review.difference(CONTEXT, "equipment_hint", slot, current, "Native gear hint", "Read the target author’s hint; Atlas does not turn free text into a stat requirement.");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pob::{PobGem, PobItem};
    use serde_json::json;

    fn group(name: &str, supports: &[(&str, bool)]) -> PobGroup {
        let mut gems = vec![PobGem {
            name: name.into(),
            enabled: true,
            ..PobGem::default()
        }];
        gems.extend(supports.iter().map(|&(name, enabled)| PobGem {
            name: name.into(),
            enabled,
            support: true,
            ..PobGem::default()
        }));
        PobGroup {
            enabled: true,
            gems,
            ..PobGroup::default()
        }
    }

    fn guide(level: u32) -> Progress {
        Progress {
            name: "Fixture".into(),
            level,
            ..Progress::default()
        }
    }

    fn sorceress(level: u32) -> PobSnapshot {
        PobSnapshot {
            class_name: "Sorceress".into(),
            tree_version: Some("1_0".into()),
            level,
            ..PobSnapshot::default()
        }
    }

    #[test]
    fn rejects_mismatched_tree_ids_without_discarding_other_evidence() {
        let atlas = Atlas::embedded().unwrap();
        let catalog = atlas.catalog();
        let first = catalog.route[0];
        let snapshot = PobSnapshot {
            class_name: "Ranger".into(),
            level: 1,
            auto_level: true,
            tree_version: Some("0_5".into()),
            nodes: vec![catalog.start, first],
            groups: vec![group("Spark", &[("Unleash", false)])],
            ..PobSnapshot::default()
        };
        let result = analyze_pob(atlas, &guide(12), &snapshot).unwrap();
        assert!(result.regular.is_empty());
        assert_eq!(result.unknown, snapshot.nodes);
        assert!(result
            .differences
            .iter()
            .any(|row| row.kind == "tree_version"));
        assert!(!result
            .differences
            .iter()
            .any(|row| row.kind == "passive" || row.node.is_some()));
        assert!(result.differences.iter().any(|row| row.kind == "support"
            && row.target == "Unleash"
            && row.current.contains("disabled")));
        assert_eq!(
            result.conflicts.len(),
            1,
            "auto level and an old catalog are not conflicting character records"
        );
        assert!(result.conflicts[0].contains("Ranger"));
        assert!(result
            .advice
            .prerequisite
            .contains("Passive Tree and Jewels and Items and Skills"));
    }

    #[test]
    fn separates_connected_trees_weapon_passives_and_free_markers() {
        let atlas = Atlas::embedded().unwrap();
        let catalog = atlas.catalog();
        let shared = catalog.route[0];
        let scoped = catalog.route[1];
        let asc = catalog.ascendancy.route[0];
        let unknown = NodeId(u32::MAX);
        let snapshot = PobSnapshot {
            ascendancy: Some("Stormweaver".into()),
            nodes: vec![
                scoped,
                catalog.ascendancy.start,
                unknown,
                asc,
                shared,
                catalog.start,
            ],
            weapon_nodes: vec![scoped],
            ..sorceress(30)
        };
        let result = analyze_pob(atlas, &guide(30), &snapshot).unwrap();
        assert_eq!(result.regular, [shared]);
        assert_eq!(result.ascendancy, [asc]);
        assert_eq!(result.unknown, [scoped, unknown]);
        assert!(
            !result.differences.iter().any(|row| row.node.is_some()),
            "unresolved scope must not be used to recommend tree changes"
        );
    }

    #[test]
    fn uses_saved_allocations_not_manual_points_for_the_next_connected_passive() {
        let atlas = Atlas::embedded().unwrap();
        let catalog = atlas.catalog();
        let snapshot = PobSnapshot {
            nodes: vec![catalog.start, catalog.route[0]],
            groups: vec![
                group("Spark", &[("Unleash", true), ("Efficiency I", true)]),
                group("Frost Bomb", &[("Rapid Casting I", true)]),
                group("Flame Wall", &[]),
            ],
            ..sorceress(12)
        };
        let p = Progress {
            allocated: catalog.route[..5].to_vec(),
            manual_points: Some(5),
            ..guide(12)
        };
        let result = analyze_pob(atlas, &p, &snapshot).unwrap();
        assert_eq!(result.advice.node, Some(catalog.route[1]));
        assert!(result.advice.prerequisite.contains("unspent"));
        assert!(result
            .differences
            .iter()
            .all(|row| row.node != Some(catalog.route[5])));
    }

    #[test]
    fn empty_sections_do_not_claim_missing_allocations_skills_or_items() {
        let atlas = Atlas::embedded().unwrap();
        let p = Progress {
            target: Some(
                json!({
                    "name": "Fixture target",
                    "passives": ["spells18"],
                    "skills": ["Metadata/Items/Gems/SkillGemSpark"],
                    "inventory_slots": [{"inventory_id": "Helm1", "unique_name": "Fixture Unique"}]
                })
                .to_string(),
            ),
            ..guide(1)
        };
        let snapshot = PobSnapshot {
            nodes: vec![atlas.catalog().start],
            ..sorceress(1)
        };
        let result = analyze_pob(atlas, &p, &snapshot).unwrap();
        assert!(result
            .differences
            .iter()
            .all(|row| !matches!(row.kind.as_str(), "passive" | "skill" | "equipment")));
        assert!(
            result.unknown.is_empty(),
            "the saved start is not an unknown allocation"
        );
        assert!(result.advice.action.contains("Import both"));
    }

    #[test]
    fn uses_inclusive_native_windows_at_saved_level_and_only_compares_active_gear() {
        let atlas = Atlas::embedded().unwrap();
        let mut p = guide(99);
        p.target = Some(json!({
            "name": "Staged fixture",
            "skills": [
                {"id": "Metadata/Items/Gems/SkillGemSpark", "support_skills": [
                    {"id": "Metadata/Items/Gems/SupportGemUnleash", "level_interval": [12, 12]},
                    {"id": "Metadata/Items/Gems/SupportGemPierce", "level_interval": [1, 11]}
                ]},
                {"id": "Metadata/Items/Gems/SkillGemArc", "level_interval": [13, 99]}
            ],
            "inventory_slots": [
                {"inventory_id": "Weapon1", "unique_name": "Target Wand", "level_interval": [12, 12]},
                {"inventory_id": "Boots1", "unique_name": "Future Boots", "level_interval": [13]}
            ]
        }).to_string());
        let snapshot = PobSnapshot {
            groups: vec![group("Spark", &[])],
            items: vec![
                PobItem {
                    slot: "Weapon".into(),
                    name: "Current Wand".into(),
                    rarity: "Rare".into(),
                    ..PobItem::default()
                },
                PobItem {
                    slot: "WeaponSwap".into(),
                    name: "Target Wand".into(),
                    rarity: "Unique".into(),
                    ..PobItem::default()
                },
            ],
            ..sorceress(12)
        };
        let result = analyze_pob(atlas, &p, &snapshot).unwrap();
        assert!(result
            .differences
            .iter()
            .any(|row| row.kind == "support" && row.target == "Unleash"));
        assert!(result
            .differences
            .iter()
            .any(|row| row.kind == "equipment" && row.current.contains("Current Wand")));
        assert!(result
            .differences
            .iter()
            .all(|row| row.target != "Pierce" && row.subject != "Arc" && row.subject != "Boots"));
        assert!(result
            .conflicts
            .iter()
            .any(|conflict| conflict.contains("99") && conflict.contains("12")));

        let snapshot = PobSnapshot {
            auto_level: true,
            groups: vec![group("Spark", &[("Unleash", false)]), group("Arc", &[])],
            ..snapshot
        };
        let result = analyze_pob(atlas, &p, &snapshot).unwrap();
        assert!(result
            .differences
            .iter()
            .any(|row| row.kind == "target_window"));
        assert!(result
            .differences
            .iter()
            .all(|row| row.kind != "equipment" && row.kind != "support"));
        assert!(result.conflicts.is_empty());
    }

    #[test]
    fn supports_on_separate_copies_or_inactive_groups_do_not_satisfy_one_target() {
        let atlas = Atlas::embedded().unwrap();
        let mut inactive = group("Spark", &[("Unleash", true), ("Efficiency I", true)]);
        inactive.enabled = false;
        let snapshot = PobSnapshot {
            groups: vec![
                group("Spark", &[("Unleash", true)]),
                group("Spark", &[("Efficiency I", true)]),
                inactive,
                group("Frost Bomb", &[("Rapid Casting I", true)]),
                group("Flame Wall", &[]),
            ],
            ..sorceress(12)
        };
        let result = analyze_pob(atlas, &guide(12), &snapshot).unwrap();
        assert!(result
            .differences
            .iter()
            .any(|row| row.kind == "support_groups" && row.subject == "Spark"));
        assert!(!result
            .differences
            .iter()
            .any(|row| row.kind == "skill" && row.subject == "Spark"));
        assert!(result.advice.action.contains("Spark"));
    }

    #[test]
    fn useful_link_advice_can_precede_an_unverified_tree_version() {
        let atlas = Atlas::embedded().unwrap();
        let snapshot = PobSnapshot {
            tree_version: None,
            groups: vec![group(
                "Spark",
                &[("Unleash", false), ("Efficiency I", true)],
            )],
            ..sorceress(1)
        };
        let result = analyze_pob(atlas, &guide(1), &snapshot).unwrap();
        assert!(result.conflicts.is_empty());
        assert_eq!(result.advice.action, "Review Unleash on Spark");
        assert!(result.advice.reason.contains("disabled"));
        assert!(result.advice.prerequisite.contains("compatibility"));
    }
}
