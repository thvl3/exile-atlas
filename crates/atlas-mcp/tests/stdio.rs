use atlas_core::{NodeId, Progress, Skill};
use atlas_storage::Store;
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc::{self, Receiver},
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const RING: &str = "Item Class: Rings\nRarity: Rare\nWrath Eye\nPrismatic Ring\n--------\nRequires: Level 56\n--------\nItem Level: 75\n--------\n+10% to all Elemental Resistances (implicit)\n--------\n+35% to Lightning Resistance";

struct TestDirectory(PathBuf);

impl TestDirectory {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "atlas-mcp-{}-{stamp}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn database(&self) -> PathBuf {
        self.0.join("atlas.sqlite")
    }
}

impl Drop for TestDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct Client {
    process: Child,
    input: ChildStdin,
    output: Receiver<String>,
    next_id: u32,
}

impl Client {
    fn new(database: &Path, proposals: bool) -> Self {
        let mut command = Command::new(env!("CARGO_BIN_EXE_atlas-mcp"));
        command.arg("--database").arg(database);
        if proposals {
            command.arg("--allow-proposals");
        }
        let mut process = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let input = process.stdin.take().unwrap();
        let stdout = process.stdout.take().unwrap();
        let (send, output) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else {
                    break;
                };
                if send.send(line).is_err() {
                    break;
                }
            }
        });
        Self {
            process,
            input,
            output,
            next_id: 1,
        }
    }

    fn raw(&mut self, bytes: &[u8]) {
        self.input.write_all(bytes).unwrap();
        self.input.write_all(b"\n").unwrap();
        self.input.flush().unwrap();
    }

    fn send(&mut self, value: Value) {
        self.raw(value.to_string().as_bytes());
    }

    fn receive(&self) -> Value {
        let line = self
            .output
            .recv_timeout(Duration::from_secs(5))
            .expect("server must flush each JSON-RPC reply");
        serde_json::from_str(&line).unwrap_or_else(|_| panic!("not a JSON-RPC reply: {line}"))
    }

    fn request(&mut self, method: &str, params: Value) -> Value {
        let id = self.next_id;
        self.next_id += 1;
        self.send(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }));
        let reply = self.receive();
        assert_eq!(reply["jsonrpc"], "2.0");
        assert_eq!(reply["id"], id);
        reply
    }

    fn initialize(&mut self, version: &str) -> Value {
        let reply = self.request(
            "initialize",
            json!({
                "protocolVersion": version,
                "capabilities": {},
                "clientInfo": { "name": "atlas-mcp stdio tests", "version": "1" },
            }),
        );
        assert_eq!(reply["result"]["protocolVersion"], version);
        self.send(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));
        reply
    }

    fn call(&mut self, name: &str, arguments: Value) -> Value {
        self.request(
            "tools/call",
            json!({ "name": name, "arguments": arguments }),
        )
    }

    fn data(&mut self, name: &str, arguments: Value) -> Value {
        let reply = self.call(name, arguments);
        assert_eq!(reply["result"]["isError"], false, "{reply}");
        reply["result"]["structuredContent"].clone()
    }
}

impl Drop for Client {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}

fn create_character(path: &Path) -> (Store, Progress) {
    let mut store = Store::open(path).unwrap();
    let saved = store
        .save(Progress {
            name: "Vesper".into(),
            ..Progress::default()
        })
        .unwrap();
    (store, saved)
}

