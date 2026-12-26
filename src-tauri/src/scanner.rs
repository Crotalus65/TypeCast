//! Finds font files and describes them. What was read is remembered in
//! `scan-cache.json`, so a rescan opens only files whose size or date changed.
use crate::{
    font_types::{FontFace, FontSource},
    local, parser,
    sync_core::millis,
    watched,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    },
};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub done: usize,
    pub total: usize,
}

/// Windows keeps fonts installed for one account here.
pub fn user_font_dir() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Microsoft\\Windows\\Fonts")
}

pub fn all_dirs(extra: &[String]) -> Vec<(PathBuf, FontSource, bool)> {
    let mut list = vec![
        (
            PathBuf::from("C:\\Windows\\Fonts"),
            FontSource::System,
            false,
        ),
        (user_font_dir(), FontSource::User, false),
    ];
    for dir in watched::roots(extra) {
        list.push((PathBuf::from(dir), FontSource::User, true));
    }
    list
}

#[derive(Serialize)]
pub struct ScanResult {
    pub fonts: Vec<FontFace>,
    pub folders: Vec<String>,
    /// Fonts in your folders that a sync app keeps online only.
    pub away: Vec<String>,
}
impl ScanResult {
    /// The rest of a face follows from its location and the file's contents.
    pub fn revision(&self) -> String {
        let mut hash = Sha256::new();
        for f in &self.fonts {
            let source = f.synced_source.as_deref().unwrap_or_default();
            for part in [&f.id, &f.content_hash, source] {
                hash.update(part);
                hash.update([0]);
            }
            hash.update([f.active, f.source == FontSource::User, f.part_of_windows].map(u8::from));
        }
        for path in self.folders.iter().chain(&self.away) {
            hash.update(path);
            hash.update([0]);
        }
        format!("{:x}", hash.finalize())
    }
}

#[derive(Serialize, Deserialize, Clone, PartialEq)]
struct Known {
    size: u64,
    modified: u64,
    faces: Vec<FontFace>,
}
type Files = HashMap<String, Known>;

// Raise this whenever parser.rs starts to describe fonts differently.
const FORMAT: u32 = 2;
#[derive(Serialize, Deserialize)]
struct Saved {
    format: u32,
    files: Files,
}

pub struct Cache {
    file: PathBuf,
    // None until the first scan loads it.
    files: Mutex<Option<Files>>,
}
impl Cache {
    pub fn new(file: PathBuf) -> Self {
        Cache {
            file,
            files: Mutex::new(None),
        }
    }
    // The cache only saves time. If it is missing or damaged, read the fonts.
    fn load(&self) -> Files {
        fs::read(&self.file)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Saved>(&bytes).ok())
            .filter(|saved| saved.format == FORMAT)
            .map(|saved| saved.files)
            .unwrap_or_default()
    }
    fn save(&self, files: &Files) {
        #[derive(Serialize)]
        struct Out<'a> {
            format: u32,
            files: &'a Files,
        }
        let temp = self.file.with_extension("json.tmp");
        let out = Out {
            format: FORMAT,
            files,
        };
        if serde_json::to_vec(&out).is_ok_and(|json| fs::write(&temp, json).is_ok()) {
            let _ = fs::rename(&temp, &self.file);
        }
    }
}

fn describe(path: &Path, source: FontSource, before: Option<&Known>) -> Option<(Known, bool)> {
    let meta = fs::metadata(path).ok()?;
    let (size, modified) = (meta.len(), meta.modified().map(millis).unwrap_or(0));
    if let Some(known) = before.filter(|k| k.size == size && k.modified == modified) {
        return Some((known.clone(), false));
    }
    let faces = parser::parse_bytes(fs::read(path).ok()?, path, source);
    Some((
        Known {
            size,
            modified,
            faces,
        },
        true,
    ))
}

