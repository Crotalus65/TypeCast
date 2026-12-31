//! Carrying out fixes, and taking them back. Every change is written down
//! before it is made, so that Undo works even if the program stops half way.
use super::fontinfo::digest;
use super::model::{file_name, path_key, Choice, Finding, Hive, Op};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Write,
    path::{Path, PathBuf},
};

/// What the cleaner needs of Windows.
pub trait System {
    /// The data of a value in a Fonts key, and whether it holds variables.
    fn value(&self, hive: Hive, name: &str) -> Option<(String, bool)>;
    fn set_value(&mut self, hive: Hive, name: &str, data: &str, expand: bool)
        -> Result<(), String>;
    fn delete_value(&mut self, hive: Hive, name: &str) -> Result<(), String>;
    /// The full path that a value's data stands for.
    fn resolve(&self, hive: Hive, data: &str) -> String;
    /// Whether a value this process looks after still points at a file.
    fn referenced(&self, path: &str) -> bool;
    fn load(&mut self, path: &str) -> bool;
    fn unload(&mut self, path: &str);
    /// Refuses files that must stay where they are, with the reason.
    fn may_move(&self, path: &str) -> Result<(), String>;
    /// Ok(false) if the file is in use and will go later.
    fn delete_file(&mut self, path: &str) -> Result<bool, String>;
}

/// One change that was made.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(tag = "did", rename_all = "camelCase")]
pub enum Step {
    Unregistered {
        hive: Hive,
        name: String,
        data: String,
        expand: bool,
    },
    Registered {
        hive: Hive,
        name: String,
        data: String,
        previous: Option<(String, bool)>,
    },
    Quarantined {
        original: String,
        stored: String,
        hash: String,
        /// The original is still there, to be deleted later.
        pending: bool,
    },
    Copied {
        to: String,
        hash: String,
    },
}

pub struct Journal {
    file: PathBuf,
    pub steps: Vec<Step>,
}
impl Journal {
    /// What was written before, or an empty journal.
    pub fn open(file: PathBuf) -> Result<Journal, String> {
        let steps = match fs::read(&file) {
            Ok(data) => serde_json::from_slice(&data)
                .map_err(|e| format!("The record of earlier changes is damaged: {e}"))?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(e.to_string()),
        };
        Ok(Journal { file, steps })
    }
    pub fn save(&self) -> Result<(), String> {
        let data = serde_json::to_vec_pretty(&self.steps).map_err(|e| e.to_string())?;
        replace_file(&self.file, &data)
    }
    fn push(&mut self, step: Step) -> Result<(), String> {
        self.steps.push(step);
        self.save().inspect_err(|_| {
            self.steps.pop();
        })
    }
    fn forget_last(&mut self) {
        self.steps.pop();
        let _ = self.save();
    }
}

/// Write a file so that it is either the old one or the new one, never half.
pub fn replace_file(file: &Path, data: &[u8]) -> Result<(), String> {
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let part = file.with_extension("part");
    let mut out = fs::File::create(&part).map_err(|e| e.to_string())?;
    out.write_all(data).map_err(|e| e.to_string())?;
    out.sync_all().map_err(|e| e.to_string())?;
    drop(out);
    fs::rename(&part, file).map_err(|e| e.to_string())
}

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
pub struct Outcome {
    pub done: Vec<String>,
    pub failed: Vec<String>,
    /// Files in use, which go when you next open the cleaner or restart.
    pub later: Vec<String>,
}
impl Outcome {
    pub fn extend(&mut self, other: Outcome) {
        self.done.extend(other.done);
        self.failed.extend(other.failed);
        self.later.extend(other.later);
    }
}

/// Write a file where there is none, and read it back.
fn write_new(to: &Path, data: &[u8]) -> Result<(), String> {
    if let Some(dir) = to.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let mut out = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(to)
        .map_err(|e| format!("Couldn’t create {}: {e}", to.display()))?;
    let written = out.write_all(data).and_then(|_| out.sync_all());
    drop(out);
    let result = written.map_err(|e| e.to_string()).and_then(|_| {
        let back = fs::read(to).map_err(|e| e.to_string())?;
        if back == data {
            Ok(())
        } else {
            Err("The copy doesn’t match the original.".to_string())
        }
    });
    if result.is_err() {
        let _ = fs::remove_file(to);
    }
    result
}

