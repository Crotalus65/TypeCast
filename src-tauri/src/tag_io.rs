//! Only an explicitly chosen local directory is used. A sync provider can
//! replicate this one document independently of per-machine settings.
use crate::{local, sync_core::digest};
use serde::Serialize;
use std::{fs, io::Write, path::Path};

pub const LIMIT: usize = 32 * 1024 * 1024;
pub const NAME: &str = "TypeCast-Tags.json";
const CHANGED: &str = "The shared file changed during this update. TypeCast will retry.";

#[derive(Serialize, Debug)]
pub struct Snapshot {
    pub revision: Option<String>,
    pub text: Option<String>,
}

pub fn read(path: &Path) -> Result<Snapshot, String> {
    local::check(path)?;
    let meta = match fs::metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(Snapshot {
                revision: None,
                text: None,
            })
        }
        Err(e) => return Err(e.to_string()),
    };
    if !meta.is_file() || meta.len() > LIMIT as u64 {
        return Err("Expected a local TypeCast tag file up to 32 MiB.".into());
    }
    let text = fs::read_to_string(path).map_err(|e| e.to_string())?;
    Ok(Snapshot {
        revision: Some(digest(text.as_bytes())),
        text: Some(text),
    })
}

pub fn exchange(
    dir: &Path,
    expected: Option<String>,
    payload: Option<String>,
) -> Result<Snapshot, String> {
    local::check(dir)?;
    if !dir.is_dir() {
        return Err("Tag sharing folder is unavailable on this PC.".into());
    }
    let path = dir.join(NAME);
    let existing = read(&path)?;
    let Some(text) = payload else {
        return Ok(existing);
    };
    if existing.revision != expected {
        return Err(CHANGED.into());
    }
    if text.len() > LIMIT {
        return Err("The tag file exceeds 32 MiB.".into());
    }
    let valid = |s: &str| -> bool {
        serde_json::from_str::<serde_json::Value>(s).is_ok_and(|v| {
            v["app"] == "TypeCast Tags" && v["version"] == 1 && v["book"]["labels"].is_array()
        })
    };
    if !valid(&text) || existing.text.as_deref().is_some_and(|s| !valid(s)) {
        return Err("Unrecognized tag file. The existing file has been left untouched.".into());
    }
    if existing.text.as_deref() == Some(&text) {
        return Ok(existing);
    }
    let temp = dir.join(format!(
        ".TypeCast-Tags-{}-{}.tmp",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    ));
    local::check(&temp)?;
    let mut file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&temp)
        .map_err(|e| e.to_string())?;
    let result = (|| -> Result<(), String> {
        file.write_all(text.as_bytes())
            .and_then(|_| file.sync_all())
            .map_err(|e| e.to_string())?;
        drop(file);
        if read(&path)?.revision != expected {
            return Err(CHANGED.into());
        }
        fs::rename(&temp, &path).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result?;
    Ok(Snapshot {
        revision: Some(digest(text.as_bytes())),
        text: Some(text),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exchange_rejects_stale_writes_and_foreign_documents() {
        let dir = std::env::temp_dir().join(format!("typecast-share-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let filename = dir.join(NAME);
        let a = r#"{"app":"TypeCast Tags","version":1,"book":{"labels":[]}}"#;
        assert!(exchange(&dir, None, None).unwrap().revision.is_none());
        let rev = exchange(&dir, None, Some(a.into())).unwrap().revision;
        assert!(exchange(&dir, None, Some(a.into())).is_err());
        assert!(exchange(&dir, rev.clone(), Some("bad".into())).is_err());
        assert_eq!(fs::read_to_string(&filename).unwrap(), a);
        let second = format!("{a}\n");
        assert!(exchange(&dir, rev.clone(), Some(second.clone())).is_ok());
        assert!(exchange(&dir, rev, Some(a.into())).is_err());
        assert_eq!(fs::read_to_string(&filename).unwrap(), second);
        fs::write(&filename, "other file").unwrap();
        let r = exchange(&dir, None, None).unwrap();
        assert!(exchange(&dir, r.revision, Some(a.into())).is_err());
        assert_eq!(fs::read_to_string(&filename).unwrap(), "other file");
        fs::remove_dir_all(&dir).unwrap();
        assert!(exchange(&dir, None, None).is_err());
    }
}
