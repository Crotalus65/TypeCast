//! The cleaner's window and what it can ask for. The window sends back only the
//! names of findings and choices from the last scan, never paths to act on.
use super::{
    analyze::{self, Context},
    apply::{self, Journal, Outcome, Step, System},
    helper::{self, Failure, Job},
    model::*,
    windows::{self, LeftAlone, Machine, Ours},
};
use crate::{bin, diag, local, registry, store, synced};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, Runtime};

pub const WINDOW: &str = "clean";
const FOLDER_LIMIT: usize = 60_000;
const BACKUPS_KEPT: usize = 20;

#[derive(Default)]
pub struct Cleaner {
    last: Mutex<Last>,
    busy: AtomicBool,
}
#[derive(Default)]
struct Last {
    findings: Vec<Finding>,
    inventory: Option<Inventory>,
    /// The files of the last folder that was looked through.
    folder: Option<(String, Vec<FontFile>)>,
}
impl Cleaner {
    pub fn busy(&self) -> bool {
        self.busy.load(Ordering::SeqCst)
    }
}

/// One job at a time.
struct Busy<'a>(&'a AtomicBool);
impl<'a> Busy<'a> {
    fn claim(cleaner: &'a Cleaner) -> Result<Self, String> {
        if cleaner.busy.swap(true, Ordering::SeqCst) {
            return Err("The cleaner is still busy with the last request.".into());
        }
        Ok(Busy(&cleaner.busy))
    }
}
impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Where the cleaner keeps its records and what it set aside: on this PC, out of
/// reach of any syncing, wherever TypeCast itself was unpacked.
fn data() -> Result<PathBuf, String> {
    Ok(dirs::data_local_dir()
        .ok_or("Windows didn't say where to keep the cleaner's files.")?
        .join("TypeCast")
        .join("Cleaner"))
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}
fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Ignored {
    key: String,
    title: String,
    category: Category,
}
fn ignore_list() -> Vec<Ignored> {
    data()
        .ok()
        .and_then(|d| fs::read(d.join("ignore.json")).ok())
        .and_then(|d| serde_json::from_slice(&d).ok())
        .unwrap_or_default()
}
fn save_ignore_list(list: &[Ignored]) -> Result<(), String> {
    let json = serde_json::to_vec_pretty(list).map_err(|e| e.to_string())?;
    apply::replace_file(&data()?.join("ignore.json"), &json)
}

/// One batch of fixes that was carried out.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Run {
    id: String,
    when: u64,
    lines: Vec<String>,
    outcome: Outcome,
    undone: bool,
    /// The files it set aside have been cleared, so it can't be taken back.
    cleared: bool,
}
impl Default for Run {
    fn default() -> Self {
        Run {
            id: String::new(),
            when: 0,
            lines: Vec::new(),
            outcome: Outcome::default(),
            undone: false,
            cleared: false,
        }
    }
}
fn run_dir(id: &str) -> Result<PathBuf, String> {
    Ok(data()?.join("Runs").join(id))
}
fn save_run(run: &Run) -> Result<(), String> {
    let json = serde_json::to_vec_pretty(run).map_err(|e| e.to_string())?;
    apply::replace_file(&run_dir(&run.id)?.join("run.json"), &json)
}
/// Newest first.
fn runs() -> Vec<Run> {
    let Ok(dir) = data().map(|d| d.join("Runs")) else {
        return Vec::new();
    };
    let mut out: Vec<Run> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let data = fs::read(item.ok()?.path().join("run.json")).ok()?;
            serde_json::from_slice(&data).ok()
        })
        .collect();
    out.sort_by_key(|r| std::cmp::Reverse(r.when));
    out
}

fn files_in(dir: &Path) -> (usize, u64) {
    walkdir::WalkDir::new(dir)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file())
        .fold((0, 0), |(n, size), e| {
            (n + 1, size + e.metadata().map_or(0, |m| m.len()))
        })
}

