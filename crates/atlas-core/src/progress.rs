use crate::{Atlas, NodeId, Passive, Progress};
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap, HashSet};

/// Largest revision that round-trips exactly through the desktop's number type.
pub const MAX_REVISION: u64 = (1 << 53) - 1;

// Old stage 6 covered Acts 4–6; enter the first of its two successor stages.
pub(crate) const MIGRATION_STAGES: [usize; 8] = [0, 0, 1, 2, 3, 4, 5, 7];

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Tree {
    Regular,
    Ascendancy,
}

impl Tree {
    pub(crate) fn label(self) -> &'static str {
        match self {
            Self::Regular => "regular",
            Self::Ascendancy => "Ascendancy",
        }
    }

    pub(crate) fn allocated(self, progress: &Progress) -> &[NodeId] {
        match self {
            Self::Regular => &progress.allocated,
            Self::Ascendancy => &progress.ascendancy,
        }
    }

    pub(crate) fn budget(self, progress: &Progress) -> u32 {
        match self {
            Self::Regular => progress.manual_points.unwrap_or_else(|| {
                progress
                    .level
                    .saturating_sub(1)
                    .saturating_add(progress.quest_points.unwrap_or(0))
            }),
            Self::Ascendancy => progress.trials.unwrap_or(0).saturating_mul(2),
        }
    }
}

impl Atlas {
    pub fn validate_progress(&self, progress: &Progress) -> Result<(), String> {
        if progress.revision > MAX_REVISION {
            return Err("Revision exceeds the supported range".to_owned());
        }
        if progress.name.trim().is_empty() {
            return Err("Character name is required".to_owned());
        }
        if !(1..=100).contains(&progress.level) {
            return Err("Character level must be from 1 to 100".to_owned());
        }
        if !matches!(progress.guide_version, 1 | 2) {
            return Err(format!("Unknown guide version {}", progress.guide_version));
        }
        if progress.trials.is_some_and(|trials| trials > 4) {
            return Err("Confirm between zero and four earned Ascendancy point pairs".into());
        }
        for tree in [Tree::Regular, Tree::Ascendancy] {
            self.validate_allocation(tree, tree.allocated(progress).iter().copied())?;
        }
        self.validate_choices(progress)?;
        self.validate_objectives(progress)?;
        self.validate_skills(progress)?;
        self.validate_inventory(progress)
    }

    /// Validate transition rules after the proposed snapshot passed `validate_progress`.
    pub fn validate_edit(
        &self,
        previous: Option<&Progress>,
        next: &Progress,
    ) -> Result<(), String> {
        if let Some(previous) = previous {
            if previous.guide_version != next.guide_version {
                // Reverse the exact mapping for undo, including either original stage
                // that maps to current stage zero. Storage validates the revision.
                let (old_stage, current_stage) = if previous.guide_version == 1 {
                    (previous.stage, next.stage)
                } else {
                    (next.stage, previous.stage)
                };
                if previous.name != next.name
                    || previous.level != next.level
                    || previous.allocated != next.allocated
                    || previous.ascendancy != next.ascendancy
                    || previous.choices != next.choices
                    || previous.checked != next.checked
                    || previous.skills != next.skills
                    || previous.inventory != next.inventory
                    || previous.target != next.target
                    || previous.equipment != next.equipment
                    || previous.quest_points != next.quest_points
                    || previous.manual_points != next.manual_points
                    || previous.trials != next.trials
                    || MIGRATION_STAGES.get(old_stage) != Some(&current_stage)
                {
                    return Err(
                        "Switch guides separately without changing recorded character progress"
                            .into(),
                    );
                }
                return Ok(());
            }
        } else if next.guide_version != 2 {
            return Err("New characters must start on the current guide".into());
        }

        for tree in [Tree::Regular, Tree::Ascendancy] {
            let old = previous.map_or(&[][..], |progress| tree.allocated(progress));
            let proposed = tree.allocated(next);
            if old == proposed {
                continue;
            }
            let retained: HashSet<_> = old.iter().copied().collect();
            let proposed_set: HashSet<_> = proposed.iter().copied().collect();
            let mut survivors: Vec<_> = old
                .iter()
                .copied()
                .filter(|id| proposed_set.contains(id))
                .collect();
            if survivors.len() < old.len() {
                self.normalize_order(tree, &mut survivors)
                    .map_err(|error| format!("Refund would strand another passive: {error}"))?;
            }
            let proposed_survivors = proposed.iter().copied().filter(|id| retained.contains(id));
            if !survivors.iter().copied().eq(proposed_survivors.clone()) {
                // Undoing one refund can restore the previous prefix order. Permit
                // that inverse only when filtering and normalizing it yields the
                // current allocation record exactly.
                let undo_refund =
                    survivors.len() == old.len() && proposed.len() == old.len() + 1 && {
                        let mut refund_result = proposed_survivors.collect();
                        self.normalize_order(tree, &mut refund_result).is_ok()
                            && refund_result == old
                    };
                if !undo_refund {
                    return Err(format!(
                        "Keep existing {} passives in their recorded order",
                        tree.label()
                    ));
                }
            }

            let mut added = proposed
                .iter()
                .filter(|id| !retained.contains(*id))
                .peekable();
            let budget = tree.budget(next);
            if added.peek().is_some() && proposed.len() > budget as usize {
                return Err(format!(
                    "Not enough confirmed {} points: {} spent, {budget} available",
                    tree.label(),
                    proposed.len()
                ));
            }
            for &id in added {
                if self.node(id).is_some_and(|node| node.kind == "attribute")
                    && !next.choices.contains_key(&id.to_string())
                {
                    return Err(format!(
                        "Choose Intelligence, Strength or Dexterity for passive {id}"
                    ));
                }
            }
        }
        self.validate_gem_edit(previous, next)
    }

