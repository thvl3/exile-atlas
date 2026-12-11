use atlas_storage::{Progress, Store};
use rusqlite::Connection;
use std::sync::{Arc, Barrier};
use std::thread;
use tempfile::tempdir;

fn progress(name: &str) -> Progress {
    Progress {
        revision: 0,
        name: name.into(),
        level: 1,
        allocated: vec![],
        stage: 0,
        checked: vec![],
        skills: vec![],
    }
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
    state.allocated = store.catalog().route.clone();
    assert!(!state.allocated.is_empty());
    state.allocated.reverse();
    let saved = store.save(state.clone()).unwrap();
    state.revision = 1;
    assert_eq!(saved, state);
    drop(store);

    let mut store = Store::open(&path).unwrap();
    assert_eq!(store.load().unwrap(), Some(state.clone()));
    state.level = 2;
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
