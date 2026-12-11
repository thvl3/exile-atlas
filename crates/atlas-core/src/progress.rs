use crate::{Atlas, NodeId, Progress};
use std::collections::HashSet;

/// Largest revision that round-trips exactly through the desktop's number type.
pub const MAX_REVISION: u64 = (1 << 53) - 1;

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
        self.validate_allocation(&progress.allocated)?;
        self.validate_objectives(progress.stage, &progress.checked)?;
        self.validate_skills(progress)?;
        Ok(())
    }

    fn validate_allocation(&self, allocated: &[NodeId]) -> Result<(), String> {
        if allocated.is_empty() {
            return Ok(());
        }
        let mut unreached = HashSet::with_capacity(allocated.len());
        for &id in allocated {
            self.allocatable_node(id)?;
            if !unreached.insert(id) {
                return Err(format!("Passive {id} is allocated more than once"));
            }
        }

        // Traverse the induced subgraph, not the input order or the recommended route.
        let mut pending = vec![self.catalog().start];
        while let Some(id) = pending.pop() {
            let node = self.node(id).expect("traversal visits validated passives");
            for &link in &node.links {
                if unreached.remove(&link) {
                    if unreached.is_empty() {
                        return Ok(());
                    }
                    pending.push(link);
                }
            }
        }
        Err("Allocated passives must all connect to the start".to_owned())
    }

    fn validate_objectives(&self, stage: usize, checked: &[String]) -> Result<(), String> {
        let stages = &self.catalog().stages;
        if stage >= stages.len() {
            return Err(format!("Unknown guide stage {stage}"));
        }
        let exists = |key: &str| -> Option<()> {
            let (stage, objective) = key.split_once(':')?;
            stages
                .get(objective_index(stage)?)?
                .objectives
                .get(objective_index(objective)?)?;
            Some(())
        };
        let mut seen = HashSet::with_capacity(checked.len());
        for key in checked {
            if exists(key).is_none() {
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

fn objective_index(input: &str) -> Option<usize> {
    if input.is_empty()
        || (input.len() > 1 && input.starts_with('0'))
        || !input.bytes().all(|byte| byte.is_ascii_digit())
    {
        return None;
    }
    input.parse().ok()
}