    pub(crate) fn root(&self, tree: Tree) -> NodeId {
        match tree {
            Tree::Regular => self.catalog().start,
            Tree::Ascendancy => self.catalog().ascendancy.start,
        }
    }

    pub(crate) fn tree_for(&self, id: NodeId) -> Tree {
        if self
            .catalog()
            .ascendancy
            .nodes
            .iter()
            .any(|node| node.id == id)
        {
            Tree::Ascendancy
        } else {
            Tree::Regular
        }
    }

    fn passive_for(&self, tree: Tree, id: NodeId) -> Result<&Passive, String> {
        if id == self.root(tree) {
            return Err(format!(
                "Passive {id} is the free {} starting marker",
                tree.label()
            ));
        }
        let node = self.allocatable_node(id)?;
        if self.tree_for(id) != tree {
            return Err(format!("Passive {id} cannot use {} points", tree.label()));
        }
        Ok(node)
    }

    pub(crate) fn validate_allocation(
        &self,
        tree: Tree,
        allocated: impl IntoIterator<Item = NodeId>,
    ) -> Result<(), String> {
        let mut allocated = allocated.into_iter().peekable();
        if allocated.peek().is_none() {
            return Ok(());
        }
        let mut reached = HashSet::from([self.root(tree)]);
        for id in allocated {
            let node = self.passive_for(tree, id)?;
            if reached.contains(&id) {
                return Err(format!("Passive {id} is allocated more than once"));
            }
            if !node.links.iter().any(|link| reached.contains(link)) {
                return Err(format!(
                    "Passive {id} must connect to the {} start or an earlier allocation",
                    tree.label()
                ));
            }
            reached.insert(id);
        }
        Ok(())
    }

    /// Old snapshots stored a connected set in arbitrary order. Preserve the order when
    /// legal, otherwise prioritize the earliest original position among reachable passives.
    pub fn normalize_legacy_order(&self, allocated: &mut Vec<NodeId>) -> Result<(), String> {
        self.normalize_order(Tree::Regular, allocated)
    }

    /// UI refunds remove one ID from a confirmed allocation record. If surviving
    /// passives still connect through a later alternative branch, repair their prefix
    /// order. Do not reinterpret mixed allocations or reordered input as a refund.
    pub fn normalize_refund(&self, previous: &Progress, next: &mut Progress) -> Result<(), String> {
        let repair = |tree, old: &[NodeId], proposed: &mut Vec<NodeId>| {
            if is_ordered_refund(old, proposed) {
                self.normalize_order(tree, proposed)
                    .map_err(|error| format!("Refund would strand another passive: {error}"))
            } else {
                Ok(())
            }
        };
        if previous.ascendancy == next.ascendancy {
            repair(Tree::Regular, &previous.allocated, &mut next.allocated)?;
        }
        if previous.allocated == next.allocated {
            repair(Tree::Ascendancy, &previous.ascendancy, &mut next.ascendancy)?;
        }
        Ok(())
    }

