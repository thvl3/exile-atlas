use crate::{parse_build, parse_item, Build, BuildEntry, BuildSlot, Item};
use atlas_core::{
    ascendancy_trial_requirement, support_family, Atlas, GemRequirements, NodeId, Passive,
    Progress, Skill,
};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    pub name: String,
    pub source: String,
    pub build: Option<Build>,
    pub items: BTreeMap<String, Item>,
    pub differences: Vec<Difference>,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Difference {
    pub priority: u32,
    pub kind: String,
    pub subject: String,
    pub current: String,
    pub target: String,
    pub reason: String,
    pub node: Option<NodeId>,
}

const RECONCILE: u32 = 10;
const PREREQUISITE: u32 = 20;
const EDIT: u32 = 30;
const PATH: u32 = 40;
const EQUIPMENT: u32 = 50;
const VERIFY: u32 = 60;
const CONTEXT: u32 = 70;

#[derive(Default)]
struct Review {
    differences: Vec<Difference>,
    warnings: Vec<String>,
}

impl Review {
    fn add(
        &mut self,
        priority: u32,
        kind: &str,
        subject: impl Into<String>,
        current: impl Into<String>,
        target: impl Into<String>,
        reason: impl Into<String>,
    ) -> &mut Difference {
        self.differences.push(Difference {
            priority,
            kind: kind.into(),
            subject: subject.into(),
            current: current.into(),
            target: target.into(),
            reason: reason.into(),
            node: None,
        });
        self.differences.last_mut().unwrap()
    }
}

/// Compares local records only. A missing record is not proof of a missing item or gem in game.
pub fn compare(atlas: &Atlas, p: &Progress) -> Result<Comparison, String> {
    let build = p.target.as_deref().map(parse_build).transpose()?;
    let items = p
        .equipment
        .iter()
        .map(|(slot, raw)| {
            let item = parse_item(raw).map_err(|error| format!("{slot}: {error}"))?;
            if !item.slots.contains(slot) {
                return Err(format!("Copied item cannot be tracked in {slot}"));
            }
            Ok((slot.clone(), item))
        })
        .collect::<Result<BTreeMap<_, _>, _>>()?;
    let stage = atlas
        .stages(p)
        .get(p.stage)
        .ok_or("The selected guide stage is not in the catalog")?;
    let catalog = atlas.catalog();
    let (regular_budget, ascendancy_budget) = atlas.passive_point_budgets(p);
    let mut review = Review::default();
    let regular = TreeEvidence::new(
        &catalog.nodes,
        catalog.start,
        &p.allocated,
        regular_budget,
        false,
    );
    let ascendancy = TreeEvidence::new(
        &catalog.ascendancy.nodes,
        catalog.ascendancy.start,
        &p.ascendancy,
        ascendancy_budget,
        true,
    );
    let mut skills = SkillEvidence::new(atlas, p);

    let (name, source) = if let Some(build) = &build {
        review.warnings.extend(build.warnings.iter().cloned());
        let compare_ascendancy = match build.ascendancy.as_deref() {
            None | Some("Stormweaver") => true,
            Some(target) => {
                review.add(
                    VERIFY, "ascendancy", "Ascendancy",
                    if p.ascendancy.is_empty() { "Not recorded; Atlas supports Stormweaver only" } else { "Stormweaver allocations recorded" },
                    target,
                    "Verify the target and your in-game class. Atlas cannot compare this Ascendancy tree or establish a safe class or Ascendancy change.",
                );
                false
            }
        };
        native_passives(
            &mut review,
            p,
            build,
            &regular,
            &ascendancy,
            compare_ascendancy,
        );
        native_skills(&mut review, &mut skills, build);
        native_items(&mut review, p.level, &build.slots, &items);
        (build.name.clone(), "native")
    } else {
        if stage.checkpoint > 0 {
            let route = atlas.route(p);
            let checkpoint = &route[..(stage.checkpoint as usize).min(route.len())];
            regular.compare(&mut review, p, checkpoint, false, true);
        } else {
            review.warnings.push("This guide stage has no editorial passive checkpoint. The remaining route is not a current-stage requirement.".into());
        }
        if p.guide_version == 2 {
            let route = &catalog.ascendancy.route;
            let confirmed = (ascendancy_budget as usize).min(route.len());
            ascendancy.compare(&mut review, p, &route[..confirmed], false, true);
            // Later pairs are editorial milestones even when their first node
            // is already adjacent and the current pair is still unspent.
            if let Some(&id) = route.get(confirmed) {
                let pairs = p.trials.unwrap_or(0);
                review
                    .add(
                        PATH,
                        "ascendancy_passive",
                        &ascendancy.nodes[&id].name,
                        format!("{ascendancy_budget} confirmed Ascendancy points earned"),
                        format!("Confirm Ascendancy point pair {}", pairs + 1),
                        ascendancy_trial_requirement(p.trials),
                    )
                    .node = Some(id);
            }
        }
        if p.level < stage.level {
            review.add(CONTEXT, "guide_stage", &stage.title, format!("Level {}", p.level), format!("Guide starts around level {}", stage.level),
                "This is an editorial stage marker, not a requirement to complete the current checklist or change your skills immediately.");
        }
        if let Some((_, objective)) = stage
            .objective_ids
            .iter()
            .zip(&stage.objectives)
            .find(|(id, _)| !p.checked.contains(id))
        {
            review.add(CONTEXT, "guide_objective", &stage.title, "Not checked in Atlas", objective,
                "Check this objective in game and mark it only when completed. The checklist is separate from level and passive points.");
        }
        if stage.loadout.is_empty() {
            for skill in &stage.skills {
                skills.compare(&mut review, skill, &BTreeSet::new());
            }
        } else {
            for Skill { name, supports } in &stage.loadout {
                skills.compare(
                    &mut review,
                    name,
                    &supports.iter().map(String::as_str).collect(),
                );
            }
        }
        (format!("{} — {}", catalog.build, stage.title), "guide")
    };

    skills.compare_loadout(&mut review);
    if skills.partial {
        review.warnings.push("Gem requirements and compatibility cover the embedded guide catalog only. Verify unsupported gems in game; recorded totals are not inferred from copied equipment.".into());
    }
    review.warnings.push("Only recorded allocations, sockets, equipment and totals are compared. Copied gear is not a stat, damage or upgrade calculation. Review optional changes in game; comparison does not respec anything.".into());
    review.differences.sort_by_key(|entry| entry.priority);
    Ok(Comparison {
        name,
        source: source.into(),
        build,
        items,
        differences: review.differences,
        warnings: review.warnings,
    })
}

