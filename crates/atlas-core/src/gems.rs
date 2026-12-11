use crate::{Atlas, Gem, Progress, Skill};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, sync::LazyLock};

const MAX_SKILL_LEVEL: u32 = 20;
const MAX_SUPPORT_TIER: u32 = 5;
const BASE_SOCKETS: u32 = 2;
const MAX_SOCKETS: u32 = 5;
const ARC: &str = "Arc";
const ORB: &str = "Orb of Storms";
const SPARK: &str = "Spark";

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Inventory {
    pub skill_gems: BTreeMap<String, u32>,
    pub support_gems: BTreeMap<String, u32>,
    pub levels: BTreeMap<String, u32>,
    pub sockets: BTreeMap<String, u32>,
    pub intelligence: Option<u32>,
    pub dexterity: Option<u32>,
    pub strength: Option<u32>,
    pub spirit: Option<u32>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct GemAdvice {
    pub action: String,
    pub target: String,
    pub reason: String,
    pub prerequisite: String,
    pub edit: Option<GemEdit>,
    pub swap: Option<GemEdit>,
    pub swap_reason: String,
    pub changes: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct GemEdit {
    pub skills: Vec<Skill>,
    pub inventory: Inventory,
    pub steps: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LevelData {
    skills: Vec<String>,
    level_and_intelligence: [[u32; 2]; MAX_SKILL_LEVEL as usize],
}

static LEVELS: LazyLock<LevelData> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../data/gem-levels.json"))
        .expect("embedded gem requirements must be valid")
});

/// Verified requirements from the embedded, versioned gem catalog.
#[derive(Clone, Copy, Debug, Default)]
pub struct GemRequirements {
    pub level: u32,
    pub intelligence: u64,
    pub dexterity: u64,
    pub strength: u64,
    pub spirit: u64,
}

impl GemRequirements {
    fn from_gem(gem: &Gem) -> Self {
        Self {
            level: gem.level,
            intelligence: gem.intelligence.into(),
            dexterity: gem.dexterity.into(),
            strength: gem.strength.into(),
            spirit: gem.spirit.into(),
        }
    }

    fn add_support(&mut self, gem: &Gem) {
        self.intelligence += u64::from(gem.intelligence);
        self.dexterity += u64::from(gem.dexterity);
        self.strength += u64::from(gem.strength);
        self.spirit += u64::from(gem.spirit);
        self.level = self.level.max(gem.level);
    }

    fn check(self, level: u32, inventory: &Inventory, known: bool) -> Result<(), String> {
        if level < self.level {
            return Err(format!("Requires character level {}", self.level));
        }
        for (amount, actual, attribute) in [
            (self.intelligence, inventory.intelligence, "Intelligence"),
            (self.dexterity, inventory.dexterity, "Dexterity"),
            (self.strength, inventory.strength, "Strength"),
            (self.spirit, inventory.spirit, "Spirit"),
        ] {
            match actual {
                Some(value) if u64::from(value) < amount => {
                    return Err(format!(
                        "Requires {amount} {attribute}; tracked total is {value}"
                    ));
                }
                None if known && amount > 0 => {
                    return Err(format!(
                        "Track your {attribute} in the Skills panel ({amount} required)"
                    ));
                }
                _ => {}
            }
        }
        Ok(())
    }
}

#[derive(Clone, Copy)]
struct GemState<'a> {
    skills: &'a [Skill],
    inventory: &'a Inventory,
}

impl<'a> From<&'a Progress> for GemState<'a> {
    fn from(progress: &'a Progress) -> Self {
        Self {
            skills: &progress.skills,
            inventory: &progress.inventory,
        }
    }
}

impl GemEdit {
    fn new(progress: &Progress, step: String) -> Self {
        Self {
            skills: progress.skills.clone(),
            inventory: progress.inventory.clone(),
            steps: vec![step],
        }
    }

    fn state(&self) -> GemState<'_> {
        GemState {
            skills: &self.skills,
            inventory: &self.inventory,
        }
    }
}

fn owned<'a>(skills: &'a [Skill], name: &str) -> Option<&'a Skill> {
    skills.iter().find(|skill| skill.name == name)
}

/// Returns the family used to identify mutually exclusive ranks on a skill.
pub fn support_family(name: &str) -> &str {
    // The curated ranked supports share their displayed category across ranks.
    [" III", " II", " I"]
        .into_iter()
        .find_map(|rank| name.strip_suffix(rank))
        .unwrap_or(name)
}

fn uncut_tiers(inventory: &BTreeMap<String, u32>) -> impl Iterator<Item = u32> + '_ {
    inventory
        .iter()
        .filter(|&(_, &count)| count > 0)
        .filter_map(|(key, _)| key.parse().ok())
}

fn spend(inventory: &mut BTreeMap<String, u32>, tier: u32) {
    let key = tier.to_string();
    let count = inventory
        .get_mut(&key)
        .expect("preview selects a tracked uncut");
    *count -= 1;
    if *count == 0 {
        inventory.remove(&key);
    }
}

fn blocked(
    action: &str,
    target: &str,
    reason: impl Into<String>,
    why: impl Into<String>,
) -> GemAdvice {
    GemAdvice {
        action: action.into(),
        target: target.into(),
        reason: reason.into(),
        prerequisite: why.into(),
        ..GemAdvice::default()
    }
}

fn proposed(action: &str, target: &str, reason: impl Into<String>, edit: GemEdit) -> GemAdvice {
    let mut advice = blocked(
        action,
        target,
        reason,
        "Confirm the change in game, then record it here.",
    );
    if action == "swap" {
        advice.swap_reason = "Keep Spark and Flame Wall as a fallback; use Arc near Orb of Storms once Orb is usable.".into();
        advice.swap = Some(edit);
    } else {
        advice.edit = Some(edit);
    }
    advice
}

