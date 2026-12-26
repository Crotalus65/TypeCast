pub use crate::sync_core::Records;
use crate::{
    activation, local, registry, scanner,
    store::{self, AppState, Store},
    sync_core::{self, CopyInfo, Entry, Environment, Status},
    synced_files::{self, Unwanted, Wanted},
    watched,
};
use notify::{RecursiveMode, Watcher};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        mpsc::{self, SyncSender},
        Mutex,
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

fn cache() -> PathBuf {
    scanner::user_font_dir().join("ZFM-Local")
}
pub fn below(p: &str, dir: &str) -> bool {
    Path::new(&registry::normalize(p)).starts_with(registry::normalize(dir))
}
pub fn is_internal(p: &str) -> bool {
    below(p, &cache().to_string_lossy())
}
pub fn is_source(state: &AppState, p: &str) -> bool {
    state
        .synced_folder
        .as_ref()
        .is_some_and(|root| below(p, root))
}
pub fn sources(state: &AppState) -> HashMap<String, String> {
    let Some(root) = state.synced_folder.as_deref() else {
        return HashMap::new();
    };
    state
        .local_sync
        .files
        .iter()
        .map(|(relative, copy)| {
            (
                registry::normalize(&copy.copy_path.to_string_lossy()),
                Path::new(root)
                    .join(relative)
                    .to_string_lossy()
                    .into_owned(),
            )
        })
        .collect()
}
pub fn guard(state: &AppState, path: &str) -> Result<(), String> {
    if is_source(state, path)
        || is_internal(path)
        || state.local_sync.files.values().any(|c| {
            c.legacy
                && registry::normalize(&c.copy_path.to_string_lossy()) == registry::normalize(path)
        })
    {
        return Err(
            "TypeCast looks after the synced folder. Turn fonts on or off there with their switch."
                .into(),
        );
    }
    Ok(())
}
/// The shared tag file sits at the top of the synced folder. Any other write
/// there has to go through synced_files.
pub fn guard_tags(state: &AppState, directory: &str) -> Result<(), String> {
    let trimmed = |p: &str| registry::normalize(p).trim_end_matches('\\').to_owned();
    match &state.synced_folder {
        Some(root) if trimmed(root) == trimmed(directory) => Ok(()),
        _ => guard(state, directory),
    }
}
pub fn guard_tree(state: &AppState, path: &str) -> Result<(), String> {
    guard(state, path)?;
    if state
        .synced_folder
        .as_ref()
        .is_some_and(|root| below(root, path))
        || below(&cache().to_string_lossy(), path)
    {
        return Err("This folder contains managed fonts. Select a separate folder.".into());
    }
    Ok(())
}
struct Windows<'a> {
    store: &'a Store,
    root: &'a Path,
    registered: HashSet<String>,
}
fn key(p: &Path) -> String {
    registry::normalize(&p.to_string_lossy())
}
impl Environment for Windows<'_> {
    fn check(&self, p: &Path) -> Result<(), String> {
        local::check(p)
    }
    fn registered(&self, p: &Path) -> bool {
        self.registered.contains(&key(p))
    }
    fn activate(&mut self, p: &Path, _reload: bool) -> Result<(), String> {
        let path = p.to_str().ok_or("Invalid font path")?;
        if registry::add_font_resource(path) == 0 {
            return Err("Windows could not load this font.".into());
        }
        if !self.registered(p) {
            let name = registry::unique_user_name(&registry::value_name_for(path), path);
            if let Err(e) = registry::set_user_entry(&name, path) {
                registry::remove_font_resource(path);
                return Err(e);
            }
            self.registered.insert(key(p));
        }
        registry::broadcast_font_change();
        Ok(())
    }
    fn unregister(&mut self, p: &Path) -> Result<(), String> {
        let path = p.to_str().ok_or("Invalid path")?;
        if registry::is_machine_registered(path) {
            return Err("System font left in place.".into());
        }
        for name in registry::user_entries_for(path) {
            registry::delete_user_entry(&name)?;
        }
        registry::remove_font_resource(path);
        self.registered.remove(&key(p));
        registry::broadcast_font_change();
        Ok(())
    }
    // Keep the whole folder on this PC, so the next font arrives ready to use.
    fn request(&mut self, p: &Path) -> bool {
        if !local::check(p).is_err_and(|e| e == local::NOT_HERE) {
            return false;
        }
        let mut item = Some(p);
        let mut asked = false;
        while let Some(path) = item.filter(|i| i.starts_with(self.root)) {
            asked |= local::keep_here(path).is_ok();
            item = path.parent();
        }
        asked
    }
    fn persist(&mut self, root: Option<&Path>, records: &Records) -> Result<(), String> {
        let mut state = self.store.0.lock().map_err(|e| e.to_string())?;
        let old = std::mem::replace(&mut state.local_sync, records.clone());
        let old_path = std::mem::replace(
            &mut state.synced_folder,
            root.map(|d| d.to_string_lossy().into_owned()),
        );
        if let Err(e) = store::save(&state) {
            state.local_sync = old;
            state.synced_folder = old_path;
            return Err(e);
        }
        Ok(())
    }
}
struct Runtime {
    status: Mutex<Status>,
    writer: Mutex<()>,
    watch: Mutex<Option<(String, notify::RecommendedWatcher)>>,
    wake: SyncSender<()>,
}
fn validate(path: &str) -> Result<(), String> {
    let dir = Path::new(path);
    if let Err(e) = local::check(dir) {
        if e == local::NOT_HERE && local::keep_here(dir).is_ok() {
            return Err("This folder is online-only. TypeCast has asked for it to be downloaded. Try again in a moment.".into());
        }
        return Err(e);
    }
    if !dir.is_dir() {
        return Err("Select an available local folder.".into());
    }
    let protected = [
        scanner::user_font_dir(),
        store::app_data_dir(),
        PathBuf::from(r"C:\Windows\Fonts"),
    ];
    if protected
        .iter()
        .any(|d| below(path, &d.to_string_lossy()) || below(&d.to_string_lossy(), path))
    {
        return Err("Choose a folder separate from Windows Fonts and the app's own data.".into());
    }
    Ok(())
}
// Tag edits and half-written copies are not font changes.
fn ours(paths: &[PathBuf]) -> bool {
    !paths.is_empty()
        && paths.iter().all(|p| {
            let name = p.file_name().unwrap_or_default().to_string_lossy();
            let name = name.trim_start_matches('.').to_ascii_lowercase();
            name.starts_with("typecast-") && (name.ends_with(".tmp") || name.ends_with(".json"))
        })
}
fn watch(rt: &Runtime, root: Option<&Path>) -> Result<(), String> {
    let mut current = rt.watch.lock().map_err(|e| e.to_string())?;
    if let Some(p) = root.filter(|p| local::check(p).is_ok() && p.is_dir()) {
        if current.as_ref().is_some_and(|(k, _)| *k == key(p)) {
            return Ok(());
        }
        *current = None;
        let wake = rt.wake.clone();
        let mut watcher =
            notify::recommended_watcher(move |e: Result<notify::Event, notify::Error>| {
                if !e.is_ok_and(|event| event.kind.is_access() || ours(&event.paths)) {
                    let _ = wake.try_send(());
                }
            })
            .map_err(|e| e.to_string())?;
        watcher
            .watch(p, RecursiveMode::Recursive)
            .map_err(|e| e.to_string())?;
        *current = Some((key(p), watcher));
    } else {
        *current = None;
    }
    Ok(())
}
fn publish(app: &AppHandle, rt: &Runtime, s: &Status) {
    if let Ok(mut slot) = rt.status.lock() {
        *slot = s.clone();
    }
    let _ = app.emit("sync:status", s);
}
// Keep the original manifest and deletion queue intact. Adopt only verified
// content in the previous version's private folder, never loose Windows fonts.
fn migrate(state: &mut AppState) -> Result<(), String> {
    if state.local_sync.migrated {
        return Ok(());
    }
    if let (Some(root), Some(manifest)) = (
        &state.synced_folder,
        state
            .retained
            .get("syncedManifest")
            .and_then(|v| v.as_object()),
    ) {
        for (name, v) in manifest {
            let Ok(mut copy) = serde_json::from_value::<CopyInfo>(v.clone()) else {
                continue;
            };
            let p = Path::new(name);
            let rel = p.strip_prefix(root).unwrap_or(p);
            if !rel
                .components()
                .all(|c| matches!(c, std::path::Component::Normal(_)))
            {
                continue;
            }
            if sync_core::legacy_location(&copy.copy_path, &cache())
                && local::check(&copy.copy_path).is_ok()
                && std::fs::metadata(&copy.copy_path)
                    .is_ok_and(|m| m.len() == copy.size && copy.size <= 256 * 1024 * 1024)
                && std::fs::read(&copy.copy_path)
                    .is_ok_and(|b| sync_core::digest(&b) == copy.sha256)
            {
                copy.legacy = true;
                state
                    .local_sync
                    .files
                    .insert(rel.to_string_lossy().replace('/', "\\"), copy);
            }
        }
    }
    state.local_sync.migrated = true;
    store::save(state)
}
enum Action {
    Choose(String),
    Stop,
    /// Reread and verify every file.
    Full,
    /// Skip files whose size and date are unchanged.
    Quick,
}
fn run(app: &AppHandle, action: Action) -> Result<Status, String> {
    let rt = app.state::<Runtime>();
    let _lock = rt.writer.lock().map_err(|e| e.to_string())?;
    let store = app.state::<Store>();
    let (before, old, legacy_warning) = {
        let mut state = store.0.lock().map_err(|e| e.to_string())?;
        if let Action::Choose(p) = &action {
            validate(p)?;
        }
        if state.synced_folder.is_none()
            && state.local_sync.pending.is_empty()
            && matches!(action, Action::Full | Action::Quick)
        {
            return Ok(Status::default());
        }
        migrate(&mut state)?;
        let warning = state
            .retained
            .get("syncedManifest")
            .and_then(|v| v.as_object())
            .is_some_and(|m| {
                m.values().any(|v| {
                    v.get("copyPath").and_then(|p| p.as_str()).is_some_and(|p| {
                        !sync_core::legacy_location(Path::new(p), &cache())
                            && local::check(p).is_ok()
                            && Path::new(p).is_file()
                    })
                })
            });
        (
            state.local_sync.clone(),
            state.synced_folder.clone(),
            warning,
        )
    };
    let deep = !matches!(action, Action::Quick);
    let root = match action {
        Action::Choose(new) => Some(new),
        Action::Stop => None,
        _ => old.clone(),
    };
    let switching =
        old.as_deref().map(registry::normalize) != root.as_deref().map(registry::normalize);
    let path = root.as_deref().map(Path::new);
    let previous = rt.status.lock().map_err(|e| e.to_string())?.clone();
    if deep {
        publish(
            app,
            &rt,
            &Status {
                running: true,
                path: path.map(Path::to_owned),
                ..previous.clone()
            },
        );
    }
    // New fonts from other PCs should arrive as files, not as placeholders.
    if let Some(folder) = path {
        let _ = local::keep_here(folder);
    }
    let _batch = registry::batch();
    let mut win = Windows {
        store: &store,
        root: path.unwrap_or(Path::new("")),
        registered: registry::registered_paths(),
    };
    let mut result = sync_core::reconcile(&mut win, &cache(), path, &before, switching, deep);
    let mut status = match &mut result {
        Ok(s) => std::mem::take(s),
        Err(e) => Status {
            problems: vec![e.clone()],
            running: false,
            ..previous.clone()
        },
    };
    if !switching && status.last_sync.is_none() {
        status.last_sync = previous.last_sync;
    }
    if legacy_warning {
        status.problems.push("Previous copies outside a recognized sync directory have been preserved. Review them in the library.".into());
    }
    if let Err(e) = watch(&rt, status.path.as_deref()) {
        status.problems.push(format!("Using periodic checks. {e}"))
    }
    publish(app, &rt, &status);
    if status.changed || switching || previous.entries.len() != status.entries.len() {
        let _ = app.emit("fonts:changed", ());
    }
    result.map(|_| status)
}
fn last_known(state: &AppState) -> Status {
    let entry = |(relative, copy): (&String, &CopyInfo)| Entry {
        relative: relative.clone(),
        content_hash: Some(copy.sha256.clone()),
        copy_path: Some(copy.copy_path.clone()),
        kind: "active".into(),
        message: None,
    };
    Status {
        path: state.synced_folder.as_ref().map(PathBuf::from),
        entries: match state.synced_folder {
            Some(_) => state.local_sync.files.iter().map(entry).collect(),
            None => vec![],
        },
        ..Default::default()
    }
}
pub fn start(app: &AppHandle) {
    let (wake, rx) = mpsc::sync_channel(1);
    // Until the first check is done, go by the end of the last session.
    let status = app
        .state::<Store>()
        .0
        .lock()
        .map(|s| last_known(&s))
        .unwrap_or_default();
    app.manage(Runtime {
        status: Mutex::new(status),
        writer: Mutex::new(()),
        watch: Mutex::new(None),
        wake,
    });
    let app = app.clone();
    std::thread::spawn(move || {
        let _ = run(&app, Action::Quick);
        loop {
            let action = match rx.recv_timeout(Duration::from_secs(90)) {
                Ok(()) => {
                    std::thread::sleep(Duration::from_millis(650));
                    let _ = rx.try_recv();
                    Action::Quick
                }
                Err(mpsc::RecvTimeoutError::Timeout) => Action::Quick,
                Err(_) => break,
            };
            let _ = run(&app, action);
        }
    });
}
async fn perform(app: AppHandle, a: Action) -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(move || run(&app, a))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn synced_folder_status(app: AppHandle) -> Result<Status, String> {
    let rt = app.state::<Runtime>();
    let result = rt.status.lock().map_err(|e| e.to_string())?.clone();
    Ok(result)
}
#[tauri::command]
pub async fn set_synced_folder(app: AppHandle, path: String) -> Result<Status, String> {
    perform(app, Action::Choose(path)).await
}
#[tauri::command]
pub async fn stop_synced_folder(app: AppHandle) -> Result<Status, String> {
    perform(app, Action::Stop).await
}
#[tauri::command]
pub async fn sync_synced_folder(app: AppHandle) -> Result<Status, String> {
    perform(app, Action::Full).await
}