fn active(from: u32, to: u32, level: u32) -> bool {
    (from..=to).contains(&level)
}

fn entry_name(entry: &BuildEntry) -> &str {
    entry.name.as_deref().unwrap_or(&entry.id)
}

fn native_passives(
    review: &mut Review,
    p: &Progress,
    build: &Build,
    regular: &TreeEvidence<'_>,
    ascendancy: &TreeEvidence<'_>,
    compare_ascendancy: bool,
) {
    let mut regular_targets = Vec::new();
    let mut ascendancy_targets = Vec::new();
    let mut unknown_active = false;
    let mut scoped_active = false;
    let mut seen = HashSet::new();
    for entry in &build.passives {
        if !active(entry.from, entry.to, p.level) {
            continue;
        }
        if let Some(set) = entry.weapon_set {
            scoped_active = true;
            if seen.insert((entry.id.as_str(), Some(set))) {
                review.add(VERIFY, "weapon_set", entry_name(entry), "Weapon-set allocations are not recorded", format!("Native weapon-set index {set}"),
                    "Verify this passive on the specified weapon set in game. The shared tree cannot prove it is held on that set or price a connection using that set's points.");
            }
            continue;
        }
        if !seen.insert((entry.id.as_str(), None)) {
            continue;
        }
        let Some(id) = entry.node else {
            unknown_active = true;
            review.add(VERIFY, "unknown_passive", entry_name(entry), "No verified tracked node", &entry.id,
                "Inspect the passive in the native planner. Atlas cannot match it or include it in a connection.");
            continue;
        };
        if regular.nodes.get(&id).is_some_and(|node| node.allocatable) {
            regular_targets.push(id);
        } else if ascendancy
            .nodes
            .get(&id)
            .is_some_and(|node| node.allocatable)
        {
            if compare_ascendancy {
                ascendancy_targets.push(id);
            }
        } else {
            unknown_active = true;
            review.add(VERIFY, "unknown_passive", entry_name(entry), "Not allocatable in the tracked tree", &entry.id,
                "The embedded tree cannot validate an allocation or connector for this native passive.");
        }
    }
    let complete_scope = !unknown_active && !scoped_active;
    if build.ascendancy.is_none() && !regular_targets.is_empty() {
        review.warnings.push("The native target does not specify an Ascendancy. Regular passive connections are evaluated from the tracked Sorceress start, not a verified native starting class.".into());
    }
    regular.compare(
        review,
        p,
        &regular_targets,
        complete_scope && compare_ascendancy,
        compare_ascendancy,
    );
    ascendancy.compare(
        review,
        p,
        &ascendancy_targets,
        complete_scope,
        compare_ascendancy,
    );
    if (unknown_active || scoped_active) && (!p.allocated.is_empty() || !p.ascendancy.is_empty()) {
        review.warnings.push("Unmatched or weapon-set passives make this target partial. Atlas does not label current passives as outside the target in this comparison.".into());
    }
    if build
        .passives
        .iter()
        .all(|entry| !active(entry.from, entry.to, p.level))
        && build
            .skills
            .iter()
            .all(|skill| !active(skill.gem.from, skill.gem.to, p.level))
        && build
            .slots
            .iter()
            .all(|slot| !active(slot.from, slot.to, p.level))
    {
        review.warnings.push(format!("No passive, skill or equipment entries apply at level {}. An empty level window is not a completed build.", p.level));
    }
}

struct TreeEvidence<'a> {
    nodes: HashMap<NodeId, &'a Passive>,
    root: NodeId,
    held: &'a [NodeId],
    budget: u32,
    asc: bool,
}

impl<'a> TreeEvidence<'a> {
    fn new(nodes: &'a [Passive], root: NodeId, held: &'a [NodeId], budget: u32, asc: bool) -> Self {
        Self {
            nodes: nodes.iter().map(|node| (node.id, node)).collect(),
            root,
            held,
            budget,
            asc,
        }
    }