/// `deep` ignores what is remembered and reads every file again.
pub fn read_all(
    files: &[(PathBuf, FontSource)],
    cache: &Cache,
    deep: bool,
    progress: &(dyn Fn(usize, usize) + Sync),
) -> Vec<FontFace> {
    let mut slot = cache.files.lock().unwrap_or_else(|e| e.into_inner());
    let before = slot.take().unwrap_or_else(|| cache.load());
    let next = AtomicUsize::new(0);
    let finished = AtomicUsize::new(0);
    let workers = std::thread::available_parallelism().map_or(2, |n| n.get().clamp(1, 4));
    let work = || {
        let mut mine: Vec<(usize, String, Known, bool)> = Vec::new();
        loop {
            let i = next.fetch_add(1, Ordering::Relaxed);
            let Some((path, source)) = files.get(i) else {
                return mine;
            };
            let key = path.to_string_lossy().into_owned();
            let known = if deep { None } else { before.get(&key) };
            if let Some((known, fresh)) = describe(path, *source, known) {
                mine.push((i, key, known, fresh));
            }
            let done = finished.fetch_add(1, Ordering::Relaxed) + 1;
            if done % 25 == 0 || done == files.len() {
                progress(done, files.len());
            }
        }
    };
    let mut rows: Vec<_> = std::thread::scope(|scope| {
        let handles: Vec<_> = (0..workers).map(|_| scope.spawn(work)).collect();
        handles
            .into_iter()
            .filter_map(|h| h.join().ok())
            .flatten()
            .collect()
    });
    rows.sort_by_key(|row| row.0);
    let changed = rows.len() != before.len() || rows.iter().any(|row| row.3);
    let mut faces = Vec::new();
    let mut after = Files::with_capacity(rows.len());
    for (i, key, known, _) in rows {
        let (path, source) = &files[i];
        let shipped = *source == FontSource::System && crate::shipped::with_windows(path);
        for face in &known.faces {
            let mut face = face.clone();
            face.source = *source;
            face.part_of_windows = shipped;
            faces.push(face);
        }
        after.insert(key, known);
    }
    if changed {
        cache.save(&after);
    }
    *slot = Some(after);
    faces
}

// The walk goes from the top down. Once a folder has passed the full check, its
// contents only need a look at their own attributes.
fn look(
    dir: &Path,
    is_watched: bool,
    check: impl Fn(&Path) -> Result<(), String>,
    away: &mut Vec<String>,
) -> watched::Contents {
    let missed = std::cell::RefCell::new(away);
    let allowed = |p: &Path| {
        let result = check(p);
        if is_watched
            && result.as_ref().is_err_and(|e| e == local::NOT_HERE)
            && (parser::is_font_file(p) || local::is_folder(p))
        {
            missed.borrow_mut().push(p.to_string_lossy().into_owned());
        }
        result.is_ok()
    };
    watched::enumerate(dir, is_watched, allowed, parser::is_font_file)
}

