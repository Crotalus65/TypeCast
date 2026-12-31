//! Fixes and Undo, run against a made-up registry and real files in a folder
//! that is thrown away afterwards.
use super::cleaner::analyze::{analyze, Context};
use super::cleaner::apply::*;
use super::cleaner::fontinfo;
use super::cleaner::model::*;
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicUsize, Ordering},
};

static NEXT: AtomicUsize = AtomicUsize::new(0);

#[derive(Default)]
struct Fake {
    values: BTreeMap<(Hive, String), (String, bool)>,
    loaded: HashSet<String>,
    /// Files that can't be deleted yet.
    busy: HashSet<String>,
    protected: HashSet<String>,
    refuses: HashSet<String>,
}
impl System for Fake {
    fn value(&self, hive: Hive, name: &str) -> Option<(String, bool)> {
        self.values.get(&(hive, name.to_string())).cloned()
    }
    fn set_value(&mut self, hive: Hive, name: &str, data: &str, expand: bool) -> Result<(), String> {
        self.values
            .insert((hive, name.to_string()), (data.to_string(), expand));
        Ok(())
    }
    fn delete_value(&mut self, hive: Hive, name: &str) -> Result<(), String> {
        self.values.remove(&(hive, name.to_string()));
        Ok(())
    }
    fn resolve(&self, _: Hive, data: &str) -> String {
        data.to_string()
    }
    fn referenced(&self, path: &str) -> bool {
        self.values.values().any(|(d, _)| path_key(d) == path_key(path))
    }
    fn load(&mut self, path: &str) -> bool {
        if self.refuses.contains(path) {
            return false;
        }
        self.loaded.insert(path.to_string());
        true
    }
    fn unload(&mut self, path: &str) {
        self.loaded.remove(path);
    }
    fn may_move(&self, path: &str) -> Result<(), String> {
        if self.protected.contains(path) {
            return Err(format!("{path} came with Windows."));
        }
        Ok(())
    }
    fn delete_file(&mut self, path: &str) -> Result<bool, String> {
        if self.busy.contains(path) {
            return Ok(false);
        }
        fs::remove_file(path).map(|_| true).map_err(|e| e.to_string())
    }
}

