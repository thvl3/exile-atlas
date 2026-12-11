use atlas_import::Change;
use atlas_storage::{NodeId, Progress, Store};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use std::sync::{Arc, Barrier};
use std::thread;
use tempfile::tempdir;

fn progress(name: &str) -> Progress {
    Progress {
        name: name.into(),
        level: 1,
        ..Progress::default()
    }
}

// The reviewed 26-point route and SQL layout, not whatever the current catalog recommends.
const LEGACY_ROUTE: [u32; 26] = [
    4739, 18845, 55807, 6686, 51184, 29502, 36302, 22314, 22821, 3823, 3242, 59636, 47307, 2254,
    14666, 9642, 47555, 39886, 56935, 57710, 4456, 4776, 14363, 61338, 51968, 51335,
];

fn seed_legacy(path: &Path, allocated: &[u32], stage: usize) -> Value {
    let payload = json!({
        "revision": 7,
        "name": "Vesper of Clearfell",
        "level": 1,
        "allocated": allocated,
        "stage": stage,
        "checked": ["1:1", "0:0", "7:0"],
        "skills": [{"name": "Spark", "supports": ["Pierce I"]}]
    });
    let connection = Connection::open(path).unwrap();
    connection
        .execute_batch(
            "CREATE TABLE progress (
                 id INTEGER PRIMARY KEY CHECK (id = 1),
                 catalog_version TEXT NOT NULL,
                 catalog_build TEXT NOT NULL,
                 payload TEXT NOT NULL
             ) STRICT;",
        )
        .unwrap();
    connection
        .execute(
            "INSERT INTO progress VALUES (1, '1.0.0', 'Arc Stormweaver', ?1)",
            [payload.to_string()],
        )
        .unwrap();
    payload
}

fn saved_payload(path: &Path) -> String {
    Connection::open(path)
        .unwrap()
        .query_row("SELECT payload FROM progress WHERE id = 1", [], |row| {
            row.get(0)
        })
        .unwrap()
}

#[test]
fn round_trip_retains_valid_passives_and_monotonic_revisions() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("progress.sqlite3");
    let mut store = Store::open(&path).unwrap();
    assert_eq!(store.load().unwrap(), None);

    let mut state = progress("Lightning");
    state.revision = 1;
    assert!(store.save(state.clone()).unwrap_err().contains("conflict"));
    assert_eq!(store.load().unwrap(), None);

    state.revision = 0;
    state.level = 3;
    state.allocated = vec![NodeId(4739), NodeId(18845)];
    let saved = store.save(state.clone()).unwrap();
    state.revision = 1;
    assert_eq!(saved, state);
    drop(store);

    let mut store = Store::open(&path).unwrap();
    assert_eq!(store.load().unwrap(), Some(state.clone()));
    state.level = 4;
    let saved = store.save(state.clone()).unwrap();
    state.revision = 2;
    assert_eq!(saved, state);
    drop(store);
    assert_eq!(Store::open(&path).unwrap().load().unwrap(), Some(state));
}

#[test]
fn invalid_updates_do_not_replace_progress_or_consume_revisions() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("progress.sqlite3");
    let mut store = Store::open(&path).unwrap();
    let saved = store.save(progress("Sorceress")).unwrap();
    let mut updated = saved.clone();
    updated.allocated.push(store.catalog().start);
    assert!(store.save(updated).is_err());
    assert_eq!(store.load().unwrap(), Some(saved.clone()));
    assert_eq!(store.save(saved).unwrap().revision, 2);
}

#[test]
fn saves_cannot_be_loaded_or_replaced_by_a_different_version_or_build() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("progress.sqlite3");
    let mut store = Store::open(&path).unwrap();
    let saved = store.save(progress("Sorceress")).unwrap();
    let version = store.catalog().version.clone();
    let build = store.catalog().build.clone();
    let connection = Connection::open(&path).unwrap();

    for (version, build) in [("0.0.0", build.as_str()), (version.as_str(), "Other build")] {
        connection
            .execute(
                "UPDATE progress SET catalog_version = ?1, catalog_build = ?2",
                [version, build],
            )
            .unwrap();
        assert!(store.load().unwrap_err().contains("Catalog mismatch"));
        let mut updated = saved.clone();
        updated.name = "New character".into();
        assert!(store
            .save(updated)
            .unwrap_err()
            .contains("Catalog mismatch"));
    }

    connection
        .execute(
            "UPDATE progress SET catalog_version = ?1, catalog_build = ?2",
            [&version, &build],
        )
        .unwrap();
    assert_eq!(store.load().unwrap(), Some(saved));
}

