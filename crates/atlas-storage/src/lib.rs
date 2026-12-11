mod pob;
pub use pob::*;
mod review;

pub use atlas_core::{Atlas, Catalog, NodeId, Progress};

use atlas_core::MAX_REVISION;
use atlas_import::{preview_change, validate_imports, Change, Preview};
use rusqlite::{Connection, OpenFlags, OptionalExtension, Transaction, TransactionBehavior};
use serde::Serialize;
use std::path::Path;
use std::time::Duration;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Access {
    Desktop,
    Proposals,
    ReadOnly,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    pub id: String,
    pub preview: Preview,
}

pub struct Store {
    atlas: &'static Atlas,
    connection: Connection,
    access: Access,
}

impl Store {
    pub fn open(path: &Path) -> Result<Self, String> {
        let store = Self::open_with_access(path, Access::Desktop)?;
        store
            .connection
            .execute_batch(
                "PRAGMA synchronous = FULL;
                 CREATE TABLE IF NOT EXISTS progress (
                     id INTEGER PRIMARY KEY CHECK (id = 1),
                     catalog_version TEXT NOT NULL,
                     catalog_build TEXT NOT NULL,
                     payload TEXT NOT NULL
                 ) STRICT;
                 CREATE TABLE IF NOT EXISTS pob_snapshot (
                     id INTEGER PRIMARY KEY CHECK (id = 1),
                     source TEXT NOT NULL,
                     saved_at INTEGER NOT NULL,
                     synced_at INTEGER NOT NULL,
                     generation INTEGER NOT NULL,
                     snapshot TEXT NOT NULL,
                     error TEXT
                 ) STRICT;
                 CREATE TABLE IF NOT EXISTS proposals (
                     id INTEGER PRIMARY KEY CHECK (id = 1),
                     proposal_id TEXT NOT NULL,
                     payload TEXT NOT NULL
                 ) STRICT;",
            )
            .map_err(|err| format!("Could not initialize progress database: {err}"))?;
        Ok(store)
    }

    pub fn open_read_only(path: &Path) -> Result<Self, String> {
        Self::open_with_access(path, Access::ReadOnly)
    }

    pub fn open_for_proposals(path: &Path) -> Result<Self, String> {
        Self::open_with_access(path, Access::Proposals)
    }

    fn open_with_access(path: &Path, access: Access) -> Result<Self, String> {
        let atlas = Atlas::embedded()?;
        let flags = match access {
            Access::Desktop => OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
            Access::Proposals => OpenFlags::SQLITE_OPEN_READ_WRITE,
            Access::ReadOnly => OpenFlags::SQLITE_OPEN_READ_ONLY,
        };
        let connection = Connection::open_with_flags(path, flags | OpenFlags::SQLITE_OPEN_NO_MUTEX)
            .map_err(|err| format!("Could not open progress database: {err}"))?;
        connection
            .busy_timeout(Duration::from_secs(5))
            .map_err(|err| format!("Could not configure progress database: {err}"))?;
        Ok(Self {
            atlas,
            connection,
            access,
        })
    }

    fn require_desktop(&self) -> Result<(), String> {
        if self.access != Access::Desktop {
            return Err("Only the desktop can save progress or resolve proposals".into());
        }
        Ok(())
    }

    pub fn atlas(&self) -> &Atlas {
        self.atlas
    }

    pub fn catalog(&self) -> &Catalog {
        self.atlas.catalog()
    }

    pub fn load(&self) -> Result<Option<Progress>, String> {
        load_progress(&self.connection, self.atlas)
    }

