mod activation;
mod bin;
mod cleaner;
mod diag;
mod export;
mod font_types;
mod local;
mod names;
mod parser;
mod proof;
mod registry;
mod repair;
mod scanner;
mod shipped;
mod startup;
mod store;
mod sync_core;
mod synced;
mod synced_files;
mod tag_io;
mod text_menu;
mod watched;
mod watcher;

use font_types::{FontFace, FontSource, TrashEntry};
use std::collections::{HashMap, HashSet};
use store::Store;
use tauri::{Emitter, Manager, State};

#[derive(serde::Serialize)]
struct Scan {
    revision: String,
    /// Left out if nothing changed, because a large library takes a while to
    /// hand over and to lay out again.
    found: Option<scanner::ScanResult>,
}

#[tauri::command]
async fn scan_fonts(app: tauri::AppHandle, deep: bool, known: String) -> Result<Scan, String> {
    let (extra, linked) = {
        let store: State<Store> = app.state();
        let state = store.0.lock().map_err(|e| e.to_string())?;
        let extra: Vec<_> = state
            .extra_dirs
            .iter()
            .filter(|p| !synced::is_source(&state, p))
            .cloned()
            .collect();
        (extra, state.linked.clone())
    };
    let scanner::ScanResult {
        fonts,
        folders,
        away,
    } = tauri::async_runtime::spawn_blocking({
        let app = app.clone();
        move || {
            let cache: State<scanner::Cache> = app.state();
            // A quick rescan is over before a progress message would help.
            let last = std::sync::Mutex::new(std::time::Instant::now());
            scanner::scan(&extra, &linked, &cache, deep, &|done, total| {
                let mut last = last.lock().unwrap_or_else(|e| e.into_inner());
                if last.elapsed().as_millis() >= 120 {
                    *last = std::time::Instant::now();
                    let _ = app.emit("scan:progress", scanner::ScanProgress { done, total });
                }
            })
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    diag::index_library(&fonts);
    let probe = activation::probe();
    let store: State<Store> = app.state();
    let state = store.0.lock().map_err(|e| e.to_string())?;
    let copies = synced::sources(&state);
    let mut faces: Vec<FontFace> = fonts
        .into_iter()
        .filter(|f| !synced::is_source(&state, &f.path))
        .filter_map(|mut f| {
            f.synced_source = copies.get(&registry::normalize(&f.path)).cloned();
            f.active = activation::is_active(&probe, &f);
            // TypeCast's own copies count only for fonts in the synced folder.
            (f.synced_source.is_some() || !synced::is_internal(&f.path)).then_some(f)
        })
        .collect();
    // A working copy is listed only if you have no file of your own for it.
    let mine: HashSet<(String, u32)> = faces
        .iter()
        .filter(|f| f.synced_source.is_none() && f.source == FontSource::User)
        .map(|f| (f.content_hash.clone(), f.face_index))
        .collect();
    faces.retain(|f| {
        f.synced_source.is_none() || !mine.contains(&(f.content_hash.clone(), f.face_index))
    });

    // Very old versions moved a font aside to switch it off.
    for (orig, parked) in &state.parked {
        for mut f in parser::parse_font_file(std::path::Path::new(parked), FontSource::User) {
            f.id = format!("{}#{}", orig, f.face_index);
            f.path = orig.clone();
            f.preview_path = Some(parked.clone());
            f.installable = true;
            f.active = false;
            faces.push(f);
        }
    }
    let found = scanner::ScanResult {
        fonts: faces,
        folders,
        away,
    };
    let revision = found.revision();
    Ok(Scan {
        found: (revision != known).then_some(found),
        revision,
    })
}

#[tauri::command]
async fn font_license(path: String, face_index: u32) -> Result<parser::License, String> {
    parser::license(std::path::Path::new(&path), face_index)
}

#[tauri::command]
fn set_fonts_active(store: State<Store>, paths: Vec<String>, active: bool) -> Result<(), String> {
    let mut state = store.0.lock().map_err(|e| e.to_string())?;

    let batch = activation::sync_many(&mut state, &paths, active);
    store::save(&state)?;
    diag::batch(active, paths.len(), batch.failed.len());
    activation::batch_error(&batch.failed, paths.len())
}

#[derive(serde::Serialize)]
struct Removed {
    path: String,
    error: Option<String>,
}

fn delete_one(store: &Store, path: &str) -> Result<(), String> {
    let file = std::path::Path::new(path);
    let mut state = store.0.lock().map_err(|e| e.to_string())?;
    local::check(file)?;
    synced::guard(&state, path)?;
    if !parser::is_font_file(file) {
        return Err("This is not a font file.".into());
    }
    if registry::is_machine_registered(path) || registry::in_system_folder(path) {
        return Err("Fonts that belong to Windows stay where they are.".into());
    }
    // Windows keeps a font file open while it is on.
    let was_on = !registry::user_entries_for(path).is_empty();
    if was_on {
        activation::sync(&mut state, path, false)?;
    }
    if let Err(e) = bin::recycle(file) {
        if was_on {
            let _ = activation::sync(&mut state, path, true);
        }
        return Err(e);
    }
    state.deactivated.remove(path);
    state.registry_backup.retain(|_, v| v != path);
    state.linked.remove(path);
    store::save(&state)
}

#[tauri::command]
async fn delete_fonts(app: tauri::AppHandle, paths: Vec<String>) -> Result<Vec<Removed>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _batch = registry::batch();
        let store = app.state::<Store>();
        paths
            .into_iter()
            .map(|path| Removed {
                error: delete_one(&store, &path).err(),
                path,
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// Stop listing single files that an earlier version added. The files stay.
#[tauri::command]
fn forget_fonts(store: State<Store>, paths: Vec<String>) -> Result<(), String> {
    synced::release(&store, &paths)?;
    let mut state = store.0.lock().map_err(|e| e.to_string())?;
    for path in &paths {
        state.linked.remove(path);
    }
    store::save(&state)
}

#[tauri::command]
fn linked_fonts(store: State<Store>) -> Result<Vec<String>, String> {
    let state = store.0.lock().map_err(|e| e.to_string())?;
    Ok(state.linked.iter().cloned().collect())
}

#[tauri::command]
fn list_trash() -> Vec<TrashEntry> {
    bin::list()
}

#[tauri::command]
fn restore_from_trash(store: State<Store>, entry_id: String) -> Result<(), String> {
    let mut state = store.0.lock().map_err(|e| e.to_string())?;
    if let Some(entry) = bin::list().into_iter().find(|t| t.id == entry_id) {
        synced::guard(&state, &entry.original_path)?;
    }
    if let Some(path) = bin::restore(&store::trash_dir(), &entry_id)? {
        state.linked.insert(path);
        store::save(&state)?;
    }
    Ok(())
}

#[tauri::command]
async fn empty_trash() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(|| bin::empty(&store::trash_dir(), &mut bin::recycle))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_tags(store: State<Store>) -> Result<HashMap<String, Vec<String>>, String> {
    let state = store.0.lock().map_err(|e| e.to_string())?;
    Ok(state.tags.clone())
}

#[tauri::command]
fn get_tag_workspace(store: State<Store>) -> Result<Option<serde_json::Value>, String> {
    Ok(store
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .tag_workspace
        .clone())
}

// Save the complete edit in one atomic profile write. Keep family names in
// the legacy field for older exports and restore memory on a failed write.
#[tauri::command]
fn save_tag_workspace(
    store: State<Store>,
    workspace: serde_json::Value,
    tags: HashMap<String, Vec<String>>,
) -> Result<(), String> {
    if !workspace["book"]["labels"].is_array() || workspace["version"] != 1 {
        return Err("Invalid TypeCast tag data.".into());
    }
    let mut state = store.0.lock().map_err(|e| e.to_string())?;
    let previous = state.tag_workspace.replace(workspace);
    let legacy = std::mem::replace(&mut state.tags, tags);
    if let Err(e) = store::save(&state) {
        state.tags = legacy;
        state.tag_workspace = previous;
        return Err(e);
    }
    Ok(())
}

#[tauri::command]
async fn tag_exchange(
    app: tauri::AppHandle,
    directory: String,
    expected: Option<String>,
    payload: Option<String>,
) -> Result<tag_io::Snapshot, String> {
    {
        let store: State<Store> = app.state();
        let state = store.0.lock().map_err(|e| e.to_string())?;
        synced::guard_tags(&state, &directory)?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        tag_io::exchange(std::path::Path::new(&directory), expected, payload)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_collections(store: State<Store>) -> Result<HashMap<String, Vec<String>>, String> {
    let state = store.0.lock().map_err(|e| e.to_string())?;
    Ok(state.collections.clone())
}

#[tauri::command]
fn get_notes(store: State<Store>) -> Result<HashMap<String, String>, String> {
    let state = store.0.lock().map_err(|e| e.to_string())?;
    Ok(state.notes.clone())
}

#[tauri::command]
fn set_note(store: State<Store>, family: String, note: String) -> Result<(), String> {
    let mut state = store.0.lock().map_err(|e| e.to_string())?;
    if note.trim().is_empty() {
        state.notes.remove(&family);
    } else {
        state.notes.insert(family, note);
    }
    store::save(&state)
}

#[tauri::command]
fn get_favorites(store: State<Store>) -> Result<Vec<String>, String> {
    let state = store.0.lock().map_err(|e| e.to_string())?;
    Ok(state.favorites.iter().cloned().collect())
}

const DESIGN_W: f64 = 1280.0;
const DESIGN_H: f64 = 820.0;
const SCALE_STEPS: [f64; 4] = [0.8, 0.85, 0.9, 1.0];

fn auto_ui_scale(avail_w: f64, avail_h: f64) -> f64 {
    let raw = (avail_w / DESIGN_W).min(avail_h / DESIGN_H);
    let mut chosen = SCALE_STEPS[0];
    for step in SCALE_STEPS {
        if step <= raw + 0.0001 {
            chosen = step;
        }
    }
    chosen
}

fn fit_window(window: &tauri::WebviewWindow, scale_pref: Option<f64>) {
    let Ok(Some(monitor)) = window.current_monitor() else {
        if let Some(scale) = scale_pref {
            let _ = window.set_zoom(scale);
        }
        return;
    };
    let dpi = monitor.scale_factor();
    if !(dpi > 0.0) {
        return;
    }
    let work = monitor.work_area();
    let avail_w = work.size.width as f64 / dpi;
    let avail_h = work.size.height as f64 / dpi;
    if !(avail_w > 0.0) || !(avail_h > 0.0) {
        return;
    }

    if let Ok(size) = window.inner_size() {
        let cur_w = size.width as f64 / dpi;
        let cur_h = size.height as f64 / dpi;
        let w = cur_w.min(avail_w);
        let h = cur_h.min(avail_h);
        if w < cur_w - 0.5 || h < cur_h - 0.5 {
            let _ = window.set_size(tauri::LogicalSize::new(w, h));
        }
        let x = work.position.x as f64 / dpi + (avail_w - w).max(0.0) / 2.0;
        let y = work.position.y as f64 / dpi + (avail_h - h).max(0.0) / 2.0;
        let _ = window.set_position(tauri::LogicalPosition::new(x, y));
    }

    let scale = scale_pref.unwrap_or_else(|| auto_ui_scale(avail_w, avail_h));
    let _ = window.set_zoom(scale);
}

#[tauri::command]
fn set_ui_scale(window: tauri::WebviewWindow, scale: Option<f64>) -> Result<f64, String> {
    let clamped = scale.map(|s| s.clamp(0.5, 2.0));
    fit_window_scale_only(&window, clamped)
}

fn fit_window_scale_only(
    window: &tauri::WebviewWindow,
    scale_pref: Option<f64>,
) -> Result<f64, String> {
    let resolved = match scale_pref {
        Some(s) => s,
        None => {
            let monitor = window
                .current_monitor()
                .map_err(|e| e.to_string())?
                .ok_or("no monitor")?;
            let dpi = monitor.scale_factor();
            let work = monitor.work_area();
            auto_ui_scale(work.size.width as f64 / dpi, work.size.height as f64 / dpi)
        }
    };
    window.set_zoom(resolved).map_err(|e| e.to_string())?;
    Ok(resolved)
}

#[tauri::command]
async fn fonts_with_char(paths: Vec<String>, codepoint: u32) -> Result<Vec<String>, String> {
    let Some(ch) = char::from_u32(codepoint) else {
        return Err("not a Unicode character".into());
    };
    tauri::async_runtime::spawn_blocking(move || sweep_charset(&paths, ch))
        .await
        .map_err(|e| e.to_string())
}

fn sweep_charset(paths: &[String], ch: char) -> Vec<String> {
    let workers = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .min(8)
        .max(1);
    let chunk = paths.len().div_ceil(workers).max(1);
    std::thread::scope(|scope| {
        let handles: Vec<_> = paths
            .chunks(chunk)
            .map(|group| {
                scope.spawn(move || {
                    let mut found = Vec::new();
                    for path in group {
                        let Ok(data) = parser::read_sfnt(std::path::Path::new(path)) else {
                            continue;
                        };
                        let data = repair::readable(data);
                        let count = ttf_parser::fonts_in_collection(&data).unwrap_or(1);
                        let covered = (0..count).any(|i| {
                            ttf_parser::Face::parse(&data, i)
                                .map(|f| f.glyph_index(ch).is_some())
                                .unwrap_or(false)
                        });
                        if covered {
                            found.push(path.clone());
                        }
                    }
                    found
                })
            })
            .collect();
        handles
            .into_iter()
            .filter_map(|h| h.join().ok())
            .flatten()
            .collect::<Vec<String>>()
    })
}

#[tauri::command]
async fn get_preview_font(
    path: String,
    face_index: u32,
    raw: Option<bool>,
) -> Result<tauri::ipc::Response, String> {
    local::check(&path)?;
    if !parser::is_font_file(std::path::Path::new(&path)) {
        return Err("Select a font file".into());
    }
    if raw.unwrap_or(false) {
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        if bytes.starts_with(b"ttcf") {
            return repair::standalone(&bytes, face_index)
                .map(|face| tauri::ipc::Response::new(repair::readable(face)))
                .ok_or_else(|| "Unsupported collection face.".into());
        }
        return Ok(tauri::ipc::Response::new(repair::readable(bytes)));
    }
    let data = parser::read_sfnt(std::path::Path::new(&path))?;
    match repair::rebuild(&data, face_index) {
        Some(fixed) => {
            diag::log(&format!(
                "preview: webview refused {path}, rebuilt a clean copy"
            ));
            Ok(tauri::ipc::Response::new(fixed))
        }
        None => {
            diag::log(&format!(
                "preview: webview refused {path}, no clean copy possible"
            ));
            Err(format!("couldn't rebuild a preview for {path}"))
        }
    }
}

#[tauri::command]
async fn proof_data(
    path: String,
    face_index: u32,
    expected: Option<String>,
    repaired: bool,
) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = std::path::Path::new(&path);
        local::check(file)?;
        if !parser::is_font_file(file) {
            return Err("Select a font file.".to_string());
        }
        let bytes = std::fs::read(file).map_err(|e| e.to_string())?;
        proof::verify(&bytes, expected.as_deref())?;
        let data = parser::to_sfnt(bytes).ok_or("Cannot decode font.")?;
        proof::standalone(data, face_index, repaired).map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_charset(path: String, face_index: u32) -> Result<Vec<u32>, String> {
    let data = parser::read_sfnt(std::path::Path::new(&path))?;
    let symbol = repair::from_symbol(&data);
    let face = ttf_parser::Face::parse(symbol.as_deref().unwrap_or(&data), face_index)
        .map_err(|e| e.to_string())?;
    let mut cps: Vec<u32> = Vec::new();
    if let Some(cmap) = face.tables().cmap {
        for sub in cmap.subtables {
            if !sub.is_unicode() {
                continue;
            }
            sub.codepoints(|cp| {
                // In a symbol font, U+F0xx are the same characters again.
                let again = symbol.is_some() && (0xf000..=0xf0ff).contains(&cp);
                if cp > 0x20 && cp != 0x7f && !again {
                    cps.push(cp);
                }
            });
        }
    }
    cps.sort_unstable();
    cps.dedup();
    Ok(cps)
}

#[tauri::command]
fn write_text_file(store: State<Store>, path: String, content: String) -> Result<(), String> {
    synced::guard(&*store.0.lock().map_err(|e| e.to_string())?, &path)?;
    local::check(&path)?;
    std::fs::write(&path, content).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    local::check(&path)?;
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > tag_io::LIMIT as u64 {
        return Err("file is too large to be a library export".into());
    }
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_features(path: String, face_index: u32) -> Result<Vec<String>, String> {
    let data = parser::read_sfnt(std::path::Path::new(&path))?;
    let face = ttf_parser::Face::parse(&data, face_index).map_err(|e| e.to_string())?;
    let mut tags: Vec<String> = Vec::new();
    let mut collect = |table: Option<ttf_parser::opentype_layout::LayoutTable>| {
        if let Some(t) = table {
            for f in t.features {
                tags.push(String::from_utf8_lossy(&f.tag.to_bytes()).into_owned());
            }
        }
    };
    collect(face.tables().gsub);
    collect(face.tables().gpos);
    tags.sort_unstable();
    tags.dedup();
    Ok(tags)
}

#[tauri::command]
async fn copy_fonts(
    store: State<'_, Store>,
    dest_dir: String,
    name: String,
    families: Vec<export::Group>,
) -> Result<export::Report, String> {
    synced::guard(&*store.0.lock().map_err(|e| e.to_string())?, &dest_dir)?;
    local::check(&dest_dir)?;
    tauri::async_runtime::spawn_blocking(move || {
        export::export(std::path::Path::new(&dest_dir), &name, &families)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_folders(store: State<Store>) -> Result<Vec<String>, String> {
    let state = store.0.lock().map_err(|e| e.to_string())?;
    Ok(watched::roots(&state.extra_dirs))
}

#[tauri::command]
fn set_folders(
    app: tauri::AppHandle,
    store: State<Store>,
    folders: Vec<String>,
) -> Result<(), String> {
    let folders = watched::roots(&folders);
    {
        let mut state = store.0.lock().map_err(|e| e.to_string())?;
        for p in folders.iter().filter(|p| !state.extra_dirs.contains(p)) {
            local::check(p)?;
            synced::guard_tree(&state, p)?;
            if !std::path::Path::new(p).is_dir() {
                return Err(format!("Folder is not available locally: {p}"));
            }
        }
        let before = std::mem::replace(&mut state.extra_dirs, folders.clone());
        if let Err(e) = store::save(&state) {
            state.extra_dirs = before;
            return Err(e);
        }
    }
    watch(&app, &folders)
}

/// Ask the sync app for fonts that it keeps online only. They show up when
/// they have arrived. Returns how many it has been asked for.
#[tauri::command]
async fn download_fonts(store: State<'_, Store>, paths: Vec<String>) -> Result<usize, String> {
    let roots = get_folders(store)?;
    let asked = paths
        .iter()
        .filter(|p| roots.iter().any(|root| synced::below(p, root)))
        .filter(|p| local::keep_here(std::path::Path::new(p)).is_ok());
    Ok(asked.count())
}

/// Tells the PCs that share tags apart, also when a TypeCast folder was copied.
#[tauri::command]
fn computer_name() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_default()
}

#[tauri::command]
fn portable_dir() -> Option<String> {
    store::portable_dir().map(|dir| dir.to_string_lossy().into_owned())
}

fn watch(app: &tauri::AppHandle, extra: &[String]) -> Result<(), String> {
    let handle: State<watcher::WatchHandle> = app.state();
    let mut slot = handle.0.lock().map_err(|e| e.to_string())?;
    *slot = None;
    let dirs = scanner::all_dirs(extra)
        .into_iter()
        .map(|(d, _, _)| d)
        .collect();
    *slot = Some(watcher::start(app.clone(), dirs)?);
    Ok(())
}

/// Started by Windows at sign-in: keep the fonts in step, show no window.
struct Hidden(bool);
#[tauri::command]
fn starts_hidden(hidden: State<Hidden>) -> bool {
    hidden.0
}

/// A window that shows TypeCast's own pages and nothing else.
fn own_window<M: Manager<tauri::Wry>>(
    manager: &M,
    config: &tauri::utils::config::WindowConfig,
) -> tauri::Result<tauri::WebviewWindow> {
    let window = tauri::WebviewWindowBuilder::from_config(manager, config)?
        .on_navigation(|url| {
            (matches!(url.scheme(), "http" | "https")
                && url.host_str() == Some("tauri.localhost")
                && url.port().is_none())
                || url.scheme() == "tauri" && url.host_str() == Some("localhost")
                || cfg!(debug_assertions)
                    && url.host_str() == Some("localhost")
                    && url.port() == Some(1420)
        })
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build()?;
    text_menu::trim(&window);
    Ok(window)
}

/// The same interface size as in the main window.
fn set_zoom_for(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    let pref = app
        .state::<Store>()
        .0
        .lock()
        .ok()
        .and_then(|s| s.prefs.get("uiScale").and_then(|v| v.as_f64()))
        .map(|s| s.clamp(0.5, 2.0));
    let _ = fit_window_scale_only(window, pref);
}

fn close_to_tray_enabled(app: &tauri::AppHandle) -> bool {
    app.try_state::<Store>()
        .and_then(|store| {
            store
                .0
                .lock()
                .ok()
                .and_then(|s| s.prefs.get("closeToTray").and_then(|v| v.as_bool()))
        })
        .unwrap_or(false)
}

fn show_main(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn build_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::TrayIconBuilder;

    let show = MenuItem::with_id(app, "show", "Show TypeCast", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;

    let icon = app
        .default_window_icon()
        .ok_or_else(|| tauri::Error::InvalidIcon(std::io::Error::other("no bundled window icon")))?
        .clone();

    TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .tooltip("TypeCast")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
            "quit" => {
                // Quitting half way through a fix would leave it half done.
                if app.state::<cleaner::commands::Cleaner>().busy() {
                    if let Some(w) = app.get_webview_window(cleaner::commands::WINDOW) {
                        let _ = w.set_focus();
                    }
                } else {
                    app.exit(0);
                }
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let tauri::tray::TrayIconEvent::Click {
                button: tauri::tray::MouseButton::Left,
                button_state: tauri::tray::MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[tauri::command]
fn get_prefs(store: State<Store>) -> Result<serde_json::Value, String> {
    let state = store.0.lock().map_err(|e| e.to_string())?;
    Ok(state.prefs.clone())
}

#[tauri::command]
fn set_prefs(store: State<Store>, prefs: serde_json::Value) -> Result<(), String> {
    let mut state = store.0.lock().map_err(|e| e.to_string())?;
    state.prefs = prefs;
    store::save(&state)
}

fn stop_with(message: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR};
    let (text, title) = (registry::wide(message), registry::wide("TypeCast"));
    let owner = std::ptr::null_mut();
    unsafe { MessageBoxW(owner, text.as_ptr(), title.as_ptr(), MB_ICONERROR) };
}
fn agree_to(question: &str) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, IDYES, MB_ICONWARNING, MB_YESNO,
    };
    let (text, title) = (registry::wide(question), registry::wide("TypeCast"));
    let (owner, kind) = (std::ptr::null_mut(), MB_YESNO | MB_ICONWARNING);
    unsafe { MessageBoxW(owner, text.as_ptr(), title.as_ptr(), kind) == IDYES }
}
const DAMAGED: &str = "TypeCast can't read the file with your tags, notes and settings. \
    It is damaged.\n\nDo you want to go back to the version from before the last change? \
    The damaged file stays in the same folder, as state.damaged.json.";

pub fn run() {
    // The copy that does the all-users part of a fix: one job, then gone.
    let mut args = std::env::args_os().skip(1);
    if args.next().is_some_and(|a| a == cleaner::helper::FLAG) {
        let job = args.next().and_then(|a| a.into_string().ok());
        let hash = args.next().and_then(|a| a.into_string().ok());
        std::process::exit(match (job, hash) {
            (Some(job), Some(hash)) => cleaner::helper::run(&job, &hash),
            _ => 1,
        });
    }
    if let Err(e) = store::prepare_profile() {
        return stop_with(&e);
    }
    let background = std::env::args_os().any(|arg| arg == startup::BACKGROUND);
    // Two running copies would overwrite each other's tags and settings.
    let Some(claim) = startup::claim(&store::app_data_dir(), background) else {
        return;
    };
    let state = match store::load() {
        Ok(state) => state,
        Err(e) => {
            let Some(state) = store::spare().filter(|_| agree_to(DAMAGED)) else {
                return stop_with(&e);
            };
            if let Err(e) = store::replace_damaged(&state) {
                return stop_with(&e);
            }
            state
        }
    };
    if let Some(dir) = store::portable_dir() {
        unsafe { std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", dir.join("WebView2")) };
    }
    diag::session_start();
    startup::refresh_autostart();

    let ui_scale_pref = state
        .prefs
        .get("uiScale")
        .and_then(|v| v.as_f64())
        .map(|s| s.clamp(0.5, 2.0));
    let extra_dirs = state.extra_dirs.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Store(std::sync::Mutex::new(state)))
        .manage(scanner::Cache::new(
            store::app_data_dir().join("scan-cache.json"),
        ))
        .manage(watcher::WatchHandle(std::sync::Mutex::new(None)))
        .manage(cleaner::commands::Cleaner::default())
        .setup(move |app| {
            synced::start(app.handle());
            let tray_ok = build_tray(app.handle()).is_ok();
            // Without a tray icon there would be no way to open the window.
            app.manage(Hidden(background && tray_ok));
            let window = own_window(app, &app.config().app.windows[0])?;
            window.set_title("TypeCast")?;
            if let Some(window) = app.get_webview_window("main") {
                fit_window(&window, ui_scale_pref);
            }
            let handle = app.handle().clone();
            claim.on_request(move || show_main(&handle));
            if let Some(window) = app.get_webview_window("main") {
                let handle = app.handle().clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        let cleaner = handle.get_webview_window(cleaner::commands::WINDOW);
                        if tray_ok && close_to_tray_enabled(&handle) {
                            api.prevent_close();
                            if let Some(w) = handle.get_webview_window("main") {
                                let _ = w.hide();
                            }
                        } else if handle.state::<cleaner::commands::Cleaner>().busy() {
                            // Quitting half way through a fix would leave it
                            // half done.
                            api.prevent_close();
                            if let Some(w) = cleaner {
                                let _ = w.set_focus();
                            }
                        } else if let Some(w) = cleaner {
                            let _ = w.close();
                        }
                    }
                });
            }
            let _ = watch(app.handle(), &extra_dirs);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            startup::set_autostart,
            startup::get_autostart,
            starts_hidden,
            scan_fonts,
            font_license,
            set_fonts_active,
            synced::turn_on,
            synced::turn_off,
            synced::synced_folder_status,
            synced::count_fonts,
            synced::set_synced_folder,
            synced::sync_synced_folder,
            synced::stop_synced_folder,
            delete_fonts,
            linked_fonts,
            forget_fonts,
            list_trash,
            restore_from_trash,
            empty_trash,
            local::reveal_local,
            get_tags,
            get_tag_workspace,
            save_tag_workspace,
            tag_exchange,
            get_collections,
            get_favorites,
            get_notes,
            set_note,
            copy_fonts,
            write_text_file,
            read_text_file,
            get_features,
            get_charset,
            fonts_with_char,
            proof_data,
            get_preview_font,
            computer_name,
            portable_dir,
            set_ui_scale,
            cleaner::commands::cleaner_open,
            cleaner::commands::cleaner_scan,
            cleaner::commands::cleaner_plan,
            cleaner::commands::cleaner_fix,
            cleaner::commands::cleaner_undo,
            cleaner::commands::cleaner_clear,
            cleaner::commands::cleaner_ignore,
            cleaner::commands::cleaner_unignore,
            cleaner::commands::cleaner_overview,
            cleaner::commands::cleaner_folder,
            cleaner::commands::cleaner_set_aside,
            cleaner::commands::cleaner_caches,
            get_prefs,
            set_prefs,
            get_folders,
            set_folders,
            download_fonts,
        ])
        .run(tauri::generate_context!())
        .expect("error while running TypeCast");
}
