use atlas_storage::Store;
use std::{io, path::Path};

fn main() -> Result<(), String> {
    let mut store = Store::open(Path::new("target/preview.sqlite"))?;
    let result = match std::env::args().nth(1).as_deref() {
        Some("catalog") => serde_json::to_writer(io::stdout(), store.catalog()),
        Some("load") => serde_json::to_writer(
            io::stdout(),
            &store.load()?.map(|p| store.atlas().snapshot(p)),
        ),
        Some("connector") => {
            let (progress, target) =
                serde_json::from_reader(io::stdin()).map_err(|e| e.to_string())?;
            store.atlas().validate_progress(&progress)?;
            serde_json::to_writer(io::stdout(), &store.atlas().connector(&progress, target)?)
        }
        Some(command @ ("preview_build" | "preview_item")) => {
            let text: String = serde_json::from_reader(io::stdin()).map_err(|e| e.to_string())?;
            if command == "preview_build" {
                serde_json::to_writer(io::stdout(), &atlas_import::parse_build(&text)?)
            } else {
                serde_json::to_writer(io::stdout(), &atlas_import::parse_item(&text)?)
            }
        }
        Some("pob") => {
            let [action, key, token]: [String; 3] =
                serde_json::from_reader(io::stdin()).map_err(|e| e.to_string())?;
            let dir = atlas_storage::PobDirectory::new("target/pob-qa".into());
            let mut session = atlas_storage::PobSession::new(dir, store);
            if action == "state" {
                session.command("refresh", "", "")?;
            }
            serde_json::to_writer(io::stdout(), &session.command(&action, &key, &token)?)
        }
        Some("review") => serde_json::to_writer(io::stdout(), &store.review()?),
        Some("proposal_waiting") => serde_json::to_writer(io::stdout(), &store.proposal_waiting()?),
        Some("dismiss_proposal") => {
            let id: String = serde_json::from_reader(io::stdin()).map_err(|e| e.to_string())?;
            store.dismiss(&id)?;
            serde_json::to_writer(io::stdout(), &())
        }
        Some("approve_proposal") => {
            let (id, revision): (String, u64) =
                serde_json::from_reader(io::stdin()).map_err(|e| e.to_string())?;
            let saved = store.approve(&id, revision)?;
            serde_json::to_writer(io::stdout(), &store.atlas().snapshot(saved))
        }
        Some("save") => {
            let progress = serde_json::from_reader(io::stdin()).map_err(|e| e.to_string())?;
            let saved = store.save(progress)?;
            serde_json::to_writer(io::stdout(), &store.atlas().snapshot(saved))
        }
        _ => return Err("unknown command".into()),
    };
    result.map_err(|e| e.to_string())
}