    pub fn save(&mut self, mut progress: Progress) -> Result<Progress, String> {
        self.require_desktop()?;
        let atlas = self.atlas;

        // Lock out other writers before reading the revision, including those using other stores.
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| format!("Could not start progress save: {err}"))?;
        let saved = load_progress(&transaction, atlas)?;
        check_revision(saved.as_ref().map_or(0, |p| p.revision), progress.revision)?;
        let imports_changed = saved
            .as_ref()
            .is_none_or(|p| p.target != progress.target || p.equipment != progress.equipment);
        if let Some(previous) = &saved {
            atlas.normalize_refund(previous, &mut progress)?;
        }
        atlas.validate_progress(&progress)?;
        atlas.validate_edit(saved.as_ref(), &progress)?;
        if imports_changed {
            validate_imports(&progress)?;
        }
        commit_progress(transaction, atlas.catalog(), progress)
    }

    pub fn queue(&mut self, change: &Change) -> Result<Pending, String> {
        if self.access == Access::ReadOnly {
            return Err("Read-only progress database cannot queue a proposal".into());
        }
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| format!("Could not start proposal queue write: {err}"))?;
        let preview = checked_preview(&transaction, self.atlas, change)?;
        let payload = serde_json::to_string(change)
            .map_err(|err| format!("Could not encode proposal: {err}"))?;
        let id = transaction
            .query_row(
                "INSERT INTO proposals (id, proposal_id, payload)
                 VALUES (1, lower(hex(randomblob(16))), ?1)
                 ON CONFLICT (id) DO NOTHING RETURNING proposal_id",
                [payload],
                |row| row.get(0),
            )
            .optional()
            .map_err(|err| format!("Could not write proposal: {err}"))?
            .ok_or("A proposal for this revision is already pending")?;
        transaction
            .commit()
            .map_err(|err| format!("Could not commit proposal: {err}"))?;
        Ok(Pending { id, preview })
    }

    pub fn pending(&self) -> Result<Option<Pending>, String> {
        // Read the proposal and its base progress from a single snapshot.
        let transaction = self
            .connection
            .unchecked_transaction()
            .map_err(|err| format!("Could not start proposal read: {err}"))?;
        let Some((id, change)) = load_proposal(&transaction)? else {
            return Ok(None);
        };
        let preview = checked_preview(&transaction, self.atlas, &change)?;
        Ok(Some(Pending { id, preview }))
    }

    pub fn dismiss(&mut self, id: &str) -> Result<(), String> {
        self.require_desktop()?;
        let affected = self
            .connection
            .execute(
                "DELETE FROM proposals WHERE id = 1 AND proposal_id = ?1",
                [id],
            )
            .map_err(|err| format!("Could not dismiss proposal: {err}"))?;
        if affected == 0 {
            return Err("That proposal is no longer pending".into());
        }
        Ok(())
    }

    pub fn approve(&mut self, id: &str, revision: u64) -> Result<Progress, String> {
        self.require_desktop()?;
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| format!("Could not start proposal approval: {err}"))?;
        let Some((pending_id, change)) = load_proposal(&transaction)? else {
            return Err("That proposal is no longer pending".into());
        };
        if pending_id != id {
            return Err("That proposal is no longer pending".into());
        }
        check_revision(change.base_revision, revision)?;
        let preview = checked_preview(&transaction, self.atlas, &change)?;
        commit_progress(transaction, self.atlas.catalog(), preview.next)
    }
}

fn check_revision(expected: u64, supplied: u64) -> Result<(), String> {
    if supplied != expected {
        return Err(format!(
            "Revision conflict: expected {expected}, received {supplied}"
        ));
    }
    if expected == MAX_REVISION {
        return Err("Revision exceeds the supported range".into());
    }
    Ok(())
}

fn load_proposal(connection: &Connection) -> Result<Option<(String, Change)>, String> {
    let row: Option<(String, String)> = connection
        .query_row(
            "SELECT proposal_id, payload FROM proposals WHERE id = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|err| format!("Could not load proposal: {err}"))?;
    row.map(|(id, payload)| {
        let change = serde_json::from_str(&payload)
            .map_err(|err| format!("Invalid saved proposal: {err}"))?;
        Ok((id, change))
    })
    .transpose()
}

fn checked_preview(
    connection: &Connection,
    atlas: &Atlas,
    change: &Change,
) -> Result<Preview, String> {
    let current = load_progress(connection, atlas)?.ok_or("No saved character to revise")?;
    check_revision(current.revision, change.base_revision)?;
    preview_change(atlas, &current, change)
}

fn commit_progress(
    transaction: Transaction<'_>,
    catalog: &Catalog,
    mut progress: Progress,
) -> Result<Progress, String> {
    progress.revision += 1;
    let payload = serde_json::to_string(&progress)
        .map_err(|err| format!("Could not encode progress: {err}"))?;
    transaction
        .execute(
            "INSERT INTO progress (id, catalog_version, catalog_build, payload)
             VALUES (1, ?1, ?2, ?3)
             ON CONFLICT (id) DO UPDATE SET payload = excluded.payload",
            [&catalog.version, &catalog.build, &payload],
        )
        .map_err(|err| format!("Could not write progress: {err}"))?;
    transaction
        .execute("DELETE FROM proposals WHERE id = 1", [])
        .map_err(|err| format!("Could not clear proposal: {err}"))?;
    transaction
        .commit()
        .map_err(|err| format!("Could not commit progress: {err}"))?;
    Ok(progress)
}

fn load_progress(connection: &Connection, atlas: &Atlas) -> Result<Option<Progress>, String> {
    let catalog = atlas.catalog();
    let saved: Option<(bool, String)> = connection
        .query_row(
            "SELECT catalog_version = ?1 AND catalog_build = ?2, payload
             FROM progress WHERE id = 1",
            [&catalog.version, &catalog.build],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|err| format!("Could not load progress: {err}"))?;
    saved
        .map(|(matching_catalog, payload)| {
            if !matching_catalog {
                return Err(format!(
                    "Catalog mismatch: saved progress is not for {:?} version {:?}",
                    catalog.build, catalog.version
                ));
            }
            let mut progress: Progress = serde_json::from_str(&payload)
                .map_err(|err| format!("Invalid saved progress: {err}"))?;
            if progress.revision == 0 {
                return Err("Invalid saved progress: revision is zero".to_owned());
            }

            // Old saves recorded a connected set rather than a legal allocation sequence.
            // Normalize the snapshot in memory; loading or previewing must not write it back.
            let invalid = |err| format!("Invalid saved progress: {err}");
            if progress.guide_version == 1 {
                atlas
                    .normalize_legacy_order(&mut progress.allocated)
                    .map_err(invalid)?;
            }
            atlas.validate_progress(&progress).map_err(invalid)?;
            validate_imports(&progress).map_err(invalid)?;
            Ok(progress)
        })
        .transpose()
}
