//! The only code that changes the synced folder. Everything else, including the
//! synchronizer, treats it as read-only.
//!
//! Turning a font on copies its file to `<synced folder>\<family>\`. Turning it
//! off sends that copy to the Recycle Bin. The original in the library is never
//! touched by either one.
use crate::{
    export,
    sync_core::{digest, whole},
};
use serde::Deserialize;
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Component, Path, PathBuf},
};

const LIMIT: u64 = 256 * 1024 * 1024;

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Wanted {
    pub path: String,
    pub family: String,
    /// Which folder in the synced folder, if not one named after the family.
    #[serde(default)]
    pub folder: Option<String>,
}
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Unwanted {
    pub relative: String,
    pub family: String,
}
#[derive(Default, Debug)]
pub struct Outcome {
    /// Paths relative to the synced folder that were added or removed.
    pub changed: Vec<String>,
    /// Source paths, with their digests, whose contents are in the folder now.
    pub present: Vec<(String, String)>,
    pub failed: Vec<String>,
}

pub fn is_desktop(path: &Path) -> bool {
    path.extension().is_some_and(|e| {
        ["ttf", "otf", "ttc", "otc"]
            .iter()
            .any(|known| e.eq_ignore_ascii_case(known))
    })
}

type Check<'a> = &'a dyn Fn(&Path) -> Result<(), String>;

/// A plain relative path that cannot lead out of the synced folder.
fn inside(relative: &Path) -> bool {
    relative
        .components()
        .all(|c| matches!(c, Component::Normal(_)))
}

fn read(path: &Path, check: Check) -> Result<Vec<u8>, String> {
    check(path)?;
    if !is_desktop(path) {
        return Err("Windows cannot use this format as a desktop font.".into());
    }
    if fs::metadata(path).map_err(|e| e.to_string())?.len() > LIMIT {
        return Err("Larger than the 256 MB per-font limit.".into());
    }
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    ttf_parser::Face::parse(&bytes, 0).map_err(|_| "This font file cannot be read.")?;
    whole(&bytes)?;
    Ok(bytes)
}

