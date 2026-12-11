use super::{millis, PobReport};
use crate::Store;
use atlas_import::{parse_pob, MAX_POB_BYTES};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, Metadata},
    io::Read,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime},
};

const MISSING: &str =
    "PoB save unavailable. Restore it to the Builds folder or link a different save.";
const UNSAFE: &str = "Select a regular XML save inside the PoB2 Builds folder.";
const BUSY: &str = "PoB is writing the save. Waiting for a complete file.";
const LARGE: &str = "PoB XML exceeds the 4 MiB limit.";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PobFile {
    pub key: String,
    pub saved_at: u64,
    pub bytes: u64,
}

pub(super) fn validate_key(key: &str) -> Result<(), String> {
    if key.len() > 1024
        || key.split('/').count() > 9
        || !key.to_ascii_lowercase().ends_with(".xml")
        || key.split('/').any(|p| {
            p.is_empty()
                || p.ends_with([' ', '.'])
                || p.contains([':', '\\'])
                || p.chars().any(char::is_control)
        })
    {
        return Err(UNSAFE.into());
    }
    Ok(())
}

fn redirected(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0 // junctions, symbolic links and other reparse points
    }
    #[cfg(not(windows))]
    {
        meta.is_symlink()
    }
}

#[derive(PartialEq, Clone)]
struct Stamp(SystemTime, u64);
fn stamp(meta: &Metadata) -> Result<Stamp, String> {
    Ok(Stamp(meta.modified().map_err(|_| MISSING)?, meta.len()))
}

pub struct PobDirectory(PathBuf);

impl PobDirectory {
    pub fn new(root: PathBuf) -> Self {
        Self(root)
    }

    pub fn list(&self) -> Result<Vec<PobFile>, String> {
        let mut pending = vec![(self.0.clone(), String::new(), 0)];
        let mut files = Vec::new();
        let mut scanned = 0;
        while let Some((dir, prefix, depth)) = pending.pop() {
            let entries = match fs::read_dir(&dir) {
                Ok(entries) => entries,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(_) => {
                    return Err("Cannot read the PoB2 Builds folder. Check its permissions.".into())
                }
            };
            for entry in entries.flatten() {
                scanned += 1;
                if scanned > 8192 || files.len() >= 1024 {
                    return Err(
                        "Too many entries in PoB2 Builds (limit 1,024 saves / 8,192 entries)."
                            .into(),
                    );
                }
                let Ok(name) = entry.file_name().into_string() else {
                    continue;
                };
                let Ok(meta) = fs::symlink_metadata(entry.path()) else {
                    continue;
                };
                if redirected(&meta) {
                    continue;
                }
                let key = format!("{prefix}{name}");
                if meta.is_dir() && depth < 8 {
                    pending.push((entry.path(), format!("{key}/"), depth + 1));
                } else if meta.is_file() && validate_key(&key).is_ok() {
                    files.push(PobFile {
                        key,
                        saved_at: millis(stamp(&meta)?.0)?,
                        bytes: meta.len(),
                    });
                }
            }
        }
        files.sort_by(|a, b| b.saved_at.cmp(&a.saved_at).then_with(|| a.key.cmp(&b.key)));
        Ok(files)
    }

    fn resolve(&self, key: &str) -> Result<(PathBuf, Stamp), String> {
        validate_key(key)?;
        let mut path = self.0.clone();
        for component in key.split('/') {
            path.push(component);
            let meta = fs::symlink_metadata(&path).map_err(|_| MISSING)?;
            if redirected(&meta) {
                return Err(UNSAFE.into());
            }
        }
        let path = path.canonicalize().map_err(|_| MISSING)?;
        if !path.starts_with(self.0.canonicalize().map_err(|_| MISSING)?) {
            return Err(UNSAFE.into());
        }
        let meta = path.metadata().map_err(|_| MISSING)?;
        if !meta.is_file() {
            return Err(UNSAFE.into());
        }
        if meta.len() > MAX_POB_BYTES as u64 {
            return Err(LARGE.into());
        }
        Ok((path, stamp(&meta)?))
    }

