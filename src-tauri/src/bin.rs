//! Deleted fonts go to the Windows Recycle Bin.
//!
//! Versions before 0.26 moved them to a private Trash folder beside the
//! profile. Nothing new goes in there, but whatever it still holds can be put
//! back or sent on to the Recycle Bin.
use crate::font_types::TrashEntry;
use std::{
    fs,
    path::{Path, PathBuf},
};

pub fn recycle(path: &Path) -> Result<(), String> {
    trash::delete(path).map_err(|e| e.to_string())
}

fn sidecar(trashed: &Path) -> PathBuf {
    let ext = trashed.extension().and_then(|e| e.to_str());
    trashed.with_extension(format!("{}.zfmtrash", ext.unwrap_or("bin")))
}

/// Each old entry with the small file that describes it.
fn entries(trash: &Path) -> Vec<(PathBuf, TrashEntry)> {
    if crate::local::check(trash).is_err() {
        return vec![];
    }
    fs::read_dir(trash)
        .into_iter()
        .flatten()
        .filter_map(|e| Some(e.ok()?.path()))
        .filter(|p| p.extension().is_some_and(|e| e == "zfmtrash"))
        .filter_map(|p| {
            crate::local::check(&p).ok()?;
            let entry: TrashEntry = serde_json::from_slice(&fs::read(&p).ok()?).ok()?;
            let file = Path::new(&entry.trashed_path);
            // Fonts taken off the list without moving their file name
            // themselves here. Anything else has to be inside this folder.
            let known = entry.original_path == entry.trashed_path || file.parent() == Some(trash);
            (known && crate::local::check(file).is_ok() && file.exists()).then_some((p, entry))
        })
        .collect()
}

pub fn list() -> Vec<TrashEntry> {
    let mut all: Vec<_> = entries(&crate::store::trash_dir())
        .into_iter()
        .map(|(_, entry)| entry)
        .collect();
    all.sort_by_key(|entry| std::cmp::Reverse(entry.trashed_at));
    all
}

/// Returns the path if the font only has to be listed again.
pub fn restore(trash: &Path, id: &str) -> Result<Option<String>, String> {
    let (note, entry) = entries(trash)
        .into_iter()
        .find(|(_, entry)| entry.id == id)
        .ok_or("This font is no longer in the old Trash.")?;
    if entry.original_path == entry.trashed_path {
        let _ = fs::remove_file(note);
        return Ok(Some(entry.original_path));
    }
    let (from, to) = (
        Path::new(&entry.trashed_path),
        Path::new(&entry.original_path),
    );
    crate::local::check(to)?;
    if to.exists() {
        return Err(format!("There is already a file at {}", to.display()));
    }
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if fs::rename(from, to).is_err() {
        // Another drive: copy it, then let go of the old one.
        fs::copy(from, to).map_err(|e| e.to_string())?;
        recycle(from)?;
    }
    let _ = fs::remove_file(sidecar(from));
    Ok(None)
}

pub fn empty(trash: &Path, send: &mut dyn FnMut(&Path) -> Result<(), String>) -> Vec<String> {
    let mut failed = vec![];
    for (note, entry) in entries(trash) {
        let done = if entry.original_path == entry.trashed_path {
            Ok(())
        } else {
            send(Path::new(&entry.trashed_path))
        };
        match done {
            Ok(()) => {
                let _ = fs::remove_file(note);
            }
            Err(e) => failed.push(format!("{}: {e}", entry.family)),
        }
    }
    let _ = fs::remove_dir(trash); // Only when nothing is left.
    failed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_old_trash_can_be_put_back_or_emptied() {
        let root = std::env::temp_dir().join(format!("tc-bin-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let (trash, library) = (root.join("Trash"), root.join("Library"));
        fs::create_dir_all(&trash).unwrap();
        fs::create_dir_all(&library).unwrap();
        let name = |p: &Path| p.to_string_lossy().into_owned();
        let put = |file: &str| {
            let from = trash.join(file);
            fs::write(&from, file).unwrap();
            let entry = TrashEntry {
                id: name(&from),
                original_path: name(&library.join(file)),
                trashed_path: name(&from),
                family: file.into(),
                trashed_at: 1,
            };
            fs::write(sidecar(&from), serde_json::to_vec(&entry).unwrap()).unwrap();
            entry
        };
        let (a, b, c) = (put("A.ttf"), put("B.otf"), put("C.ttf"));
        // One that left the list without moving, and one that points outside.
        let stayed = library.join("Stayed.ttf");
        fs::write(&stayed, "stayed").unwrap();
        for (file, trashed, id) in [
            ("link-1.zfmtrash", name(&stayed), "link"),
            (
                "odd.zfmtrash",
                name(&library.join("..\\outside.ttf")),
                "odd",
            ),
        ] {
            let entry = TrashEntry {
                id: id.into(),
                original_path: name(&stayed),
                trashed_path: trashed,
                family: id.into(),
                trashed_at: 2,
            };
            fs::write(trash.join(file), serde_json::to_vec(&entry).unwrap()).unwrap();
        }
        assert_eq!(entries(&trash).len(), 4);
        assert_eq!(restore(&trash, &a.id).unwrap(), None);
        assert_eq!(fs::read_to_string(library.join("A.ttf")).unwrap(), "A.ttf");
        assert!(!trash.join("A.ttf").exists());
        // Never replace a font that has taken the old one's place.
        fs::write(library.join("B.otf"), "newer").unwrap();
        assert!(restore(&trash, &b.id).is_err());
        assert_eq!(fs::read_to_string(library.join("B.otf")).unwrap(), "newer");
        assert_eq!(restore(&trash, "link").unwrap(), Some(name(&stayed)));
        let mut sent = vec![];
        let failed = empty(&trash, &mut |p| {
            if p.ends_with("C.ttf") {
                return Err("In use.".into());
            }
            sent.push(name(p));
            fs::remove_file(p).map_err(|e| e.to_string())
        });
        assert_eq!(sent, [b.trashed_path]);
        assert_eq!(failed, ["C.ttf: In use."]);
        assert_eq!(entries(&trash)[0].1.id, c.id);
        assert!(stayed.is_file());
        fs::remove_dir_all(root).unwrap();
    }
}
