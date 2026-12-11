use crate::{Atlas, Catalog, Gem, NodeId, Passive, Progress, Skill, Stage};

fn catalog() -> Catalog {
    let node = |id, links: &[u32], allocatable| Passive {
        id: NodeId(id),
        name: format!("Node {id}"),
        stats: vec![],
        x: f64::from(id),
        y: 0.0,
        kind: "normal".into(),
        links: links.iter().copied().map(NodeId).collect(),
        allocatable,
    };
    let stage = |title: &str, level, skill: &str| Stage {
        title: title.into(),
        level,
        objectives: vec!["Objective".into()],
        skills: vec![skill.into()],
        notes: String::new(),
    };
    let gem = |name: &str, support, compatible: &[&str]| Gem {
        name: name.into(),
        support,
        description: String::new(),
        compatible: compatible.iter().map(|&name| name.into()).collect(),
    };
    Catalog {
        version: "1.0.0".into(),
        build: "Sorceress".into(),
        start: NodeId(1),
        nodes: vec![
            node(1, &[2, 5], false),
            node(2, &[1, 3, 4], true),
            node(3, &[2], true),
            node(4, &[2], true),
            node(5, &[1, 6], false),
            node(6, &[5], true),
        ],
        route: vec![NodeId(2), NodeId(3)],
        stages: vec![stage("Early", 1, "Spark"), stage("Later", 14, "Arc")],
        gems: vec![
            gem("Spark", false, &[]),
            gem("Arc", false, &[]),
            gem("Both", true, &["Spark", "Arc"]),
            gem("Only Arc", true, &["Arc"]),
        ],
    }
}

fn progress() -> Progress {
    Progress {
        revision: 0,
        name: "Sorceress".into(),
        level: 1,
        allocated: vec![],
        stage: 0,
        checked: vec![],
        skills: vec![],
    }
}

fn skill(name: &str, supports: &[&str]) -> Skill {
    Skill {
        name: name.into(),
        supports: supports.iter().map(|&support| support.into()).collect(),
    }
}

#[test]
fn next_route_passive_must_be_reachable_from_previous_passives() {
    let mut catalog = catalog();
    catalog.route.swap(0, 1);
    assert!(Atlas::new(catalog).is_err());
}

#[test]
fn rejects_asymmetric_connections_and_supports_in_stage_skill_lists() {
    let mut builtin = catalog();
    builtin.nodes[1].links.retain(|&id| id != NodeId(1));
    assert!(Atlas::new(builtin).is_err());

    let mut builtin = catalog();
    builtin.stages[0].skills.push("Only Arc".into());
    assert!(Atlas::new(builtin).is_err());
}

#[test]
fn accepts_empty_allocations_and_connected_passives_in_any_order() {
    let atlas = Atlas::new(catalog()).unwrap();
    let mut state = progress();
    atlas.validate_progress(&state).unwrap();

    // The first two passives each need passive 2, and passive 4 is not on the route.
    state.allocated = vec![NodeId(4), NodeId(3), NodeId(2)];
    atlas.validate_progress(&state).unwrap();
}

#[test]
fn allocation_cannot_use_omitted_passives_or_unallocatable_bridges() {
    let atlas = Atlas::new(catalog()).unwrap();
    for invalid in [
        vec![3],
        vec![2, 6],
        vec![5, 6],
        vec![1],
        vec![2, 2],
        vec![99],
    ] {
        let mut state = progress();
        state.allocated = invalid.into_iter().map(NodeId).collect();
        assert!(
            atlas.validate_progress(&state).is_err(),
            "{:?}",
            state.allocated
        );
    }
}

#[test]
fn objectives_are_canonical_unique_and_independent_of_current_stage() {
    let atlas = Atlas::new(catalog()).unwrap();
    let mut state = progress();
    state.checked = vec!["1:0".into()];
    atlas.validate_progress(&state).unwrap();

    for keys in [
        vec!["1:0", "1:0"],
        vec!["01:0"],
        vec!["1:+0"],
        vec!["0:1"],
        vec!["2:0"],
    ] {
        state.checked = keys.into_iter().map(str::to_owned).collect();
        assert!(
            atlas.validate_progress(&state).is_err(),
            "{:?}",
            state.checked
        );
    }
    state.checked.clear();
    state.stage = 2;
    assert!(atlas.validate_progress(&state).is_err());
}

#[test]
fn support_uniqueness_is_per_skill_and_requires_compatibility() {
    let atlas = Atlas::new(catalog()).unwrap();
    let mut state = progress();
    state.skills = vec![
        skill("Spark", &["Both"]),
        skill("Arc", &["Both", "Only Arc"]),
    ];
    atlas.validate_progress(&state).unwrap();

    for skills in [
        vec![skill("Arc", &["Both", "Both"])],
        vec![skill("Spark", &["Only Arc"])],
        vec![skill("Arc", &["Spark"])],
        vec![skill("Arc", &["Missing"])],
        vec![skill("Arc", &[]), skill("Arc", &[])],
        vec![skill("Both", &[])],
    ] {
        state.skills = skills;
        assert!(
            atlas.validate_progress(&state).is_err(),
            "{:?}",
            state.skills
        );
    }
}
