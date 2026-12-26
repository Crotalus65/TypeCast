// Exercise the release reconciliation engine against a disposable folder and
// a simulated Windows font table. No machine font settings are changed.
#[cfg(test)]
#[path = "../../../src-tauri/src/sync_core.rs"]
mod sync_core;
#[cfg(test)]
mod tests {
    use super::sync_core::*;
    use std::{
        collections::HashSet,
        fs,
        path::{Path, PathBuf},
        sync::atomic::{AtomicUsize, Ordering},
    };
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    #[derive(Default)]
    struct Fixture {
        dir: PathBuf,
        registered: HashSet<PathBuf>,
        unavailable: HashSet<PathBuf>,
        records: Records,
        added: usize,
        removed: usize,
        saves: usize,
        fail_load: bool,
    }
    impl Environment for Fixture {
        fn check(&self, p: &Path) -> Result<(), String> {
            if self.unavailable.contains(p) {
                return Err("Not stored on this device".into());
            }
            Ok(())
        }
        fn registered(&self, p: &Path) -> bool {
            self.registered.contains(p)
        }
        fn activate(&mut self, p: &Path, _: bool) -> Result<(), String> {
            if self.fail_load {
                return Err("Windows rejected the font".into());
            }
            self.registered.insert(p.into());
            self.added += 1;
            Ok(())
        }
        fn unregister(&mut self, p: &Path) -> Result<(), String> {
            assert!(self.records.pending.iter().any(|c| c.copy_path == p));
            self.registered.remove(p);
            self.removed += 1;
            Ok(())
        }
        fn persist(&mut self, _: Option<&Path>, r: &Records) -> Result<(), String> {
            self.records = r.clone();
            self.saves += 1;
            Ok(())
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }
    fn font() -> Vec<u8> {
        let file = std::env::var_os("ZFM_TEST_FONT")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                if cfg!(windows) {
                    r"C:\Windows\Fonts\arial.ttf".into()
                } else {
                    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf".into()
                }
            });
        fs::read(file).expect("Set ZFM_TEST_FONT to a local TrueType font")
    }
    impl Fixture {
        fn create() -> Self {
            let mut f = Fixture::default();
            f.dir = std::env::temp_dir().join(format!(
                "zfm-tests-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::SeqCst)
            ));
            fs::create_dir_all(f.root().join("Serif")).unwrap();
            fs::write(f.file(), font()).unwrap();
            f
        }
        fn root(&self) -> PathBuf {
            self.dir.join("originals")
        }
        fn file(&self) -> PathBuf {
            self.root().join("Serif").join("a.ttf")
        }
        fn scan(&mut self) -> Status {
            self.do_scan(true)
        }
        fn do_scan(&mut self, deep: bool) -> Status {
            let before = self.records.clone();
            let cache = self.dir.join("cache");
            let root = self.root();
            reconcile(self, &cache, Some(&root), &before, false, deep).unwrap()
        }
        fn stop(&mut self) -> Status {
            let before = self.records.clone();
            let cache = self.dir.join("cache");
            reconcile(self, &cache, None, &before, true, true).unwrap()
        }
    }
    #[test]
    fn nested_folders_identical_files_and_unchanged_passes() {
        let mut f = Fixture::create();
        fs::write(f.root().join("b.ttf"), font()).unwrap();
        let s = f.scan();
        assert_eq!(s.entries.len(), 2);
        assert_eq!(f.added, 1);
        assert!(s.changed);
        let saves = f.saves;
        assert!(!f.scan().changed);
        assert!(!f.do_scan(false).changed);
        assert_eq!(saves, f.saves);
        assert_eq!(f.added, 1);
        fs::remove_file(f.file()).unwrap();
        f.scan();
        assert_eq!(f.removed, 0);
        fs::remove_file(f.root().join("b.ttf")).unwrap();
        f.scan();
        assert_eq!(f.removed, 1);
    }
    #[test]
    fn a_file_that_is_still_being_copied_waits() {
        let data = font();
        whole(&data).unwrap();
        for cut in [0, 40, data.len() / 2] {
            assert!(whole(&data[..cut]).is_err());
        }
        // The directory promises more outlines than have arrived. A font
        // parser doesn't mind, because it looks at them only when needed.
        let mut early = data.clone();
        let glyf = (12..).step_by(16).find(|&at| &early[at..at + 4] == b"glyf");
        early[glyf.unwrap() + 12] = 0x7f;
        assert!(ttf_parser::Face::parse(&early, 0).is_ok());
        assert!(whole(&early).is_err());
        let mut f = Fixture::create();
        fs::write(f.root().join("b.ttf"), &early).unwrap();
        let s = f.do_scan(false);
        let b = s.entries.iter().find(|e| e.relative == "b.ttf").unwrap();
        assert_eq!((b.kind.as_str(), f.added), ("error", 1));
        // The rest arrives. It is the same font as the other file now.
        fs::write(f.root().join("b.ttf"), &data).unwrap();
        let s = f.do_scan(false);
        assert!(s.entries.iter().all(|e| e.kind == "active"));
        assert_eq!(f.added, 1);
    }
    #[test]
    fn empty_sync_folders_do_not_change_registrations() {
        let mut f = Fixture::create();
        let initial = f.scan();
        let sub = PathBuf::from("Sets").join("Empty");
        fs::create_dir_all(f.root().join(&sub)).unwrap();
        let next = f.scan();
        assert!(next.folders.iter().any(|s| Path::new(s) == sub));
        assert_eq!(initial.entries.len(), next.entries.len());
        assert!(!next.changed);
        fs::remove_dir_all(f.root().join("Sets")).unwrap();
        let after = f.scan();
        assert_eq!(after.folders, initial.folders);
        assert_eq!((f.added, f.removed), (1, 0));
    }

    #[test]
    fn preserve_offline_sources_then_resume() {
        let mut f = Fixture::create();
        f.scan();
        f.unavailable.insert(f.file());
        assert_eq!(f.scan().entries[0].kind, "cached");
        assert_eq!(f.removed, 0);
        f.unavailable.clear();
        f.unavailable.insert(f.root().join("Serif"));
        let s = f.scan();
        assert!(!s.problems.is_empty());
        assert_eq!(s.entries[0].kind, "cached");
        assert_eq!(f.removed, 0);
        f.unavailable.clear();
        fs::rename(f.root(), f.dir.join("gone")).unwrap();
        assert!(!f.scan().problems.is_empty());
        assert_eq!(f.removed, 0);
        fs::rename(f.dir.join("gone"), f.root()).unwrap();
        assert_eq!(f.scan().entries[0].kind, "active");
        assert_eq!(f.added, 1);
    }
    #[test]
    fn invalid_or_interrupted_replacement_keeps_good_copy() {
        let mut f = Fixture::create();
        let old = f.scan().entries[0].copy_path.clone().unwrap();
        fs::write(f.file(), b"truncated").unwrap();
        assert_eq!(f.scan().entries[0].kind, "cached");
        assert!(old.exists());
        let mut newer = font();
        newer.extend([0u8; 16]);
        fs::write(f.file(), newer).unwrap();
        f.fail_load = true;
        assert_eq!(f.scan().entries[0].kind, "cached");
        assert!(old.exists());
        f.fail_load = false;
        assert_eq!(f.scan().entries[0].kind, "active");
        assert!(!old.exists());
        assert_eq!(f.removed, 1);
    }
    #[test]
    fn a_copy_that_was_cut_short_is_written_again() {
        let mut f = Fixture::create();
        let copy = f.scan().entries[0].copy_path.clone().unwrap();
        // The power went out while a font was being turned on: half a file, and
        // neither Windows nor the profile knows about it.
        for left in [vec![], font()[..5000].to_vec()] {
            f.registered.clear();
            f.records.files.clear();
            fs::write(&copy, left).unwrap();
            let s = f.scan();
            assert_eq!(s.entries[0].kind, "active", "{:?}", s.entries[0].message);
            assert_eq!(fs::read(&copy).unwrap(), font());
        }
        assert!(!copy.with_extension("part").exists());
        // A copy that Windows uses is still left alone.
        fs::write(&copy, b"modified").unwrap();
        assert_eq!(f.scan().entries[0].kind, "cached");
        assert_eq!(fs::read(&copy).unwrap(), b"modified");
    }
    #[test]
    fn deleted_fonts_on_the_same_drive_stay_off() {
        let mut f = Fixture::create();
        let bin = f.root().join("$RECYCLE.BIN").join("S-1-5-21");
        fs::create_dir_all(&bin).unwrap();
        let mut other = font();
        other.extend([0u8; 16]);
        fs::write(bin.join("$R1.ttf"), other).unwrap();
        f.unavailable.insert(f.root().join("$RECYCLE.BIN").join("S-1-5-18"));
        let s = f.scan();
        assert_eq!((s.entries.len(), s.problems.len()), (1, 0));
        assert!(s.folders.iter().all(|d| !d.contains("RECYCLE")));
    }
    #[test]
    fn missing_registration_and_copy_are_repaired() {
        let mut f = Fixture::create();
        let copy = f.scan().entries[0].copy_path.clone().unwrap();
        f.registered.clear();
        f.scan();
        assert_eq!(f.added, 2);
        fs::remove_file(&copy).unwrap();
        f.scan();
        assert!(copy.exists());
        assert_eq!(f.added, 3);
    }
    #[test]
    fn skipped_files_and_stop_do_not_touch_originals() {
        let mut f = Fixture::create();
        fs::write(f.root().join("web.woff2"), b"web").unwrap();
        fs::write(f.root().join("bad.ttf"), b"bad").unwrap();
        fs::write(f.root().join("license.txt"), b"license").unwrap();
        let s = f.scan();
        assert_eq!(s.entries.len(), 3);
        assert!(s.entries.iter().any(|e| e.kind == "skipped"));
        assert!(s.entries.iter().any(|e| e.kind == "error"));
        f.stop();
        assert!(f.registered.is_empty());
        assert_eq!(fs::read(f.file()).unwrap(), font());
        assert_eq!(f.removed, 1);
    }
    #[test]
    fn refuse_to_delete_foreign_or_modified_local_files() {
        let mut f = Fixture::create();
        let copy = f.scan().entries[0].copy_path.clone().unwrap();
        fs::write(&copy, b"modified").unwrap();
        let mut bad = f.records.files.values().next().unwrap().clone();
        bad.copy_path = f.file();
        f.records.pending.push(bad);
        let report = f.stop();
        assert_eq!(report.problems.len(), 2);
        assert!(f.file().exists());
        assert!(copy.exists());
        assert_eq!(f.removed, 0);
    }

    #[test]
    fn change_folder_commits_new_files_and_keeps_sources() {
        let mut f = Fixture::create();
        f.scan();
        let next = f.dir.join("other");
        fs::create_dir_all(&next).unwrap();
        let mut b = font();
        b.extend([0u8; 16]);
        fs::write(next.join("new.ttf"), b).unwrap();
        let before = f.records.clone();
        let cache = f.dir.join("cache");
        let report = reconcile(&mut f, &cache, Some(&next), &before, true, true).unwrap();
        assert_eq!(report.entries.len(), 1);
        assert_eq!(report.entries[0].relative, "new.ttf");
        assert_eq!(f.removed, 1);
        assert_eq!(f.registered.len(), 1);
        assert!(f.file().exists() && next.join("new.ttf").exists());
    }
    #[test]
    fn incomplete_replacement_does_not_clear_current_folder() {
        let mut f = Fixture::create();
        f.scan();
        let next = f.dir.join("other");
        let missing = next.join("unavailable");
        fs::create_dir_all(&missing).unwrap();
        f.unavailable.insert(missing);
        let before = f.records.clone();
        let cache = f.dir.join("cache");
        assert!(reconcile(&mut f, &cache, Some(&next), &before, true, true).is_err());
        assert_eq!(f.records, before);
        assert_eq!(f.added, 1);
        assert_eq!(f.removed, 0);
    }
    #[test]
    fn successful_retry_finishes_cleanup_after_local_drive_error() {
        let mut f = Fixture::create();
        let p = f.scan().entries[0].copy_path.clone().unwrap();
        f.unavailable.insert(p.clone());
        assert!(!f.stop().problems.is_empty());
        assert!(p.exists());
        assert_eq!(f.records.pending.len(), 1);
        f.unavailable.clear();
        assert!(f.stop().problems.is_empty());
        assert!(f.records.pending.is_empty());
        assert!(!p.exists());
    }
}

// Use the production profile decoder, with path I/O limited to local test files.
#[cfg(test)]
mod synced {
    pub use crate::sync_core::Records;
}
#[cfg(test)]
mod local {
    pub fn check(p: impl AsRef<std::path::Path>) -> Result<(), String> {
        if p.as_ref().is_absolute() {
            Ok(())
        } else {
            Err("Expected absolute path".into())
        }
    }
}
#[cfg(test)]
#[allow(dead_code)]
#[path = "../../../src-tauri/src/store.rs"]
mod store;

#[cfg(test)]
#[path = "../../../src-tauri/src/watched.rs"]
mod watched;

#[cfg(test)]
#[path = "../../../src-tauri/src/tag_io.rs"]
mod tag_io;

#[cfg(test)]
#[path = "../../../src-tauri/src/proof.rs"]
mod proof;
#[cfg(test)]
#[path = "../../../src-tauri/src/repair.rs"]
mod repair;