#[test]
fn legacy_profiles_keep_their_data_when_migration_is_cancelled_or_accepted() {
    for (count, extras, old_stage, new_stage) in [
        (5, &[][..], 1, 0),
        (6, &[][..], 2, 1),
        (26, &[][..], 6, 5),
        (6, &[44871, 22419][..], 7, 7),
    ] {
        let directory = tempdir().unwrap();
        let path = directory.path().join("progress.sqlite3");
        let allocated: Vec<_> = LEGACY_ROUTE[..count]
            .iter()
            .chain(extras)
            .copied()
            .collect();
        let payload = seed_legacy(&path, &allocated, old_stage);

        let store = Store::open(&path).unwrap();
        let legacy = store.load().unwrap().unwrap();
        assert_eq!(legacy.guide_version, 1);
        assert_eq!(legacy.stage, old_stage);
        assert_eq!(store.atlas().route(&legacy).len(), 26);
        assert_eq!(
            legacy.allocated,
            allocated.into_iter().map(NodeId).collect::<Vec<_>>()
        );
        assert!(
            legacy.choices.is_empty(),
            "unrecorded legacy attributes stay unresolved"
        );

        let preview = store.atlas().guidance(&legacy).migration;
        assert_eq!(preview.stage, new_stage);
        assert!(!preview.missing.is_empty());
        if !extras.is_empty() {
            assert!(preview.extra.contains(&NodeId(44871)));
        }

        // Cancel (no write), then restart before accepting.
        drop(store);
        assert_eq!(saved_payload(&path), payload.to_string());
        let mut store = Store::open(&path).unwrap();
        assert_eq!(store.load().unwrap(), Some(legacy.clone()));

        // A player may resolve an old choice without switching guides.
        let original = if extras.is_empty() {
            legacy
        } else {
            let mut updated = legacy;
            updated
                .choices
                .insert("22419".into(), "Intelligence".into());
            store.save(updated).unwrap()
        };

        let mut requested = original.clone();
        requested.guide_version = 2;
        requested.stage = preview.stage;
        let mut wrong_stage = requested.clone();
        wrong_stage.stage = (new_stage + 1) % 8;
        assert!(store.save(wrong_stage).is_err());
        let mut mixed_edit = requested.clone();
        mixed_edit.name = "Unexpected rename".into();
        assert!(store.save(mixed_edit).is_err());
        let mut mixed_import = requested.clone();
        mixed_import.target = Some(r#"{"name":"Comparison target"}"#.into());
        assert!(store
            .save(mixed_import)
            .unwrap_err()
            .contains("Switch guides separately"));
        assert_eq!(store.load().unwrap(), Some(original.clone()));

        let saved = store.save(requested.clone()).unwrap();
        requested.revision += 1;
        assert_eq!(saved, requested);
        assert_eq!(store.atlas().route(&saved).len(), 89);
        drop(store);

        let persisted: Value = serde_json::from_str(&saved_payload(&path)).unwrap();
        for field in ["name", "level", "allocated", "checked", "skills"] {
            assert_eq!(persisted[field], payload[field], "legacy field {field}");
        }
        assert_eq!(persisted["guideVersion"], json!(2));
        assert_eq!(persisted["stage"], json!(new_stage));
        let restarted = Store::open(&path).unwrap().load().unwrap().unwrap();
        assert_eq!(restarted, saved);
    }
}

#[test]
fn unordered_legacy_allocations_are_reconstructed_without_an_implicit_write() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("progress.sqlite3");
    // 44871 and 4739 are both adjacent to the root; prefer their order in the save.
    let payload = seed_legacy(&path, &[18845, 44871, 4739], 1);
    let mut store = Store::open(&path).unwrap();
    let mut legacy = store.load().unwrap().unwrap();
    assert_eq!(
        legacy.allocated,
        [NodeId(44871), NodeId(4739), NodeId(18845)]
    );
    assert_eq!(saved_payload(&path), payload.to_string());

    legacy.stage = store.atlas().guidance(&legacy).migration.stage;
    legacy.guide_version = 2;
    let saved = store.save(legacy).unwrap();
    drop(store);
    assert_eq!(Store::open(&path).unwrap().load().unwrap(), Some(saved));
}