    // Each edge costs one point. Use every held passive as a start, so the connection
    // never charges for already invested nodes. Link order and held order break ties.
    fn paths(
        &self,
        starts: impl IntoIterator<Item = NodeId>,
        allowed: impl Fn(NodeId) -> bool,
    ) -> HashMap<NodeId, NodeId> {
        let mut parents = HashMap::new();
        let mut queue = VecDeque::new();
        for id in starts {
            parents.insert(id, id);
            queue.push_back(id);
        }
        while let Some(id) = queue.pop_front() {
            if let Some(node) = self.nodes.get(&id) {
                for &link in &node.links {
                    if allowed(link) && self.nodes.get(&link).is_some_and(|node| node.allocatable) {
                        if let std::collections::hash_map::Entry::Vacant(entry) =
                            parents.entry(link)
                        {
                            entry.insert(id);
                            queue.push_back(link);
                        }
                    }
                }
            }
        }
        parents
    }

    fn compare(
        &self,
        review: &mut Review,
        p: &Progress,
        target: &[NodeId],
        review_extras: bool,
        class_verified: bool,
    ) {
        let tree = if self.asc { "Ascendancy" } else { "regular" };
        let spent = self.held.len() as u32;
        let remaining = self.budget.saturating_sub(spent);
        if spent > self.budget {
            review.add(RECONCILE, "passive_budget", format!("{tree} points"), format!("{spent} recorded allocations"),
                format!("{} confirmed points", self.budget), "Check your in-game point total before considering additional allocations. Existing records are preserved.");
        }
        if target.is_empty() {
            return;
        }
        let target_set: HashSet<_> = target.iter().copied().collect();
        let held_set: HashSet<_> = self.held.iter().copied().collect();
        let missing: Vec<_> = target
            .iter()
            .copied()
            .filter(|id| !held_set.contains(id))
            .collect();
        let starts = || std::iter::once(self.root).chain(self.held.iter().copied());
        let on_plan = self.paths(starts(), |id| target_set.contains(&id));
        let mut any_path = None;
        let mut seen = HashSet::new();
        for id in missing {
            if !seen.insert(id) {
                continue;
            }
            let links = if on_plan.contains_key(&id) {
                &on_plan
            } else {
                any_path.get_or_insert_with(|| self.paths(starts(), |_| true))
            };
            let node = self.nodes[&id];
            let kind = if self.asc {
                "ascendancy_passive"
            } else {
                "passive"
            };
            if !links.contains_key(&id) {
                review.add(VERIFY, kind, &node.name, "Not recorded", format!("Passive {id}"),
                    format!("No connection from the tracked {tree} tree is available in the embedded graph. Verify the target's class and native tree before allocating.")).node = Some(id);
                continue;
            }
            let mut path = vec![id];
            let mut previous = links[&id];
            while links[&previous] != previous {
                path.push(previous);
                previous = links[&previous];
            }
            let cost = path.len() as u32;
            let off_plan = path
                .iter()
                .filter(|&&node| !target_set.contains(&node))
                .count();
            let mut reason = if !class_verified {
                "This connection is from the tracked Sorceress tree only; verify the target's starting class before allocating.".into()
            } else if spent > self.budget {
                "Reconcile your point total first.".into()
            } else if cost > remaining && self.asc && p.trials.unwrap_or(0) < 4 {
                ascendancy_trial_requirement(p.trials)
            } else if cost > remaining {
                if self.asc || p.manual_points.is_some() || p.level == 100 {
                    "Verify in-game points; do not assume any refund or an additional point is available.".into()
                } else {
                    "Gain or confirm points in game before recording allocations.".into()
                }
            } else if off_plan > 0 {
                "This is a topology preview, not an instruction to invest off-plan points.".into()
            } else if cost == 1 && node.kind == "attribute" {
                "Verify the intended attribute in game and record your actual choice.".into()
            } else {
                "Review the connection in the game before recording an allocation.".into()
            };
            if cost > 1 {
                let preview = path
                    .iter()
                    .rev()
                    .take(5)
                    .map(|id| format!("{} ({id})", self.nodes[id].name))
                    .collect::<Vec<_>>()
                    .join(" → ");
                reason.push_str(&format!(
                    " Connection: {preview}{}.",
                    if cost > 5 { " → …" } else { "" }
                ));
            }
            if off_plan > 0 {
                reason.push_str(&format!(" {off_plan} connecting passive(s) are not in the current target window; confirm the intended route in game."));
            }
            let priority = if !class_verified {
                VERIFY
            } else if cost > remaining || off_plan > 0 {
                PATH
            } else if cost > 1 {
                EDIT + 1
            } else {
                EDIT
            };
            review
                .add(
                    priority,
                    kind,
                    &node.name,
                    format!("Not recorded · {remaining} confirmed {tree} points left"),
                    format!("Passive {id} · {cost} additional point(s) including target"),
                    reason,
                )
                .node = Some(id);
        }
        if review_extras {
            for &id in self.held.iter().filter(|&&id| !target_set.contains(&id)) {
                let Some(node) = self.nodes.get(&id) else {
                    continue;
                };
                let reachable =
                    self.paths([self.root], |node| node != id && held_set.contains(&node));
                let protects_target = self
                    .held
                    .iter()
                    .any(|node| target_set.contains(node) && !reachable.contains_key(node));
                review.add(CONTEXT, "passive_extra", &node.name, format!("Passive {id} recorded"), "Not listed in the active target window",
                    if protects_target {
                        "This passive is a connector to a recorded target allocation. Keep it unless a complete alternate connection is confirmed."
                    } else {
                        "The imported target may be incomplete or staged. This is not a refund recommendation; keep existing allocations unless you independently verify a safe route."
                    }).node = Some(id);
            }
        }
    }
}

