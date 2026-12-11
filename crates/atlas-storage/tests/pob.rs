use atlas_storage::{PobDirectory, PobSession, Progress, Store};
use std::fs;
use tempfile::tempdir;

fn xml(level: u32) -> String {
    format!(
        r#"<PathOfBuilding2><Build className="Sorceress" level="{level}"><PlayerStat stat="Life" value="300"/></Build><Tree><Spec treeVersion="1_0" nodes="54447,4739"/></Tree><Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true"><Gem nameSpec="Spark" level="3"/></Skill></SkillSet></Skills><Notes>not-for-atlas</Notes></PathOfBuilding2>"#
    )
}

#[test]
fn discover_only_builds_and_refuse_escape_paths() {
    let temp = tempdir().unwrap();
    let root = temp.path().join("Builds");
    let dir = PobDirectory::new(root.clone());
    assert!(dir.list().unwrap().is_empty());
    fs::create_dir_all(root.join("Act 1")).unwrap();
    fs::write(root.join("Act 1/Sør.XML"), xml(12)).unwrap();
    fs::write(root.join("backup.xml.bak"), "broken").unwrap();
    fs::write(temp.path().join("Outside.xml"), xml(28)).unwrap();
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(temp.path(), root.join("alias")).unwrap();
        std::os::unix::fs::symlink(temp.path().join("Outside.xml"), root.join("outside.xml"))
            .unwrap();
    }
    let list = dir.list().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].key, "Act 1/Sør.XML");
    let mut store = Store::open(&temp.path().join("atlas.sqlite")).unwrap();
    store
        .save(Progress {
            name: "Vesper".into(),
            level: 1,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(
        dir.preview(&store, &list[0].key).unwrap().0.snapshot.level,
        12
    );
    for key in [
        "../Outside.xml",
        "..\\Outside.xml",
        "/Outside.xml",
        "C:/Outside.xml",
        "alias/Outside.xml",
        "outside.xml",
        "Act 1/Sør.XML:stream.xml",
        "backup.xml.bak",
    ] {
        assert!(dir.preview(&store, key).is_err(), "{key}");
    }
    fs::File::create(root.join("large.xml"))
        .unwrap()
        .set_len(4 * 1024 * 1024 + 1)
        .unwrap();
    assert!(dir
        .preview(&store, "large.xml")
        .unwrap_err()
        .contains("4 MiB"));
}

#[test]
fn watcher_coalesces_saves_and_does_not_change_the_planner_or_inbox() {
    let temp = tempdir().unwrap();
    let path = temp.path().join("atlas.sqlite");
    let mut store = Store::open(&path).unwrap();
    let progress = store
        .save(Progress {
            name: "Vesper".into(),
            level: 1,
            ..Default::default()
        })
        .unwrap();
    let change =
        serde_json::from_value(serde_json::json!({"level":12,"baseRevision":progress.revision}))
            .unwrap();
    let proposal = store.queue(&change).unwrap();
    let reader = Store::open_read_only(&path).unwrap();
    let key = "Night.xml";
    let file = temp.path().join(key);
    let mut session = PobSession::new(PobDirectory::new(temp.path().into()), store);
    fs::write(&file, xml(11)).unwrap();
    let preview = session.command("preview", key, "").unwrap();
    fs::write(&file, xml(12)).unwrap();
    assert!(session
        .command("link", key, preview["token"].as_str().unwrap())
        .is_err());
    assert!(reader.pob_report().unwrap().is_none());
    let preview = session.command("preview", key, "").unwrap();
    session
        .command("link", key, preview["token"].as_str().unwrap())
        .unwrap();
    assert!(!session.poll());
    assert!(!session.poll());
    let current = || reader.pob_report().unwrap().unwrap();
    let generation = current().generation;
    assert_eq!(current().snapshot.level, 12);
    fs::write(&file, "<PathOfBuilding2>").unwrap();
    assert!(!session.poll());
    assert!(session.poll());
    assert!(current().error.is_some());
    assert_eq!(current().generation, generation);
    assert_eq!(current().snapshot.level, 12);
    fs::remove_file(&file).unwrap();
    session.poll();
    assert!(current().error.unwrap().contains("unavailable"));
    fs::write(&file, xml(19)).unwrap();
    assert!(!session.poll());
    assert!(session.poll());
    assert!(current().error.is_none());
    assert_eq!(current().snapshot.level, 19);
    assert_eq!(current().generation, generation + 1);
    assert_eq!(reader.load().unwrap().unwrap(), progress);
    assert_eq!(reader.pending().unwrap().unwrap().id, proposal.id);
    assert!(!fs::read(&path)
        .unwrap()
        .windows(13)
        .any(|v| v == b"not-for-atlas"));
    session.command("unlink", "", "").unwrap();
    fs::write(&file, xml(23)).unwrap();
    assert!(!session.poll());
    assert!(reader.pob_report().unwrap().is_none());
    assert_eq!(fs::read_to_string(file).unwrap(), xml(23));
}
