use crate::{Atlas, Catalog, Gem, Graph, NodeId, Passive, Progress, Skill, Stage};

fn catalog() -> Catalog {
    let node = |id, links: &[u32], allocatable| Passive {
        id: NodeId(id),
        name: format!("Node {id}"),
        stats: vec![],
        x: f64::from(id),
        y: 0.0,
        kind: if id == 4 { "attribute" } else { "normal" }.into(),
        links: links.iter().copied().map(NodeId).collect(),
        allocatable,
    };
    let stage = |title: &str, level, skill: &str, id: &str| Stage {
        title: title.into(),
        level,
        objectives: vec!["Objective".into()],
        skills: vec![skill.into()],
        objective_ids: vec![id.into()],
        ..Stage::default()
    };
    let gem = |name: &str, support, compatible: &[&str]| Gem {
        name: name.into(),
        support,
        compatible: compatible.iter().map(|&name| name.into()).collect(),
        ..Gem::default()
    };
    Catalog {
        version: "1.0.0".into(),
        build: "Sorceress".into(),
        start: NodeId(1),
        nodes: vec![
            node(1, &[2, 5, 7], false),
            node(2, &[1, 3, 4], true),
            node(3, &[2, 7, 9], true),
            node(4, &[2, 8], true),
            node(5, &[1, 6], false),
            node(6, &[5], true),
            node(7, &[1, 3], true),
            node(8, &[4], true),
            node(9, &[3], true),
        ],
        route: vec![NodeId(2), NodeId(3)],
        legacy_route: vec![NodeId(7), NodeId(3)],
        legacy_stages: vec![
            stage("Early", 1, "Spark", "0:0"),
            stage("Later", 14, "Arc", "1:0"),
        ],
        stages: vec![
            stage("Early", 1, "Spark", "1:0"),
            stage("Later", 14, "Arc", "new-objective"),
        ],
        ascendancy: Graph {
            start: NodeId(10),
            nodes: vec![
                node(10, &[11], false),
                node(11, &[10, 12], true),
                node(12, &[11], true),
            ],
            route: vec![NodeId(11), NodeId(12)],
        },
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
        name: "Sorceress".into(),
        ..Progress::default()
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
fn every_prefix_must_connect_but_old_snapshots_can_be_reordered_without_dropping_nodes() {
    let atlas = Atlas::new(catalog()).unwrap();
    let mut state = progress();
    atlas.validate_progress(&state).unwrap();

    state.allocated = vec![NodeId(4), NodeId(3), NodeId(2)];
    assert!(atlas
        .validate_progress(&state)
        .unwrap_err()
        .contains("earlier allocation"));
    atlas.normalize_legacy_order(&mut state.allocated).unwrap();
    assert_eq!(state.allocated, ids(&[2, 4, 3]));
    atlas.validate_progress(&state).unwrap();
    atlas.normalize_legacy_order(&mut state.allocated).unwrap();
    assert_eq!(state.allocated, ids(&[2, 4, 3]));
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
        vec![11],
        vec![99],
    ] {
        let mut state = progress();
        state.allocated = invalid.into_iter().map(NodeId).collect();
        assert!(
            atlas.validate_progress(&state).is_err(),
            "{:?}",
            state.allocated
        );
        assert!(atlas.normalize_legacy_order(&mut state.allocated).is_err());
    }
}

#[test]
fn objectives_are_canonical_unique_and_independent_of_current_stage() {
    let atlas = Atlas::new(catalog()).unwrap();
    let mut state = progress();
    state.checked = vec!["0:0".into(), "1:0".into(), "new-objective".into()];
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

fn ids(values: &[u32]) -> Vec<NodeId> {
    values.iter().copied().map(NodeId).collect()
}

fn edit(atlas: &Atlas, old: Option<&Progress>, next: &Progress) -> Result<(), String> {
    atlas.validate_progress(next)?;
    atlas.validate_edit(old, next)
}

#[test]
fn fresh_level_one_leads_with_spark_and_previews_the_first_passive() {
    let atlas = Atlas::embedded().unwrap();
    let mut state = progress();
    let before = state.clone();
    let advice = atlas.guidance(&state);
    assert_eq!(advice.destination, "guide");
    assert!(advice.action.contains("Spark"));
    assert_eq!(advice.regular.budget, 0);
    assert_eq!(advice.regular.next.first(), Some(&NodeId(4739)));
    assert_eq!(atlas.connector(&state, NodeId(4739)).unwrap(), ids(&[4739]));
    assert_eq!(state, before);
    state.level = 2;
    let advice = atlas.guidance(&state);
    assert_eq!(advice.destination, "tree");
    assert_eq!(advice.target_id, Some(NodeId(4739)));
}

#[test]
fn route_advances_through_old_boundary_and_ends_without_marking_campaign_complete() {
    let atlas = Atlas::embedded().unwrap();
    let route = &atlas.catalog().route;
    let mut state = Progress {
        level: 100,
        ..progress()
    };
    let mut previous = state.clone();
    for (i, &id) in route.iter().enumerate() {
        state.allocated.push(id);
        if atlas.node(id).unwrap().kind == "attribute" {
            state.choices.insert(id.to_string(), "Intelligence".into());
        }
        edit(atlas, Some(&previous), &state).unwrap();
        previous = state.clone();
        let count = i + 1;
        if [20, 26, 27, 89].contains(&count) {
            let advice = atlas.guidance(&state);
            assert_eq!(advice.regular.completed, count as u32);
            assert_eq!(advice.regular.total, 89);
            assert_eq!(
                advice.regular.next,
                route[count..].iter().take(3).copied().collect::<Vec<_>>()
            );
            assert_eq!(advice.target_id, route.get(count).copied());
            if count == 89 {
                assert_eq!(advice.action, "End of current guide");
                assert!(advice.reason.contains("89/89"));
                assert!(advice.prerequisite.contains("manual planning"));
                assert!(state.checked.is_empty());
            }
        }
    }
}

#[test]
fn confirmed_quest_and_manual_totals_not_stage_determine_regular_budget() {
    let atlas = Atlas::new(catalog()).unwrap();
    let mut state = Progress {
        stage: 1,
        ..progress()
    };
    state.allocated = ids(&[2]);
    assert!(edit(&atlas, None, &state)
        .unwrap_err()
        .contains("Not enough confirmed regular"));
    state.quest_points = Some(1);
    edit(&atlas, None, &state).unwrap();
    assert_eq!(atlas.guidance(&state).regular.budget, 1);
    state.level = 2;
    state.manual_points = Some(0);
    assert!(edit(&atlas, None, &state).is_err());
    state.manual_points = Some(1);
    edit(&atlas, None, &state).unwrap();
    assert_eq!(atlas.guidance(&state).regular.remaining, 0);
}

#[test]
fn grandfathered_overspend_can_be_reviewed_corrected_or_reduced_but_not_grown() {
    let atlas = Atlas::new(catalog()).unwrap();
    let previous = Progress {
        guide_version: 1,
        allocated: ids(&[2, 3]),
        ..progress()
    };
    atlas.validate_progress(&previous).unwrap();
    let advice = atlas.guidance(&previous);
    assert_eq!(advice.destination, "points");
    assert!(advice
        .regular
        .blocked
        .contains("2 regular points recorded, but only 0 confirmed"));
    let mut next = previous.clone();
    next.checked.push("0:0".into());
    edit(&atlas, Some(&previous), &next).unwrap();
    next.allocated.push(NodeId(4));
    assert!(edit(&atlas, Some(&previous), &next)
        .unwrap_err()
        .contains("Not enough confirmed"));
    next.allocated = ids(&[2]);
    edit(&atlas, Some(&previous), &next).unwrap();
    next.manual_points = Some(1);
    assert_eq!(atlas.guidance(&next).regular.budget, 1);
    assert!(!atlas.guidance(&next).regular.blocked.contains("preserved"));
}

#[test]
fn ordered_edits_cannot_reorder_a_record_or_refund_a_bridge_first() {
    let atlas = Atlas::new(catalog()).unwrap();
    let old = Progress {
        allocated: ids(&[2, 3, 4]),
        manual_points: Some(4),
        ..progress()
    };
    let mut next = old.clone();
    next.allocated = ids(&[2, 4, 3]);
    assert!(edit(&atlas, Some(&old), &next)
        .unwrap_err()
        .contains("recorded order"));
    next.allocated = ids(&[7, 3]); // Legal final graph, but refunding 2 would strand 3.
    assert!(edit(&atlas, Some(&old), &next)
        .unwrap_err()
        .contains("Refund would strand"));
    next.allocated = ids(&[2, 3, 4, 7]);
    edit(&atlas, Some(&old), &next).unwrap();
    let mut refunded = next.clone();
    refunded.allocated = ids(&[3, 7]); // Two changes aren't interpreted as an ordered refund.
    atlas.normalize_refund(&next, &mut refunded).unwrap();
    assert!(edit(&atlas, Some(&next), &refunded).is_err());

    next.allocated = ids(&[2, 3, 7]);
    refunded.allocated = ids(&[3, 7]); // One refund leaves a legal alternative connection.
    atlas.normalize_refund(&next, &mut refunded).unwrap();
    assert_eq!(refunded.allocated, ids(&[7, 3]));
    edit(&atlas, Some(&next), &refunded).unwrap();
    edit(&atlas, Some(&refunded), &next).unwrap(); // Undo restores the prior ordering.

    let mut stranded = old.clone();
    stranded.allocated = ids(&[3, 4]);
    assert!(atlas
        .normalize_refund(&old, &mut stranded)
        .unwrap_err()
        .contains("Refund would strand"));
}

#[test]
fn explicit_choices_are_required_for_new_travel_passives_but_legacy_unknown_is_valid() {
    let atlas = Atlas::new(catalog()).unwrap();
    let old = Progress {
        allocated: ids(&[2]),
        manual_points: Some(2),
        ..progress()
    };
    let mut next = old.clone();
    next.allocated.push(NodeId(4));
    assert!(edit(&atlas, Some(&old), &next)
        .unwrap_err()
        .contains("Choose Intelligence"));
    atlas.validate_progress(&next).unwrap(); // Missing choice is representable for old snapshots.
    for (key, value) in [
        ("4", "Wisdom"),
        ("04", "Strength"),
        ("2", "Strength"),
        ("9", "Intelligence"),
    ] {
        next.choices.insert(key.into(), value.into());
        assert!(atlas.validate_progress(&next).is_err(), "{key}:{value}");
        next.choices.clear();
    }
    next.choices.insert("4".into(), "Dexterity".into());
    edit(&atlas, Some(&old), &next).unwrap();
    next.allocated.pop();
    assert!(atlas.validate_progress(&next).is_err());
    next.choices.clear();
    atlas.validate_progress(&next).unwrap();
}

#[test]
fn connector_previews_the_shortest_legal_path_and_does_not_spend_points() {
    let atlas = Atlas::new(catalog()).unwrap();
    let mut state = progress();
    assert_eq!(atlas.connector(&state, NodeId(8)).unwrap(), ids(&[2, 4, 8]));
    assert_eq!(atlas.connector(&state, NodeId(12)).unwrap(), ids(&[11, 12]));
    for invalid in [1, 5, 6, 10, 99] {
        assert!(atlas.connector(&state, NodeId(invalid)).is_err());
    }
    state.allocated = ids(&[7, 3]);
    assert_eq!(atlas.connector(&state, NodeId(9)).unwrap(), ids(&[9]));
    assert!(atlas.connector(&state, NodeId(3)).unwrap().is_empty());
    state.manual_points = Some(3);
    let track = atlas.guidance(&state).regular;
    assert_eq!(track.completed, 1);
    assert_eq!(track.next, ids(&[2]));
    assert_eq!(track.remaining, 1);
    assert_eq!(state.allocated, ids(&[7, 3]));
}

#[test]
fn migration_distinguishes_a_bridge_from_optional_extras_and_preserves_state() {
    let atlas = Atlas::new(catalog()).unwrap();
    let mut old = Progress {
        guide_version: 1,
        stage: 1,
        allocated: ids(&[7, 3, 9]),
        checked: vec!["0:0".into()],
        skills: vec![skill("Spark", &[])],
        ..progress()
    };
    old.inventory.intelligence = Some(23);
    let preview = atlas.guidance(&old);
    assert_eq!(preview.regular.completed, 2);
    assert_eq!(preview.migration.stage, 0);
    assert_eq!(preview.migration.retained, ids(&[3]));
    assert_eq!(preview.migration.extra, ids(&[7, 9]));
    assert_eq!(preview.migration.missing, ids(&[2]));
    assert_eq!(preview.migration.connectors, ids(&[2]));
    assert_eq!(preview.migration.refunds, ids(&[9]));

    let mut switched = Progress {
        guide_version: 2,
        stage: preview.migration.stage,
        ..old.clone()
    };
    edit(&atlas, Some(&old), &switched).unwrap();
    assert_eq!(atlas.guidance(&switched).regular.next, ids(&[2]));
    edit(&atlas, Some(&switched), &old).unwrap();
    switched.stage = 1;
    assert!(edit(&atlas, Some(&old), &switched)
        .unwrap_err()
        .contains("Switch guides separately"));
    switched.stage = 0;
    switched.checked.clear();
    assert!(edit(&atlas, Some(&old), &switched)
        .unwrap_err()
        .contains("Switch guides separately"));
    assert!(edit(&atlas, None, &old)
        .unwrap_err()
        .contains("current guide"));
}

#[test]
fn actual_legacy_boundaries_preview_the_new_route_without_merging_it() {
    let atlas = Atlas::embedded().unwrap();
    let catalog = atlas.catalog();
    for count in [5, 6, 26] {
        let old = Progress {
            guide_version: 1,
            allocated: catalog.legacy_route[..count].to_vec(),
            level: 90,
            checked: vec!["0:0".into()],
            ..progress()
        };
        let advice = atlas.guidance(&old);
        assert_eq!(advice.regular.total, 26);
        assert_eq!(advice.regular.completed, count as u32);
        assert_eq!(
            advice.migration.retained.len(),
            if count == 26 {
                17
            } else {
                5 + (count == 6) as usize
            }
        );
        assert_eq!(
            advice.migration.extra.len(),
            if count == 26 { 9 } else { 0 }
        );
        let mut new = old.clone();
        new.guide_version = 2;
        edit(atlas, Some(&old), &new).unwrap();
        let next = atlas.guidance(&new);
        assert_eq!(next.regular.spent, count as u32);
        assert_eq!(next.regular.total, 89);
        assert_eq!(new.allocated, old.allocated);
        assert_eq!(new.checked, old.checked);
        if count < 26 {
            assert_eq!(next.target_id, Some(NodeId(22314)));
        }
    }
}

#[test]
fn every_ascendancy_pair_requires_confirmed_points_from_its_own_track() {
    let atlas = Atlas::embedded().unwrap();
    let route = &atlas.catalog().ascendancy.route;
    let mut state = Progress {
        level: 100,
        ..progress()
    };
    assert!(atlas
        .guidance(&state)
        .ascendancy
        .blocked
        .contains("Trial progress is unconfirmed"));
    for (i, &id) in route.iter().enumerate() {
        let mut next = state.clone();
        next.ascendancy.push(id);
        if i % 2 == 0 {
            assert!(edit(atlas, Some(&state), &next)
                .unwrap_err()
                .contains("Not enough confirmed Ascendancy"));
            next.trials = Some((i / 2 + 1) as u32);
            state.trials = next.trials;
        }
        let advice = atlas.guidance(&state);
        assert_eq!(advice.destination, "ascendancy");
        assert_eq!(advice.target_id, Some(id));
        if i >= 6 {
            assert!(advice.reason.contains("Mana"));
        }
        edit(atlas, Some(&state), &next).unwrap();
        state = next;
        assert_eq!(atlas.guidance(&state).regular.budget, 99);
    }
    assert_eq!(atlas.guidance(&state).ascendancy.completed, 8);
    state.trials = Some(5);
    assert!(atlas.validate_progress(&state).is_err());

    state.trials = Some(4);
    for invalid in [
        vec![54447],
        vec![40721],
        vec![4739],
        vec![7246],
        vec![64789, 64789],
    ] {
        state.ascendancy = invalid.into_iter().map(NodeId).collect();
        assert!(atlas.validate_progress(&state).is_err());
    }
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
