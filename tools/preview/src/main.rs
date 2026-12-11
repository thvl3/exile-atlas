use atlas_storage::Store;
use std::{io, path::Path};

fn main() -> Result<(), String> {
    let mut store = Store::open(Path::new("target/preview.sqlite"))?;
    let result = match std::env::args().nth(1).as_deref() {
        Some("catalog") => serde_json::to_writer(io::stdout(), store.catalog()),
        Some("load") => serde_json::to_writer(io::stdout(), &store.load()?),
        Some("save") => {
            let progress = serde_json::from_reader(io::stdin()).map_err(|e| e.to_string())?;
            serde_json::to_writer(io::stdout(), &store.save(progress)?)
        }
        _ => return Err("unknown command".into()),
    };
    result.map_err(|e| e.to_string())
}
