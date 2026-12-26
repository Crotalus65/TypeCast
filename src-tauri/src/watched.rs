//! A watched root covers the entire branch. An explicitly listed child from
//! an older profile must not start a second walk or a second filesystem watch.
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

fn key(path: &str) -> String {
    let p = path.strip_prefix(r"\\?\").unwrap_or(path);
    p.replace('/', "\\").trim_end_matches('\\').to_lowercase()
}
fn contains(dir: &str, path: &str) -> bool {
    path.strip_prefix(dir)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('\\'))
}

pub fn roots(dirs: &[String]) -> Vec<String> {
    let mut out: Vec<(String, String)> = Vec::new();
    for dir in dirs {
        let k = key(dir);
        if k.is_empty() || out.iter().any(|(old, _)| contains(old, &k)) {
            continue;
        }
        let index = out
            .iter()
            .position(|(old, _)| contains(&k, old))
            .unwrap_or(out.len());
        out.retain(|(old, _)| !contains(&k, old));
        out.insert(index, (k, dir.clone()));
    }
    out.into_iter().map(|(_, p)| p).collect()
}

/// Every drive has one, and it can hold fonts that you deleted.
pub fn is_recycle_bin(name: &std::ffi::OsStr) -> bool {
    name.eq_ignore_ascii_case("$RECYCLE.BIN")
}

#[derive(Default)]
pub struct Contents {
    pub files: Vec<PathBuf>,
    pub directories: Vec<String>,
}

// Record empty folders in the very same pass that discovers font files.
// The UI can expand any depth without re-reading the disk or registering it.
pub fn enumerate(
    dir: &Path,
    record_folders: bool,
    allowed: impl Fn(&Path) -> bool,
    font_file: impl Fn(&Path) -> bool,
) -> Contents {
    let mut contents = Contents::default();
    if !allowed(dir) || !dir.is_dir() {
        return contents;
    }
    for item in WalkDir::new(dir)
        .follow_links(false)
        .follow_root_links(false)
        .into_iter()
        .filter_entry(|e| {
            !e.path_is_symlink()
                && (e.depth() == 0 || !is_recycle_bin(e.file_name()))
                && allowed(e.path())
        })
        .filter_map(Result::ok)
    {
        if item.file_type().is_dir() {
            if record_folders {
                contents
                    .directories
                    .push(item.path().to_string_lossy().into_owned());
            }
        } else if item.file_type().is_file() && font_file(item.path()) {
            contents.files.push(item.into_path());
        }
    }
    contents
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn overlapping_roots_keep_the_first_position_and_respect_boundaries() {
        let dirs = [
            r"C:\Fonts\B",
            r"C:\FontsOld",
            r"C:/fonts/A",
            r"C:\Fonts\",
            r"c:\FONTS",
            r"\\?\C:\Fonts\C",
            r"D:\Fonts",
        ]
        .map(String::from);
        assert_eq!(roots(&dirs), [r"C:\Fonts\", r"C:\FontsOld", r"D:\Fonts"]);
        assert_eq!(
            roots(&[r"D:\Fonts".to_owned(), r"D:\".to_owned()]),
            [r"D:\"]
        );
    }
    #[test]
    fn one_pass_keeps_empty_folders_and_prunes_blocked_branches() {
        let root = std::env::temp_dir().join(format!("zfm-tree-{}", std::process::id()));
        let source = root.join("Fonts");
        for name in ["A/Alternate", "B", "C", "Blocked/Inside", "$RECYCLE.BIN/S-1"] {
            std::fs::create_dir_all(source.join(name)).unwrap();
        }
        for name in [
            "A/regular.ttf",
            "A/Alternate/bold.ttf",
            "B/regular.ttf",
            "top.ttf",
            "C/readme.txt",
            "Blocked/Inside/ignore.ttf",
            "$RECYCLE.BIN/S-1/$R1.ttf",
        ] {
            std::fs::write(source.join(name), b"test").unwrap();
        }
        let list = || {
            enumerate(
                &source,
                true,
                |p| !p.starts_with(source.join("Blocked")),
                |p| p.extension().is_some_and(|ext| ext == "ttf"),
            )
        };
        let a = list();
        assert_eq!(a.files.len(), 4);
        assert_eq!(a.directories.len(), 5);
        assert!(a
            .directories
            .contains(&source.join("C").to_string_lossy().into_owned()));
        assert!(!a.directories.iter().any(|d| d.contains("Blocked")));
        assert!(a.files.contains(&source.join("A/Alternate/bold.ttf")));
        std::fs::rename(source.join("A"), source.join("D")).unwrap();
        let b = list();
        assert!(b.files.contains(&source.join("D/Alternate/bold.ttf")));
        assert!(!b.files.contains(&source.join("A/regular.ttf")));
        assert!(enumerate(&source, false, |_| true, |_| true)
            .directories
            .is_empty());
        std::fs::remove_dir_all(root).unwrap();
        assert!(list().directories.is_empty());
    }
}
