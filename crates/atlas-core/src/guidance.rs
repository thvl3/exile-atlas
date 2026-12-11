use crate::{
    progress::{Tree, MIGRATION_STAGES},
    Atlas, GemAdvice, NodeId, Progress,
};
use serde::{Deserialize, Serialize};
use std::collections::{hash_map::Entry, HashMap, HashSet, VecDeque};

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Guidance {
    pub action: String,
    pub target_id: Option<NodeId>,
    pub reason: String,
    pub prerequisite: String,
    pub destination: String,
    pub regular: Track,
    pub ascendancy: Track,
    pub migration: Migration,
    pub gem: GemAdvice,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Track {
    pub spent: u32,
    pub budget: u32,
    pub remaining: u32,
    pub completed: u32,
    pub total: u32,
    pub next: Vec<NodeId>,
    pub blocked: String,
    pub connector: Vec<NodeId>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Migration {
    pub stage: usize,
    pub retained: Vec<NodeId>,
    pub extra: Vec<NodeId>,
    pub missing: Vec<NodeId>,
    pub connectors: Vec<NodeId>,
    pub refunds: Vec<NodeId>,
}

impl Guidance {
    fn set_action(
        &mut self,
        action: impl Into<String>,
        target: Option<NodeId>,
        reason: impl Into<String>,
        prerequisite: impl Into<String>,
        destination: &str,
    ) {
        self.action = action.into();
        self.target_id = target;
        self.reason = reason.into();
        self.prerequisite = prerequisite.into();
        self.destination = destination.into();
    }
}

impl Atlas {
    /// Confirmed point budgets in order: regular, then Ascendancy.
    pub fn passive_point_budgets(&self, progress: &Progress) -> (u32, u32) {
        (
            Tree::Regular.budget(progress),
            Tree::Ascendancy.budget(progress),
        )
    }

    /// Preview the fewest additional points to reach a passive, including the target.
    /// The displayed path is topology only; allocation still requires a validated edit.
    pub fn connector(&self, progress: &Progress, target: NodeId) -> Result<Vec<NodeId>, String> {
        let tree = self.tree_for(target);
        self.validate_allocation(tree, tree.allocated(progress).iter().copied())?;
        self.allocatable_node(target)?;
        let held = self.held(tree, progress);
        self.shortest_path(&held, target, |_| true).ok_or_else(|| {
            format!(
                "No allocatable path to passive {target} from your {} tree",
                tree.label()
            )
        })
    }

    pub fn guidance(&self, progress: &Progress) -> Guidance {
        let current_guide = progress.guide_version == 2;
        let mut result = Guidance {
            regular: self.track(Tree::Regular, progress, self.route(progress)),
            ascendancy: self.track(
                Tree::Ascendancy,
                progress,
                if current_guide {
                    &self.catalog().ascendancy.route
                } else {
                    &[]
                },
            ),
            migration: if current_guide {
                Migration::default()
            } else {
                self.migration(progress)
            },
            gem: self.gem_advice(progress),
            ..Guidance::default()
        };
        let regular = &result.regular;
        let ascendancy = &result.ascendancy;
        if regular.spent > regular.budget {
            result.set_action(
                "Reconcile regular points",
                regular.next.first().copied(),
                regular.blocked.clone(),
                "Verify earned and unspent points in the in-game passive tree.",
                "points",
            );
        } else if ascendancy.spent > ascendancy.budget {
            result.set_action(
                "Reconcile Ascendancy points",
                ascendancy.next.first().copied(),
                ascendancy.blocked.clone(),
                "Confirm the pairs of points actually awarded at the Ascendancy altar.",
                "points",
            );
        } else if let Some(&target) = ascendancy
            .next
            .first()
            .filter(|_| ascendancy.blocked.is_empty())
        {
            let reason = match target.0 {
                64789 | 8867 => "Take the Mana Regeneration and Constant Gale pair for permanent Arcane Surge.",
                49759 | 2857 => "Take the Shock Chance and Strike Twice pair to apply two weaker Shocks at once.",
                12488 | 49189 => "Take the Remnant Range and Storm’s Recollection pair to collect remnants again.",
                7246 | 39204 => "Force of Will shifts some damage from Life to Mana and strengthens Arcane Surge when Mana is low. Keep enough Mana to cast after taking a hit.",
                _ => "Spend a confirmed Ascendancy point on the next Stormweaver passive.",
            };
            result.set_action(
                self.passive_action(target, ascendancy),
                Some(target),
                reason,
                self.passive_prerequisite(target, ascendancy),
                "ascendancy",
            );
        } else if progress.stage == 0
            && progress.level == 1
            && regular.remaining == 0
            && !progress.checked.iter().any(|key| key == "0:0")
            && !progress.skills.iter().any(|skill| skill.name == "Spark")
        {
            result.set_action(
                "Take Spark from the starting chest",
                None,
                "Spark gives your Sorceress a ranged spell before your first passive point.",
                "Open the gem chest in the Riverbank and put Spark on your skill bar.",
                "guide",
            );
        } else if result.gem.edit.is_some() || result.gem.swap.is_some() {
            let gem = &result.gem;
            let action = match gem.action.as_str() {
                "cut" => format!("Cut {}", gem.target),
                "upgrade" => format!("Upgrade {}", gem.target),
                "socket" => format!("Socket {}", gem.target),
                "swap" => "Preview the Arc swap".into(),
                _ => gem.action.clone(),
            };
            result.set_action(
                action,
                None,
                gem.reason.clone(),
                gem.prerequisite.clone(),
                "skills",
            );
        } else if progress.stage == 0
            && progress.level == 1
            && regular.remaining == 0
            && !progress.checked.iter().any(|key| key == "0:1")
        {
            result.set_action(
                "Defeat the Bloated Miller",
                None,
                "Clear the Riverbank to reach the first town and continue leveling.",
                "Follow the Riverbank to its exit and enter Clearfell Encampment after the fight.",
                "guide",
            );
        } else if let Some(&target) = regular.next.first() {
            if regular.blocked.is_empty() {
                result.set_action(self.passive_action(target, regular), Some(target),
                    "This is the first missing passive on your guide route. Other allocations stay in place.",
                    self.passive_prerequisite(target, regular), "tree");
            } else {
                let (action, destination) = if regular.remaining > 0 {
                    ("Preview the connection", "tree")
                } else if progress.manual_points.is_some() || progress.level == 100 {
                    ("Review regular points", "points")
                } else {
                    ("Earn a regular passive point", "points")
                };
                result.set_action(
                    action,
                    Some(target),
                    regular.blocked.clone(),
                    if destination == "tree" {
                        self.passive_prerequisite(target, regular)
                    } else {
                        regular_point_prerequisite(progress).into()
                    },
                    destination,
                );
            }
        } else {
            let prerequisite = if current_guide {
                "Continue on the tree with manual planning. Campaign and checklist progress are tracked separately."
            } else {
                "Preview the current guide before switching, or continue with manual planning."
            };
            result.set_action("End of current guide", None,
                format!("{}/{} planned regular passives confirmed. This does not mark the campaign complete.", regular.completed, regular.total),
                prerequisite, "tree");
        }
        result
    }

    fn passive_action(&self, target: NodeId, track: &Track) -> String {
        if !track.connector.is_empty() {
            return "Review the passive connection".into();
        }
        let node = self.node(target).expect("guide target is validated");
        if node.kind == "attribute" {
            "Choose an attribute passive".into()
        } else {
            format!("Allocate {}", node.name)
        }
    }

    fn passive_prerequisite(&self, target: NodeId, track: &Track) -> String {
        if !track.connector.is_empty() {
            return format!(
                "Review and confirm {} connecting passives before this target ({} points total).",
                track.connector.len(),
                track.connector.len() + 1
            );
        }
        let node = self.node(target).expect("guide target is validated");
        if node.kind == "attribute" {
            "In the in-game Passive Skill Tree, choose Intelligence unless a checked requirement needs Strength or Dexterity. Record the choice you made.".into()
        } else if self.tree_for(target) == Tree::Ascendancy {
            "In the in-game Ascendancy tree, select Stormweaver and allocate the highlighted passive; then record it here.".into()
        } else {
            "In the in-game Passive Skill Tree, allocate the highlighted passive; then record it here.".into()
        }
    }

    fn held(&self, tree: Tree, progress: &Progress) -> HashSet<NodeId> {
        tree.allocated(progress)
            .iter()
            .copied()
            .chain([self.root(tree)])
            .collect()
    }

    fn track(&self, tree: Tree, progress: &Progress, route: &[NodeId]) -> Track {
        let held = self.held(tree, progress);
        let spent = tree.allocated(progress).len() as u32;
        let budget = tree.budget(progress);
        let remaining = budget.saturating_sub(spent);
        let mut completed = 0;
        let mut next = Vec::with_capacity(3.min(route.len()));
        for &id in route {
            if held.contains(&id) {
                completed += 1;
            } else if next.len() < 3 {
                next.push(id);
            }
        }
        let mut connector = Vec::new();
        let blocked = if spent > budget {
            format!("{spent} {} points recorded, but only {budget} confirmed. Your allocations are preserved; reconcile earned points or record refunds.", tree.label())
        } else if let Some(&target) = next.first() {
            let node = self.node(target).expect("guide target is validated");
            let connected = node.links.iter().any(|id| held.contains(id));
            let route_cost = if connected {
                Some(1)
            } else {
                self.shortest_path(&held, target, |_| true).map(|mut path| {
                    let cost = path.len() as u32;
                    path.pop();
                    connector = path;
                    cost
                })
            };
            match route_cost {
                None => "No legal connection to this passive from your current allocations.".into(),
                Some(cost) if cost > remaining && remaining > 0 => format!(
                    "The shortest legal connection costs {cost} points including the target; only {remaining} confirmed points remain."
                ),
                Some(_) if remaining == 0 && tree == Tree::Ascendancy => {
                    if progress.trials == Some(4) {
                        "All eight Ascendancy points are spent. Keep the current selections or review optional refunds before following this branch.".into()
                    } else {
                        ascendancy_trial_requirement(progress.trials)
                    }
                }
                Some(_) if remaining == 0 && progress.manual_points.is_some() =>
                    "All points in your manual regular total are spent. Update it only after checking your in-game total.".into(),
                Some(_) if remaining == 0 && progress.level == 100 =>
                    "You are at the level cap with no confirmed regular points left. Check for unrecorded quest points, or review optional refunds.".into(),
                Some(_) if remaining == 0 && progress.quest_points.is_none() =>
                    "No confirmed regular points remain. Gain a level or confirm passive rewards claimed from quests; the quest total is unknown.".into(),
                Some(_) if remaining == 0 =>
                    "No confirmed regular points remain. Gain a level, or record the points if you claim another quest reward.".into(),
                _ => String::new(),
            }
        } else if tree == Tree::Ascendancy && progress.guide_version == 1 {
            "The original guide has no Stormweaver route. Switch guides to see guided Ascendancy passives.".into()
        } else {
            String::new()
        };
        Track {
            spent,
            budget,
            remaining,
            completed,
            total: route.len() as u32,
            next,
            blocked,
            connector,
        }
    }

    // Search backwards so the first hit on any held node minimizes the number of new
    // passives. Adjacency order in the validated catalog breaks equal-length ties.
    fn shortest_path(
        &self,
        held: &HashSet<NodeId>,
        target: NodeId,
        allowed: impl Fn(NodeId) -> bool,
    ) -> Option<Vec<NodeId>> {
        if held.contains(&target) {
            return Some(Vec::new());
        }
        let mut frontier = VecDeque::from([target]);
        let mut next_toward_target = HashMap::from([(target, target)]);
        while let Some(id) = frontier.pop_front() {
            for &link in &self.node(id)?.links {
                if held.contains(&link) {
                    let mut path = vec![id];
                    let mut index = id;
                    while index != target {
                        index = next_toward_target[&index];
                        path.push(index);
                    }
                    return Some(path);
                }
                if allowed(link) && self.node(link).is_some_and(|node| node.allocatable) {
                    if let Entry::Vacant(entry) = next_toward_target.entry(link) {
                        entry.insert(id);
                        frontier.push_back(link);
                    }
                }
            }
        }
        None
    }

    fn migration(&self, progress: &Progress) -> Migration {
        let route = &self.catalog().route;
        let planned: HashSet<_> = route.iter().copied().collect();
        let mut held = self.held(Tree::Regular, progress);
        let extra: Vec<_> = progress
            .allocated
            .iter()
            .copied()
            .filter(|id| !planned.contains(id))
            .collect();
        let (retained, missing): (Vec<_>, Vec<_>) =
            route.iter().copied().partition(|id| held.contains(id));
        // Keep a valid earlier connection for each retained passive. Optional
        // branches outside those connections can be refunded in reverse order.
        let refunds = if extra.is_empty() {
            Vec::new()
        } else {
            let root = self.root(Tree::Regular);
            let mut earlier = held.clone();
            let mut needed: HashSet<_> = retained.iter().copied().collect();
            let mut refunds = Vec::new();
            for &id in progress.allocated.iter().rev() {
                earlier.remove(&id);
                if !needed.contains(&id) {
                    refunds.push(id);
                    continue;
                }
                let node = self.node(id).expect("migration visits validated passives");
                if !node.links.contains(&root) {
                    if let Some(parent) = node.links.iter().find(|link| earlier.contains(*link)) {
                        needed.insert(*parent);
                    }
                }
            }
            refunds
        };
        // Show which new-route nodes would connect retained passives when extra
        // branches are no longer used as bridges. This preview never applies a refund.
        for id in &extra {
            held.remove(id);
        }
        let mut connectors = Vec::new();
        let mut connected = self.connected(&held);
        for &id in &retained {
            if !connected.contains(&id) {
                if let Some(path) = self.shortest_path(&connected, id, |id| planned.contains(&id)) {
                    for step in path {
                        if held.insert(step) {
                            connectors.push(step);
                        }
                    }
                    connected = self.connected(&held);
                }
            }
        }
        Migration {
            stage: MIGRATION_STAGES[progress.stage],
            retained,
            extra,
            missing,
            connectors,
            refunds,
        }
    }

    fn connected(&self, held: &HashSet<NodeId>) -> HashSet<NodeId> {
        let root = self.root(Tree::Regular);
        let mut reached = HashSet::from([root]);
        let mut frontier = vec![root];
        while let Some(id) = frontier.pop() {
            let node = self
                .node(id)
                .expect("connectivity visits validated passives");
            for &link in &node.links {
                if held.contains(&link) && reached.insert(link) {
                    frontier.push(link);
                }
            }
        }
        reached
    }
}

fn regular_point_prerequisite(progress: &Progress) -> &'static str {
    let verify =
        "Check unspent points in the in-game Passive Skill Tree before recording an allocation.";
    if progress.manual_points.is_some() || progress.level == 100 {
        return verify;
    }
    let stage = if progress.guide_version == 1 {
        MIGRATION_STAGES[progress.stage]
    } else {
        progress.stage
    };
    match stage {
        0..=2 => "Gain a level, or check whether the Crowbell reward in the Hunting Grounds is still unclaimed. Confirm unspent points in the in-game Passive Skill Tree.",
        3 => "Gain a level, or check whether Kabala’s reward in Keth is still unclaimed. Confirm unspent points in the in-game Passive Skill Tree.",
        4 => "Gain a level, or check whether Mighty Silverfist’s reward in the Jungle Ruins is still unclaimed. Confirm unspent points in the in-game Passive Skill Tree.",
        _ => verify,
    }
}

/// Verify the next Ascendancy point pair using the in-game Trial and altar.
pub fn ascendancy_trial_requirement(pairs: Option<u32>) -> String {
    let requirement = match pairs.unwrap_or(0) {
        0 => "Earn your first pair at the Ascendancy altar. The Act 2 Trial of the Sekhemas (Balbala’s Barya) or Act 3 Trial of Chaos can award it. Choose Stormweaver.",
        1 => "Earn your second pair: clear the other introductory trial or use a qualifying two-floor Sekhemas or seven-round Chaos token.",
        2 => "Earn your third pair with a qualifying three-floor Sekhemas or ten-round Chaos token.",
        _ => "Earn your fourth pair with a qualifying four-floor Sekhemas token or defeat the Trialmaster after the ten-round Trial of Chaos. Force of Will makes taking damage consume Mana you also need to cast.",
    };
    let unknown = if pairs.is_none() {
        "Trial progress is unconfirmed. "
    } else {
        ""
    };
    format!(
        "{unknown}{requirement} Check the token tooltip and record only pairs actually awarded."
    )
}
