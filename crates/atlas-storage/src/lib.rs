pub use atlas_core::{Catalog, Progress};

use atlas_core::{Atlas, MAX_REVISION};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior};
use std::path::Path;
use std::time::Duration;

pub struct Store {
    atlas: &'static Atlas,
    connection: Connection,
}

impl Store {
    pub fn open(path: &Path) -> Result<Self, String> {
        let atlas = Atlas::embedded()?;
        let connection = Connection::open(path)
            .map_err(|err| format!("Could not open progress database: {err}"))?;
        connection
            .busy_timeout(Duration::from_secs(5))
            .and_then(|()| {
                connection.execute_batch(
                    "PRAGMA synchronous = FULL;
                     CREATE TABLE IF NOT EXISTS progress (
                         id INTEGER PRIMARY KEY CHECK (id = 1),
                         catalog_version TEXT NOT NULL,
                         catalog_build TEXT NOT NULL,
                         payload TEXT NOT NULL
                     ) STRICT;",
                )
            })
            .map_err(|err| format!("Could not initialize progress database: {err}"))?;
        Ok(Self { atlas, connection })
    }

    pub fn catalog(&self) -> &Catalog {
        self.atlas.catalog()
    }

    pub fn load(&self) -> Result<Option<Progress>, String> {
        let catalog = self.catalog();
        let saved: Option<(bool, String)> = self
            .connection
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
                    return Err(catalog_mismatch(catalog));
                }
                let progress: Progress = serde_json::from_str(&payload)
                    .map_err(|err| format!("Invalid saved progress: {err}"))?;
                if progress.revision == 0 {
                    return Err("Invalid saved progress: revision is zero".to_owned());
                }
                self.atlas
                    .validate_progress(&progress)
                    .map_err(|err| format!("Invalid saved progress: {err}"))?;
                Ok(progress)
            })
            .transpose()
    }

    pub fn save(&mut self, mut progress: Progress) -> Result<Progress, String> {
        self.atlas.validate_progress(&progress)?;
        let catalog = self.atlas.catalog();

        // Lock out other writers before reading the revision, including those using other stores.
        let transaction = self
            .connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| format!("Could not start progress save: {err}"))?;
        let saved: Option<(bool, u64)> = transaction
            .query_row(
                "SELECT catalog_version = ?1 AND catalog_build = ?2,
                        json_extract(payload, '$.revision')
                 FROM progress WHERE id = 1",
                [&catalog.version, &catalog.build],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|err| format!("Could not read saved revision: {err}"))?;
        let expected = match saved {
            Some((false, _)) => return Err(catalog_mismatch(catalog)),
            Some((true, 0)) => {
                return Err("Invalid saved progress: revision is zero".to_owned());
            }
            Some((true, revision)) => revision,
            None => 0,
        };
        if progress.revision != expected {
            return Err(format!(
                "Revision conflict: expected {expected}, received {}",
                progress.revision
            ));
        }
        if expected == MAX_REVISION {
            return Err("Revision exceeds the supported range".to_owned());
        }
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
            .commit()
            .map_err(|err| format!("Could not commit progress: {err}"))?;
        Ok(progress)
    }
}

fn catalog_mismatch(catalog: &Catalog) -> String {
    format!(
        "Catalog mismatch: saved progress is not for {:?} version {:?}",
        catalog.build, catalog.version
    )
}