// A half-written font must never be visible to the sync app or to another PC.
// The temporary name ends in .tmp, which both TypeCast and sync apps ignore.
fn write(dir: &Path, target: &Path, source: &Path, bytes: &[u8]) -> Result<(), String> {
    let temp = dir.join(format!(".typecast-{}.tmp", &digest(bytes)[..16]));
    let _ = fs::remove_file(&temp);
    let result = (|| {
        use std::io::Write;
        let mut out = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        out.write_all(bytes)?;
        if let Ok(when) = fs::metadata(source).and_then(|m| m.modified()) {
            let _ = out.set_modified(when);
        }
        out.sync_all()?;
        drop(out);
        fs::rename(&temp, target)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result.map_err(|e: std::io::Error| e.to_string())
}

/// `existing` maps the digest of each file already in the folder to its path.
pub fn add(
    root: &Path,
    wanted: &[Wanted],
    existing: &HashMap<String, PathBuf>,
    check: Check,
) -> Result<Outcome, String> {
    check(root)?;
    if !root.is_dir() {
        return Err("The synced folder is unavailable.".into());
    }
    let mut out = Outcome::default();
    let mut have: HashSet<String> = existing
        .iter()
        .filter(|(_, p)| p.is_file())
        .map(|(hash, _)| hash.clone())
        .collect();
    let mut seen = HashSet::new();
    for item in wanted {
        if !seen.insert(item.path.as_str()) {
            continue;
        }
        let source = Path::new(&item.path);
        let result = (|| -> Result<_, String> {
            let bytes = read(source, check)?;
            let hash = digest(&bytes);
            if !have.insert(hash.clone()) {
                return Ok((hash, None));
            }
            let dir = match &item.folder {
                None => root.join(export::folder_name(&item.family)),
                Some(sub) if inside(Path::new(sub)) => root.join(sub),
                Some(_) => return Err("Invalid folder.".into()),
            };
            check(&dir)?;
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let name = source.file_name().ok_or("Invalid font path.")?;
            let (target, needed) = export::place(&dir, name, source, &mut HashSet::new())?;
            if needed {
                write(&dir, &target, source, &bytes)?;
            }
            Ok((hash, Some(target)))
        })();
        match result {
            Ok((hash, target)) => {
                if let Some(rel) = target.as_ref().and_then(|t| t.strip_prefix(root).ok()) {
                    out.changed.push(rel.to_string_lossy().into_owned());
                }
                out.present.push((item.path.clone(), hash));
            }
            Err(e) => out.failed.push(problem(source, e)),
        }
    }
    Ok(out)
}

pub fn remove(
    root: &Path,
    unwanted: &[Unwanted],
    check: Check,
    recycle: &mut dyn FnMut(&Path) -> Result<(), String>,
) -> Result<Outcome, String> {
    check(root)?;
    let mut out = Outcome::default();
    for item in unwanted {
        let rel = Path::new(&item.relative);
        let path = root.join(rel);
        let result = if item.relative.is_empty() || !inside(rel) || !is_desktop(rel) {
            Err("This file is not part of the synced folder.".to_string())
        } else if !path.try_exists().unwrap_or(true) {
            Ok(()) // Another PC got there first.
        } else {
            check(&path).and_then(|_| recycle(&path))
        };
        match result {
            Ok(()) => {
                out.changed.push(item.relative.clone());
                // Tidy up a family folder that TypeCast made. A folder with
                // another name is yours and stays, even when it is empty.
                if let Some(dir) = path.parent().filter(|d| {
                    d.parent() == Some(root)
                        && d.file_name().is_some_and(|n| {
                            n.to_string_lossy() == export::folder_name(&item.family)
                        })
                }) {
                    let _ = fs::remove_dir(dir);
                }
            }
            Err(e) => out.failed.push(problem(&path, e)),
        }
    }
    Ok(out)
}

fn problem(path: &Path, e: impl std::fmt::Display) -> String {
    let name = path.file_name().unwrap_or(path.as_os_str());
    format!("{}: {e}", name.to_string_lossy())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn font() -> Vec<u8> {
        let path = std::env::var("ZFM_TEST_FONT").unwrap_or_else(|_| {
            if cfg!(windows) {
                r"C:\Windows\Fonts\arial.ttf".into()
            } else {
                "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf".into()
            }
        });
        fs::read(path).expect("Set ZFM_TEST_FONT to a local TrueType font")
    }
    struct Temp(PathBuf);
    impl Temp {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("tc-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(dir.join("Synced")).unwrap();
            fs::create_dir_all(dir.join("Library")).unwrap();
            Temp(dir)
        }
        fn root(&self) -> PathBuf {
            self.0.join("Synced")
        }
        fn put(&self, name: &str, tail: u8) -> PathBuf {
            let path = self.0.join("Library").join(name);
            let mut bytes = font();
            bytes.extend([tail; 8]);
            fs::write(&path, bytes).unwrap();
            path
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn wanted(path: &Path, family: &str) -> Wanted {
        Wanted {
            path: path.to_string_lossy().into_owned(),
            family: family.into(),
            folder: None,
        }
    }
    fn index(root: &Path) -> HashMap<String, PathBuf> {
        walkdir::WalkDir::new(root)
            .into_iter()
            .filter_map(Result::ok)
            .filter(|e| e.file_type().is_file())
            .map(|e| (digest(&fs::read(e.path()).unwrap()), e.into_path()))
            .collect()
    }
    const OK: Check = &|_| Ok(());

    #[test]
    fn a_font_goes_in_once_and_the_original_is_untouched() {
        let t = Temp::new("add");
        let regular = t.put("Book-Regular.ttf", 1);
        let bold = t.put("Book-Bold.ttf", 2);
        let before = fs::read(&regular).unwrap();
        let list = [wanted(&regular, "Book: One"), wanted(&bold, "Book: One")];
        let out = add(&t.root(), &list, &HashMap::new(), OK).unwrap();
        assert!(out.failed.is_empty(), "{:?}", out.failed);
        assert_eq!(out.changed.len(), 2);
        assert_eq!(out.present.len(), 2);
        let dir = t.root().join("Book_ One");
        assert_eq!(fs::read(dir.join("Book-Regular.ttf")).unwrap(), before);
        assert_eq!(fs::read(&regular).unwrap(), before);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2, "no temporary files");
        // Again, and from a renamed duplicate: already there, nothing written.
        let copy = t.put("Renamed.ttf", 1);
        let again = [list[0].clone(), wanted(&copy, "Something else")];
        let out = add(&t.root(), &again, &index(&t.root()), OK).unwrap();
        assert!(out.changed.is_empty() && out.failed.is_empty());
        assert_eq!(out.present.len(), 2);
        assert!(!t.root().join("Something else").exists());
        // The engine still lists a file that was deleted outside TypeCast.
        let stale = index(&t.root());
        fs::remove_file(dir.join("Book-Regular.ttf")).unwrap();
        assert_eq!(add(&t.root(), &list, &stale, OK).unwrap().changed.len(), 1);
    }

    #[test]
    fn different_files_with_one_name_are_both_kept() {
        let t = Temp::new("names");
        let first = t.put("Font.ttf", 1);
        add(&t.root(), &[wanted(&first, "F")], &HashMap::new(), OK).unwrap();
        let second = t.put("Font.ttf", 2);
        let out = add(&t.root(), &[wanted(&second, "F")], &index(&t.root()), OK).unwrap();
        assert_eq!(out.changed.len(), 1);
        assert!(t.root().join("F").join("Font (2).ttf").is_file());
        assert_eq!(index(&t.root()).len(), 2);
    }

    #[test]
    fn a_font_can_go_back_to_the_folder_it_came_from() {
        let t = Temp::new("place");
        let file = t.put("A.ttf", 1);
        let to = |folder: &str| Wanted {
            folder: Some(folder.into()),
            ..wanted(&file, "A")
        };
        let own = Path::new("Set 1").join("Serif");
        for folder in [own.to_str().unwrap(), ""] {
            let out = add(&t.root(), &[to(folder)], &HashMap::new(), OK).unwrap();
            assert!(t.root().join(folder).join("A.ttf").is_file());
            let at = Path::new(folder).join("A.ttf");
            assert_eq!(out.changed, [at.to_string_lossy()]);
        }
        let out = add(&t.root(), &[to("..")], &HashMap::new(), OK).unwrap();
        assert_eq!(out.failed, ["A.ttf: Invalid folder."]);
        assert!(!t.root().join("A").exists());
    }

    #[test]
    fn bad_files_are_reported_and_the_rest_still_go_in() {
        let t = Temp::new("bad");
        let good = t.put("Good.ttf", 1);
        let broken = t.0.join("Library").join("Broken.ttf");
        fs::write(&broken, b"not a font").unwrap();
        let web = t.0.join("Library").join("Web.woff2");
        fs::write(&web, font()).unwrap();
        let gone = t.0.join("Library").join("Gone.ttf");
        let list = [&broken, &web, &gone, &good].map(|p| wanted(p, "Mixed"));
        let out = add(&t.root(), &list, &HashMap::new(), OK).unwrap();
        assert_eq!(out.changed.len(), 1);
        assert_eq!(out.failed.len(), 3);
        assert!(out.failed[0].starts_with("Broken.ttf: "));
        let away: Check = &|p| match p.extension() {
            Some(_) => Err("Not downloaded to this PC yet.".into()),
            None => Ok(()),
        };
        let out = add(&t.root(), &list[3..], &HashMap::new(), away).unwrap();
        assert_eq!(out.failed, ["Good.ttf: Not downloaded to this PC yet."]);
        fs::remove_dir_all(t.root()).unwrap();
        assert!(add(&t.root(), &list, &HashMap::new(), OK).is_err());
        assert!(!t.root().exists(), "never recreate a missing synced folder");
    }

    #[test]
    fn turning_off_recycles_only_files_inside_the_folder() {
        let t = Temp::new("remove");
        let file = t.put("A.ttf", 1);
        add(&t.root(), &[wanted(&file, "A")], &HashMap::new(), OK).unwrap();
        let mine = t.root().join("My own folder");
        fs::create_dir_all(&mine).unwrap();
        fs::write(mine.join("B.ttf"), font()).unwrap();
        fs::write(t.root().join("TypeCast-Tags.json"), "{}").unwrap();
        let mut bin = Vec::new();
        let sep = std::path::MAIN_SEPARATOR;
        let names = [
            format!("A{sep}A.ttf"),
            format!("My own folder{sep}B.ttf"),
            format!("..{sep}Library{sep}A.ttf"),
            file.to_string_lossy().into_owned(),
            String::new(),
            "TypeCast-Tags.json".into(),
            format!("A{sep}Already gone.ttf"),
        ];
        let list = names.map(|relative| Unwanted {
            relative,
            family: "A".into(),
        });
        let out = remove(&t.root(), &list, OK, &mut |p| {
            bin.push(p.to_owned());
            fs::remove_file(p).map_err(|e| e.to_string())
        })
        .unwrap();
        assert_eq!(bin, [t.root().join("A").join("A.ttf"), mine.join("B.ttf")]);
        assert_eq!(out.changed.len(), 3);
        assert_eq!(out.failed.len(), 4);
        assert!(!t.root().join("A").exists(), "tidied family folder");
        assert!(mine.is_dir(), "your own folder stays");
        assert!(file.is_file(), "the library original stays");
        assert!(t.root().join("TypeCast-Tags.json").is_file());
    }

    #[test]
    fn a_file_that_cannot_be_recycled_stays_and_is_reported() {
        let t = Temp::new("locked");
        let file = t.put("A.ttf", 1);
        add(&t.root(), &[wanted(&file, "A")], &HashMap::new(), OK).unwrap();
        let rel = Path::new("A").join("A.ttf").to_string_lossy().into_owned();
        let list = [Unwanted {
            relative: rel,
            family: "A".into(),
        }];
        let out = remove(&t.root(), &list, OK, &mut |_| Err("In use.".into())).unwrap();
        assert_eq!(out.failed, ["A.ttf: In use."]);
        assert!(t.root().join("A").join("A.ttf").is_file());
    }
}