/// A name in a folder that nothing has yet: font.ttf, font_1.ttf and so on.
pub fn free_name(dir: &Path, name: &str) -> PathBuf {
    let path = dir.join(name);
    if !path.exists() {
        return path;
    }
    let (stem, extension) = match name.rfind('.') {
        Some(at) if at > 0 => name.split_at(at),
        _ => (name, ""),
    };
    (1..)
        .map(|n| dir.join(format!("{stem}_{n}{extension}")))
        .find(|p| !p.exists())
        .expect("some name is free")
}

fn read_checked(path: &str, hash: &str) -> Result<Vec<u8>, String> {
    let data = fs::read(path).map_err(|e| format!("Couldn’t read {path}: {e}"))?;
    if digest(&data) == hash {
        Ok(data)
    } else {
        Err(format!(
            "{path} has changed since the scan, so it was left alone."
        ))
    }
}

/// Take values out of the Fonts keys.
pub fn unregister(sys: &mut dyn System, journal: &mut Journal, ops: &[Op], out: &mut Outcome) {
    for op in ops {
        let Op::Unregister { hive, name, data } = op else {
            continue;
        };
        let Some((now, expand)) = sys.value(*hive, name) else {
            continue; // Gone already.
        };
        if now != *data {
            out.failed.push(format!(
                "“{name}” has changed since the scan, so it was left alone."
            ));
            continue;
        }
        let result = journal
            .push(Step::Unregistered {
                hive: *hive,
                name: name.clone(),
                data: now,
                expand,
            })
            .and_then(|_| {
                sys.delete_value(*hive, name)
                    .inspect_err(|_| journal.forget_last())
            });
        match result {
            Ok(()) => out.done.push(format!("Removed “{name}”")),
            Err(e) => out.failed.push(format!("“{name}”: {e}")),
        }
    }
}

/// Move files to quarantine: copy, check the copy, then delete the original.
pub fn quarantine(
    sys: &mut dyn System,
    journal: &mut Journal,
    ops: &[Op],
    dir: &Path,
    out: &mut Outcome,
) {
    for op in ops {
        let Op::Quarantine { path, hash } = op else {
            continue;
        };
        match quarantine_one(sys, journal, path, hash, dir) {
            Ok(true) => out.done.push(format!("Set aside {path}")),
            Ok(false) => out.later.push(path.clone()),
            Err(e) => out.failed.push(e),
        }
    }
}
fn quarantine_one(
    sys: &mut dyn System,
    journal: &mut Journal,
    path: &str,
    hash: &str,
    dir: &Path,
) -> Result<bool, String> {
    if !Path::new(path).exists() {
        return Ok(true);
    }
    sys.may_move(path)?;
    if sys.referenced(path) {
        return Err(format!(
            "{path} is still on the list of installed fonts, so it was left in place."
        ));
    }
    let data = read_checked(path, hash)?;
    sys.unload(path);
    let stored = free_name(dir, file_name(path));
    write_new(&stored, &data)?;
    journal.push(Step::Quarantined {
        original: path.to_string(),
        stored: stored.to_string_lossy().into_owned(),
        hash: hash.to_string(),
        pending: false,
    })?;
    match sys.delete_file(path) {
        Ok(true) => Ok(true),
        Ok(false) => {
            if let Some(Step::Quarantined { pending, .. }) = journal.steps.last_mut() {
                *pending = true;
            }
            journal.save()?;
            Ok(false)
        }
        Err(e) => {
            journal.forget_last();
            let _ = fs::remove_file(stored);
            Err(format!("{path}: {e}"))
        }
    }
}

/// Copy a font into the fonts folder of your account and install it from there.
pub fn adopt(
    sys: &mut dyn System,
    journal: &mut Journal,
    from: &str,
    name: &str,
    folder: &Path,
    out: &mut Outcome,
) -> Result<(), String> {
    let data = fs::read(from).map_err(|e| format!("Couldn’t read {from}: {e}"))?;
    let hash = digest(&data);
    let plain = folder.join(file_name(from));
    let same = fs::read(&plain).is_ok_and(|there| there == data);
    let target = if same {
        plain
    } else {
        let target = free_name(folder, file_name(from));
        journal.push(Step::Copied {
            to: target.to_string_lossy().into_owned(),
            hash,
        })?;
        write_new(&target, &data).inspect_err(|_| journal.forget_last())?;
        target
    };
    let target = target.to_string_lossy().into_owned();

    // Keep the name, unless it stands for some other font.
    let taken = |sys: &dyn System, name: &str| {
        sys.value(Hive::Account, name).is_some_and(|(data, _)| {
            let there = path_key(&sys.resolve(Hive::Account, &data));
            there != path_key(from) && there != path_key(&target)
        })
    };
    let name = unused_name(name, |n| taken(sys, n));
    let previous = sys.value(Hive::Account, &name);
    journal.push(Step::Registered {
        hive: Hive::Account,
        name: name.clone(),
        data: target.clone(),
        previous,
    })?;
    sys.set_value(Hive::Account, &name, &target, false)
        .inspect_err(|_| journal.forget_last())?;
    if !sys.load(&target) {
        return Err(format!("Windows couldn’t load the copy of {from}."));
    }
    out.done.push(format!("Installed {target}"));
    Ok(())
}