fn native_skills<'a>(review: &mut Review, skills: &mut SkillEvidence<'a>, build: &'a Build) {
    let level = skills.p.level;
    let mut groups = BTreeMap::<&str, Vec<(BTreeSet<&str>, BTreeSet<&str>)>>::new();
    let mut unknown = BTreeSet::new();
    for group in &build.skills {
        if !active(group.gem.from, group.gem.to, level) {
            continue;
        }
        let Some(name) = group.gem.name.as_deref() else {
            if unknown.insert(group.gem.id.as_str()) {
                review.add(VERIFY, "unknown_skill", &group.gem.id, "No verified skill name", "Native skill", "Check this skill and its support links in the native planner; Atlas cannot match an unresolved ID.");
            }
            continue;
        };
        let mut supports = BTreeSet::new();
        let mut unresolved = BTreeSet::new();
        for support in group
            .supports
            .iter()
            .filter(|entry| active(entry.from, entry.to, level))
        {
            if let Some(name) = support.name.as_deref() {
                supports.insert(name);
            } else if unresolved.insert(support.id.as_str()) {
                review.add(VERIFY, "unknown_support", name, "No verified support name", &support.id, "Verify this support in the native planner. It is excluded from the calculated socket and requirement lower bounds.");
            }
        }
        groups.entry(name).or_default().push((supports, unresolved));
    }
    for (name, groups) in groups {
        let one = &groups[0];
        if groups.iter().skip(1).any(|other| other != one) {
            review.add(VERIFY, "support_groups", name, "One tracked record per skill", "Multiple active native link groups", "Compare the separate link groups in game. Atlas cannot assign competing supports to separate copies of this skill.");
            skills.compare(review, name, &BTreeSet::new());
        } else {
            skills.compare(review, name, &one.0);
        }
    }
}

struct SkillEvidence<'a> {
    atlas: &'a Atlas,
    p: &'a Progress,
    active_names: Vec<&'a str>,
    linked_names: Vec<&'a str>,
    partial: bool,
}

impl<'a> SkillEvidence<'a> {
    fn new(atlas: &'a Atlas, p: &'a Progress) -> Self {
        Self {
            atlas,
            p,
            active_names: Vec::new(),
            linked_names: Vec::new(),
            partial: false,
        }
    }

    fn compare(&mut self, review: &mut Review, name: &'a str, supports: &BTreeSet<&'a str>) {
        self.active_names.push(name);
        let have = self.p.skills.iter().find(|skill| skill.name == name);
        let gems = &self.atlas.catalog().gems;
        let base = gems.iter().find(|gem| !gem.support && gem.name == name);
        let requirements_ok = if let Some(base) = base {
            let level = self.p.inventory.levels.get(name).copied();
            match self.atlas.skill_requirements(name, level) {
                Ok(stats) => self.requirements(
                    review,
                    name,
                    stats,
                    "Verify the skill's actual level and tooltip in game.",
                ),
                Err(reason) => {
                    review.add(
                        VERIFY,
                        "requirement",
                        name,
                        format!("Gem level {}", level.unwrap_or(base.tier)),
                        "Requirements not verified at this gem level",
                        reason,
                    );
                    self.requirements(review, name, self.atlas.skill_requirements(name, None).expect("catalog skill"), "This is only the verified minimum at unlock, not the requirement at the tracked gem level.");
                    false
                }
            }
        } else {
            self.partial = true;
            false
        };
        if have.is_none() {
            review.add(if requirements_ok { EDIT } else { VERIFY }, "skill", name, "Not recorded", "Target skill",
                match base {
                    Some(gem) if gem.spirit > 0 => format!("Check the Spirit Gem of level {} or higher in game, then record the skill once acquired. It does not use the tracked Uncut Skill Gem stock.", gem.tier),
                    Some(gem) if gem.tier > 0 => format!("Check for the skill in game; engraving it requires an Uncut Skill Gem of at least level {}. Verify requirements at the actual gem level before engraving.", gem.tier),
                    _ => "Verify acquisition and requirements in the in-game planner before recording this skill.".into(),
                });
        }
        if supports.is_empty() {
            return;
        }
        let mut verified = BTreeMap::new();
        let mut families = HashSet::new();
        for &support in supports {
            match gems.iter().find(|gem| {
                gem.support
                    && gem.name == support
                    && gem.compatible.iter().any(|skill| skill == name)
            }) {
                Some(gem) => {
                    if !families.insert(support_family(support)) {
                        review.add(VERIFY, "support_groups", name, "One rank of each support family per skill",
                            supports.iter().copied().collect::<Vec<_>>().join(", "),
                            "Overlapping support ranks are active in the target window. Verify which rank is intended before choosing links or counting sockets.");
                        return;
                    }
                    verified.insert(support, gem);
                }
                None => self.partial = true,
            }
        }
        self.linked_names.extend(verified.keys().copied());
        let missing: Vec<_> = supports
            .iter()
            .copied()
            .filter(|name| {
                !have.is_some_and(|skill| {
                    skill
                        .supports
                        .iter()
                        .any(|support| support.as_str() == *name)
                })
            })
            .collect();
        let sockets = self.p.inventory.sockets.get(name).copied();
        let socket_ok = sockets.is_some_and(|capacity| supports.len() <= capacity as usize);
        match sockets {
            Some(capacity) if supports.len() > capacity as usize => {
                review.add(PREREQUISITE, "sockets", name, format!("{capacity} recorded support sockets"), format!("At least {} sockets", supports.len()),
                    "The listed links do not fit the recorded capacity. Verify the intended link group and socket count in game before adding a support.");
            }
            None if have.is_some() && !missing.is_empty() => {
                review.add(VERIFY, "sockets", name, "Socket capacity not recorded", format!("At least {} sockets for listed links", supports.len()),
                    "Record the socket capacity shown in game. The number of recorded supports is not the socket capacity.");
            }
            _ => {}
        }
        for support in missing {
            let existing_rank = have.and_then(|skill| {
                skill
                    .supports
                    .iter()
                    .find(|existing| support_family(existing) == support_family(support))
            });
            let occupied = have.is_some_and(|skill| {
                sockets.is_some_and(|capacity| skill.supports.len() >= capacity as usize)
            });
            let (priority, reason) = match (verified.get(support), existing_rank) {
                (Some(gem), _) if have.is_none() => (VERIFY, format!("Check this tier {} support after the parent skill is acquired and its capacity is confirmed.", gem.tier)),
                (Some(_), Some(rank)) => (VERIFY, format!("{rank} is already linked on this skill in the same family. Verify the intended rank and review a replacement rather than adding both.")),
                (Some(gem), _) if occupied => (VERIFY, format!("Check this tier {} support in game. Existing links fill the recorded capacity; review a replacement rather than adding it as a free socket.", gem.tier)),
                (Some(gem), _) => (if requirements_ok && socket_ok { EDIT } else { VERIFY }, format!("Check this tier {} support against the intended links and verify its requirements in game before recording it.", gem.tier)),
                (None, _) => (VERIFY, "This pairing is not verified by the embedded catalog. Inspect the support's compatibility in game instead of assuming it can be linked.".into()),
            };
            review.add(
                priority,
                "support",
                name,
                "Target support not recorded on this skill",
                support,
                reason,
            );
        }
    }