#[test]
fn read_only_session_lists_tools_and_never_creates_storage() {
    let directory = TestDirectory::new();
    let path = directory.database();
    let mut client = Client::new(&path, false);
    let initialized = client.initialize("2025-06-18");
    assert_eq!(
        initialized["result"]["serverInfo"]["version"],
        env!("CARGO_PKG_VERSION")
    );
    let instructions = initialized["result"]["instructions"].as_str().unwrap();
    assert!(
        instructions.contains("does not read the running game")
            && instructions.contains("desktop UI")
    );
    let list = client.request("tools/list", json!({}));
    let tools = list["result"]["tools"].as_array().unwrap();
    let names: Vec<_> = tools
        .iter()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [
            "get_character",
            "get_pob_snapshot",
            "get_active_build",
            "get_next_action",
            "get_passive_tree",
            "find_passive_path",
            "get_gem_loadout",
            "get_inventory",
            "compare_to_target",
            "recommend_upgrades",
            "preview_build_change",
        ]
    );
    assert!(tools
        .iter()
        .all(|tool| tool["annotations"]["readOnlyHint"] == true
            && tool["inputSchema"]["type"] == "object"));
    assert_eq!(
        client.call("apply_build_change", json!({"baseRevision":1, "level":2}))["error"]["code"],
        -32602
    );
    let missing = client.call("get_character", json!({}));
    assert_eq!(missing["result"]["isError"], true);
    assert!(!missing.to_string().contains("atlas.sqlite"));
    assert!(!path.exists());

    let missing_pob = client.call("get_pob_snapshot", json!({}));
    assert_eq!(missing_pob["result"]["isError"], true);
    assert!(!missing_pob.to_string().contains("atlas.sqlite"));
    assert!(!path.exists());

    // An already-running server must see the first save without restarting.
    let (_store, saved) = create_character(&path);
    assert_eq!(
        client.data("get_character", json!({}))["revision"],
        saved.revision
    );
    let advice = client.data("get_next_action", json!({}));
    assert_eq!(
        advice["data"]["action"],
        "Take Spark from the starting chest"
    );
}

#[test]
fn stdio_recovers_from_bad_frames_and_supports_legacy_text_clients() {
    let directory = TestDirectory::new();
    let path = directory.database();
    let (_store, saved) = create_character(&path);
    let mut client = Client::new(&path, false);
    client.raw(b"{malformed");
    assert_eq!(client.receive()["error"]["code"], -32700);
    client.raw(&vec![b' '; 80 * 1024]);
    assert_eq!(client.receive()["error"]["code"], -32700);
    client.initialize("2024-11-05");
    client.send(json!({ "jsonrpc": "2.0", "id": "ping", "method": "ping" }));
    assert_eq!(
        client.receive(),
        json!({ "jsonrpc": "2.0", "id": "ping", "result": {} })
    );
    let reply = client.request("tools/call", json!({"name": "get_character"}));
    assert_eq!(reply["result"]["isError"], false);
    assert!(reply["result"].get("structuredContent").is_none());
    let text = reply["result"]["content"][0]["text"].as_str().unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(text).unwrap()["revision"],
        saved.revision
    );
    assert_eq!(
        client.request("resources/list", json!({}))["error"]["code"],
        -32601
    );
}