    pub fn preview(&self, store: &Store, key: &str) -> Result<(PobReport, String), String> {
        let (path, stamp) = self.resolve(key)?;
        let (xml, token) = read_save(&path, &stamp)?;
        let snapshot = parse_pob(&xml)?;
        Ok((
            PobReport {
                saved_at: millis(stamp.0)?,
                synced_at: 0,
                generation: 0,
                error: None,
                analysis: store.assess_pob(&snapshot)?,
                snapshot,
            },
            token,
        ))
    }

    pub fn link(&self, store: &mut Store, key: &str, token: &str) -> Result<(), String> {
        let (path, stamp) = self.resolve(key)?;
        let (xml, latest) = read_save(&path, &stamp)?;
        if latest != token {
            return Err("The PoB save changed. Preview it again before linking.".into());
        }
        store.save_pob(key, millis(stamp.0)?, &xml)
    }
}

fn read_save(path: &Path, expected: &Stamp) -> Result<(String, String), String> {
    let file = File::open(path).map_err(|_| MISSING)?;
    let mut xml = String::with_capacity(expected.1 as usize);
    (&file)
        .take(MAX_POB_BYTES as u64 + 1)
        .read_to_string(&mut xml)
        .map_err(|_| "Cannot read PoB XML as UTF-8.")?;
    if xml.len() > MAX_POB_BYTES {
        return Err(LARGE.into());
    }
    if xml.len() as u64 != expected.1
        || stamp(&file.metadata().map_err(|_| BUSY)?)? != *expected
        || stamp(&path.metadata().map_err(|_| BUSY)?)? != *expected
    {
        return Err(BUSY.into());
    }
    use std::fmt::Write;
    let mut token = String::with_capacity(64);
    for byte in Sha256::digest(xml.as_bytes()) {
        write!(token, "{byte:02x}").expect("writing to a String cannot fail");
    }
    Ok((xml, token))
}

/// Watch the selected path, not an open file handle: PoB can replace an XML by rename.
#[derive(Default)]
pub struct PobWatch {
    last: Option<(String, Stamp, String, Instant)>,
    pending: Option<Stamp>,
}

impl PobWatch {
    pub fn tick(
        &mut self,
        dir: &PobDirectory,
        store: &mut Store,
        force: bool,
    ) -> Result<bool, String> {
        let Some(key) = store.pob_key()? else {
            *self = Self::default();
            return Ok(false);
        };
        match self.sync(dir, store, &key, force) {
            Ok(changed) => Ok(changed),
            Err(error) => {
                *self = Self::default();
                store.set_pob_error(&key, &error)
            }
        }
    }

    fn sync(
        &mut self,
        dir: &PobDirectory,
        store: &mut Store,
        key: &str,
        force: bool,
    ) -> Result<bool, String> {
        let (path, current) = dir.resolve(key)?;
        if !force {
            if let Some((source, previous, _, checked)) = &self.last {
                if key == source
                    && current == *previous
                    && checked.elapsed() < Duration::from_secs(30)
                {
                    self.pending = None;
                    return Ok(false);
                }
            }
            // Coalesce a burst of changes and require two stable metadata samples.
            if self.pending.as_ref() != Some(&current) {
                self.pending = Some(current);
                return Ok(false);
            }
        }
        self.pending = None;
        let (xml, token) = read_save(&path, &current)?;
        let same = self
            .last
            .as_ref()
            .is_some_and(|(source, previous, hash, _)| {
                key == source && current == *previous && token == *hash
            });
        let changed = if same && !force {
            false
        } else {
            match parse_pob(&xml) {
                Ok(snapshot) => store.persist_pob(key, millis(current.0)?, &snapshot, true)?,
                Err(err) => store.set_pob_error(key, &err)?,
            }
        };
        self.last = Some((key.into(), current, token, Instant::now()));
        Ok(changed)
    }
}