/// Everything in the synced folder is on, so look before choosing it.
#[tauri::command]
pub async fn count_fonts(path: String) -> Result<usize, String> {
    local::check(&path)?;
    tauri::async_runtime::spawn_blocking(move || {
        watched::enumerate(
            Path::new(&path),
            false,
            |p| p == Path::new(&path) || local::check_child(p).is_ok(),
            synced_files::is_desktop,
        )
        .files
        .len()
    })
    .await
    .map_err(|e| e.to_string())
}

/// What a flip of the switch did, with the folder's state right after it.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub status: Status,
    pub changed: Vec<String>,
    pub failed: Vec<String>,
}
fn known(state: &AppState) -> Result<(PathBuf, HashMap<String, PathBuf>), String> {
    let root = PathBuf::from(
        state
            .synced_folder
            .as_deref()
            .ok_or("Choose a synced folder first.")?,
    );
    let files = state
        .local_sync
        .files
        .iter()
        .map(|(relative, copy)| (copy.sha256.clone(), root.join(relative)))
        .collect();
    Ok((root, files))
}
/// Drop separate registrations on this PC. The synced copy replaces them, and
/// two registrations of one font would show up as a name conflict.
pub fn release(store: &Store, paths: &[String]) -> Result<Vec<String>, String> {
    if paths.is_empty() {
        return Ok(vec![]);
    }
    let registered: HashSet<String> = registry::user_entries()
        .iter()
        .map(|(_, path)| registry::normalize(path))
        .collect();
    let mine: Vec<String> = paths
        .iter()
        .filter(|p| registered.contains(&registry::normalize(p)))
        .cloned()
        .collect();
    if mine.is_empty() {
        return Ok(vec![]);
    }
    let mut state = store.0.lock().map_err(|e| e.to_string())?;
    let failed = activation::sync_many(&mut state, &mine, false).failed;
    store::save(&state)?;
    Ok(failed)
}
pub fn switch_on(app: &AppHandle, fonts: &[Wanted]) -> Result<Change, String> {
    let store = app.state::<Store>();
    let (root, existing) = known(&*store.0.lock().map_err(|e| e.to_string())?)?;
    let done = {
        let rt = app.state::<Runtime>();
        let _lock = rt.writer.lock().map_err(|e| e.to_string())?;
        synced_files::add(&root, fonts, &existing, &|p| local::check(p))?
    };
    let _batch = registry::batch();
    let status = run(app, Action::Quick)?;
    let mut failed = done.failed;
    for entry in &status.entries {
        if entry.kind != "active" && done.changed.contains(&entry.relative) {
            let why = entry.message.as_deref().unwrap_or_default();
            failed.push(format!("{}: {why}", entry.relative));
        }
    }
    let live: HashSet<&str> = status
        .entries
        .iter()
        .filter(|e| e.kind == "active")
        .filter_map(|e| e.content_hash.as_deref())
        .collect();
    let replaced: Vec<String> = done
        .present
        .into_iter()
        .filter(|(_, hash)| live.contains(hash.as_str()))
        .map(|(path, _)| path)
        .collect();
    failed.extend(release(&store, &replaced)?);
    Ok(Change {
        status,
        changed: done.changed,
        failed,
    })
}
pub fn switch_off(
    app: &AppHandle,
    fonts: &[Unwanted],
    here: &[String],
    recycle: &mut dyn FnMut(&Path) -> Result<(), String>,
) -> Result<Change, String> {
    let store = app.state::<Store>();
    let _batch = registry::batch();
    let mut failed = release(&store, here)?;
    let mut changed = vec![];
    if !fonts.is_empty() {
        let (root, _) = known(&*store.0.lock().map_err(|e| e.to_string())?)?;
        let rt = app.state::<Runtime>();
        let _lock = rt.writer.lock().map_err(|e| e.to_string())?;
        let done = synced_files::remove(&root, fonts, &|p| local::check(p), recycle)?;
        changed = done.changed;
        failed.extend(done.failed);
    }
    Ok(Change {
        status: run(app, Action::Quick)?,
        changed,
        failed,
    })
}
#[tauri::command]
pub async fn turn_on(app: AppHandle, fonts: Vec<Wanted>) -> Result<Change, String> {
    tauri::async_runtime::spawn_blocking(move || switch_on(&app, &fonts))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn turn_off(
    app: AppHandle,
    fonts: Vec<Unwanted>,
    here: Vec<String>,
) -> Result<Change, String> {
    tauri::async_runtime::spawn_blocking(move || {
        switch_off(&app, &fonts, &here, &mut crate::bin::recycle)
    })
    .await
    .map_err(|e| e.to_string())?
}
