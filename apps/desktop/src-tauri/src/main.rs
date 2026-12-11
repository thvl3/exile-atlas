#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod backdrop;
mod pob;
mod windows;
use atlas_core::{NodeId, Snapshot};
use atlas_storage::{Progress, Store};
use std::sync::{Mutex, MutexGuard};
use tauri::{AppHandle, Emitter, Manager, State};

type Database = Mutex<Result<Store, String>>;

fn lock(db: &Database) -> Result<MutexGuard<'_, Result<Store, String>>, String> {
    db.lock()
        .map_err(|_| "Restart Exile Atlas to reopen storage".to_owned())
}

#[tauri::command]
fn catalog(db: State<Database>) -> Result<tauri::ipc::Response, String> {
    let guard = lock(&db)?;
    let store = guard.as_ref().map_err(Clone::clone)?;
    serde_json::to_string(store.catalog())
        .map(|json| tauri::ipc::Response::new(tauri::ipc::InvokeResponseBody::Json(json)))
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn load(db: State<Database>) -> Result<Option<Snapshot>, String> {
    let guard = lock(&db)?;
    let store = guard.as_ref().map_err(Clone::clone)?;
    Ok(store.load()?.map(|p| store.atlas().snapshot(p)))
}

#[tauri::command]
fn connector(
    db: State<Database>,
    progress: Progress,
    target: NodeId,
) -> Result<Vec<NodeId>, String> {
    let guard = lock(&db)?;
    let atlas = guard.as_ref().map_err(Clone::clone)?.atlas();
    atlas.validate_progress(&progress)?;
    atlas.connector(&progress, target)
}

#[tauri::command]
fn save(
    window: tauri::WebviewWindow,
    db: State<Database>,
    progress: Progress,
) -> Result<Snapshot, String> {
    let saved = {
        let mut guard = lock(&db)?;
        let store = guard.as_mut().map_err(|err| err.clone())?;
        let progress = store.save(progress)?;
        store.atlas().snapshot(progress)
    };
    notify_peer(&window);
    Ok(saved)
}

fn notify_peer(window: &tauri::WebviewWindow) {
    // A closed companion must not turn an already committed save into an error.
    let peer = if window.label() == "main" {
        "companion"
    } else {
        "main"
    };
    let _ = window.emit_to(peer, "progress-changed", ());
}

#[tauri::command]
fn preview_build(text: String) -> Result<atlas_import::Build, String> {
    atlas_import::parse_build(&text)
}

#[tauri::command]
fn preview_item(text: String) -> Result<atlas_import::Item, String> {
    atlas_import::parse_item(&text)
}

#[tauri::command]
fn review(db: State<Database>) -> Result<serde_json::Value, String> {
    lock(&db)?.as_ref().map_err(Clone::clone)?.review()
}

#[tauri::command]
fn proposal_waiting(db: State<Database>) -> Result<bool, String> {
    lock(&db)?
        .as_ref()
        .map_err(Clone::clone)?
        .proposal_waiting()
}

#[tauri::command]
fn dismiss_proposal(
    window: tauri::WebviewWindow,
    db: State<Database>,
    id: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Review assistant changes in the main window".into());
    }
    lock(&db)?.as_mut().map_err(|err| err.clone())?.dismiss(&id)
}

#[tauri::command]
fn approve_proposal(
    window: tauri::WebviewWindow,
    db: State<Database>,
    id: String,
    revision: u64,
) -> Result<Snapshot, String> {
    if window.label() != "main" {
        return Err("Review assistant changes in the main window".into());
    }
    let saved = {
        let mut guard = lock(&db)?;
        let store = guard.as_mut().map_err(|err| err.clone())?;
        let progress = store.approve(&id, revision)?;
        store.atlas().snapshot(progress)
    };
    notify_peer(&window);
    Ok(saved)
}

#[tauri::command]
fn assistant_folder() -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|err| err.to_string())?;
    let folder = exe.parent().ok_or("No installation directory")?;
    if !folder.join("atlas-mcp.exe").is_file() || !folder.join("Connect-ChatGPT.ps1").is_file() {
        return Err("Install the full Windows package to use the assistant tools.".into());
    }
    folder
        .to_str()
        .map(String::from)
        .ok_or_else(|| "Installation path is not UTF-8".into())
}

fn open(app: &AppHandle) -> Result<Store, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // A fixed, separate file supports repeatable installation QA without touching a player's save.
    let isolated = std::env::args_os().any(|arg| arg == "--isolated");
    Store::open(&dir.join(if isolated {
        "isolated.sqlite"
    } else {
        "atlas.sqlite"
    }))
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            app.manage(Mutex::new(open(app.handle())));
            pob::start(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            catalog,
            load,
            save,
            connector,
            pob::pob,
            preview_build,
            preview_item,
            review,
            proposal_waiting,
            assistant_folder,
            approve_proposal,
            dismiss_proposal,
            windows::companion,
            windows::companion_mode,
            windows::frost,
            windows::reset_placement,
            windows::show_main
        ])
        .run(tauri::generate_context!())
        .expect("could not start Exile Atlas");
}