    fn compare_loadout(&self, review: &mut Review) {
        let linked = self
            .atlas
            .linked_support_requirements(self.linked_names.iter().copied());
        let spirit = self
            .atlas
            .gem_reservation(self.active_names.iter().copied(), linked);
        self.requirements(review, "Target support links", linked,
            "Collective requirements for verified target supports if linked together. Check all other links in game; this is separate from the active gem's attribute requirement.");
        let totals = &self.p.inventory;
        if spirit > 0
            && !totals
                .spirit
                .is_some_and(|value| u64::from(value) >= spirit)
        {
            review.add(
                if totals.spirit.is_some() { PREREQUISITE } else { VERIFY }, "requirement", "Target Spirit reservations",
                totals.spirit.map_or_else(|| "Spirit not recorded".into(), |value| format!("{value} Spirit recorded")),
                format!("At least {spirit} Spirit if used together"),
                "This is the known reservation if all target persistent skills are enabled together. Check which are active and other reservations in game; copied items do not establish available Spirit.",
            );
        }
    }

    fn requirements(
        &self,
        review: &mut Review,
        subject: &str,
        stats: GemRequirements,
        reason: &str,
    ) -> bool {
        let mut ready = true;
        if self.p.level < stats.level {
            ready = false;
            review.add(
                PREREQUISITE,
                "requirement",
                subject,
                format!("Character level {}", self.p.level),
                format!("At least level {}", stats.level),
                reason,
            );
        }
        let totals = &self.p.inventory;
        for (label, actual, required) in [
            ("Intelligence", totals.intelligence, stats.intelligence),
            ("Dexterity", totals.dexterity, stats.dexterity),
            ("Strength", totals.strength, stats.strength),
        ] {
            if required == 0 {
                continue;
            }
            let (priority, current) = match actual {
                Some(value) if u64::from(value) < required => {
                    (PREREQUISITE, format!("{value} {label} recorded"))
                }
                None => (VERIFY, format!("{label} not recorded")),
                _ => continue,
            };
            ready = false;
            review.add(
                priority,
                "requirement",
                subject,
                current,
                format!("At least {required} {label}"),
                reason,
            );
        }
        ready
    }
}

