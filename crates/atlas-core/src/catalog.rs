use crate::{Catalog, Gem, NodeId, Passive, Stage};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

const TREE: &str = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/tree.json"));
const GUIDE: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../data/guide.json"
));

#[derive(Deserialize)]
struct TreeData {
    start: NodeId,
    nodes: Vec<Passive>,
    route: Vec<NodeId>,
}

#[derive(Deserialize)]
struct GuideData {
    version: String,
    build: String,
    stages: Vec<Stage>,
    gems: Vec<Gem>,
}

/// A validated catalog and its passive-node index. All stores share the embedded instance.
pub struct Atlas {
    catalog: Catalog,
    index: HashMap<NodeId, usize>,
}

impl Atlas {
    pub fn embedded() -> Result<&'static Self, String> {
        static ATLAS: LazyLock<Result<Atlas, String>> = LazyLock::new(Atlas::read_embedded);
        ATLAS.as_ref().map_err(Clone::clone)
    }

    pub fn catalog(&self) -> &Catalog {
        &self.catalog
    }

    fn read_embedded() -> Result<Self, String> {
        let tree: TreeData = serde_json::from_str(TREE)
            .map_err(|err| format!("Invalid embedded tree.json: {err}"))?;
        let guide: GuideData = serde_json::from_str(GUIDE)
            .map_err(|err| format!("Invalid embedded guide.json: {err}"))?;
        Self::new(Catalog {
            start: tree.start,
            nodes: tree.nodes,
            route: tree.route,
            version: guide.version,
            build: guide.build,
            stages: guide.stages,
            gems: guide.gems,
        })
        .map_err(|err| format!("Invalid embedded catalog: {err}"))
    }

    pub(crate) fn new(catalog: Catalog) -> Result<Self, String> {
        let mut index = HashMap::with_capacity(catalog.nodes.len());
        for (i, node) in catalog.nodes.iter().enumerate() {
            if node.id == NodeId(0) || index.insert(node.id, i).is_some() {
                return Err(format!("Invalid or duplicate passive ID {}", node.id));
            }
            if !node.x.is_finite() || !node.y.is_finite() {
                return Err(format!("Invalid coordinates for passive {}", node.id));
            }
            if node.kind.trim().is_empty() {
                return Err(format!("Missing kind for passive {}", node.id));
            }
        }
        let atlas = Self { catalog, index };
        atlas.validate_tree()?;
        atlas.validate_guide()?;
        Ok(atlas)
    }

    pub(crate) fn node(&self, id: NodeId) -> Option<&Passive> {
        self.index.get(&id).map(|&i| &self.catalog.nodes[i])
    }

    pub(crate) fn allocatable_node(&self, id: NodeId) -> Result<&Passive, String> {
        let node = self
            .node(id)
            .ok_or_else(|| format!("Unknown passive {id}"))?;
        if !node.allocatable {
            return Err(format!("Passive {id} is not allocatable"));
        }
        Ok(node)
    }

    pub(crate) fn gem(&self, name: &str) -> Option<&Gem> {
        self.catalog.gems.iter().find(|gem| gem.name == name)
    }

    fn validate_tree(&self) -> Result<(), String> {
        let start = self.catalog.start;
        let start_node = self
            .node(start)
            .ok_or_else(|| format!("Unknown start passive {start}"))?;
        if start_node.allocatable {
            return Err(format!("Start passive {start} must not be allocatable"));
        }
        for node in &self.catalog.nodes {
            for (i, &id) in node.links.iter().enumerate() {
                let other = self
                    .node(id)
                    .ok_or_else(|| format!("Passive {} links to unknown passive {id}", node.id))?;
                if id == node.id || node.links[..i].contains(&id) {
                    return Err(format!(
                        "Invalid or duplicate link from passive {} to {id}",
                        node.id
                    ));
                }
                if !other.links.contains(&node.id) {
                    return Err(format!(
                        "Passive {} links to {id} without a reverse link",
                        node.id
                    ));
                }
            }
        }

        let mut reached = HashSet::with_capacity(self.catalog.route.len() + 1);
        reached.insert(start);
        for &id in &self.catalog.route {
            let node = self.allocatable_node(id)?;
            if reached.contains(&id) {
                return Err(format!("Duplicate route passive {id}"));
            }
            if !node.links.iter().any(|link| reached.contains(link)) {
                return Err(format!(
                    "Route passive {id} must link to the start or an earlier route passive"
                ));
            }
            reached.insert(id);
        }
        Ok(())
    }

    fn validate_guide(&self) -> Result<(), String> {
        let catalog = &self.catalog;
        if catalog.build.trim().is_empty() || catalog.version.trim().is_empty() {
            return Err("Build and version are required".to_owned());
        }
        if catalog.stages.is_empty() {
            return Err("The guide must contain at least one stage".to_owned());
        }
        let mut names = HashSet::with_capacity(catalog.gems.len());
        for gem in &catalog.gems {
            if gem.name.trim().is_empty() || !names.insert(gem.name.as_str()) {
                return Err(format!("Invalid or duplicate gem name {:?}", gem.name));
            }
            if !gem.support && !gem.compatible.is_empty() {
                return Err(format!(
                    "Active gem {:?} cannot list support targets",
                    gem.name
                ));
            }
            self.validate_active_names(&gem.compatible, &gem.name)?;
        }
        for (index, stage) in catalog.stages.iter().enumerate() {
            if stage.title.trim().is_empty() || !(1..=100).contains(&stage.level) {
                return Err(format!("Invalid title or level for stage {index}"));
            }
            if stage
                .objectives
                .iter()
                .any(|objective| objective.trim().is_empty())
            {
                return Err(format!("Empty objective in stage {index}"));
            }
            self.validate_active_names(&stage.skills, &stage.title)?;
        }
        Ok(())
    }

    fn validate_active_names(&self, names: &[String], context: &str) -> Result<(), String> {
        let mut unique = HashSet::with_capacity(names.len());
        for name in names {
            if !self.gem(name).is_some_and(|gem| !gem.support) {
                return Err(format!(
                    "{context:?} references unknown active gem {name:?}"
                ));
            }
            if !unique.insert(name) {
                return Err(format!(
                    "{context:?} lists active gem {name:?} more than once"
                ));
            }
        }
        Ok(())
    }
}