pub fn scan(
    extra: &[String],
    linked: &HashSet<String>,
    cache: &Cache,
    deep: bool,
    progress: &(dyn Fn(usize, usize) + Sync),
) -> ScanResult {
    let mut files = Vec::new();
    let mut folders = Vec::new();
    let mut away = Vec::new();
    let mut seen = HashSet::new();
    let mut add = |path: PathBuf, source| {
        if seen.insert(crate::registry::normalize(&path.to_string_lossy())) {
            files.push((path, source));
        }
    };
    for (dir, source, is_watched) in all_dirs(extra) {
        let check = |p: &Path| {
            if p == dir {
                local::check(p)
            } else {
                local::check_child(p)
            }
        };
        let found = look(&dir, is_watched, check, &mut away);
        folders.extend(found.directories);
        for path in found.files {
            add(path, source);
        }
    }
    // Single files that earlier versions added without watching their folder.
    for path in linked {
        let p = Path::new(path);
        if local::check(p).is_ok() && p.is_file() {
            add(p.to_owned(), FontSource::User);
        }
    }
    let mut fonts = read_all(&files, cache, deep, progress);
    fonts.sort_by(|a, b| a.id.cmp(&b.id));
    fonts.dedup_by(|a, b| a.id == b.id);
    away.sort();
    away.dedup();
    ScanResult {
        fonts,
        folders,
        away,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, SystemTime};

    fn font() -> Vec<u8> {
        let path = std::env::var("ZFM_TEST_FONT").unwrap_or(r"C:\Windows\Fonts\arial.ttf".into());
        fs::read(path).expect("Set ZFM_TEST_FONT to a local TrueType font")
    }

    #[test]
    fn online_only_fonts_are_counted_and_never_opened() {
        let dir = std::env::temp_dir().join(format!("tc-away-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("Not here")).unwrap();
        for name in ["Here.ttf", "Away.otf", "Away.pdf", "Blocked.ttf"] {
            fs::write(dir.join(name), b"x").unwrap();
        }
        let check = |p: &Path| match p.to_string_lossy() {
            s if s.contains("Away") || s.contains("Not here") => Err(local::NOT_HERE.into()),
            s if s.contains("Blocked") => Err("Links and junctions are skipped.".to_string()),
            _ => Ok(()),
        };
        let mut away = vec![];
        let found = look(&dir, true, check, &mut away);
        away.sort();
        assert_eq!(found.files, [dir.join("Here.ttf")]);
        let names = ["Away.otf", "Not here"].map(|n| dir.join(n).to_string_lossy().into_owned());
        assert_eq!(away, names);
        // Nobody can do anything about the folders of Windows itself.
        away.clear();
        look(&dir, false, check, &mut away);
        assert!(away.is_empty());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_rescan_opens_only_files_that_changed() {
        let dir = std::env::temp_dir().join(format!("tc-scan-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let mut files = vec![];
        for n in 0..60u8 {
            let path = dir.join(format!("{n}.ttf"));
            let mut bytes = font();
            bytes.extend([n; 8]);
            fs::write(&path, bytes).unwrap();
            files.push((path, FontSource::User));
        }
        let cache = Cache::new(dir.join("scan-cache.json"));
        let calls = Mutex::new(vec![]);
        let read = |cache: &Cache, files: &[(PathBuf, FontSource)], deep| {
            read_all(files, cache, deep, &|done, total| {
                calls.lock().unwrap().push((done, total))
            })
        };
        let first = read(&cache, &files, false);
        assert_eq!(first.len(), 60);
        assert!(calls.lock().unwrap().contains(&(60, 60)));
        assert!(first
            .windows(2)
            .all(|w| w[0].content_hash != w[1].content_hash));

        // Swap the contents but keep the size and date. A quick scan trusts
        // them, which proves that it did not open the file. A deep one looks.
        let victim = &files[7].0;
        let when = fs::metadata(victim).unwrap().modified().unwrap();
        let replace = |tail: u8, at: SystemTime| {
            let mut bytes = font();
            bytes.extend([tail; 8]);
            fs::write(victim, bytes).unwrap();
            fs::OpenOptions::new()
                .write(true)
                .open(victim)
                .unwrap()
                .set_modified(at)
                .unwrap();
        };
        replace(200, when);
        assert_eq!(
            read(&cache, &files, false)[7].content_hash,
            first[7].content_hash
        );
        // The same holds in a new session, from the file on disk.
        let reopened = Cache::new(dir.join("scan-cache.json"));
        assert_eq!(
            read(&reopened, &files, false)[7].content_hash,
            first[7].content_hash
        );
        let deep = read(&reopened, &files, true);
        assert_ne!(deep[7].content_hash, first[7].content_hash);
        // A new date is enough to look again. Removed files are forgotten.
        replace(201, when + Duration::from_secs(5));
        let after = read(&reopened, &files, false);
        assert_ne!(after[7].content_hash, deep[7].content_hash);
        fs::remove_file(&files[0].0).unwrap();
        assert_eq!(read(&reopened, &files, false).len(), 59);
        // The same file can belong to Windows in one scan and to you in another.
        files[1].1 = FontSource::System;
        let faces = read(&reopened, &files, false);
        assert!(faces[0].source == FontSource::System && faces[1].source == FontSource::User);
        assert!(!faces[0].part_of_windows, "another program put it there");
        // The revision tells whether there is anything new to show.
        let result = |fonts: &[FontFace], folder: &str| ScanResult {
            fonts: fonts.to_vec(),
            folders: vec![folder.into()],
            away: vec![],
        };
        let first = result(&faces, "D:\\Fonts").revision();
        assert_eq!(first, result(&faces, "D:\\Fonts").revision());
        assert_ne!(first, result(&faces, "D:\\Fonts\\New").revision());
        let mut on = faces.clone();
        on[0].active = !on[0].active;
        assert_ne!(first, result(&on, "D:\\Fonts").revision());
        on[0] = faces[0].clone();
        on[0].part_of_windows = true;
        assert_ne!(first, result(&on, "D:\\Fonts").revision());
        assert_ne!(first, result(&faces[1..], "D:\\Fonts").revision());
        let mut waiting = result(&faces, "D:\\Fonts");
        waiting.away.push("D:\\Fonts\\Online.ttf".into());
        assert_ne!(first, waiting.revision());
        // A damaged cache costs time, never fonts.
        fs::write(dir.join("scan-cache.json"), b"{").unwrap();
        let fresh = Cache::new(dir.join("scan-cache.json"));
        assert_eq!(read(&fresh, &files, false).len(), 59);
        fs::remove_dir_all(dir).unwrap();
    }
}