struct Box_(PathBuf);
impl Box_ {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!(
            "cleaner-tests-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("fonts")).unwrap();
        Box_(dir)
    }
    fn font(&self, name: &str, contents: &str) -> String {
        let path = self.0.join("fonts").join(name);
        fs::write(&path, contents).unwrap();
        path.to_string_lossy().into_owned()
    }
    fn journal(&self, name: &str) -> Journal {
        Journal::open(self.0.join(name)).unwrap()
    }
    fn quarantine(&self) -> PathBuf {
        self.0.join("quarantine")
    }
}
impl Drop for Box_ {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn hash(text: &str) -> String {
    fontinfo::digest(text.as_bytes())
}
fn remove_ops(name: &str, path: &str, contents: &str) -> [Op; 2] {
    [
        Op::Unregister {
            hive: Hive::Account,
            name: name.into(),
            data: path.into(),
        },
        Op::Quarantine {
            path: path.into(),
            hash: hash(contents),
        },
    ]
}

#[test]
fn a_fix_and_its_undo_leave_things_as_they_were() {
    let scratch = Box_::new();
    let path = scratch.font("a.ttf", "font A");
    let mut sys = Fake::default();
    sys.set_value(Hive::Account, "A (TrueType)", &path, false).unwrap();
    let ops = remove_ops("A (TrueType)", &path, "font A");

    let mut journal = scratch.journal("run.json");
    let mut out = Outcome::default();
    unregister(&mut sys, &mut journal, &ops, &mut out);
    quarantine(&mut sys, &mut journal, &ops, &scratch.quarantine(), &mut out);
    assert!(out.failed.is_empty(), "{out:?}");
    assert!(!Path::new(&path).exists() && sys.values.is_empty());

    // Read back from disk, as a later Undo would.
    let saved = scratch.journal("run.json");
    assert_eq!(saved.steps, journal.steps);
    let mut back = Outcome::default();
    undo(&mut sys, &saved.steps, &mut HashMap::new(), &mut back);
    assert!(back.failed.is_empty(), "{back:?}");
    assert_eq!(fs::read_to_string(&path).unwrap(), "font A");
    assert_eq!(sys.value(Hive::Account, "A (TrueType)"), Some((path.clone(), false)));
    assert!(sys.loaded.contains(&path));
    assert_eq!(fs::read_dir(scratch.quarantine()).unwrap().count(), 0);

    // Undoing twice does no harm.
    undo(&mut sys, &saved.steps, &mut HashMap::new(), &mut back);
    assert!(back.failed.is_empty(), "{back:?}");
    assert_eq!(sys.values.len(), 1);
}

#[test]
fn changed_entries_and_files_are_left_alone() {
    let scratch = Box_::new();
    let path = scratch.font("a.ttf", "something newer");
    let mut sys = Fake::default();
    sys.set_value(Hive::Account, "A (TrueType)", "elsewhere.ttf", false).unwrap();
    let ops = remove_ops("A (TrueType)", &path, "font A");
    let mut journal = scratch.journal("run.json");
    let mut out = Outcome::default();
    unregister(&mut sys, &mut journal, &ops, &mut out);
    quarantine(&mut sys, &mut journal, &ops, &scratch.quarantine(), &mut out);
    assert_eq!(out.failed.len(), 2, "{out:?}");
    assert!(journal.steps.is_empty());
    assert!(Path::new(&path).exists() && sys.values.len() == 1);
}

#[test]
fn a_file_that_is_still_listed_or_protected_stays() {
    let scratch = Box_::new();
    let listed = scratch.font("listed.ttf", "one");
    let windows = scratch.font("arial.ttf", "two");
    let mut sys = Fake::default();
    sys.set_value(Hive::Machine, "Listed", &listed, false).unwrap();
    sys.protected.insert(windows.clone());
    let ops = [
        Op::Quarantine {
            path: listed.clone(),
            hash: hash("one"),
        },
        Op::Quarantine {
            path: windows.clone(),
            hash: hash("two"),
        },
    ];
    let mut journal = scratch.journal("run.json");
    let mut out = Outcome::default();
    quarantine(&mut sys, &mut journal, &ops, &scratch.quarantine(), &mut out);
    assert_eq!(out.failed.len(), 2);
    assert!(Path::new(&listed).exists() && Path::new(&windows).exists());
}

#[test]
fn a_file_in_use_goes_later_and_comes_back_under_a_new_name() {
    let scratch = Box_::new();
    let path = scratch.font("a.ttf", "font A");
    let mut sys = Fake::default();
    sys.set_value(Hive::Account, "A (TrueType)", &path, false).unwrap();
    sys.busy.insert(path.clone());
    let ops = remove_ops("A (TrueType)", &path, "font A");
    let mut journal = scratch.journal("run.json");
    let mut out = Outcome::default();
    unregister(&mut sys, &mut journal, &ops, &mut out);
    quarantine(&mut sys, &mut journal, &ops, &scratch.quarantine(), &mut out);
    assert_eq!(out.later, vec![path.clone()]);
    assert!(matches!(journal.steps.last(), Some(Step::Quarantined { pending: true, .. })));

    let mut back = Outcome::default();
    let mut moved = HashMap::new();
    undo(&mut sys, &journal.steps, &mut moved, &mut back);
    assert!(back.failed.is_empty(), "{back:?}");
    let (data, _) = sys.value(Hive::Account, "A (TrueType)").unwrap();
    assert_ne!(data, path);
    assert_eq!(fs::read_to_string(&data).unwrap(), "font A");
}

#[test]
fn a_new_file_at_the_old_place_is_not_overwritten() {
    let scratch = Box_::new();
    let path = scratch.font("a.ttf", "font A");
    let mut sys = Fake::default();
    let ops = remove_ops("A (TrueType)", &path, "font A");
    let mut journal = scratch.journal("run.json");
    let mut out = Outcome::default();
    quarantine(&mut sys, &mut journal, &ops, &scratch.quarantine(), &mut out);
    fs::write(&path, "another font").unwrap();
    let mut back = Outcome::default();
    let mut moved = HashMap::new();
    undo(&mut sys, &journal.steps, &mut moved, &mut back);
    assert!(back.failed.is_empty(), "{back:?}");
    assert_eq!(fs::read_to_string(&path).unwrap(), "another font");
    let new = &moved[&path_key(&path)];
    assert_eq!(fs::read_to_string(new).unwrap(), "font A");
}

#[test]
fn a_font_brought_home_can_be_sent_back() {
    let scratch = Box_::new();
    let away = scratch.0.join("share");
    fs::create_dir_all(&away).unwrap();
    let from = away.join("lobster.ttf");
    fs::write(&from, "lobster").unwrap();
    let from = from.to_string_lossy().into_owned();
    let mut sys = Fake::default();
    sys.set_value(Hive::Account, "Lobster (TrueType)", &from, false).unwrap();
    let folder = scratch.0.join("fonts");
    let mut journal = scratch.journal("run.json");
    let mut out = Outcome::default();
    adopt(&mut sys, &mut journal, &from, "Lobster (TrueType)", &folder, &mut out).unwrap();
    let home = folder.join("lobster.ttf").to_string_lossy().into_owned();
    assert_eq!(sys.value(Hive::Account, "Lobster (TrueType)"), Some((home.clone(), false)));
    assert!(sys.loaded.contains(&home));

    let mut back = Outcome::default();
    undo(&mut sys, &journal.steps, &mut HashMap::new(), &mut back);
    assert!(back.failed.is_empty(), "{back:?}");
    assert_eq!(sys.value(Hive::Account, "Lobster (TrueType)"), Some((from, false)));
    assert!(!Path::new(&home).exists());
}

#[test]
fn a_font_windows_refuses_is_uninstalled() {
    let mut sys = Fake::default();
    sys.refuses.insert("bad.ttf".into());
    let op = Op::TryLoad {
        path: "bad.ttf".into(),
        entries: vec![(Hive::Account, "Bad".into(), "bad.ttf".into())],
    };
    let mut out = Outcome::default();
    let ops = try_load(&mut sys, &op, &mut out);
    assert_eq!(ops.len(), 1);
    let fine = Op::TryLoad {
        path: "fine.ttf".into(),
        entries: Vec::new(),
    };
    assert!(try_load(&mut sys, &fine, &mut out).is_empty());
}

/// Real findings from the scan, so that the two halves are known to fit.
fn findings() -> Vec<Finding> {
    let face = |version: &str, cff: bool| Face {
        family: "Lato".into(),
        style: "Regular".into(),
        postscript: "Lato-Regular".into(),
        version: version.into(),
        cff,
        ..Default::default()
    };
    let file = |path: &str, hash: &str, face: Face| FontFile {
        path: path.into(),
        place: Place::Account,
        presence: Presence::Here,
        fragile: None,
        size: 1,
        modified: 1,
        identity: None,
        hash: hash.into(),
        faces: vec![face],
        loads: None,
        windows: false,
        owner: None,
    };
    let entry = |name: &str, path: &str| Entry {
        hive: Hive::Account,
        name: name.into(),
        data: path.into(),
        expand: false,
        path: path.into(),
    };
    let inv = Inventory {
        files: vec![
            file(r"C:\a\old.ttf", "1", face("1.0", false)),
            file(r"C:\a\new.ttf", "2", face("2.0", false)),
            file(r"C:\a\new.otf", "3", face("2.0", true)),
        ],
        entries: vec![
            entry("Old", r"C:\a\old.ttf"),
            entry("New", r"C:\a\new.ttf"),
            entry("Open", r"C:\a\new.otf"),
        ],
        ..Default::default()
    };
    analyze(
        &inv,
        &Context {
            system: r"C:\Windows\Fonts",
        },
    )
}

#[test]
fn choices_that_cancel_each_other_out_are_refused() {
    let found = findings();
    let versions = found.iter().find(|f| f.category == Category::Versions).unwrap();
    let formats = found.iter().find(|f| f.category == Category::Clash).unwrap();
    let pick = |f: &'_ Finding, label: &str| -> usize {
        f.choices.iter().position(|c| c.label.starts_with(label)).unwrap()
    };
    let keep_new = &versions.choices[pick(versions, "Keep version 2.0")];
    let keep_old = &versions.choices[pick(versions, "Keep version 1.0")];
    let keep_ttf = &formats.choices[pick(formats, "Keep the TrueType")];
    let keep_otf = &formats.choices[pick(formats, "Keep the OpenType")];