// Return the first actionable recommendation, keeping the first unmet prerequisite in reserve.
fn consider(advice: GemAdvice, pending: &mut Option<GemAdvice>) -> Option<GemAdvice> {
    if advice.edit.is_some() || advice.swap.is_some() {
        return Some(advice);
    }
    if pending.is_none() {
        *pending = Some(advice);
    }
    None
}

impl Atlas {
    pub fn validate_inventory(&self, progress: &Progress) -> Result<(), String> {
        let inventory = &progress.inventory;
        for (counts, kind, max) in [
            (&inventory.skill_gems, "Skill Gem level", MAX_SKILL_LEVEL),
            (
                &inventory.support_gems,
                "Support Gem tier",
                MAX_SUPPORT_TIER,
            ),
        ] {
            for key in counts.keys() {
                if !key
                    .parse::<u32>()
                    .is_ok_and(|tier| (1..=max).contains(&tier) && tier.to_string() == *key)
                {
                    return Err(format!(
                        "Uncut {kind} must be a whole number from 1 to {max}: {key:?}"
                    ));
                }
            }
        }
        for (values, name, min, max) in [
            (&inventory.levels, "Gem level", 1, MAX_SKILL_LEVEL),
            (
                &inventory.sockets,
                "Support socket count",
                BASE_SOCKETS,
                MAX_SOCKETS,
            ),
        ] {
            for (skill, &value) in values {
                if owned(&progress.skills, skill).is_none() {
                    return Err(format!("{name} refers to untracked skill {skill:?}"));
                }
                if !(min..=max).contains(&value) {
                    return Err(format!("{name} for {skill} must be from {min} to {max}"));
                }
            }
        }
        for skill in &progress.skills {
            let capacity = inventory
                .sockets
                .get(&skill.name)
                .copied()
                .unwrap_or(MAX_SOCKETS);
            if skill.supports.len() > capacity as usize {
                return Err(format!(
                    "{} has {capacity} support sockets; remove a support before adding another",
                    skill.name
                ));
            }
            for (index, name) in skill.supports.iter().enumerate() {
                let family = support_family(name);
                if skill.supports[..index]
                    .iter()
                    .any(|other| support_family(other) == family)
                {
                    return Err(format!(
                        "{} already has a support in the {family} category",
                        skill.name
                    ));
                }
            }
        }
        Ok(())
    }

    pub fn validate_gem_edit(
        &self,
        previous: Option<&Progress>,
        progress: &Progress,
    ) -> Result<(), String> {
        self.validate_gem_delta(
            previous.map(GemState::from),
            progress.into(),
            progress.level,
        )
    }

    fn validate_gem_delta(
        &self,
        previous: Option<GemState<'_>>,
        next: GemState<'_>,
        character_level: u32,
    ) -> Result<(), String> {
        let mut added_supports = GemRequirements::default();
        for skill in next.skills {
            let gem = self
                .gem(&skill.name)
                .ok_or_else(|| format!("Unknown active gem {:?}", skill.name))?;
            let old_skill = previous.and_then(|old| owned(old.skills, &skill.name));
            let level = next.inventory.levels.get(&skill.name).copied();
            let old_level = previous.and_then(|old| old.inventory.levels.get(&skill.name).copied());
            let raised = level.zip(old_level).is_some_and(|(next, old)| next > old);
            let mut linked = false;
            for name in skill
                .supports
                .iter()
                .filter(|name| old_skill.is_none_or(|old| !old.supports.contains(name)))
            {
                let support = self
                    .gem(name)
                    .filter(|gem| gem.support && gem.compatible.contains(&skill.name))
                    .ok_or_else(|| {
                        format!("Support {name:?} is incompatible with {}", skill.name)
                    })?;
                added_supports.add_support(support);
                linked = true;
            }
            if linked && !next.inventory.sockets.contains_key(&skill.name) {
                return Err(format!(
                    "Track the support sockets on {} before adding a support",
                    skill.name
                ));
            }
            // Stat/level corrections to an existing sheet may reveal an unusable combination.
            // Validate newly introduced links and upgrades, without rejecting unchanged old snapshots.
            if old_skill.is_none() || raised || linked {
                self.active_requirements(gem, level)?
                    .check(character_level, next.inventory, raised || linked)
                    .map_err(|reason| format!("{}: {reason}", skill.name))?;
            }
        }
        // Compare the collective support requirements to attributes separately from skill requirements.
        if added_supports.level > 0
            || added_supports.intelligence > 0
            || added_supports.dexterity > 0
            || added_supports.strength > 0
            || added_supports.spirit > 0
        {
            let costs = self.support_requirements(next.skills);
            GemRequirements {
                level: added_supports.level,
                intelligence: if added_supports.intelligence > 0 {
                    costs.intelligence
                } else {
                    0
                },
                dexterity: if added_supports.dexterity > 0 {
                    costs.dexterity
                } else {
                    0
                },
                strength: if added_supports.strength > 0 {
                    costs.strength
                } else {
                    0
                },
                spirit: 0,
            }
            .check(character_level, next.inventory, true)
            .map_err(|reason| format!("Socketed supports: {reason}"))?;
        }
        let spirit_new = self.reservation(next.skills);
        if spirit_new > previous.map_or(0, |old| self.reservation(old.skills)) {
            self.check_spirit(next.inventory, spirit_new, false)?;
        }
        Ok(())
    }

    /// Minimum gem requirements when `level` is absent, otherwise the tracked level's
    /// requirements if that level is covered. Spirit is reserved separately.
    pub fn skill_requirements(
        &self,
        name: &str,
        level: Option<u32>,
    ) -> Result<GemRequirements, String> {
        let gem = self
            .gem(name)
            .filter(|gem| !gem.support)
            .ok_or_else(|| format!("Unknown active gem {name:?}"))?;
        self.active_requirements(gem, level)
    }

