mod catalog;
mod gems;
mod guidance;
pub use gems::*;
pub use guidance::*;
mod progress;
mod wire;

pub use catalog::Atlas;
pub use progress::MAX_REVISION;
pub use wire::{Catalog, Gem, Graph, NodeId, Passive, Progress, Skill, Stage};

/// Computed advice travels with its exact revision, never in the persisted payload.
#[derive(serde::Serialize)]
pub struct Snapshot {
    #[serde(flatten)]
    progress: Progress,
    guidance: Guidance,
}

impl Atlas {
    pub fn snapshot(&self, progress: Progress) -> Snapshot {
        Snapshot {
            guidance: self.guidance(&progress),
            progress,
        }
    }
}

#[cfg(test)]
mod tests;
