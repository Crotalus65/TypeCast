use crate::parser;
use notify::{event::ModifyKind, Event, EventKind, RecursiveMode, Watcher};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::Emitter;

pub struct WatchHandle(pub Mutex<Option<notify::RecommendedWatcher>>);

pub fn start(
    app: tauri::AppHandle,
    dirs: Vec<PathBuf>,
) -> Result<notify::RecommendedWatcher, String> {
    let mut watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
        let Ok(event) = res else { return };

        // Windows can report a whole directory move without events for its files.
        // Removed paths no longer have a file type, so include those events too.
        let structural = event.kind.is_remove()
            || matches!(event.kind, EventKind::Modify(ModifyKind::Name(_)))
            || (event.kind.is_create()
                && event
                    .paths
                    .iter()
                    .any(|p| crate::local::check(p).is_ok() && p.is_dir()));
        let mutating = event.kind.is_create() || event.kind.is_modify() || event.kind.is_remove();
        if mutating
            && !event
                .paths
                .iter()
                .any(|p| crate::synced::is_internal(&p.to_string_lossy()))
            && (structural || event.paths.iter().any(|p| parser::is_font_file(p)))
        {
            let _ = app.emit("fonts:changed", ());
        }
    })
    .map_err(|e| e.to_string())?;

    for dir in dirs {
        if crate::local::check(&dir).is_ok() && dir.is_dir() {
            let _ = watcher.watch(&dir, RecursiveMode::Recursive);
        }
    }
    Ok(watcher)
}