    fn active_requirements(
        &self,
        gem: &Gem,
        level: Option<u32>,
    ) -> Result<GemRequirements, String> {
        let mut requirements = GemRequirements::from_gem(gem);
        if let Some(level) = level.filter(|&level| level > gem.tier) {
            let [required_level, int] = LEVELS.level_and_intelligence
                .get((level - 1) as usize)
                .filter(|_| LEVELS.skills.contains(&gem.name))
                .copied()
                .ok_or_else(|| format!("Level {level} requirements for {} aren't verified; check the in-game tooltip", gem.name))?;
            requirements.level = required_level;
            requirements.intelligence = int.into();
        }
        // Spirit is checked against the intended combination of persistent skills, not individually.
        requirements.spirit = 0;
        Ok(requirements)
    }

    fn support_requirements(&self, skills: &[Skill]) -> GemRequirements {
        self.linked_support_requirements(
            skills
                .iter()
                .flat_map(|skill| skill.supports.iter().map(String::as_str)),
        )
    }

    /// Known support requirements are collective and checked separately from active gem
    /// requirements. Unrecognized names are omitted, so this can be a lower bound.
    pub fn linked_support_requirements<'a>(
        &self,
        supports: impl IntoIterator<Item = &'a str>,
    ) -> GemRequirements {
        let mut costs = GemRequirements::default();
        for support in supports
            .into_iter()
            .filter_map(|name| self.gem(name).filter(|gem| gem.support))
        {
            costs.add_support(support);
        }
        costs
    }

    fn reservation(&self, skills: &[Skill]) -> u64 {
        self.gem_reservation(
            skills.iter().map(|skill| skill.name.as_str()),
            self.support_requirements(skills),
        )
    }

    /// Known Spirit reserved if all listed persistent skills and supports are active.
    pub fn gem_reservation<'a>(
        &self,
        skills: impl IntoIterator<Item = &'a str>,
        supports: GemRequirements,
    ) -> u64 {
        skills
            .into_iter()
            .filter_map(|name| self.gem(name).filter(|gem| !gem.support))
            .map(|gem| u64::from(gem.spirit))
            .sum::<u64>()
            + supports.spirit
    }

    fn check_spirit(&self, inventory: &Inventory, spirit: u64, known: bool) -> Result<(), String> {
        GemRequirements {
            spirit,
            ..GemRequirements::default()
        }
        .check(0, inventory, known)
        .map_err(|reason| {
            format!("Tracked reservations: {reason}. Check other in-game reservations too.")
        })
    }

    pub fn gem_advice(&self, progress: &Progress) -> GemAdvice {
        let stages = self.stages(progress);
        let Some(stage) = stages.get(progress.stage) else {
            return blocked(
                "track",
                "Skills",
                "No guide stage is selected",
                "Select a guide stage or plan your own skills.",
            );
        };
        let wants_arc = if stage.loadout.is_empty() {
            stage.skills.iter().any(|name| name == ARC)
        } else {
            owned(&stage.loadout, ARC).is_some()
        };
        let starter = owned(&progress.skills, SPARK).is_some();
        let has_arc = owned(&progress.skills, ARC).is_some();
        let has_orb = owned(&progress.skills, ORB).is_some();
        let arc_unlocked_by_level = self
            .gem(ARC)
            .is_some_and(|gem| gem.level > 0 && progress.level >= gem.level);
        let advance_arc =
            wants_arc || (progress.guide_version == 2 && (starter || arc_unlocked_by_level));
        let recipe = || {
            let mut pending = None;
            let mut future_unlock = None;
            let reserve_arc = advance_arc && !has_arc;
            let reserve_orb = (advance_arc || has_arc) && !has_orb;
            let reserve_cut = |tier| {
                (reserve_arc && self.gem(ARC).is_some_and(|gem| tier >= gem.tier))
                    || (reserve_orb && self.gem(ORB).is_some_and(|gem| tier >= gem.tier))
            };
            let available = |tier| !reserve_cut(tier);
            if reserve_arc {
                let advice = self.cut_advice(progress, ARC, |_| true, starter);
                if advice.swap.is_some() || advice.edit.is_some() {
                    return advice;
                }
                if uncut_tiers(&progress.inventory.skill_gems).any(reserve_cut) {
                    pending = Some(advice);
                } else {
                    future_unlock = Some(advice);
                }
            }
            if has_arc && reserve_orb {
                let advice = self.cut_advice(progress, ORB, |_| true, false);
                if advice.edit.is_some() {
                    return advice;
                }
                if uncut_tiers(&progress.inventory.skill_gems).any(reserve_cut) {
                    pending = Some(advice);
                } else {
                    future_unlock = Some(advice);
                }
            }
            if advance_arc && has_arc && starter {
                if let Some(advice) = self
                    .move_arc_supports(progress)
                    .and_then(|advice| consider(advice, &mut pending))
                {
                    return advice;
                }
            }
            // If the player selected an Arc stage before the swap is affordable, keep the
            // starter setup playable rather than recommending links to an unowned Arc.
            let fallback = wants_arc && !has_arc;
            let targets = if fallback {
                stages
                    .iter()
                    .find(|candidate| owned(&candidate.loadout, SPARK).is_some())
                    .unwrap_or(stage)
            } else {
                stage
            };
            let targets = targets
                .loadout
                .iter()
                .map(|skill| (skill.name.as_str(), skill.supports.as_slice()))
                .chain(
                    targets
                        .skills
                        .iter()
                        .filter(|_| targets.loadout.is_empty())
                        .map(|name| (name.as_str(), &[][..])),
                )
                .filter(|(name, _)| match *name {
                    SPARK | "Flame Wall" => !has_arc,
                    ARC => has_arc,
                    ORB => has_orb || !reserve_orb,
                    _ => true,
                });
            for (name, _) in targets.clone() {
                if owned(&progress.skills, name).is_none() {
                    if let Some(advice) = consider(
                        self.cut_advice(progress, name, available, false),
                        &mut pending,
                    ) {
                        return advice;
                    }
                }
            }
            // Arc acquired before a stage change is already the main upgrade target.
            let early_arc = if has_arc && !wants_arc {
                [Some(ARC), has_orb.then_some(ORB)]
            } else {
                [None, None]
            };
            for name in early_arc
                .into_iter()
                .flatten()
                .chain(targets.clone().map(|(name, _)| name))
            {
                if let Some(advice) = self
                    .upgrade_advice(progress, name, available)
                    .and_then(|advice| consider(advice, &mut pending))
                {
                    return advice;
                }
            }
            for (name, supports) in targets {
                if let Some(skill) = owned(&progress.skills, name) {
                    for support in supports {
                        if let Some(advice) = self
                            .link_advice(progress, skill, support)
                            .and_then(|advice| consider(advice, &mut pending))
                        {
                            return advice;
                        }
                    }
                }
            }
            pending
                .take()
                .or_else(|| future_unlock.take())
                .unwrap_or_else(|| {
                    blocked(
                        "save",
                        "Uncut gems",
                        "No tracked uncut improves the current guide links",
                        "Keep spare gems for the next skill unlock or the next available upgrade.",
                    )
                })
        };
        let mut advice = recipe();
        advice.changes = self.guide_changes(progress, &stage.loadout);
        advice
    }

    fn cut_advice(
        &self,
        progress: &Progress,
        name: &str,
        available: impl Fn(u32) -> bool,
        swap: bool,
    ) -> GemAdvice {
        let Some(gem) = self.gem(name) else {
            return blocked(
                "track",
                name,
                "The gem is not in this guide's catalog",
                "Check the in-game Gemcutting menu.",
            );
        };
        if gem.spirit > 0 {
            let requirement = self
                .active_requirements(gem, None)
                .and_then(|rules| rules.check(progress.level, &progress.inventory, true))
                .and_then(|()| {
                    self.check_spirit(
                        &progress.inventory,
                        self.reservation(&progress.skills) + u64::from(gem.spirit),
                        true,
                    )
                });
            return blocked("track", name, "Spirit gems use a separate Uncut Spirit Gem; keep your Uncut Skill Gems",
                requirement.err().unwrap_or_else(|| format!("Use an Uncut Spirit Gem of level {} or higher; check the result and activate it in the Skills panel, then track it here.", gem.tier)));
        }
        let rationale = match name {
            ARC => "Arc replaces Spark as your main cast; Lightning Infusions improve its damage and chains",
            ORB => "Orb of Storms supplies Lightning Infusions for Arc",
            _ => "This is the next unowned skill in the current loadout",
        };
        let min_level = gem.tier;
        if min_level == 0 {
            return blocked(
                "track",
                name,
                rationale,
                "Check the gem's unlock in the in-game Gemcutting menu.",
            );
        }
        let mut candidates = uncut_tiers(&progress.inventory.skill_gems)
            .filter(|&level| level >= min_level && available(level));
        // Higher uncuts engrave at their actual level, not at the skill's unlock tier.
        let Some(level) = candidates.next() else {
            let reason = if name == ARC || name == ORB {
                "Keep lower-level gems for upgrades; save the next eligible uncut for this unlock"
            } else {
                rationale
            };
            return blocked(
                "save",
                name,
                reason,
                format!("Requires an Uncut Skill Gem of level {min_level} or higher."),
            );
        };
        let level = candidates.fold(level, u32::min);
        if let Err(why) = self
            .active_requirements(gem, Some(level))
            .and_then(|rules| rules.check(progress.level, &progress.inventory, true))
        {
            return blocked(
                "save",
                name,
                rationale,
                format!("Save the level {level} Uncut Skill Gem. {why}."),
            );
        }
        let mut next = GemEdit::new(
            progress,
            format!(
                "Engrave {name} in the Gemcutting menu with one level {level} Uncut Skill Gem."
            ),
        );
        spend(&mut next.inventory.skill_gems, level);
        next.inventory.levels.insert(name.into(), level);
        next.inventory.sockets.insert(name.into(), BASE_SOCKETS);
        next.skills.push(Skill {
            name: name.into(),
            supports: Vec::new(),
        });
        if swap {
            let supports = self.compatible_arc_moves(progress, BASE_SOCKETS);
            Self::apply_arc_moves(&mut next, &supports);
            Self::arc_fallback(progress, &mut next);
        }
        let old: GemState<'_> = progress.into();
        if let Err(why) = self.validate_gem_delta(Some(old), next.state(), progress.level) {
            return blocked("track", name, rationale, why);
        }
        if swap {
            if let Err(why) = self.validate_gem_delta(Some(next.state()), old, progress.level) {
                return blocked(
                    "track",
                    name,
                    rationale,
                    format!("{why}. Resolve the fallback before moving Spark's supports."),
                );
            }
        }
        proposed(if swap { "swap" } else { "cut" }, name, rationale, next)
    }

    fn compatible_arc_moves<'a>(&self, progress: &'a Progress, sockets: u32) -> Vec<&'a str> {
        let Some(spark) = owned(&progress.skills, SPARK) else {
            return Vec::new();
        };
        let target = owned(&progress.skills, ARC);
        let free = (sockets as usize).saturating_sub(target.map_or(0, |arc| arc.supports.len()));
        let eligible = |support: &&String| {
            self.gem(support)
                .is_some_and(|gem| gem.compatible.iter().any(|name| name == ARC))
                && !target.is_some_and(|arc| {
                    arc.supports
                        .iter()
                        .any(|have| support_family(have) == support_family(support))
                })
        };
        let main_link = |name: &str| matches!(support_family(name), "Unleash" | "Efficiency");
        spark
            .supports
            .iter()
            .filter(|name| main_link(name))
            .chain(
                spark
                    .supports
                    .iter()
                    .filter(|name| target.is_none() && !main_link(name)),
            )
            .filter(eligible)
            .take(free)
            .map(String::as_str)
            .collect()
    }

    fn apply_arc_moves(edit: &mut GemEdit, supports: &[&str]) {
        if supports.is_empty() {
            return;
        }
        let spark = edit
            .skills
            .iter_mut()
            .find(|skill| skill.name == SPARK)
            .expect("moving supports requires Spark");
        spark
            .supports
            .retain(|support| !supports.contains(&support.as_str()));
        let arc = edit
            .skills
            .iter_mut()
            .find(|skill| skill.name == ARC)
            .expect("moving supports requires Arc");
        arc.supports
            .extend(supports.iter().map(|&name| name.into()));
        edit.steps.push(format!(
            "In Skills, move {} from Spark to Arc; no Uncut Support Gems are spent.",
            supports.join(" and ")
        ));
    }

    fn arc_fallback(progress: &Progress, edit: &mut GemEdit) {
        edit.steps.push("Try Arc on your main bar. Keep Spark and Flame Wall if owned; move the supports back if you need the old setup.".into());
        if owned(&progress.skills, ORB).is_none() {
            edit.steps.push("Save the next eligible uncut for Orb of Storms. Keep playing Spark while you wait if Arc feels weak.".into());
        } else {
            edit.steps.push("Keep your existing Orb of Storms; check it is usable before relying on Lightning Infusions.".into());
        }
    }

    fn move_arc_supports(&self, progress: &Progress) -> Option<GemAdvice> {
        let capacity = progress.inventory.sockets.get(ARC).copied();
        let supports = self.compatible_arc_moves(progress, capacity.unwrap_or(MAX_SOCKETS));
        if supports.is_empty() {
            return None;
        }
        let rationale =
            "Move already-cut links to your existing Arc without spending any uncut gems";
        if capacity.is_none() {
            return Some(blocked(
                "track",
                ARC,
                rationale,
                "Track Arc’s support sockets before moving links from Spark.",
            ));
        }
        let mut next = GemEdit::new(
            progress,
            "Keep your existing Arc: no new skill gem is needed.".into(),
        );
        Self::apply_arc_moves(&mut next, &supports);
        Self::arc_fallback(progress, &mut next);
        let old: GemState<'_> = progress.into();
        if let Err(why) = self
            .validate_gem_delta(Some(old), next.state(), progress.level)
            .and_then(|()| self.validate_gem_delta(Some(next.state()), old, progress.level))
        {
            return Some(blocked("track", ARC, rationale, why));
        }
        Some(proposed("swap", ARC, rationale, next))
    }

    fn upgrade_advice(
        &self,
        progress: &Progress,
        name: &str,
        available: impl Fn(u32) -> bool,
    ) -> Option<GemAdvice> {
        let gem = self.gem(name)?;
        if gem.spirit > 0 || gem.tier == 0 || owned(&progress.skills, name).is_none() {
            return None;
        }
        let current = progress.inventory.levels.get(name).copied();
        let mut next_levels = uncut_tiers(&progress.inventory.skill_gems)
            .filter(|&level| level >= gem.tier && level > current.unwrap_or(0) && available(level));
        let first = next_levels.next()?;
        let Some(current) = current else {
            return Some(blocked(
                "track",
                name,
                "This skill is already owned; don't engrave a second copy",
                format!("Track the current gem level of {name} before spending an upgrade."),
            ));
        };
        let mut chosen = None;
        let mut unmet = None;
        for level in std::iter::once(first).chain(next_levels) {
            match self
                .active_requirements(gem, Some(level))
                .and_then(|rules| rules.check(progress.level, &progress.inventory, true))
            {
                Ok(()) if chosen.is_none_or(|best| level > best) => chosen = Some(level),
                Err(reason) if unmet.as_ref().is_none_or(|(tier, _)| level < *tier) => {
                    unmet = Some((level, reason))
                }
                _ => {}
            }
        }
        let Some(level) = chosen else {
            let (tier, reason) = unmet?;
            return Some(blocked(
                "save",
                name,
                format!("Save the level {tier} Uncut Skill Gem"),
                reason,
            ));
        };
        let mut next = GemEdit::new(progress, format!("In Gemcutting, upgrade {name} from level {current} to {level} using one level {level} Uncut Skill Gem."));
        spend(&mut next.inventory.skill_gems, level);
        next.inventory.levels.insert(name.into(), level);
        Some(proposed(
            "upgrade",
            name,
            "Improve the existing gem without spending a new socket or recutting the skill",
            next,
        ))
    }

    fn link_advice(&self, progress: &Progress, skill: &Skill, name: &str) -> Option<GemAdvice> {
        if skill.supports.iter().any(|support| support == name) {
            return None;
        }
        let gem = self
            .gem(name)
            .filter(|gem| gem.support && gem.compatible.contains(&skill.name))?;
        let replaces = skill
            .supports
            .iter()
            .position(|old| support_family(old) == support_family(name));
        if replaces.is_some_and(|index| {
            self.gem(&skill.supports[index])
                .is_some_and(|old| old.tier >= gem.tier)
        }) {
            return None;
        }
        let replaces = replaces.or_else(|| {
            (skill.name == "Frost Bomb" && name == "Cooldown Recovery II")
                .then(|| {
                    skill
                        .supports
                        .iter()
                        .position(|old| support_family(old) == "Rapid Casting")
                })
                .flatten()
        });
        let target = skill.name.as_str();
        let benefit = match support_family(name) {
            "Unleash" => "Repeat casts after building seals",
            "Efficiency" => "Lower cast costs to sustain damage",
            "Rapid Casting" => "Cast faster to spend less time standing still",
            "Considered Casting" => "Trade cast speed for more damage per cast",
            "Potent Exposure" => "Make Frost Bomb’s Exposure stronger",
            "Overabundance" => "Place an additional Orb of Storms",
            "Zenith" => "Improve damage when mana stays high",
            "Cooldown Recovery" => "Refresh Frost Bomb more often",
            _ => "Add the next guide link",
        };
        let rationale = format!("{benefit}: {name} on {target}");
        if gem.tier == 0 || gem.intelligence == 0 && gem.strength == 0 && gem.dexterity == 0 {
            return Some(blocked(
                "track",
                target,
                rationale,
                "Check this support's tier and attribute requirements in game.",
            ));
        }
        if progress
            .inventory
            .support_gems
            .get(&gem.tier.to_string())
            .copied()
            .unwrap_or(0)
            == 0
        {
            return Some(blocked(
                "save",
                target,
                rationale,
                format!(
                    "Requires one tier {} Uncut Support Gem or an already-cut copy of {name}.",
                    gem.tier
                ),
            ));
        }
        let Some(capacity) = progress.inventory.sockets.get(target).copied() else {
            return Some(blocked(
                "track",
                target,
                rationale,
                format!(
                    "Track the support sockets on {target} before spending an Uncut Support Gem."
                ),
            ));
        };
        if replaces.is_none() && skill.supports.len() >= capacity as usize {
            return Some(blocked("save", target, rationale, format!("All {capacity} support sockets are occupied. Use an appropriate Jeweller’s Orb or free a socket in game first.")));
        }
        let step = if let Some(index) = replaces {
            let old = &skill.supports[index];
            format!("Engrave {name} using one tier {} Uncut Support Gem, then replace {old} on {target} in Skills. Keep {old} as a spare.", gem.tier)
        } else {
            format!("Engrave {name} using one tier {} Uncut Support Gem and socket it on {target} in Skills.", gem.tier)
        };
        let mut next = GemEdit::new(progress, step);
        let slots = &mut next
            .skills
            .iter_mut()
            .find(|skill| skill.name == target)?
            .supports;
        if let Some(index) = replaces {
            slots[index] = name.into();
        } else {
            slots.push(name.into());
        }
        spend(&mut next.inventory.support_gems, gem.tier);
        if let Err(why) = self
            .validate_gem_delta(Some(progress.into()), next.state(), progress.level)
            .and_then(|()| {
                if gem.spirit > 0 || self.gem(target).is_some_and(|active| active.spirit > 0) {
                    self.check_spirit(&next.inventory, self.reservation(&next.skills), true)?;
                }
                Ok(())
            })
        {
            return Some(blocked("track", target, rationale, why));
        }
        Some(proposed("socket", target, rationale, next))
    }

    fn guide_changes(&self, progress: &Progress, targets: &[Skill]) -> Vec<String> {
        let mut changes = Vec::new();
        for target in targets {
            let Some(skill) = owned(&progress.skills, &target.name) else {
                changes.push(format!("Not tracked: {}", target.name));
                continue;
            };
            for support in &target.supports {
                let current = skill
                    .supports
                    .iter()
                    .find(|have| support_family(have) == support_family(support));
                match current {
                    None => changes.push(format!("{}: missing {support}", skill.name)),
                    Some(have)
                        if self
                            .gem(have)
                            .zip(self.gem(support))
                            .is_some_and(|(old, new)| old.tier < new.tier) =>
                    {
                        changes.push(format!("{}: upgrade {have} to {support}", skill.name));
                    }
                    _ => {}
                }
            }
            for support in &skill.supports {
                if !target
                    .supports
                    .iter()
                    .any(|wanted| support_family(wanted) == support_family(support))
                {
                    changes.push(format!(
                        "{}: {support} is outside this stage’s recommended links",
                        skill.name
                    ));
                }
            }
        }
        if !targets.is_empty() {
            for skill in &progress.skills {
                if owned(targets, &skill.name).is_none() {
                    changes.push(format!(
                        "{}: tracked outside this stage’s recommended loadout",
                        skill.name
                    ));
                }
            }
        }
        changes
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn skill(name: &str, supports: &[&str]) -> Skill {
        Skill {
            name: name.into(),
            supports: supports.iter().map(|&name| name.into()).collect(),
        }
    }

    fn early() -> Progress {
        let mut progress = Progress {
            name: "Leveling Sorceress".into(),
            guide_version: 2,
            level: 10,
            inventory: Inventory {
                intelligence: Some(21),
                dexterity: Some(5),
                strength: Some(5),
                ..Inventory::default()
            },
            skills: [SPARK, "Flame Wall", ORB, "Frost Bomb"]
                .map(|name| skill(name, &[]))
                .to_vec(),
            ..Progress::default()
        };
        for skill in &progress.skills {
            progress
                .inventory
                .levels
                .insert(skill.name.clone(), if skill.name == ORB { 5 } else { 1 });
            progress.inventory.sockets.insert(skill.name.clone(), 2);
        }
        progress
    }

    fn apply(atlas: &Atlas, before: &Progress, edit: GemEdit) -> Progress {
        let mut after = before.clone();
        after.inventory = edit.inventory;
        after.skills = edit.skills;
        atlas.validate_inventory(&after).unwrap();
        atlas.validate_gem_edit(Some(before), &after).unwrap();
        after
    }

    #[test]
    fn two_level_fours_upgrade_spark_then_frost_bomb_and_keep_owned_orb() {
        let atlas = Atlas::embedded().unwrap();
        let mut start = early();
        start.inventory.skill_gems.insert("4".into(), 2);
        start.inventory.support_gems.insert("1".into(), 2);

        let first = atlas.gem_advice(&start);
        assert_eq!(
            (first.action.as_str(), first.target.as_str()),
            ("upgrade", SPARK)
        );
        let after_first = apply(atlas, &start, first.edit.unwrap());
        assert_eq!(after_first.inventory.levels[SPARK], 4);
        assert_eq!(after_first.inventory.levels["Frost Bomb"], 1);
        assert_eq!(after_first.inventory.skill_gems["4"], 1);
        assert_eq!(after_first.inventory.support_gems["1"], 2);

        let second = atlas.gem_advice(&after_first);
        assert_eq!(
            (second.action.as_str(), second.target.as_str()),
            ("upgrade", "Frost Bomb")
        );
        let after_second = apply(atlas, &after_first, second.edit.unwrap());
        assert_eq!(after_second.inventory.levels["Frost Bomb"], 4);
        assert_eq!(owned(&after_second.skills, ORB), owned(&start.skills, ORB));
        assert!(after_second.inventory.skill_gems.is_empty());

        let third = atlas.gem_advice(&after_second);
        assert_eq!(third.action, "socket");
        let after_third = apply(atlas, &after_second, third.edit.unwrap());
        assert_eq!(
            owned(&after_third.skills, SPARK).unwrap().supports,
            ["Unleash"]
        );
        let fourth = atlas.gem_advice(&after_third);
        let after_fourth = apply(atlas, &after_third, fourth.edit.unwrap());
        assert_eq!(
            owned(&after_fourth.skills, SPARK).unwrap().supports,
            ["Unleash", "Efficiency I"]
        );
        assert!(after_fourth.inventory.support_gems.is_empty());
    }

    #[test]
    fn missing_level_and_attributes_are_not_guessed() {
        let atlas = Atlas::embedded().unwrap();
        let mut start = early();
        start.inventory.skill_gems.insert("4".into(), 1);
        start.inventory.levels.remove(SPARK);
        start.inventory.intelligence = None;
        let advice = atlas.gem_advice(&start);
        assert_eq!(advice.target, SPARK);
        assert!(advice.prerequisite.contains("current gem level"));
        assert!(advice.edit.is_none() && advice.swap.is_none());

        start.inventory.levels.insert(SPARK.into(), 1);
        let advice = atlas.gem_advice(&start);
        assert!(advice.prerequisite.contains("Intelligence"));
        assert!(advice.edit.is_none());
        start.inventory.intelligence = Some(20);
        let advice = atlas.gem_advice(&start);
        assert!(advice.prerequisite.contains("21 Intelligence"));
        assert!(advice.edit.is_none());
    }

    #[test]
    fn keeps_an_eligible_uncut_for_arc_and_checks_its_actual_level() {
        let atlas = Atlas::embedded().unwrap();
        let mut start = early();
        start.level = 14;
        start.inventory.intelligence = Some(28);
        start.inventory.skill_gems.insert("6".into(), 1);
        let advice = atlas.gem_advice(&start);
        assert_eq!(advice.target, ARC);
        assert!(advice.prerequisite.contains("character level 18"));
        assert!(advice.edit.is_none() && advice.swap.is_none());

        start.level = 18;
        let advice = atlas.gem_advice(&start);
        assert!(advice.prerequisite.contains("35 Intelligence"));
        assert!(advice.swap.is_none());
        start.inventory.intelligence = Some(35);
        let advice = atlas.gem_advice(&start);
        let swap = advice.swap.unwrap();
        assert_eq!(swap.inventory.levels[ARC], 6);
    }

    #[test]
    fn arc_swap_moves_only_compatible_links_and_preserves_fallback_and_owned_orb() {
        let atlas = Atlas::embedded().unwrap();
        let mut start = early();
        start.level = 14;
        start.inventory.intelligence = Some(28);
        start.inventory.skill_gems.insert("5".into(), 1);
        start.inventory.support_gems.insert("1".into(), 2);
        start.skills[0] = skill(SPARK, &["Pierce I", "Unleash", "Efficiency I"]);
        start.inventory.sockets.insert(SPARK.into(), 3);

        let advice = atlas.gem_advice(&start);
        assert_eq!(advice.action, "swap");
        assert!(advice.edit.is_none());
        let edit = advice.swap.unwrap();
        assert!(edit
            .steps
            .iter()
            .any(|step| step.contains("from Spark to Arc")));
        let after = apply(atlas, &start, edit);
        assert_eq!(
            owned(&after.skills, ARC).unwrap().supports,
            ["Unleash", "Efficiency I"]
        );
        assert_eq!(owned(&after.skills, SPARK).unwrap().supports, ["Pierce I"]);
        assert_eq!(owned(&after.skills, ORB), owned(&start.skills, ORB));
        assert_eq!(
            owned(&after.skills, "Flame Wall"),
            owned(&start.skills, "Flame Wall")
        );
        assert_eq!(after.inventory.support_gems, start.inventory.support_gems);
        assert!(after.inventory.skill_gems.is_empty());
        atlas.validate_gem_edit(Some(&after), &start).unwrap();
    }

    #[test]
    fn unowned_orb_uses_the_second_level_five_before_other_upgrades() {
        let atlas = Atlas::embedded().unwrap();
        let mut start = early();
        start.level = 14;
        start.inventory.intelligence = Some(28);
        start.inventory.skill_gems.insert("5".into(), 2);
        start.skills.retain(|skill| skill.name != ORB);
        start.inventory.levels.remove(ORB);
        start.inventory.sockets.remove(ORB);

        let after_arc = apply(atlas, &start, atlas.gem_advice(&start).swap.unwrap());
        let next = atlas.gem_advice(&after_arc);
        assert_eq!((next.action.as_str(), next.target.as_str()), ("cut", ORB));
        let after_orb = apply(atlas, &after_arc, next.edit.unwrap());
        assert_eq!(after_orb.inventory.levels[ORB], 5);
        assert!(after_orb.inventory.skill_gems.is_empty());
    }

    #[test]
    fn moving_supports_to_an_existing_arc_does_not_spend_an_uncut() {
        let atlas = Atlas::embedded().unwrap();
        let mut start = early();
        start.level = 14;
        start.inventory.intelligence = Some(28);
        start.inventory.skill_gems.insert("5".into(), 1);
        start.skills[0] = skill(SPARK, &["Unleash", "Efficiency I"]);
        start.skills.push(skill(ARC, &[]));
        start.inventory.sockets.insert(ARC.into(), 2);
        start.inventory.levels.insert(ARC.into(), 5);

        let edit = atlas.gem_advice(&start).swap.unwrap();
        let after = apply(atlas, &start, edit);
        assert_eq!(after.inventory.skill_gems["5"], 1);
        assert_eq!(after.skills.len(), start.skills.len());
        assert_eq!(
            owned(&after.skills, ARC).unwrap().supports,
            ["Unleash", "Efficiency I"]
        );
    }

    #[test]
    fn support_limits_are_per_skill_category_and_shared_attribute_budget() {
        let atlas = Atlas::embedded().unwrap();
        let mut start = early();
        start.inventory.intelligence = Some(5);
        start.skills[0] = skill(SPARK, &["Rapid Casting I"]);
        start.inventory.sockets.remove("Frost Bomb");

        let mut change = start.clone();
        change.skills[3] = skill("Frost Bomb", &["Rapid Casting I"]);
        assert!(atlas
            .validate_gem_edit(Some(&start), &change)
            .unwrap_err()
            .contains("support sockets"));
        change.inventory.sockets.insert("Frost Bomb".into(), 2);
        assert!(atlas
            .validate_gem_edit(Some(&start), &change)
            .unwrap_err()
            .contains("10 Intelligence"));

        change.inventory.intelligence = None;
        assert!(atlas
            .validate_gem_edit(Some(&start), &change)
            .unwrap_err()
            .contains("Track your Intelligence"));
        change.inventory.intelligence = Some(10);
        atlas.validate_gem_edit(Some(&start), &change).unwrap();
        atlas.validate_inventory(&change).unwrap();

        change.skills[3].supports.push("Rapid Casting II".into());
        assert!(atlas
            .validate_inventory(&change)
            .unwrap_err()
            .contains("Rapid Casting category"));
        change.skills[3] = skill(
            "Frost Bomb",
            &["Rapid Casting I", "Potent Exposure", "Magnified Area I"],
        );
        assert!(atlas
            .validate_inventory(&change)
            .unwrap_err()
            .contains("2 support sockets"));
    }

    #[test]
    fn spirit_gems_use_separate_currency_and_check_combined_reservation() {
        let atlas = Atlas::embedded().unwrap();
        let mut start = early();
        start.level = 26;
        start.inventory.intelligence = Some(48);
        start.inventory.spirit = Some(30);
        let stages = atlas.stages(&start);
        start.stage = stages
            .iter()
            .position(|stage| owned(&stage.loadout, "Siphon Elements").is_some())
            .unwrap();
        start.skills = stages[start.stage]
            .loadout
            .iter()
            .filter(|skill| skill.name != "Siphon Elements")
            .map(|target| skill(&target.name, &[]))
            .collect();
        start.inventory.levels.clear();
        start.inventory.sockets.clear();

        let advice = atlas.gem_advice(&start);
        assert_eq!(advice.target, "Siphon Elements");
        assert!(advice.prerequisite.contains("60 Spirit"));
        assert!(advice.edit.is_none() && advice.swap.is_none());

        let mut change = start.clone();
        change.skills.push(skill("Siphon Elements", &[]));
        assert!(atlas
            .validate_gem_edit(Some(&start), &change)
            .unwrap_err()
            .contains("60 Spirit"));
        start.inventory.spirit = None;
        let advice = atlas.gem_advice(&start);
        assert!(advice.prerequisite.contains("Track your Spirit"));
        change.inventory.spirit = Some(60);
        atlas.validate_gem_edit(Some(&start), &change).unwrap();

        start.inventory.spirit = Some(60);
        let advice = atlas.gem_advice(&start);
        assert!(advice.prerequisite.contains("Uncut Spirit Gem of level 8"));
        assert!(advice.edit.is_none());
    }

    #[test]
    fn cooldown_recovery_replaces_the_old_frost_bomb_link_without_a_third_socket() {
        let atlas = Atlas::embedded().unwrap();
        let mut start = early();
        start.inventory.support_gems.insert("4".into(), 1);
        start.skills[3] = skill("Frost Bomb", &["Rapid Casting II", "Potent Exposure"]);
        let next = atlas
            .link_advice(&start, &start.skills[3], "Cooldown Recovery II")
            .unwrap();
        let after = apply(atlas, &start, next.edit.unwrap());
        assert_eq!(
            after.skills[3].supports,
            ["Cooldown Recovery II", "Potent Exposure"]
        );
        assert!(after.inventory.support_gems.is_empty());
    }

    #[test]
    fn uncut_inventory_keys_use_canonical_levels_and_tiers() {
        let atlas = Atlas::embedded().unwrap();
        let mut start = early();
        start.inventory.skill_gems.insert("04".into(), 2);
        assert!(atlas
            .validate_inventory(&start)
            .unwrap_err()
            .contains("Skill Gem level"));
        start.inventory.skill_gems.clear();
        start.inventory.support_gems.insert("6".into(), 1);
        assert!(atlas
            .validate_inventory(&start)
            .unwrap_err()
            .contains("Support Gem tier"));
    }

    #[test]
    fn old_unresolved_sockets_allow_recording_other_progress_but_never_spending_more_links() {
        let atlas = Atlas::embedded().unwrap();
        let mut start = early();
        start.skills[0] = skill(SPARK, &["Unleash"]);
        start.inventory.sockets.clear();
        start.inventory.support_gems.insert("1".into(), 1);
        let mut reconciled = start.clone();
        reconciled.inventory.strength = None;
        atlas.validate_inventory(&reconciled).unwrap();
        atlas.validate_gem_edit(Some(&start), &reconciled).unwrap();
        let advice = atlas.gem_advice(&reconciled);
        assert_eq!(advice.target, SPARK);
        assert!(advice.prerequisite.contains("support sockets"));
        assert!(advice.edit.is_none());
    }
}