#[test]
fn failed_migration_rolls_back_the_payload_and_revision() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("progress.sqlite3");
    let payload = seed_legacy(&path, &LEGACY_ROUTE, 6);
    let connection = Connection::open(&path).unwrap();
    connection
        .execute_batch(
            "CREATE TABLE audit (revision INTEGER);
             CREATE TRIGGER fail_save AFTER UPDATE OF payload ON progress
             BEGIN
                 INSERT INTO audit VALUES (json_extract(new.payload, '$.revision'));
                 SELECT RAISE(FAIL, 'simulated write failure');
             END;",
        )
        .unwrap();

    let mut store = Store::open(&path).unwrap();
    let mut migration = store.load().unwrap().unwrap();
    migration.stage = store.atlas().guidance(&migration).migration.stage;
    migration.guide_version = 2;
    assert!(store
        .save(migration.clone())
        .unwrap_err()
        .contains("simulated write failure"));
    drop(store);
    // RAISE(FAIL) leaves the UPDATE and trigger writes in the transaction. The store must roll back both.
    assert_eq!(saved_payload(&path), payload.to_string());
    let audit_count: u32 = connection
        .query_row("SELECT count(*) FROM audit", [], |row| row.get(0))
        .unwrap();
    assert_eq!(audit_count, 0);

    connection.execute_batch("DROP TRIGGER fail_save;").unwrap();
    let mut store = Store::open(&path).unwrap();
    let saved = store.save(migration.clone()).unwrap();
    migration.revision += 1;
    assert_eq!(saved, migration);
    drop(store);
    assert_eq!(Store::open(&path).unwrap().load().unwrap(), Some(saved));
}

#[test]
fn a_stale_migration_cannot_erase_a_checklist_edit_and_can_be_undone_and_redone() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("progress.sqlite3");
    seed_legacy(&path, &LEGACY_ROUTE[..5], 1);
    let mut first = Store::open(&path).unwrap();
    let mut second = Store::open(&path).unwrap();
    let mut stale_migration = first.load().unwrap().unwrap();
    stale_migration.stage = first.atlas().guidance(&stale_migration).migration.stage;
    stale_migration.guide_version = 2;

    let mut checklist_edit = second.load().unwrap().unwrap();
    checklist_edit.checked.push("0:1".into());
    let edited = second.save(checklist_edit).unwrap();
    assert!(first
        .save(stale_migration)
        .unwrap_err()
        .contains("Revision conflict"));

    let mut migration = first.load().unwrap().unwrap();
    assert_eq!(migration, edited);
    migration.stage = first.atlas().guidance(&migration).migration.stage;
    migration.guide_version = 2;
    let migrated = first.save(migration).unwrap();
    assert_eq!(migrated.stage, 0);

    let mut undo = edited;
    undo.revision = migrated.revision;
    let undone = first.save(undo.clone()).unwrap();
    undo.revision += 1;
    assert_eq!(undone, undo);
    assert_eq!(undone.stage, 1);

    let mut redo = migrated;
    redo.revision = undone.revision;
    let redone = first.save(redo.clone()).unwrap();
    redo.revision += 1;
    assert_eq!(redone, redo);
    assert_eq!(Store::open(&path).unwrap().load().unwrap(), Some(redone));
}

#[test]
fn new_profiles_cannot_start_on_the_legacy_guide() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("progress.sqlite3");
    let mut store = Store::open(&path).unwrap();
    let mut legacy = progress("Sorceress");
    legacy.guide_version = 1;
    assert!(store.save(legacy).is_err());
    assert_eq!(store.load().unwrap(), None);
}

#[test]
fn unknown_guide_versions_cannot_be_loaded_or_overwritten() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("progress.sqlite3");
    let mut store = Store::open(&path).unwrap();
    let saved = store.save(progress("Sorceress")).unwrap();
    Connection::open(&path)
        .unwrap()
        .execute(
            "UPDATE progress SET payload = json_set(payload, '$.guideVersion', 99)",
            [],
        )
        .unwrap();
    let future_payload = saved_payload(&path);
    assert!(store.load().is_err());
    assert!(store.save(saved).is_err());
    assert_eq!(saved_payload(&path), future_payload);
}