fn native_items(
    review: &mut Review,
    level: u32,
    slots: &[BuildSlot],
    items: &BTreeMap<String, Item>,
) {
    let mut current = BTreeMap::<&str, Vec<&BuildSlot>>::new();
    for entry in slots
        .iter()
        .filter(|entry| active(entry.from, entry.to, level))
    {
        if let Some(slot) = entry.slot.as_deref() {
            current.entry(slot).or_default().push(entry);
        } else {
            review.add(VERIFY, "unknown_slot", &entry.id, "Unsupported slot", entry.unique.as_deref().unwrap_or("Native equipment hint"),
                "Check this slot in game. Its coordinates or inventory family cannot be matched to a tracked slot.");
        }
    }
    for (slot, entries) in current {
        let item = items.get(slot);
        let mut uniques = BTreeSet::new();
        for entry in entries {
            if let Some(unique) = entry.unique.as_deref() {
                uniques.insert(unique);
            }
        }
        match (item, uniques.len()) {
            (item, 2..) => {
                review.add(VERIFY, "equipment_hint", slot, item.map_or("No clipboard record", |item| &item.name), uniques.into_iter().collect::<Vec<_>>().join(" / "),
                    "Multiple named hints are active for this slot. Check which applies in the native planner rather than assuming one replaces the recorded item.");
            }
            (None, _) => {
                review.add(EQUIPMENT, "equipment", slot, "No clipboard record", uniques.first().copied().unwrap_or("Native equipment hint"),
                    "Copy the item in this slot from the game to compare it. No record does not mean the slot is empty.");
            }
            (Some(item), 1) => {
                let expected = *uniques.first().unwrap();
                if item.rarity == "Unique" && item.flags.iter().any(|flag| flag == "Unidentified") {
                    review.add(VERIFY, "equipment_hint", slot, format!("Unidentified {}", item.base), expected,
                        "The copied Unique's name is not visible. Verify the identity in game before treating this as a mismatch.");
                } else if !expected.eq_ignore_ascii_case(&item.name)
                    || !item.rarity.eq_ignore_ascii_case("Unique")
                {
                    review.add(EQUIPMENT, "equipment", slot, format!("{} · {}", item.name, item.rarity), expected,
                        "The copied item does not match the named Unique and rarity. Confirm the slot and review the author's hint before changing equipment.");
                }
            }
            (Some(item), _) => {
                review.add(CONTEXT, "equipment_hint", slot, &item.name, "Native equipment hint",
                    "Read the author's hint in the imported target. Free-text hints are not stat requirements or evidence that this item needs replacing.");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn progress(target: Value, level: u32) -> Progress {
        Progress {
            name: "Iona".into(),
            level,
            target: Some(target.to_string()),
            ..Progress::default()
        }
    }

    fn review(progress: &Progress) -> Comparison {
        compare(Atlas::embedded().unwrap(), progress).unwrap()
    }

    fn rows<'a>(review: &'a Comparison, kind: &'a str) -> impl Iterator<Item = &'a Difference> {
        review
            .differences
            .iter()
            .filter(move |entry| entry.kind == kind)
    }

    #[test]
    fn guide_respects_current_checkpoint_and_does_not_spend_unconfirmed_trial_points() {
        let atlas = Atlas::embedded().unwrap();
        let p = Progress {
            name: "Iona".into(),
            level: 12,
            allocated: atlas.catalog().route[..5].to_vec(),
            skills: vec![Skill {
                name: "Spark".into(),
                supports: vec![],
            }],
            checked: vec![atlas.catalog().stages[0].objective_ids[0].clone()],
            ..Progress::default()
        };
        let result = review(&p);
        assert_eq!(result.source, "guide");
        assert!(rows(&result, "passive").next().is_none());
        assert!(rows(&result, "skill").all(|row| row.subject != "Arc"));
        assert_eq!(
            rows(&result, "guide_objective").next().unwrap().target,
            atlas.catalog().stages[0].objectives[1]
        );
        let trial = rows(&result, "ascendancy_passive")
            .find(|row| row.node == Some(NodeId(64789)))
            .unwrap();
        assert!(trial.reason.contains("Trial progress is unconfirmed"));
        assert!(trial.current.contains("0 confirmed Ascendancy points"));

        let result = review(&Progress {
            trials: Some(1),
            ..p
        });
        let first = rows(&result, "ascendancy_passive")
            .find(|row| row.node == Some(NodeId(64789)))
            .unwrap();
        assert_eq!(first.priority, EDIT);
        let next_pair = rows(&result, "ascendancy_passive")
            .find(|row| row.node == Some(NodeId(49759)))
            .unwrap();
        assert_eq!(next_pair.priority, PATH);
        assert_eq!(next_pair.target, "Confirm Ascendancy point pair 2");
    }

    #[test]
    fn native_scope_is_inclusive_and_ignores_future_or_expired_entries() {
        let target = json!({
            "name": "Staged",
            "passives": [
                {"id": "spells18", "level_interval": [10, 12]},
                {"id": "spells15", "level_interval": [1, 9]},
                {"id": "mana25", "level_interval": [13, 20]}
            ],
            "skills": [
                {"id": "Metadata/Items/Gems/SkillGemSpark", "level_interval": [10, 12],
                 "support_skills": [
                    {"id": "Metadata/Items/Gems/SupportGemUnleash", "level_interval": [12, 13]},
                    {"id": "Metadata/Items/Gems/SupportGemPierce", "level_interval": [1, 11]}
                 ]},
                {"id": "Metadata/Items/Gems/SkillGemArc", "level_interval": [13, 20],
                 "support_skills": ["Metadata/Items/Gems/SupportGemUnleash"]}
            ],
            "inventory_slots": [
                {"inventory_id": "Helm1", "level_interval": [12, 12]},
                {"inventory_id": "Boots1", "level_interval": [13, 100]}
            ]
        });
        let result = review(&progress(target.clone(), 12));
        assert_eq!(result.source, "native");
        assert_eq!(
            rows(&result, "passive")
                .map(|row| row.node)
                .collect::<Vec<_>>(),
            vec![Some(NodeId(4739))]
        );
        assert_eq!(
            rows(&result, "support")
                .map(|row| row.target.as_str())
                .collect::<Vec<_>>(),
            vec!["Unleash"]
        );
        assert!(rows(&result, "skill").all(|row| row.subject != "Arc"));
        assert_eq!(
            rows(&result, "equipment")
                .map(|row| row.subject.as_str())
                .collect::<Vec<_>>(),
            vec!["Helm"]
        );
        let result = review(&progress(target.clone(), 21));
        assert_eq!(
            result
                .differences
                .iter()
                .map(|d| d.subject.as_str())
                .collect::<Vec<_>>(),
            vec!["Boots"]
        );
        let mut expired = target;
        expired["inventory_slots"][1]["level_interval"] = json!([13, 20]);
        let result = review(&progress(expired, 21));
        assert!(result.differences.is_empty());
        assert!(result
            .warnings
            .iter()
            .any(|warning| warning.contains("not a completed build")));
    }

    #[test]
    fn unmatched_and_weapon_specific_passives_are_not_shared_allocations_or_refunds() {
        let mut p = progress(
            json!({
                "name": "Partial native",
                "passives": [
                    {"id": "spells18", "weapon_set": 0},
                    {"id": "spells15", "weapon_set": 2},
                    "passiveNotInPinnedData",
                    "mana25"
                ]
            }),
            20,
        );
        p.allocated = vec![NodeId(4739)];
        let result = review(&p);
        assert_eq!(rows(&result, "weapon_set").count(), 2);
        assert!(rows(&result, "weapon_set").all(|row| row.node.is_none()));
        assert!(rows(&result, "unknown_passive").any(|row| row.target == "passiveNotInPinnedData"));
        assert!(rows(&result, "passive_extra").next().is_none());
        let missing = rows(&result, "passive").next().unwrap();
        assert_eq!(missing.node, Some(NodeId(55807)));
        assert!(missing.target.contains("2 additional"));
        assert!(missing.reason.contains("18845"));
        assert!(missing.reason.contains("not in the current target window"));
    }

    #[test]
    fn manual_point_budget_is_reconciled_before_considering_missing_passives() {
        let mut p = progress(
            json!({"name": "Connected target", "passives": ["spells18", "spells15"]}),
            20,
        );
        p.allocated.push(NodeId(4739));
        p.manual_points = Some(0);
        let result = review(&p);
        let first = &result.differences[0];
        assert_eq!(first.kind, "passive_budget");
        assert_eq!(first.target, "0 confirmed points");
        let missing = rows(&result, "passive").next().unwrap();
        assert_eq!(missing.node, Some(NodeId(18845)));
        assert!(missing.current.contains("0 confirmed regular points"));
        assert!(missing.reason.contains("Reconcile your point total first"));
    }

    #[test]
    fn an_omitted_allocated_connector_is_not_a_refund_candidate() {
        let mut p = progress(json!({"name": "Passive hints", "passives": ["mana25"]}), 20);
        p.allocated = vec![NodeId(4739), NodeId(18845), NodeId(55807)];
        let result = review(&p);
        let connector = rows(&result, "passive_extra")
            .find(|row| row.node == Some(NodeId(18845)))
            .unwrap();
        assert!(connector
            .reason
            .contains("connector to a recorded target allocation"));
        assert!(rows(&result, "passive").next().is_none());
    }

    #[test]
    fn unsupported_ascendancy_does_not_recommend_allocating_stormweaver_nodes() {
        let result = review(&progress(
            json!({
                "name": "Another start",
                "ascendancy": "Warrior1",
                "passives": ["AscendancySorceress1Notable1", "spells18"]
            }),
            60,
        ));
        assert!(rows(&result, "ascendancy").any(|row| row.target == "Titan"));
        assert!(rows(&result, "ascendancy_passive").next().is_none());
        let regular = rows(&result, "passive").next().unwrap();
        assert_eq!(regular.priority, VERIFY);
        assert!(regular
            .reason
            .contains("verify the target's starting class"));
    }

    #[test]
    fn collective_support_requirements_are_not_added_to_the_active_gems_requirement() {
        let mut p = progress(
            json!({
                "name": "Separate attribute checks",
                "skills": [
                    {"id": "Metadata/Items/Gems/SkillGemSpark",
                     "support_skills": ["Metadata/Items/Gems/SupportGemUnleash", "Metadata/Items/Gems/SupportGemArcaneTempo"]},
                    {"id": "Metadata/Items/Gems/SkillGemFrostBomb",
                     "support_skills": ["Metadata/Items/Gems/SupportGemArcaneTempo"]}
                ]
            }),
            25,
        );
        p.skills.push(Skill {
            name: "Spark".into(),
            supports: vec![],
        });
        p.inventory.levels.insert("Spark".into(), 2);
        p.inventory.intelligence = Some(15);
        let result = review(&p);
        assert!(rows(&result, "requirement").next().is_none());
        assert!(rows(&result, "sockets")
            .any(|row| row.subject == "Spark" && row.current == "Socket capacity not recorded"));

        p.inventory.intelligence = Some(12);
        let result = review(&p);
        assert!(rows(&result, "requirement")
            .any(|row| row.subject == "Target support links"
                && row.target == "At least 15 Intelligence"));
        assert!(rows(&result, "requirement").all(|row| row.subject != "Spark"));

        p.inventory.intelligence = Some(7);
        let result = review(&p);
        assert!(rows(&result, "requirement")
            .any(|row| row.subject == "Spark" && row.target == "At least 9 Intelligence"));
    }

    #[test]
    fn ambiguous_support_groups_do_not_become_one_big_link_group() {
        let mut p = progress(
            json!({
                "name": "Multiple Spark groups",
                "skills": [
                    {"id": "Metadata/Items/Gems/SkillGemSpark",
                     "support_skills": ["Metadata/Items/Gems/SupportGemUnleash", "Metadata/Items/Gems/SupportGemArcaneTempo"]},
                    {"id": "Metadata/Items/Gems/SkillGemSpark",
                     "support_skills": ["Metadata/Items/Gems/SupportGemInspiration"]}
                ]
            }),
            20,
        );
        p.inventory.sockets.insert("Spark".into(), 2);
        p.skills.push(Skill {
            name: "Spark".into(),
            supports: vec![],
        });
        let result = review(&p);
        assert!(rows(&result, "support_groups").any(|row| row.subject == "Spark"));
        assert!(rows(&result, "sockets").next().is_none());
        assert!(rows(&result, "support").next().is_none());
    }

    #[test]
    fn an_existing_support_rank_requires_replacement_even_with_free_sockets() {
        let mut p = progress(
            json!({
                "name": "Rank change",
                "skills": [
                    {"id": "Metadata/Items/Gems/SkillGemSpark",
                     "support_skills": ["Metadata/Items/Gems/SupportGemArcaneTempoTwo"]}
                ]
            }),
            65,
        );
        p.inventory.sockets.insert("Spark".into(), 3);
        p.inventory.intelligence = Some(40);
        p.skills.push(Skill {
            name: "Spark".into(),
            supports: vec!["Rapid Casting I".into()],
        });
        let result = review(&p);
        let support = rows(&result, "support").next().unwrap();
        assert_eq!(support.target, "Rapid Casting II");
        assert!(support.reason.contains("Rapid Casting I is already linked"));
        assert_eq!(support.priority, VERIFY);
    }

    #[test]
    fn spirit_comparison_is_conditional_and_unknown_is_not_zero() {
        let mut p = progress(
            json!({
                "name": "Persistent skills",
                "skills": ["Metadata/Items/Gem/SkillGemManaRemnants", "Metadata/Items/Gem/SkillGemSiphonElements"]
            }),
            30,
        );
        let result = review(&p);
        let spirit = rows(&result, "requirement")
            .find(|row| row.subject == "Target Spirit reservations")
            .unwrap();
        assert_eq!(spirit.current, "Spirit not recorded");
        assert_eq!(spirit.target, "At least 60 Spirit if used together");
        assert_eq!(spirit.priority, VERIFY);

        p.inventory.spirit = Some(45);
        let result = review(&p);
        let spirit = rows(&result, "requirement")
            .find(|row| row.subject == "Target Spirit reservations")
            .unwrap();
        assert_eq!(spirit.priority, PREREQUISITE);
        assert!(spirit
            .reason
            .contains("if all target persistent skills are enabled together"));
    }

    #[test]
    fn item_identity_requires_named_unique_and_never_grades_text_hints() {
        let mut p = progress(
            json!({
                "name": "Gear hints",
                "inventory_slots": [
                    {"inventory_id": "Helm1", "unique_name": "Wings of Caelyn"},
                    {"inventory_id": "Ring1", "additional_text": "Get 50% lightning resistance"},
                    {"inventory_id": "Boots1"}
                ]
            }),
            65,
        );
        p.equipment.insert("Helm".into(), "Item Class: Helmets\nRarity: Unique\nRusted Greathelm\n--------\nItem Level: 65\n--------\nUnidentified".into());
        p.equipment.insert("Ring1".into(), "Item Class: Rings\nRarity: Rare\nWrath Eye\nPrismatic Ring\n--------\nItem Level: 75\n--------\n+15% to Lightning Resistance while on Full Mana".into());
        let result = review(&p);
        assert!(rows(&result, "equipment_hint")
            .any(|row| row.subject == "Helm" && row.current.starts_with("Unidentified")));
        assert!(rows(&result, "equipment_hint")
            .any(|row| row.subject == "Ring1" && row.reason.contains("not stat requirements")));
        assert!(rows(&result, "equipment")
            .any(|row| row.subject == "Boots" && row.current == "No clipboard record"));
        assert!(
            rows(&result, "equipment").all(|row| row.subject != "Ring1" && row.subject != "Helm")
        );

        p.equipment.insert("Helm".into(), "Item Class: Helmets\nRarity: Rare\nWings of Caelyn\nRusted Greathelm\n--------\nItem Level: 65".into());
        let result = review(&p);
        assert!(rows(&result, "equipment")
            .any(|row| row.subject == "Helm" && row.current.ends_with("Rare")));

        p.equipment.insert("Helm".into(), "Item Class: Helmets\nRarity: Unique\nWings of Caelyn\nRusted Greathelm\n--------\nItem Level: 65".into());
        let result = review(&p);
        assert!(result.differences.iter().all(|row| row.subject != "Helm"));
    }
}