/// What TypeCast itself looks after, which the cleaner doesn't touch.
fn ours<R: Runtime>(app: &AppHandle<R>) -> Result<Ours, String> {
    let store: tauri::State<store::Store> = app.state();
    let state = store.0.lock().map_err(|e| e.to_string())?;
    let sync = store::AppState {
        synced_folder: state.synced_folder.clone(),
        local_sync: state.local_sync.clone(),
        ..Default::default()
    };
    let mut off: HashSet<String> = state
        .deactivated
        .iter()
        .chain(state.registry_backup.values())
        .chain(state.parked.keys())
        .chain(state.parked.values())
        .map(|p| path_key(p))
        .collect();
    drop(state);
    // Fonts that an old version took off its list, leaving the file.
    off.extend(
        bin::list()
            .into_iter()
            .filter(|e| e.original_path == e.trashed_path)
            .map(|e| path_key(&e.original_path)),
    );
    Ok(Ours {
        synced: Box::new(move |path| synced::guard(&sync, path).is_err()),
        off,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stored {
    files: usize,
    bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    findings: Vec<Finding>,
    ignored: Vec<Ignored>,
    /// Font files looked at.
    files: usize,
    installed: usize,
    unreadable: usize,
    left_alone: LeftAlone,
    quarantine: Stored,
    runs: Vec<Run>,
}

fn overview(report: &mut Report) -> Result<(), String> {
    let (files, bytes) = files_in(&data()?.join("Quarantine"));
    report.quarantine = Stored { files, bytes };
    report.runs = runs().into_iter().take(20).collect();
    report.ignored = ignore_list();
    Ok(())
}

/// Delete what was in use last time, now that it may be free.
fn finish_pending() {
    for run in runs().into_iter().filter(|r| !r.undone) {
        for name in ["after.json", "admin.json"] {
            let Ok(dir) = run_dir(&run.id) else { return };
            let Ok(mut journal) = Journal::open(dir.join(name)) else {
                continue;
            };
            let mut machine = Machine::new();
            let mut changed = false;
            for step in &mut journal.steps {
                let Step::Quarantined {
                    original,
                    hash,
                    pending,
                    ..
                } = step
                else {
                    continue;
                };
                if !*pending {
                    continue;
                }
                let gone = !Path::new(original).exists();
                let ours = !gone
                    && name == "after.json"
                    && fs::read(&*original).is_ok_and(|d| super::fontinfo::digest(&d) == *hash)
                    && !machine.referenced(original);
                if ours {
                    machine.unload(original);
                }
                if gone || (ours && machine.delete_file(original) == Ok(true)) {
                    *pending = false;
                    changed = true;
                }
            }
            if changed {
                let _ = journal.save();
            }
        }
    }
}

fn scan<R: Runtime>(app: &AppHandle<R>) -> Result<Report, String> {
    let ours = ours(app)?;
    finish_pending();
    let progress = |done: usize, total: usize| {
        let _ = app.emit_to(WINDOW, "cleaner:progress", (done, total));
    };
    let (inventory, left_alone) = windows::inventory(&ours, &progress);
    let system = windows::system_fonts();
    let findings = analyze::analyze(&inventory, &Context { system: &system });
    let hidden: HashSet<String> = ignore_list().into_iter().map(|i| i.key).collect();
    let shown: Vec<Finding> = findings
        .iter()
        .filter(|f| !hidden.contains(&f.key))
        .cloned()
        .collect();
    let mut report = Report {
        findings: shown,
        ignored: Vec::new(),
        files: inventory.files.iter().filter(|f| !f.faces.is_empty()).count(),
        installed: inventory.entries.len(),
        unreadable: inventory
            .files
            .iter()
            .filter(|f| f.presence == Presence::Locked)
            .count(),
        left_alone,
        quarantine: Stored { files: 0, bytes: 0 },
        runs: Vec::new(),
    };
    overview(&mut report)?;
    diag::log(&format!(
        "cleaner: scanned {} files, {} findings",
        inventory.files.len(),
        findings.len()
    ));
    let cleaner = app.state::<Cleaner>();
    let mut last = cleaner.last.lock().map_err(|e| e.to_string())?;
    last.findings = findings;
    last.inventory = Some(inventory);
    Ok(report)
}

#[derive(Deserialize)]
pub struct Pick {
    key: String,
    choice: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    lines: Vec<String>,
    warnings: Vec<String>,
    admin: bool,
}

fn planned<R: Runtime>(app: &AppHandle<R>, picks: &[Pick]) -> Result<(apply::Plan, bool), String> {
    let cleaner = app.state::<Cleaner>();
    let last = cleaner.last.lock().map_err(|e| e.to_string())?;
    let mut chosen = Vec::new();
    for pick in picks {
        let finding = last
            .findings
            .iter()
            .find(|f| f.key == pick.key)
            .ok_or("The list has changed. Scan again.")?;
        let choice = finding
            .choices
            .get(pick.choice)
            .ok_or("The list has changed. Scan again.")?;
        chosen.push((finding, choice));
    }
    let admin = chosen.iter().any(|(_, c)| c.admin);
    Ok((apply::plan(&chosen)?, admin))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Done {
    outcome: Outcome,
}

/// Keep a copy of both lists as a .reg file, as a last resort.
fn back_up_lists(id: &str) -> Result<(), String> {
    let section = |hive: Hive, root: &str| {
        let values: Vec<(String, String, bool)> = windows::entries(hive)
            .into_iter()
            .map(|e| (e.name, e.data, e.expand))
            .collect();
        (
            format!(r"{root}\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts"),
            values,
        )
    };
    let file = apply::reg_file(&[
        section(Hive::Machine, "HKEY_LOCAL_MACHINE"),
        section(Hive::Account, "HKEY_CURRENT_USER"),
    ]);
    let dir = data()?.join("Backups");
    apply::replace_file(&dir.join(format!("{id}.reg")), &file)?;
    prune_backups(&dir, BACKUPS_KEPT);
    Ok(())
}

/// Keep the newest few. Their names are the times they were made.
fn prune_backups(dir: &Path, keep: usize) {
    let mut old: Vec<PathBuf> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|item| item.path())
        .filter(|path| path.extension().is_some_and(|e| e == "reg"))
        .collect();
    old.sort();
    old.reverse();
    for path in old.into_iter().skip(keep) {
        let _ = fs::remove_file(path);
    }
}

/// Take back what was done before the rest turned out to be impossible. The
/// record is dropped only if everything came back, so that Undo can try again.
fn roll_back(
    machine: &mut Machine,
    before: &Journal,
    unloaded: &[String],
    mut run: Run,
) -> &'static str {
    let mut back = Outcome::default();
    apply::undo(machine, &before.steps, &mut HashMap::new(), &mut back);
    for path in unloaded {
        if machine.referenced(path) {
            machine.load(path);
        }
    }
    if back.failed.is_empty() {
        if let Ok(dir) = run_dir(&run.id) {
            let _ = fs::remove_dir_all(dir);
        }
        "Nothing was changed."
    } else {
        run.outcome = back;
        let _ = save_run(&run);
        "Not everything could be put back. Use Undo to try again."
    }
}

fn elevated(job: &Job, id: &str) -> Result<helper::JobResult, Failure> {
    let file = data()
        .map_err(Failure::Failed)?
        .join("Jobs")
        .join(format!("{id}.json"));
    helper::elevate(job, &file)
}

fn fix<R: Runtime>(app: &AppHandle<R>, picks: &[Pick]) -> Result<Done, String> {
    let (plan, _) = planned(app, picks)?;
    if plan.lines.is_empty() {
        return Err("Nothing is checked.".into());
    }
    let id = now().to_string();
    let dir = run_dir(&id)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    back_up_lists(&id)?;
    // Recorded before anything changes, so that Undo finds it even if
    // TypeCast is stopped half way.
    let mut run = Run {
        id: id.clone(),
        when: now(),
        lines: plan.lines.clone(),
        ..Default::default()
    };
    save_run(&run)?;
    let quarantine_dir = data()?.join("Quarantine").join(&id);
    let account = windows::account_fonts();
    let system = windows::system_fonts();
    let mut machine = Machine::new();
    let mut before = Journal::open(dir.join("before.json"))?;
    let mut out = Outcome::default();
    let _batch = registry::batch();
    registry::broadcast_font_change();

    for op in &plan.adopts {
        let Op::Adopt { from, name } = op else {
            continue;
        };
        let folder = Path::new(&account);
        if let Err(e) = apply::adopt(&mut machine, &mut before, from, name, folder, &mut out) {
            let said = roll_back(&mut machine, &before, &plan.unload, run);
            return Err(format!("{e} {said}"));
        }
    }
    let mut unregister = plan.unregister.clone();
    for op in &plan.tries {
        for more in apply::try_load(&mut machine, op, &mut out) {
            if !unregister.contains(&more) {
                unregister.push(more);
            }
        }
    }
    for path in &plan.unload {
        machine.unload(path);
    }
    let (for_all, mine): (Vec<Op>, Vec<Op>) = unregister
        .into_iter()
        .partition(|op| matches!(op, Op::Unregister { hive: Hive::Machine, .. }));
    apply::unregister(&mut machine, &mut before, &mine, &mut out);

    let (in_system, own): (Vec<Op>, Vec<Op>) = plan
        .quarantine
        .clone()
        .into_iter()
        .partition(|op| matches!(op, Op::Quarantine { path, .. } if is_below(path, &system)));
    if !(for_all.is_empty() && in_system.is_empty()) {
        let job = Job {
            unregister: for_all,
            quarantine: in_system,
            journal: dir.join("admin.json"),
            quarantine_dir: quarantine_dir.clone(),
            result: dir.join("result.json"),
            ..Default::default()
        };
        match elevated(&job, &id) {
            Ok(result) => out.extend(result.outcome),
            Err(failure) => {
                let nothing_done = Journal::open(dir.join("admin.json"))
                    .map(|j| j.steps.is_empty())
                    .unwrap_or(false);
                match failure {
                    Failure::Declined => {
                        let said = roll_back(&mut machine, &before, &plan.unload, run);
                        return Err(format!("You didn't approve. {said}"));
                    }
                    Failure::Failed(e) if nothing_done => {
                        let said = roll_back(&mut machine, &before, &plan.unload, run);
                        return Err(format!("{e} {said}"));
                    }
                    Failure::Failed(e) => out.failed.push(e),
                }
            }
        }
    }

    let mut after = Journal::open(dir.join("after.json"))?;
    apply::quarantine(&mut machine, &mut after, &own, &quarantine_dir, &mut out);
    for path in &plan.keeps {
        if Path::new(path).exists() {
            machine.load(path);
        }
    }
    diag::log(&format!(
        "cleaner: run {id}: {} done, {} failed, {} later",
        out.done.len(),
        out.failed.len(),
        out.later.len()
    ));
    run.outcome = out.clone();
    save_run(&run)?;
    Ok(Done { outcome: out })
}

fn undo() -> Result<Done, String> {
    let mut run = runs()
        .into_iter()
        .find(|r| !r.undone && !r.cleared)
        .ok_or("There is nothing to undo.")?;
    let dir = run_dir(&run.id)?;
    let _batch = registry::batch();
    registry::broadcast_font_change();
    let mut machine = Machine::new();
    let mut moved = HashMap::new();
    let mut out = Outcome::default();
    let admin = Journal::open(dir.join("admin.json"))?.steps;
    if !admin.is_empty() {
        let job = Job {
            undo: admin,
            journal: dir.join("admin-undo.json"),
            quarantine_dir: data()?.join("Quarantine").join(&run.id),
            result: dir.join("result.json"),
            ..Default::default()
        };
        match elevated(&job, &run.id) {
            Ok(result) => {
                out.extend(result.outcome);
                moved = result.moved;
            }
            Err(Failure::Declined) => {
                return Err("You didn't approve, so nothing was changed.".into())
            }
            Err(Failure::Failed(e)) => return Err(e),
        }
    }
    let after = Journal::open(dir.join("after.json"))?.steps;
    apply::undo(&mut machine, &after, &mut moved, &mut out);
    let before = Journal::open(dir.join("before.json"))?.steps;
    apply::undo(&mut machine, &before, &mut moved, &mut out);
    // If something couldn't be brought back, Undo stays available to try again.
    run.undone = out.failed.is_empty();
    save_run(&run)?;
    Ok(Done { outcome: out })
}

fn clear() -> Result<(), String> {
    let quarantine = data()?.join("Quarantine");
    for mut run in runs() {
        let dir = run_dir(&run.id)?;
        let set_aside = ["admin.json", "after.json"].iter().any(|name| {
            Journal::open(dir.join(name)).is_ok_and(|j| {
                j.steps
                    .iter()
                    .any(|s| matches!(s, Step::Quarantined { .. }))
            })
        });
        if set_aside && !run.cleared && !run.undone {
            run.cleared = true;
            save_run(&run)?;
        }
    }
    match fs::remove_dir_all(&quarantine) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Couldn't clear everything: {e}")),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderFile {
    path: String,
    title: String,
    version: String,
    format: String,
    size: u64,
    face: u32,
    /// Installed from here, so it can't be moved.
    installed: bool,
    /// How this file stands to the installed fonts.
    status: &'static str,
    detail: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderGroup {
    identical: bool,
    title: String,
    files: Vec<FolderFile>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderReport {
    folder: String,
    looked: usize,
    skipped: usize,
    groups: Vec<FolderGroup>,
    /// Every file, for checking before installing.
    files: Vec<FolderFile>,
}

/// Folders that the cleaner may look through at your request.
fn folder_allowed<R: Runtime>(app: &AppHandle<R>, folder: &str) -> Result<(), String> {
    local::check(folder)?;
    if !Path::new(folder).is_dir() {
        return Err("Choose a folder.".into());
    }
    let store: tauri::State<store::Store> = app.state();
    synced::guard_tree(&*store.0.lock().map_err(|e| e.to_string())?, folder)?;
    if super::rules::in_adobe_folder(&format!("{folder}\\")) {
        return Err("Adobe's folders are left to Creative Cloud.".into());
    }
    let windows = text(&windows::windows_dir());
    let account = windows::account_fonts();
    if [&windows, &account]
        .iter()
        .any(|d| path_key(folder) == path_key(d) || is_below(folder, d) || is_below(d, folder))
    {
        return Err(
            "Choose a folder that doesn't hold Windows' own font folders; the scan covers those."
                .into(),
        );
    }
    Ok(())
}

fn folder_file(file: &FontFile) -> FolderFile {
    let face = file.faces.first();
    FolderFile {
        path: file.path.clone(),
        title: face.map_or_else(
            || file_name(&file.path).to_string(),
            |f| format!("{} {}", f.family, f.style),
        ),
        version: face.map(analyze::shown_version).unwrap_or_default(),
        format: match face {
            Some(f) if f.cff => "OpenType (CFF)".into(),
            Some(_) if matches!(extension(&file.path).as_str(), "ttc" | "otc") => {
                "Collection".into()
            }
            Some(_) => "TrueType".into(),
            None => "Unreadable".into(),
        },
        size: file.size,
        face: face.map_or(0, |f| f.index),
        installed: false,
        status: "new",
        detail: String::new(),
    }
}

fn look_through<R: Runtime>(app: &AppHandle<R>, folder: &str) -> Result<FolderReport, String> {
    folder_allowed(app, folder)?;
    let ours = ours(app)?;
    let cleaner = app.state::<Cleaner>();
    let installed = cleaner
        .last
        .lock()
        .map_err(|e| e.to_string())?
        .inventory
        .clone();
    let installed = match installed {
        Some(inventory) => inventory,
        None => windows::inventory(&ours, &|_, _| {}).0,
    };

    let mut paths = Vec::new();
    let mut skipped = 0;
    let walk = walkdir::WalkDir::new(folder)
        .into_iter()
        // Never through a junction or a link, and never into online-only folders.
        .filter_entry(|e| e.depth() == 0 || local::check_child(e.path()).is_ok());
    for item in walk.filter_map(Result::ok) {
        let path = text(item.path());
        if item.file_type().is_file()
            && matches!(extension(&path).as_str(), "ttf" | "otf" | "ttc" | "otc")
        {
            if paths.len() >= FOLDER_LIMIT {
                return Err(format!(
                    "That folder holds more than {FOLDER_LIMIT} fonts. Choose a smaller part."
                ));
            }
            paths.push(path);
        }
    }
    let mut files = Vec::new();
    for (index, path) in paths.iter().enumerate() {
        if index % 20 == 0 {
            let _ = app.emit_to(WINDOW, "cleaner:progress", (index, paths.len()));
        }
        if local::check(path).is_err()
            || (ours.synced)(path)
            || ours.off.contains(&path_key(path))
            || super::rules::in_adobe_folder(path)
        {
            skipped += 1;
            continue;
        }
        match windows::examine(path) {
            Some(file) if file.presence == Presence::Here => files.push(file),
            _ => skipped += 1,
        }
    }

    let registered: HashSet<String> = windows::entries(Hive::Machine)
        .into_iter()
        .chain(windows::entries(Hive::Account))
        .map(|e| path_key(&e.path))
        .collect();
    let mut by_hash: HashMap<&str, &FontFile> = HashMap::new();
    let mut by_name: HashMap<(String, String), Vec<&FontFile>> = HashMap::new();
    for file in installed.files.iter().filter(|f| {
        installed
            .entries
            .iter()
            .any(|e| path_key(&e.path) == path_key(&f.path))
    }) {
        by_hash.insert(&file.hash, file);
        for face in &file.faces {
            by_name
                .entry((face.family.to_lowercase(), face.style.to_lowercase()))
                .or_default()
                .push(file);
        }
    }
    let describe = |file: &FontFile| {
        let mut row = folder_file(file);
        row.installed = registered.contains(&path_key(&file.path));
        if file.faces.is_empty() {
            row.status = "broken";
            row.detail = "Can't be read as a font".into();
        } else if let Some(same) = by_hash.get(file.hash.as_str()) {
            row.status = "installed";
            row.detail = if path_key(&same.path) == path_key(&file.path) {
                "Installed from here".into()
            } else {
                format!("The same file is installed as {}", same.path)
            };
        } else if let Some(other) = file.faces.iter().find_map(|f| {
            by_name
                .get(&(f.family.to_lowercase(), f.style.to_lowercase()))
                .and_then(|list| list.first())
        }) {
            row.status = "other";
            let version = other
                .faces
                .first()
                .map(analyze::shown_version)
                .unwrap_or_default();
            row.detail = format!("Another copy is installed, version {version}");
        }
        row
    };
    let groups = analyze::duplicates(&files)
        .into_iter()
        .map(|(identical, members)| FolderGroup {
            identical,
            title: folder_file(&files[members[0]]).title,
            files: members.iter().map(|&i| describe(&files[i])).collect(),
        })
        .collect();
    let report = FolderReport {
        folder: folder.to_string(),
        looked: files.len(),
        skipped,
        groups,
        files: files.iter().map(describe).collect(),
    };
    cleaner.last.lock().map_err(|e| e.to_string())?.folder = Some((folder.to_string(), files));
    Ok(report)
}

fn set_aside<R: Runtime>(app: &AppHandle<R>, paths: &[String]) -> Result<Done, String> {
    let cleaner = app.state::<Cleaner>();
    let (folder, files) = cleaner
        .last
        .lock()
        .map_err(|e| e.to_string())?
        .folder
        .clone()
        .ok_or("Look through the folder again.")?;
    folder_allowed(app, &folder)?;
    let wanted: HashSet<String> = paths.iter().map(|p| path_key(p)).collect();
    let going: Vec<&FontFile> = files
        .iter()
        .filter(|f| wanted.contains(&path_key(&f.path)))
        .collect();
    if going.len() != wanted.len() || going.is_empty() {
        return Err("Look through the folder again.".into());
    }
    // A font may have been switched off since the folder was looked through.
    let ours = ours(app)?;
    if going
        .iter()
        .any(|f| ours.off.contains(&path_key(&f.path)) || (ours.synced)(&f.path))
    {
        return Err("Look through the folder again.".into());
    }
    // Never the last copy of a file.
    for file in &going {
        let left = files.iter().any(|other| {
            other.hash == file.hash
                && !wanted.contains(&path_key(&other.path))
                && Path::new(&other.path).exists()
        });
        let identical = files.iter().filter(|o| o.hash == file.hash).count() > 1;
        if identical && !left {
            return Err(format!(
                "Keep at least one copy of {}.",
                file_name(&file.path)
            ));
        }
    }
    let id = now().to_string();
    let dir = run_dir(&id)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut run = Run {
        id: id.clone(),
        when: now(),
        lines: going
            .iter()
            .map(|f| format!("Move {} to quarantine", f.path))
            .collect(),
        ..Default::default()
    };
    save_run(&run)?;
    let quarantine_dir = data()?.join("Quarantine").join(&id);
    let mut machine = Machine::new();
    machine.folder = Some(folder);
    let ops: Vec<Op> = going
        .iter()
        .map(|f| Op::Quarantine {
            path: f.path.clone(),
            hash: f.hash.clone(),
        })
        .collect();
    let mut journal = Journal::open(dir.join("after.json"))?;
    let mut out = Outcome::default();
    apply::quarantine(&mut machine, &mut journal, &ops, &quarantine_dir, &mut out);
    run.outcome = out.clone();
    save_run(&run)?;
    Ok(Done { outcome: out })
}

/// Caches that GIMP, Inkscape and other programs built from your fonts.
fn program_caches() -> Outcome {
    let mut out = Outcome::default();
    let folders = [
        dirs::data_local_dir().map(|d| d.join("fontconfig").join("cache")),
        dirs::home_dir().map(|d| d.join(".cache").join("fontconfig")),
    ];
    for folder in folders.into_iter().flatten() {
        if local::check(&folder).is_err() || !folder.is_dir() {
            continue;
        }
        let removed = fs::read_dir(&folder)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|item| item.file_type().is_ok_and(|t| t.is_file()))
            .filter(|item| fs::remove_file(item.path()).is_ok())
            .count();
        out.done
            .push(format!("Cleared {removed} files from {}", folder.display()));
    }
    out
}

fn caches(programs: bool) -> Result<Done, String> {
    let mut out = if programs {
        program_caches()
    } else {
        Outcome::default()
    };
    let id = now().to_string();
    let dir = data()?.join("Jobs");
    let job = Job {
        caches: true,
        journal: dir.join(format!("{id}-journal.json")),
        quarantine_dir: data()?.join("Quarantine"),
        result: dir.join(format!("{id}-result.json")),
        ..Default::default()
    };
    match elevated(&job, &id) {
        Ok(result) => out.extend(result.outcome),
        Err(Failure::Declined) => out
            .failed
            .push("You didn't approve, so Windows' own caches stay.".into()),
        Err(Failure::Failed(e)) => out.failed.push(e),
    }
    Ok(Done { outcome: out })
}

/// Run a job away from the window's thread, one at a time.
async fn job<R: Runtime, T: Send + 'static>(
    app: AppHandle<R>,
    changes: bool,
    work: impl FnOnce(&AppHandle<R>) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cleaner = app.state::<Cleaner>();
        let _busy = Busy::claim(&cleaner)?;
        let result = work(&app);
        if changes {
            // The library in the main window looks again.
            let _ = app.emit("fonts:changed", ());
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn cleaner_scan<R: Runtime>(app: AppHandle<R>) -> Result<Report, String> {
    job(app, false, scan).await
}
#[tauri::command]
pub async fn cleaner_plan<R: Runtime>(app: AppHandle<R>, picks: Vec<Pick>) -> Result<Preview, String> {
    let (plan, admin) = planned(&app, &picks)?;
    Ok(Preview {
        lines: plan.lines,
        warnings: plan.warnings,
        admin,
    })
}
#[tauri::command]
pub async fn cleaner_fix<R: Runtime>(app: AppHandle<R>, picks: Vec<Pick>) -> Result<Done, String> {
    job(app, true, move |app| fix(app, &picks)).await
}
#[tauri::command]
pub async fn cleaner_undo<R: Runtime>(app: AppHandle<R>) -> Result<Done, String> {
    job(app, true, |_| undo()).await
}
#[tauri::command]
pub async fn cleaner_clear<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    job(app, false, |_| clear()).await
}
#[tauri::command]
pub async fn cleaner_ignore<R: Runtime>(app: AppHandle<R>,
    key: String,
    title: String,
    category: Category,
) -> Result<(), String> {
    job(app, false, move |_| {
        let mut list = ignore_list();
        list.retain(|i| i.key != key);
        list.push(Ignored {
            key,
            title,
            category,
        });
        save_ignore_list(&list)
    })
    .await
}
#[tauri::command]
pub async fn cleaner_unignore<R: Runtime>(app: AppHandle<R>, key: String) -> Result<(), String> {
    job(app, false, move |_| {
        let mut list = ignore_list();
        list.retain(|i| i.key != key);
        save_ignore_list(&list)
    })
    .await
}
#[tauri::command]
pub async fn cleaner_folder<R: Runtime>(app: AppHandle<R>, folder: String) -> Result<FolderReport, String> {
    job(app, false, move |app| look_through(app, &folder)).await
}
#[tauri::command]
pub async fn cleaner_set_aside<R: Runtime>(app: AppHandle<R>, paths: Vec<String>) -> Result<Done, String> {
    job(app, true, move |app| set_aside(app, &paths)).await
}
#[tauri::command]
pub async fn cleaner_caches<R: Runtime>(app: AppHandle<R>, programs: bool) -> Result<Done, String> {
    job(app, false, move |_| caches(programs)).await
}
#[tauri::command]
pub async fn cleaner_overview<R: Runtime>(app: AppHandle<R>) -> Result<serde_json::Value, String> {
    job(app, false, |_| {
        let (files, bytes) = files_in(&data()?.join("Quarantine"));
        Ok(serde_json::json!({
            "quarantine": Stored { files, bytes },
            "runs": runs().into_iter().take(20).collect::<Vec<_>>(),
            "ignored": ignore_list(),
            "folder": data()?,
        }))
    })
    .await
}

/// Open the cleaner's window, or bring it forward.
#[tauri::command]
pub async fn cleaner_open(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        return Ok(());
    }
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == WINDOW)
        .cloned()
        .ok_or("The cleaner window isn't set up.")?;
    let window = crate::own_window(&app, &config).map_err(|e| e.to_string())?;
    let handle = app.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            // Closing half way through a change would leave it half done.
            if handle.state::<Cleaner>().busy() {
                api.prevent_close();
            }
        }
    });
    crate::set_zoom_for(&app, &window);
    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_newest_backups_are_kept() {
        let dir = std::env::temp_dir().join(format!("typecast-backups-{}", now()));
        fs::create_dir_all(&dir).unwrap();
        for name in ["1000.reg", "1002.reg", "1001.reg", "1003.reg", "note.txt"] {
            fs::write(dir.join(name), name).unwrap();
        }
        prune_backups(&dir, 2);
        let mut left: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .map(|item| item.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        left.sort();
        assert_eq!(left, ["1002.reg", "1003.reg", "note.txt"]);
        fs::remove_dir_all(dir).unwrap();
    }
}
