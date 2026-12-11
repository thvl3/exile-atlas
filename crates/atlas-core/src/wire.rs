use serde::{Deserialize, Serialize};
use std::fmt;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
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

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stage {
    pub title: String,
    pub level: u32,
    pub objectives: Vec<String>,
    pub skills: Vec<String>,
    pub notes: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Gem {
    pub name: String,
    pub support: bool,
    pub description: String,
    pub compatible: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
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
    pub revision: u64,
    pub name: String,
    pub level: u32,
    pub allocated: Vec<NodeId>,
    pub stage: usize,
    pub checked: Vec<String>,
    pub skills: Vec<Skill>,
}
