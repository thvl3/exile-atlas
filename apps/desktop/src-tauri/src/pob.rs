use atlas_storage::{PobDirectory, PobSession};
use serde_json::Value;
use std::{sync::Mutex, time::Duration};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

type Bridge = Mutex<Result<PobSession, String>>;

fn session(app: &AppHandle) -> Result<PobSession, String> {
    let root = if std::env::args_os().any(|arg| arg == "--isolated") {
        std::env::var_os("ATLAS_POB_QA_ROOT")
            .map(std::path::PathBuf::from)
            .unwrap_or(
                app.path()
                    .app_local_data_dir()
                    .map_err(|e| e.to_string())?
                    .join("PoB-QA"),
            )
    } else {
        app.path()
            .document_dir()
            .map_err(|_| "Windows Documents folder unavailable")?
            .join("Path of Building (PoE2)")
            .join("Builds")
    };
    Ok(PobSession::new(PobDirectory::new(root), super::open(app)?))
}

pub fn start(app: &AppHandle) -> std::io::Result<()> {
    app.manage(Mutex::new(session(app)));
    let app = app.clone();
    std::thread::Builder::new()
        .name("pob-save-watch".into())
        .spawn(move || loop {
            let changed = {
                let bridge = app.state::<Bridge>();
                let Ok(mut guard) = bridge.lock() else { return };
                let Ok(session) = guard.as_mut() else { return };
                session.poll()
            };
            if changed {
                let _ = app.emit("pob-changed", ());
            }
            std::thread::sleep(Duration::from_secs(1));
        })?;
    Ok(())
}

#[tauri::command]
pub async fn pob(
    window: WebviewWindow,
    app: AppHandle,
    action: String,
    key: String,
    token: String,
) -> Result<Value, String> {
    if window.label() != "main" && action != "state" {
        return Err("Manage PoB links in the main window.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let value = {
            let bridge = app.state::<Bridge>();
            let mut guard = bridge
                .lock()
                .map_err(|_| "Restart Atlas to reconnect to PoB.")?;
            guard
                .as_mut()
                .map_err(|e| e.clone())?
                .command(&action, &key, &token)?
        };
        if matches!(action.as_str(), "link" | "unlink" | "refresh") {
            let _ = app.emit("pob-changed", ());
        }
        Ok(value)
    })
    .await
    .map_err(|e| e.to_string())?
}
