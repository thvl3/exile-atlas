#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use atlas_storage::{Progress, Store};
use std::sync::{Mutex, MutexGuard};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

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
fn load(db: State<Database>) -> Result<Option<Progress>, String> {
    lock(&db)?.as_ref().map_err(Clone::clone)?.load()
}

#[tauri::command]
fn save(app: AppHandle, db: State<Database>, progress: Progress) -> Result<Progress, String> {
    let saved = lock(&db)?
        .as_mut()
        .map_err(|err| err.clone())?
        .save(progress)?;
    // A closed companion must not turn an already committed save into an error.
    let _ = app.emit("progress-changed", ());
    Ok(saved)
}

#[tauri::command]
async fn companion(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("companion") {
        window.unminimize().map_err(|e| e.to_string())?;
        return window.set_focus().map_err(|e| e.to_string());
    }
    WebviewWindowBuilder::new(&app, "companion", WebviewUrl::App("index.html".into()))
        .title("Exile Atlas · Companion")
        .inner_size(460., 700.)
        .min_inner_size(400., 380.)
        .always_on_top(true)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn open(app: &AppHandle) -> Result<Store, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Store::open(&dir.join("atlas.sqlite"))
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            app.manage(Mutex::new(open(app.handle())));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![catalog, load, save, companion])
        .run(tauri::generate_context!())
        .expect("could not start Exile Atlas");
}