#[test]
fn concurrent_saves_with_the_same_revision_cannot_both_succeed() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("progress.sqlite3");
    let mut first = Store::open(&path).unwrap();
    let mut second = Store::open(&path).unwrap();
    let saved = first.save(progress("Sorceress")).unwrap();
    let mut next_a = saved.clone();
    let mut next_b = saved;
    next_a.name = "First update".into();
    next_b.name = "Second update".into();

    let start = Arc::new(Barrier::new(2));
    let start_first = Arc::clone(&start);
    let write_first = thread::spawn(move || {
        start_first.wait();
        first.save(next_a)
    });
    let write_second = thread::spawn(move || {
        start.wait();
        second.save(next_b)
    });
    let (saved, rejected) = match (write_first.join().unwrap(), write_second.join().unwrap()) {
        (Ok(saved), Err(rejected)) | (Err(rejected), Ok(saved)) => (saved, rejected),
        results => panic!("expected one committed update, got {results:?}"),
    };
    assert_eq!(saved.revision, 2);
    assert!(rejected.contains("conflict"));
    assert_eq!(Store::open(&path).unwrap().load().unwrap(), Some(saved));
}

fn level_change(revision: u64, level: u32) -> Change {
    serde_json::from_value(json!({"baseRevision": revision, "level": level})).unwrap()
}

#[test]
fn restricted_stores_neither_create_a_database_nor_initialize_a_legacy_schema() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("progress.sqlite3");
    assert!(Store::open_read_only(&path).is_err());
    assert!(Store::open_for_proposals(&path).is_err());
    assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 0);

    seed_legacy(&path, &[18845, 4739], 1);
    let original_file = fs::read(&path).unwrap();
    let mut read_only = Store::open_read_only(&path).unwrap();
    let mut proposals = Store::open_for_proposals(&path).unwrap();
    let state = read_only.load().unwrap().unwrap();
    assert_eq!(state.allocated, [NodeId(4739), NodeId(18845)]);
    assert_eq!(proposals.load().unwrap(), Some(state.clone()));

    let change = level_change(state.revision, 2);
    assert!(read_only.save(state).is_err());
    assert!(read_only.queue(&change).is_err());
    assert!(proposals.queue(&change).is_err());
    drop(read_only);
    drop(proposals);
    assert_eq!(fs::read(&path).unwrap(), original_file);
    assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
}

#[test]
fn imports_are_validated_on_save_and_load() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("progress.sqlite3");
    let mut store = Store::open(&path).unwrap();
    let mut character = progress("Sorceress");
    character.target = Some(r#"{"name":"Comparison target"}"#.into());
    let saved = store.save(character).unwrap();
    assert_eq!(store.load().unwrap(), Some(saved.clone()));

    let mut malformed_target = saved.clone();
    malformed_target.target = Some("not a build".into());
    assert!(store.save(malformed_target).is_err());
    let mut malformed_item = saved.clone();
    malformed_item
        .equipment
        .insert("Weapon".into(), "not copied equipment".into());
    assert!(store.save(malformed_item).is_err());
    assert_eq!(store.load().unwrap(), Some(saved));

    Connection::open(&path)
        .unwrap()
        .execute(
            "UPDATE progress SET payload = json_set(payload, '$.target', 'not a build')",
            [],
        )
        .unwrap();
    assert!(Store::open_read_only(&path).unwrap().load().is_err());
}

