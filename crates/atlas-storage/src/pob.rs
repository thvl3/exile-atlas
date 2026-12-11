mod files;
mod session;
use crate::Store;
use atlas_import::{analyze_pob, parse_pob, PobAnalysis, PobSnapshot};
pub use files::{PobDirectory, PobFile, PobWatch};
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
pub use session::PobSession;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PobReport {
    pub saved_at: u64,
    pub synced_at: u64,
    pub generation: u64,
    pub error: Option<String>,
    pub snapshot: PobSnapshot,
    pub analysis: PobAnalysis,
}

fn millis(time: SystemTime) -> Result<u64, String> {
    time.duration_since(UNIX_EPOCH)
        .map(|t| t.as_millis() as u64)
        .map_err(|_| "Invalid save time".into())
}

fn db_error(err: rusqlite::Error) -> String {
    format!("Could not access the PoB snapshot: {err}")
}

impl Store {
    fn assess_pob(&self, snapshot: &PobSnapshot) -> Result<PobAnalysis, String> {
        let progress = self
            .load()?
            .ok_or("Create a character before linking a PoB save.")?;
        analyze_pob(self.atlas(), &progress, snapshot)
    }

    pub fn pob_report(&self) -> Result<Option<PobReport>, String> {
        // An existing read-only MCP installation may precede the first desktop migration.
        if !self.connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='pob_snapshot')",
            [], |row| row.get::<_,bool>(0),
        ).map_err(db_error)? {
            return Ok(None);
        }
        let row = self
            .connection
            .query_row(
                "SELECT saved_at,synced_at,generation,error,snapshot FROM pob_snapshot WHERE id=1",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get::<_, String>(4)?,
                    ))
                },
            )
            .optional()
            .map_err(db_error)?;
        let Some((saved_at, synced_at, generation, error, payload)) = row else {
            return Ok(None);
        };
        let snapshot = serde_json::from_str(&payload)
            .map_err(|_| "Unreadable PoB cache. Re-sync or unlink this file.")?;
        Ok(Some(PobReport {
            saved_at,
            synced_at,
            generation,
            error,
            analysis: self.assess_pob(&snapshot)?,
            snapshot,
        }))
    }

    pub fn pob_key(&self) -> Result<Option<String>, String> {
        self.require_desktop()?;
        self.connection
            .query_row("SELECT source FROM pob_snapshot WHERE id=1", [], |row| {
                row.get(0)
            })
            .optional()
            .map_err(db_error)
    }

    pub fn save_pob(&mut self, key: &str, saved_at: u64, xml: &str) -> Result<(), String> {
        self.require_desktop()?;
        files::validate_key(key)?;
        let snapshot = parse_pob(xml)?;
        self.persist_pob(key, saved_at, &snapshot, false)
            .map(|_| ())
    }

    // A delayed watcher read must never re-create a removed link or replace a new selection.
    fn persist_pob(
        &mut self,
        key: &str,
        saved_at: u64,
        snapshot: &PobSnapshot,
        refresh: bool,
    ) -> Result<bool, String> {
        self.require_desktop()?;
        self.assess_pob(snapshot)?;
        let payload = serde_json::to_string(snapshot).map_err(|e| e.to_string())?;
        let now = millis(SystemTime::now())?;
        let sql = if refresh {
            "UPDATE pob_snapshot SET saved_at=?2, synced_at=?3, generation=generation+1, snapshot=?4, error=NULL
             WHERE id=1 AND source=?1 AND (saved_at!=?2 OR snapshot!=?4 OR error IS NOT NULL)"
        } else {
            "INSERT INTO pob_snapshot (id,source,saved_at,synced_at,generation,snapshot) VALUES(1,?1,?2,?3,1,?4)
             ON CONFLICT(id) DO UPDATE SET source=?1, saved_at=?2, synced_at=?3, generation=generation+1, snapshot=?4, error=NULL"
        };
        self.connection
            .execute(sql, params![key, saved_at, now, payload])
            .map(|n| n > 0)
            .map_err(db_error)
    }

    pub fn set_pob_error(&mut self, key: &str, error: &str) -> Result<bool, String> {
        self.require_desktop()?;
        self.connection
            .execute(
                "UPDATE pob_snapshot SET error=?2 WHERE id=1 AND source=?1 AND error IS NOT ?2",
                params![key, error],
            )
            .map(|n| n > 0)
            .map_err(db_error)
    }

    pub fn unlink_pob(&mut self) -> Result<(), String> {
        self.require_desktop()?;
        self.connection
            .execute("DELETE FROM pob_snapshot", [])
            .map(|_| ())
            .map_err(db_error)
    }
}