/// "Name (TrueType)", then "Name (2) (TrueType)" and so on.
pub fn unused_name(base: &str, taken: impl Fn(&str) -> bool) -> String {
    if !taken(base) {
        return base.to_string();
    }
    let (stem, suffix) = match base.rfind(" (") {
        Some(at) => base.split_at(at),
        None => (base, ""),
    };
    (2..)
        .map(|n| format!("{stem} ({n}){suffix}"))
        .find(|candidate| !taken(candidate))
        .expect("some name is free")
}

/// Load a font that Windows hasn't. Returns the steps that uninstall it if
/// Windows refuses.
pub fn try_load(sys: &mut dyn System, op: &Op, out: &mut Outcome) -> Vec<Op> {
    let Op::TryLoad { path, entries } = op else {
        return Vec::new();
    };
    if sys.load(path) {
        out.done.push(format!("Loaded {path}"));
        return Vec::new();
    }
    out.done
        .push(format!("Windows refused {path}, so it is being uninstalled"));
    entries
        .iter()
        .map(|(hive, name, data)| Op::Unregister {
            hive: *hive,
            name: name.clone(),
            data: data.clone(),
        })
        .collect()
}

/// Take back the steps of a journal, newest first. `moved` collects files that
/// had to come back under another name, for the steps that are undone later.
pub fn undo(
    sys: &mut dyn System,
    steps: &[Step],
    moved: &mut HashMap<String, String>,
    out: &mut Outcome,
) {
    let mut load = Vec::new();
    for step in steps.iter().rev() {
        let result = undo_one(sys, step, moved, &mut load);
        match result {
            Ok(Some(said)) => out.done.push(said),
            Ok(None) => {}
            Err(e) => out.failed.push(e),
        }
    }
    for path in load {
        sys.load(&path);
    }
}
fn undo_one(
    sys: &mut dyn System,
    step: &Step,
    moved: &mut HashMap<String, String>,
    load: &mut Vec<String>,
) -> Result<Option<String>, String> {
    match step {
        Step::Unregistered {
            hive,
            name,
            data,
            expand,
        } => {
            let path = sys.resolve(*hive, data);
            let (data, expand) = match moved.get(&path_key(&path)) {
                Some(new) => (new.clone(), false),
                None => (data.clone(), *expand),
            };
            let name = unused_name(name, |n| {
                sys.value(*hive, n).is_some_and(|(there, _)| there != data)
            });
            if sys.value(*hive, &name).is_none() {
                sys.set_value(*hive, &name, &data, expand)
                    .map_err(|e| format!("“{name}”: {e}"))?;
            }
            load.push(sys.resolve(*hive, &data));
            Ok(Some(format!("Installed “{name}” again")))
        }
        Step::Registered {
            hive,
            name,
            data,
            previous,
        } => {
            match sys.value(*hive, name) {
                Some((there, _)) if there == *data => {}
                None => return Ok(None),
                Some(_) => {
                    return Err(format!(
                        "“{name}” has changed since, so it was left as it is."
                    ))
                }
            }
            match previous {
                Some((old, expand)) => {
                    sys.set_value(*hive, name, old, *expand)?;
                    load.push(sys.resolve(*hive, old));
                }
                None => sys.delete_value(*hive, name)?,
            }
            Ok(None)
        }
        Step::Quarantined {
            original,
            stored,
            hash,
            pending,
        } => {
            let there = fs::read(original);
            let intact = there.as_ref().is_ok_and(|d| digest(d) == *hash);
            // A file that still waits to be deleted can't be kept after all:
            // it comes back under another name.
            if intact && !pending {
                let _ = fs::remove_file(stored);
                return Ok(None);
            }
            let data = read_checked(stored, hash)
                .map_err(|_| format!("The saved copy of {original} is gone."))?;
            let target = if there.is_err() {
                PathBuf::from(original)
            } else {
                let parent = Path::new(original).parent().unwrap_or(Path::new("."));
                free_name(parent, file_name(original))
            };
            write_new(&target, &data)?;
            let target = target.to_string_lossy().into_owned();
            if target != *original {
                moved.insert(path_key(original), target.clone());
            }
            let _ = fs::remove_file(stored);
            Ok(Some(format!("Brought back {target}")))
        }
        Step::Copied { to, hash } => {
            if fs::read(to).is_ok_and(|d| digest(&d) == *hash) && !sys.referenced(to) {
                sys.unload(to);
                sys.delete_file(to)?;
            }
            Ok(None)
        }
    }
}