#[test]
fn concurrent_proposals_cannot_replace_each_other_or_save_progress() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("progress.sqlite3");
    let mut desktop = Store::open(&path).unwrap();
    let saved = desktop.save(progress("Sorceress")).unwrap();
    let first = Store::open_for_proposals(&path).unwrap();
    let second = Store::open_for_proposals(&path).unwrap();
    let start = Barrier::new(2);
    let queue = |mut store: Store, level| {
        let change = level_change(saved.revision, level);
        start.wait();
        store.queue(&change)
    };
    let winner = thread::scope(|scope| {
        let a = scope.spawn(|| queue(first, 2));
        let b = scope.spawn(|| queue(second, 3));
        match (a.join().unwrap(), b.join().unwrap()) {
            (Ok(pending), Err(rejected)) | (Err(rejected), Ok(pending)) => {
                assert!(rejected.contains("already pending"));
                pending
            }
            results => panic!("expected one pending proposal, got {results:?}"),
        }
    });

    let original_file = fs::read(&path).unwrap();
    let mut read_only = Store::open_read_only(&path).unwrap();
    let mut proposals = Store::open_for_proposals(&path).unwrap();
    for restricted in [&mut read_only, &mut proposals] {
        assert!(restricted.save(winner.preview.next.clone()).is_err());
        assert!(restricted.dismiss(&winner.id).is_err());
        assert!(restricted.approve(&winner.id, saved.revision).is_err());
        assert_eq!(restricted.load().unwrap(), Some(saved.clone()));
    }
    assert_eq!(read_only.pending().unwrap().unwrap().id, winner.id);
    assert_eq!(fs::read(&path).unwrap(), original_file);
    let pending = desktop.pending().unwrap().unwrap();
    assert_eq!(pending.id, winner.id);
    assert_eq!(pending.preview.next, winner.preview.next);

    assert!(desktop.approve(&winner.id, saved.revision + 1).is_err());
    assert_eq!(desktop.pending().unwrap().unwrap().id, winner.id);
    desktop.dismiss(&winner.id).unwrap();
    let replacement = proposals.queue(&level_change(saved.revision, 4)).unwrap();
    assert_ne!(replacement.id, winner.id);
    assert!(desktop.dismiss(&winner.id).is_err());
    assert!(desktop.approve(&winner.id, saved.revision).is_err());
    let applied = desktop.approve(&replacement.id, saved.revision).unwrap();
    let mut expected = replacement.preview.next;
    expected.revision += 1;
    assert_eq!(applied, expected);
    assert_eq!(read_only.load().unwrap(), Some(expected));
    assert!(read_only.pending().unwrap().is_none());
}

#[test]
fn simultaneous_save_and_approval_cannot_commit_the_same_revision() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("progress.sqlite3");
    let mut approving = Store::open(&path).unwrap();
    let mut editing = Store::open(&path).unwrap();
    let saved = editing.save(progress("Sorceress")).unwrap();
    let change = level_change(saved.revision, 2);
    let pending = approving.queue(&change).unwrap();
    let mut edited = saved;
    edited.name = "Renamed character".into();
    let start = Barrier::new(2);
    let (approved, saved_edit) = thread::scope(|scope| {
        let approve = scope.spawn(|| {
            start.wait();
            approving.approve(&pending.id, pending.preview.revision)
        });
        let save = scope.spawn(|| {
            start.wait();
            editing.save(edited)
        });
        (approve.join().unwrap(), save.join().unwrap())
    });

    let committed = match (approved, saved_edit) {
        (Ok(approved), Err(stale_edit)) => {
            assert!(stale_edit.contains("Revision conflict"));
            approved
        }
        (Err(stale_approval), Ok(saved_edit)) => {
            assert!(stale_approval.contains("no longer pending"));
            saved_edit
        }
        results => panic!("expected one committed revision, got {results:?}"),
    };
    assert_eq!(committed.revision, 2);
    assert_eq!(editing.load().unwrap(), Some(committed));
    assert!(editing.pending().unwrap().is_none());
    assert!(editing
        .queue(&change)
        .unwrap_err()
        .contains("Revision conflict"));
}

#[test]
fn approval_rolls_back_progress_if_the_proposal_cannot_be_cleared() {
    let directory = tempdir().unwrap();
    let path = directory.path().join("progress.sqlite3");
    let mut store = Store::open(&path).unwrap();
    let saved = store.save(progress("Sorceress")).unwrap();
    let pending = store.queue(&level_change(saved.revision, 2)).unwrap();
    let connection = Connection::open(&path).unwrap();
    connection
        .execute_batch(
            "CREATE TRIGGER retain_proposal BEFORE DELETE ON proposals
             BEGIN SELECT RAISE(FAIL, 'could not clear inbox'); END;",
        )
        .unwrap();

    assert!(store
        .approve(&pending.id, saved.revision)
        .unwrap_err()
        .contains("could not clear inbox"));
    assert_eq!(store.load().unwrap(), Some(saved));
    assert_eq!(store.pending().unwrap().unwrap().id, pending.id);
}
