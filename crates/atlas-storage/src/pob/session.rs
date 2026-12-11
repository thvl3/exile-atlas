use super::{PobDirectory, PobWatch};
use crate::Store;
use serde_json::{json, Value};

/// One serialized connection for watcher and desktop link operations. Filesystem
/// work never holds the planner's save lock. No browser-supplied root paths.
pub struct PobSession {
    dir: PobDirectory,
    store: Store,
    watcher: PobWatch,
    error: Option<String>,
}

impl PobSession {
    pub fn new(dir: PobDirectory, store: Store) -> Self {
        Self {
            dir,
            store,
            watcher: PobWatch::default(),
            error: None,
        }
    }

    pub fn poll(&mut self) -> bool {
        match self.watcher.tick(&self.dir, &mut self.store, false) {
            Ok(changed) => self.error.take().is_some() || changed,
            Err(error) => {
                let changed = self.error.as_ref() != Some(&error);
                self.error = Some(error);
                changed
            }
        }
    }

    pub fn command(&mut self, action: &str, key: &str, token: &str) -> Result<Value, String> {
        match action {
            "list" => return Ok(json!(self.dir.list()?)),
            "preview" => {
                let (report, digest) = self.dir.preview(&self.store, key)?;
                return Ok(json!({"report":report,"token":digest}));
            }
            "state" => {
                let source = self.store.pob_key()?;
                let (report, error) = match self.store.pob_report() {
                    Ok(report) => (report, self.error.clone()),
                    Err(error) => (None, Some(error)),
                };
                return Ok(json!({"key":source,"report":report,"error":error}));
            }
            "link" => self.dir.link(&mut self.store, key, token)?,
            "unlink" => self.store.unlink_pob()?,
            "refresh" => {
                self.watcher.tick(&self.dir, &mut self.store, true)?;
                self.error = None;
                return Ok(Value::Null);
            }
            _ => return Err("Unknown PoB action".into()),
        }
        self.watcher = PobWatch::default();
        self.error = None;
        Ok(Value::Null)
    }
}