/// Everything that the chosen fixes add up to, in the order it is done.
#[derive(Default, Debug)]
pub struct Plan {
    /// Copies to make and install.
    pub adopts: Vec<Op>,
    /// Fonts to try loading again.
    pub tries: Vec<Op>,
    pub unregister: Vec<Op>,
    pub quarantine: Vec<Op>,
    /// Fonts that stay, to be loaded once the rest is done.
    pub keeps: Vec<String>,
    /// Fonts that stop being installed, to be unloaded first.
    pub unload: Vec<String>,
    /// What happens, one line per change.
    pub lines: Vec<String>,
    pub warnings: Vec<String>,
}

/// Put the chosen fixes together. Fixes that contradict each other are refused.
pub fn plan(chosen: &[(&Finding, &Choice)]) -> Result<Plan, String> {
    let dropped: HashMap<String, &(&Finding, &Choice)> = chosen
        .iter()
        .flat_map(|pair| pair.1.drops.iter().map(move |p| (path_key(p), pair)))
        .collect();
    for (finding, choice) in chosen {
        for group in &choice.needs {
            if group.is_empty() {
                continue;
            }
            let gone: Vec<_> = group
                .iter()
                .filter_map(|p| dropped.get(&path_key(p)))
                .collect();
            if gone.len() == group.len() {
                return Err(format!(
                    "Two of your choices contradict each other. “{}” counts on a font that “{}” \
                     removes. Uncheck one of them.",
                    finding.title, gone[0].0.title
                ));
            }
        }
    }

    let mut plan = Plan::default();
    let mut seen = HashSet::new();
    for (finding, choice) in chosen {
        // Nothing to try on a font that another fix takes away.
        let moot = |op: &Op| matches!(op, Op::TryLoad { path, .. } if dropped.contains_key(&path_key(path)));
        if !choice.ops.is_empty() && choice.ops.iter().all(moot) {
            continue;
        }
        for op in &choice.ops {
            if !seen.insert(op.clone()) {
                continue;
            }
            match op {
                Op::Adopt { .. } => plan.adopts.push(op.clone()),
                Op::TryLoad { .. } => plan.tries.push(op.clone()),
                Op::Unregister { .. } => plan.unregister.push(op.clone()),
                Op::Quarantine { .. } => plan.quarantine.push(op.clone()),
                Op::Keep { path } => match dropped.get(&path_key(path)) {
                    None => plan.keeps.push(path.clone()),
                    Some((other, by)) if by.needs.is_empty() => plan.warnings.push(format!(
                        "“{}” keeps a copy that “{}” removes, so that font will be gone.",
                        finding.title, other.title
                    )),
                    Some(_) => {}
                },
            }
        }
        for line in &choice.changes {
            if !plan.lines.contains(line) {
                plan.lines.push(line.clone());
            }
        }
    }
    let mut unload: Vec<String> = chosen.iter().flat_map(|p| p.1.drops.clone()).collect();
    unload.sort();
    unload.dedup();
    plan.unload = unload;
    Ok(plan)
}

/// A .reg file holding string values, as Windows' own editor writes them.
/// Each section is a key with its values: name, data, and whether the data
/// holds variables.
pub fn reg_file(sections: &[(String, Vec<(String, String, bool)>)]) -> Vec<u8> {
    let quoted = |s: &str| s.replace('\\', r"\\").replace('"', "\\\"");
    let mut text = String::from("Windows Registry Editor Version 5.00\r\n");
    for (key, values) in sections {
        text.push_str(&format!("\r\n[{key}]\r\n"));
        for (name, data, expand) in values {
            if *expand {
                let bytes: Vec<String> = data
                    .encode_utf16()
                    .chain([0])
                    .flat_map(u16::to_le_bytes)
                    .map(|b| format!("{b:02x}"))
                    .collect();
                text.push_str(&format!("\"{}\"=hex(2):{}\r\n", quoted(name), bytes.join(",")));
            } else {
                text.push_str(&format!("\"{}\"=\"{}\"\r\n", quoted(name), quoted(data)));
            }
        }
    }
    let mut out = vec![0xff, 0xfe];
    out.extend(text.encode_utf16().flat_map(u16::to_le_bytes));
    out
}
