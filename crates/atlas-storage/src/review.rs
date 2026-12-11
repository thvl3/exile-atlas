use crate::Store;
use serde_json::{json, Value};

impl Store {
    pub fn proposal_waiting(&self) -> Result<bool, String> {
        self.connection
            .query_row("SELECT EXISTS(SELECT 1 FROM proposals)", [], |row| {
                row.get(0)
            })
            .map_err(|err| format!("Could not check assistant inbox: {err}"))
    }

    /// A proposal is a request, not an editable progress snapshot. Only expose
    /// its display diff and handle. Approval revalidates the stored change.
    pub fn review(&self) -> Result<Value, String> {
        let profile = self
            .load()?
            .ok_or("Create a character before reviewing a build")?;
        let pending = self.pending()?;
        if pending
            .as_ref()
            .is_some_and(|p| p.preview.revision != profile.revision)
        {
            return Err("Progress changed. Refresh the review before continuing.".into());
        }
        let comparison = atlas_import::compare(self.atlas(), &profile)?;
        Ok(json!({
            "revision": profile.revision,
            "comparison": comparison,
            "pending": pending
        }))
    }
}