#[test]
fn reads_actual_records_and_returns_paginated_catalog_and_comparison() {
    let directory = TestDirectory::new();
    let path = directory.database();
    let (mut store, mut saved) = create_character(&path);
    saved.level = 56;
    saved.allocated.push(NodeId(4739));
    saved.skills.push(Skill {
        name: "Spark".into(),
        supports: vec![],
    });
    saved.inventory.skill_gems.insert("3".into(), 2);
    saved.equipment.insert("Ring1".into(), RING.into());
    let saved = store.save(saved).unwrap();
    drop(store);

    let mut client = Client::new(&path, false);
    client.initialize("2025-11-25");
    let character = client.data("get_character", json!({}));
    assert_eq!(character["revision"], saved.revision);
    assert_eq!(character["data"]["level"], 56);
    assert!(character["data"]["confirmedQuestPoints"].is_null());
    assert!(!character.to_string().contains("Wrath Eye"));
    assert_eq!(
        client.data("get_active_build", json!({}))["data"]["name"],
        "Arc Stormweaver"
    );
    assert_eq!(
        client.data("get_next_action", json!({}))["data"]["source"],
        "levelingGuide"
    );
    assert_eq!(
        client.data("get_gem_loadout", json!({}))["data"]["recordedSkills"][0]["name"],
        "Spark"
    );
    let inventory = client.data("get_inventory", json!({}));
    assert_eq!(
        inventory["data"]["recordedGemInventory"]["skillGems"]["3"],
        2
    );
    assert_eq!(
        inventory["data"]["recordedEquipment"][0]["item"]["name"],
        "Wrath Eye"
    );
    assert!(!inventory.to_string().contains("Item Class: Rings"));
    let ring = client.data("get_inventory", json!({"slot":"Ring1"}));
    assert!(ring["data"]["recordedItem"]["modifiers"]["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|value| value == "+35% to Lightning Resistance"));
    assert!(
        client.data("get_inventory", json!({"slot":"Ring2"}))["data"]["recordedItem"].is_null()
    );

    let exact = client.data("get_passive_tree", json!({"query":"4739"}));
    assert_eq!(exact["data"]["total"], 1);
    assert_eq!(exact["data"]["items"][0]["allocated"], true);
    let first = client.data("get_passive_tree", json!({"query":"LIGHTNING","limit":1}));
    assert_eq!(first["data"]["nextOffset"], 1);
    let second = client.data(
        "get_passive_tree",
        json!({"query":"lightning","limit":1,"offset":1}),
    );
    assert_eq!(first["data"]["total"], second["data"]["total"]);
    assert_ne!(
        first["data"]["items"][0]["id"],
        second["data"]["items"][0]["id"]
    );
    assert_eq!(
        client.call("get_passive_tree", json!({"limit":51}))["result"]["isError"],
        true
    );
    let connector = client.data("find_passive_path", json!({"targetId":18845}));
    assert_eq!(connector["data"]["nodesToAllocateInOrder"], json!([18845]));
    assert_eq!(connector["data"]["topologyOnly"], true);

    let compare = client.data("compare_to_target", json!({"limit":1}));
    assert_eq!(compare["data"]["comparisonSource"], "guide");
    assert_eq!(compare["data"]["differences"]["nextOffset"], 1);
    let next = client.data("compare_to_target", json!({"limit":1,"offset":1}));
    assert_ne!(
        compare["data"]["differences"]["items"][0],
        next["data"]["differences"]["items"][0]
    );
    let upgrades = client.data("recommend_upgrades", json!({"limit":1}));
    assert_eq!(
        upgrades["data"]["comparisonPriorities"]["items"][0],
        compare["data"]["differences"]["items"][0]
    );

    let mut store = Store::open(&path).unwrap();
    let mut record = store.load().unwrap().unwrap();
    record.target = Some(
        json!({
            "version": 1,
            "name": "Native spell target",
            "author": "private-fixture-author",
            "description": "private-fixture-description",
            "link": "https://example.invalid/private-fixture-link",
            "ascendancy": "Sorceress1",
            "passives": [{"id":"spells18", "additional_text":"private-fixture-note"}],
            "skills": ["Metadata/Items/Gems/SkillGemArc"],
        })
        .to_string(),
    );
    let new = store.save(record).unwrap();
    drop(store);

    let guide = client.data("get_active_build", json!({}));
    assert_eq!(guide["revision"], new.revision);
    assert_eq!(guide["data"]["name"], "Arc Stormweaver");
    assert_eq!(guide["data"]["hasSeparateComparisonTarget"], true);
    let review = client.data("compare_to_target", json!({}));
    assert_eq!(review["data"]["comparisonSource"], "native");
    assert_eq!(review["data"]["name"], "Native spell target");
    assert_eq!(
        review["data"]["importedTargetSummary"]["ascendancy"],
        "Stormweaver"
    );
    assert!(!review.to_string().contains("private-fixture-"));
    let preview = client.data(
        "preview_build_change",
        json!({"baseRevision":new.revision,"level":57}),
    );
    assert!(!preview.to_string().contains("Native spell target"));
    assert!(!preview.to_string().contains("Wrath Eye"));
}

#[test]
fn paginates_linked_pob_without_changing_manual_progress_and_reads_refreshes() {
    fn pob_xml(level: u32, life: u32) -> String {
        format!(
            r#"<PathOfBuilding2>
                <Build className="Ranger" level="{level}" accountName="private-fixture-account">
                    <PlayerStat stat="Life" value="{life}"/>
                </Build>
                <Tree><Spec treeVersion="0_5" nodes="123,456"/></Tree>
                <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true">
                    <Gem nameSpec="Spark" level="3"/>
                </Skill></SkillSet></Skills>
                <Notes>private-fixture-note</Notes>
            </PathOfBuilding2>"#
        )
    }

    let directory = TestDirectory::new();
    let path = directory.database();
    let (mut store, saved) = create_character(&path);
    let mut client = Client::new(&path, false);
    client.initialize("2025-11-25");
    let detached = client.data("get_pob_snapshot", json!({}));
    assert_eq!(detached["data"]["state"], "unlinked");
    assert!(detached["data"]["generation"].is_null());
    assert!(client.data("get_character", json!({}))["data"]
        .get("linkedPob")
        .is_none());

    let key = "private-fixture-key.xml";
    store.save_pob(key, 1000, &pob_xml(12, 300)).unwrap();
    let linked = client.data("get_pob_snapshot", json!({}));
    let summary = &linked["data"];
    assert_eq!(linked["revision"], saved.revision);
    assert_eq!(summary["source"], "pathOfBuilding");
    assert_eq!(summary["state"], "synced");
    assert_eq!(summary["savedAt"], 1000);
    assert!(summary["syncedAt"].as_u64().unwrap() >= 1000);
    let generation = summary["generation"].as_u64().unwrap();
    assert_eq!(summary["level"], 12);
    assert_eq!(summary["className"], "Ranger");
    assert_eq!(summary["treeVersion"], "0_5");
    assert_eq!(summary["counts"]["nodes"], 2);
    assert_eq!(summary["counts"]["groups"], 1);
    assert!(!linked.to_string().contains("private-fixture-"));

    let first = client.data("get_pob_snapshot", json!({"section":"nodes","limit":1}));
    assert_eq!(first["data"]["page"]["items"], json!([123]));
    assert_eq!(first["data"]["page"]["nextOffset"], 1);
    let second = client.data(
        "get_pob_snapshot",
        json!({"section":"nodes","limit":1,"offset":first["data"]["page"]["nextOffset"]}),
    );
    assert_eq!(first["data"]["generation"], second["data"]["generation"]);
    assert_eq!(second["data"]["page"]["items"], json!([456]));
    assert!(second["data"]["page"]["nextOffset"].is_null());
    let unverified = client.data("get_pob_snapshot", json!({"section":"unknownNodes"}));
    assert_eq!(unverified["data"]["page"]["total"], 2);
    let conflicts = client.data("get_pob_snapshot", json!({"section":"conflicts","limit":1}));
    assert!(conflicts["data"]["page"]["total"].as_u64().unwrap() > 0);

    let stats = client.data("get_pob_snapshot", json!({"section":"stats"}));
    assert_eq!(stats["data"]["statSource"], "pathOfBuildingCalculations");
    assert_eq!(
        stats["data"]["page"]["items"],
        json!([{"name":"Life","value":300.0}])
    );
    let groups = client.data("get_pob_snapshot", json!({"section":"groups"}));
    assert_eq!(groups["data"]["page"]["items"][0]["gemCount"], 1);
    let gems = client.data(
        "get_pob_snapshot",
        json!({"section":"groupGems","index":groups["data"]["page"]["items"][0]["index"]}),
    );
    let gem = &gems["data"]["page"]["items"][0];
    assert_eq!(gem["name"], "Spark");
    assert_eq!(gem["level"], 3);
    assert!(gem["quality"].is_null());

    for invalid in [
        json!({"section":"nodes","limit":21}),
        json!({"section":"nodes","offset":-1}),
        json!({"section":"nodes","path":"not-accepted"}),
        json!({"section":"groupGems"}),
        json!({"section":"groupGems","index":1}),
    ] {
        let rejected = client.call("get_pob_snapshot", invalid);
        assert_eq!(rejected["result"]["isError"], true);
    }

    assert!(store
        .set_pob_error(key, "private-fixture-refresh-error")
        .unwrap());
    let stale = client.data("get_pob_snapshot", json!({}));
    assert_eq!(stale["data"]["state"], "stale");
    assert!(stale["data"]["advice"].is_null());
    assert_eq!(stale["data"]["level"], 12);
    assert_eq!(stale["data"]["savedAt"], 1000);
    assert_eq!(stale["data"]["syncedAt"], summary["syncedAt"]);
    assert!(!stale.to_string().contains("private-fixture-"));

    store.save_pob(key, 2000, &pob_xml(24, 550)).unwrap();
    let refreshed = client.data("get_pob_snapshot", json!({"section":"stats"}));
    let new_summary = &refreshed["data"];
    assert_eq!(new_summary["state"], "synced");
    assert_eq!(new_summary["savedAt"], 2000);
    assert!(new_summary["generation"].as_u64().unwrap() > generation);
    assert!(new_summary["error"].is_null());
    assert_eq!(
        new_summary["page"]["items"],
        json!([{"name":"Life","value":550.0}])
    );

    let character = client.data("get_character", json!({}));
    assert_eq!(character["data"]["level"], saved.level);
    assert_eq!(character["data"]["linkedPob"]["level"], 24);
    let guide = client.data("get_next_action", json!({}));
    assert_eq!(guide["data"]["source"], "levelingGuide");
    let comparison = client.data("compare_to_target", json!({}));
    assert_eq!(comparison["data"]["comparisonSource"], "guide");
    let upgrades = client.data("recommend_upgrades", json!({}));
    for result in [character, guide, comparison, upgrades] {
        assert_eq!(result["revision"], saved.revision);
        let pob = &result["data"]["linkedPob"];
        assert_eq!(pob["generation"], new_summary["generation"]);
        assert_eq!(pob["advice"], new_summary["advice"]);
    }
    assert_eq!(store.load().unwrap().unwrap().revision, saved.revision);
    assert!(store.pending().unwrap().is_none());

    store.unlink_pob().unwrap();
    let detached = client.data("get_pob_snapshot", json!({}));
    assert_eq!(detached["data"]["state"], "unlinked");
    assert!(detached["data"].get("advice").is_none());
}

#[test]
fn preview_and_queue_never_save_progress_and_recheck_live_revisions() {
    let directory = TestDirectory::new();
    let path = directory.database();
    let (mut store, mut saved) = create_character(&path);
    let mut client = Client::new(&path, true);
    client.initialize("2025-11-25");
    let tools = client.request("tools/list", json!({}));
    let queue = tools["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .find(|tool| tool["name"] == "apply_build_change")
        .unwrap();
    assert_eq!(queue["annotations"]["readOnlyHint"], false);
    assert_eq!(queue["inputSchema"]["required"], json!(["baseRevision"]));

    let old = json!({"baseRevision":saved.revision,"level":10});
    let preview = client.data("preview_build_change", old.clone());
    assert_eq!(preview["revision"], saved.revision);
    assert_eq!(preview["data"]["changes"][0]["after"], "10");
    assert!(store.pending().unwrap().is_none());
    assert_eq!(store.load().unwrap().unwrap().level, 1);

    saved.level = 3;
    let saved = store.save(saved).unwrap();
    assert_eq!(
        client.data("get_character", json!({}))["revision"],
        saved.revision
    );
    assert_eq!(
        client.call("preview_build_change", old.clone())["result"]["isError"],
        true
    );
    assert_eq!(
        client.call("apply_build_change", old)["result"]["isError"],
        true
    );
    assert!(store.pending().unwrap().is_none());
    assert_eq!(
        client.call(
            "apply_build_change",
            json!({"baseRevision":saved.revision,"level":10,"equipment":{}})
        )["result"]["isError"],
        true
    );
    assert!(store.pending().unwrap().is_none());

    let queued = client.data(
        "apply_build_change",
        json!({"baseRevision":saved.revision,"level":10}),
    );
    let pending = store.pending().unwrap().unwrap();
    assert_eq!(queued["data"]["proposalId"], pending.id);
    assert_eq!(queued["data"]["status"], "awaitingDesktopApproval");
    assert_eq!(pending.preview.next.level, 10);
    assert_eq!(store.load().unwrap().unwrap().level, 3);
    assert_eq!(
        client.call(
            "apply_build_change",
            json!({"baseRevision":saved.revision,"level":11})
        )["result"]["isError"],
        true
    );
    assert_eq!(store.pending().unwrap().unwrap().id, pending.id);
    let approved = store.approve(&pending.id, saved.revision).unwrap();
    let read_back = client.data("get_character", json!({}));
    assert_eq!(read_back["revision"], approved.revision);
    assert_eq!(read_back["data"]["level"], 10);
}