    fn normalize_order(&self, tree: Tree, allocated: &mut Vec<NodeId>) -> Result<(), String> {
        if self
            .validate_allocation(tree, allocated.iter().copied())
            .is_ok()
        {
            return Ok(());
        }
        let mut outstanding = HashMap::with_capacity(allocated.len());
        for (position, &id) in allocated.iter().enumerate() {
            self.passive_for(tree, id)?;
            if outstanding.insert(id, position).is_some() {
                return Err(format!("Passive {id} is allocated more than once"));
            }
        }

        let mut ready = BinaryHeap::new();
        let mut ordered = Vec::with_capacity(allocated.len());
        let mut current = self.root(tree);
        loop {
            let node = self
                .node(current)
                .expect("ordering visits validated passives");
            for link in &node.links {
                if let Some(position) = outstanding.remove(link) {
                    ready.push(Reverse(position));
                }
            }
            let Some(Reverse(position)) = ready.pop() else {
                break;
            };
            current = allocated[position];
            ordered.push(current);
        }
        if !outstanding.is_empty() {
            return Err(format!(
                "Allocations do not all connect to the {} start",
                tree.label()
            ));
        }
        *allocated = ordered;
        Ok(())
    }

    fn validate_choices(&self, progress: &Progress) -> Result<(), String> {
        for (key, choice) in &progress.choices {
            let id = key
                .parse::<u32>()
                .map(NodeId)
                .ok()
                .filter(|id| id.to_string() == *key)
                .ok_or_else(|| format!("Invalid attribute passive ID {key:?}"))?;
            if !self.node(id).is_some_and(|node| node.kind == "attribute")
                || !(progress.allocated.contains(&id) || progress.ascendancy.contains(&id))
            {
                return Err(format!("Passive {id} is not an allocated attribute choice"));
            }
            if !matches!(choice.as_str(), "Intelligence" | "Strength" | "Dexterity") {
                return Err(format!("Unknown attribute {choice:?} for passive {id}"));
            }
        }
        Ok(())
    }

    fn validate_objectives(&self, progress: &Progress) -> Result<(), String> {
        if progress.stage >= self.stages(progress).len() {
            return Err(format!("Unknown guide stage {}", progress.stage));
        }
        let mut seen = HashSet::with_capacity(progress.checked.len());
        for key in &progress.checked {
            if !self
                .catalog()
                .stages
                .iter()
                .chain(&self.catalog().legacy_stages)
                .any(|stage| stage.objective_ids.contains(key))
            {
                return Err(format!("Unknown objective key {key:?}"));
            }
            if !seen.insert(key) {
                return Err(format!("Objective {key:?} is checked more than once"));
            }
        }
        Ok(())
    }

    fn validate_skills(&self, progress: &Progress) -> Result<(), String> {
        let mut skills = HashSet::with_capacity(progress.skills.len());
        for skill in &progress.skills {
            if !self.gem(&skill.name).is_some_and(|gem| !gem.support) {
                return Err(format!("Unknown active gem {:?}", skill.name));
            }
            if !skills.insert(&skill.name) {
                return Err(format!("Skill {:?} is equipped more than once", skill.name));
            }
            let mut supports = HashSet::with_capacity(skill.supports.len());
            for name in &skill.supports {
                let support = self
                    .gem(name)
                    .filter(|gem| gem.support)
                    .ok_or_else(|| format!("Unknown support gem {name:?}"))?;
                if !support.compatible.contains(&skill.name) {
                    return Err(format!(
                        "Support {name:?} is incompatible with {:?}",
                        skill.name
                    ));
                }
                if !supports.insert(name) {
                    return Err(format!(
                        "Support {name:?} is equipped more than once on {:?}",
                        skill.name
                    ));
                }
            }
        }
        Ok(())
    }
}

fn is_ordered_refund(old: &[NodeId], proposed: &[NodeId]) -> bool {
    if old.len() != proposed.len() + 1 {
        return false;
    }
    let mut remaining = proposed.iter().peekable();
    for id in old {
        if remaining.peek() == Some(&id) {
            remaining.next();
        }
    }
    remaining.peek().is_none()
}
