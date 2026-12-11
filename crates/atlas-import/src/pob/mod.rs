mod analysis;
mod parser;

pub use analysis::analyze_pob;
pub use parser::parse_pob;

use crate::Difference;
use atlas_core::NodeId;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const MAX_POB_BYTES: usize = 4 * 1024 * 1024;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PobSnapshot {
    pub class_name: String,
    pub ascendancy: Option<String>,
    pub level: u32,
    pub auto_level: bool,
    pub tree_version: Option<String>,
    pub nodes: Vec<NodeId>,
    pub weapon_nodes: Vec<NodeId>,
    pub choices: BTreeMap<String, String>,
    pub items: Vec<PobItem>,
    pub groups: Vec<PobGroup>,
    pub stats: BTreeMap<String, f64>,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PobItem {
    pub slot: String,
    pub name: String,
    pub base: String,
    pub rarity: String,
    pub properties: Vec<String>,
    pub modifiers: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PobGroup {
    pub slot: Option<String>,
    pub enabled: bool,
    pub granted: bool,
    pub gems: Vec<PobGem>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PobGem {
    pub name: String,
    pub level: Option<u32>,
    pub quality: Option<i32>,
    pub enabled: bool,
    pub support: bool,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PobAnalysis {
    pub target: String,
    pub conflicts: Vec<String>,
    pub differences: Vec<Difference>,
    pub advice: PobAdvice,
    pub regular: Vec<NodeId>,
    pub ascendancy: Vec<NodeId>,
    pub unknown: Vec<NodeId>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PobAdvice {
    pub action: String,
    pub reason: String,
    pub prerequisite: String,
    pub node: Option<NodeId>,
}