    let fine = plan(&[(versions, keep_new), (formats, keep_ttf)]).unwrap();
    assert_eq!(fine.quarantine.len(), 2);
    assert_eq!(fine.unregister.len(), 2);
    assert_eq!(fine.keeps, vec![r"C:\a\new.ttf".to_string()]);

    // Keeping the OpenType set drops both TrueType versions, while the other
    // choice counts on one of them.
    let error = plan(&[(versions, keep_old), (formats, keep_otf)]).unwrap_err();
    assert!(error.contains("contradict"), "{error}");
}

#[test]
fn a_font_that_is_going_is_not_tried_first() {
    let found = findings();
    let versions = found
        .iter()
        .find(|f| f.category == Category::Versions)
        .unwrap();
    let removal = &versions.choices[versions.suggested];
    let mut unloaded = versions.clone();
    unloaded.choices = vec![Choice {
        label: "Try loading it".into(),
        changes: vec!["Try to load it".into()],
        admin: false,
        ops: vec![Op::TryLoad {
            path: removal.drops[0].clone(),
            entries: Vec::new(),
        }],
        needs: Vec::new(),
        drops: Vec::new(),
    }];
    let combined = plan(&[(&unloaded, &unloaded.choices[0]), (versions, removal)]).unwrap();
    assert!(combined.tries.is_empty());
    assert!(!combined.lines.iter().any(|l| l == "Try to load it"));
}
