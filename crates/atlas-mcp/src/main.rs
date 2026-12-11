mod protocol;
mod tools;

use std::{env, io, path::PathBuf, process::ExitCode};

const USAGE: &str = "Usage: atlas-mcp [--database PATH] [--allow-proposals]";

fn run() -> Result<(), String> {
    let mut args = env::args_os().skip(1);
    let mut database = None;
    let mut allow_proposals = false;
    while let Some(arg) = args.next() {
        match arg.to_str() {
            Some("--database") if database.is_none() => {
                let path = args
                    .next()
                    .filter(|path| {
                        !path.is_empty()
                            && !path.to_str().is_some_and(|path| path.starts_with("--"))
                    })
                    .ok_or("--database requires a path")?;
                database = Some(PathBuf::from(path));
            }
            Some("--allow-proposals") if !allow_proposals => allow_proposals = true,
            Some("--help" | "-h") => {
                eprintln!("{USAGE}");
                return Ok(());
            }
            _ => return Err(format!("Unknown or duplicate option. {USAGE}")),
        }
    }
    let database = database
        .or_else(|| {
            if !cfg!(windows) {
                return None;
            }
            env::var_os("LOCALAPPDATA")
                .filter(|path| !path.is_empty())
                .map(|path| PathBuf::from(path).join("org.exileatlas.desktop/atlas.sqlite"))
        })
        .ok_or("No default Windows data directory is available; use --database PATH")?;

    protocol::serve(
        io::stdin().lock(),
        io::stdout().lock(),
        tools::Tools::new(database, allow_proposals),
    )
    .map_err(|error| format!("MCP stdio failed: {error}"))
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("atlas-mcp: {error}");
            ExitCode::FAILURE
        }
    }
}
