use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fmt};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct NodeId(pub u32);

impl fmt::Display for NodeId {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(&self.0, formatter)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Passive {
    pub id: NodeId,
    pub name: String,
    pub stats: Vec<String>,
    pub x: f64,
    pub y: f64,
    pub kind: String,
    pub links: Vec<NodeId>,
    pub allocatable: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Stage {
    pub title: String,
    pub level: u32,
    pub objectives: Vec<String>,
    pub skills: Vec<String>,
    pub notes: String,
    pub objective_ids: Vec<String>,
    pub checkpoint: u32,
    pub shopping: Vec<String>,
    pub loadout: Vec<Skill>,
    pub fallback: String,
    pub packs: String,
    pub boss: String,
    pub gear: Vec<String>,
    pub requirements: Vec<String>,
    pub upgrades: Vec<String>,
    pub granted: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Gem {
    pub name: String,
    pub support: bool,
    pub description: String,
    pub compatible: Vec<String>,
    pub tier: u32,
    pub level: u32,
    pub intelligence: u32,
    pub strength: u32,
    pub dexterity: u32,
    pub spirit: u32,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Graph {
    pub start: NodeId,
    pub nodes: Vec<Passive>,
    #[serde(default)]
    pub route: Vec<NodeId>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub legacy_route: Vec<NodeId>,
    pub legacy_stages: Vec<Stage>,
    pub ascendancy: Graph,
    pub version: String,
    pub build: String,
    pub start: NodeId,
    pub nodes: Vec<Passive>,
    pub route: Vec<NodeId>,
    pub stages: Vec<Stage>,
    pub gems: Vec<Gem>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Skill {
    pub name: String,
    pub supports: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// Player-supplied comparison material, never substituted for guide progress.
    #[serde(default)]
    pub target: Option<String>,
    #[serde(default)]
    pub equipment: BTreeMap<String, String>,
    #[serde(default = "original_guide")]
    pub guide_version: u32,
    #[serde(default)]
    pub ascendancy: Vec<NodeId>,
    #[serde(default)]
    pub choices: BTreeMap<String, String>,
    #[serde(default)]
    pub quest_points: Option<u32>,
    #[serde(default)]
    pub manual_points: Option<u32>,
    #[serde(default)]
    pub trials: Option<u32>,
    #[serde(default)]
    pub inventory: crate::Inventory,
    pub revision: u64,
    pub name: String,
    pub level: u32,
    pub allocated: Vec<NodeId>,
    pub stage: usize,
    pub checked: Vec<String>,
    pub skills: Vec<Skill>,
}

fn original_guide() -> u32 {
    1
}

impl Default for Progress {
    fn default() -> Self {
        Self {
            guide_version: 2,
            target: None,
            equipment: BTreeMap::new(),
            revision: 0,
            name: String::new(),
            level: 1,
            allocated: vec![],
            stage: 0,
            checked: vec![],
            skills: vec![],
            ascendancy: vec![],
            choices: BTreeMap::new(),
            quest_points: None,
            manual_points: None,
            trials: None,
            inventory: crate::Inventory::default(),
        }
    }
}
