//! The source tree is read-only. Only content-addressed copies with an ownership
//! record may be retired. Commit the new manifest before touching displaced files.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct Records {
    pub owner: String,
    pub files: BTreeMap<String, CopyInfo>,
    pub pending: Vec<CopyInfo>,
    pub migrated: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CopyInfo {
    pub copy_path: PathBuf,
    pub sha256: String,
    pub size: u64,
    pub modified_ms: u64,
    #[serde(default)]
    pub legacy: bool,
}
#[derive(Clone, Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub relative: String,
    pub content_hash: Option<String>,
    pub copy_path: Option<PathBuf>,
    pub kind: String,
    pub message: Option<String>,
}
#[derive(Clone, Default, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub path: Option<PathBuf>,
    pub running: bool,
    pub last_sync: Option<u64>,
    pub problems: Vec<String>,
    pub entries: Vec<Entry>,
    // Relative, readable directories for browsing, including empty ones.
    // These are transient and never enter the installation manifest.
    pub folders: Vec<String>,
    #[serde(skip)]
    pub changed: bool,
    #[serde(skip)]
    pub created: Vec<CopyInfo>,
}
pub trait Environment {
    fn check(&self, p: &Path) -> Result<(), String>;
    fn registered(&self, p: &Path) -> bool;
    fn activate(&mut self, p: &Path, reload: bool) -> Result<(), String>;
    fn unregister(&mut self, p: &Path) -> Result<(), String>;
    fn persist(&mut self, root: Option<&Path>, records: &Records) -> Result<(), String>;
    /// Ask for an online-only item to be downloaded. True if it is on its way.
    fn request(&mut self, _p: &Path) -> bool {
        false
    }
}
pub fn millis(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}
pub fn digest(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}
fn err(e: std::io::Error) -> String {
    e.to_string()
}
fn valid_hash(h: &str) -> bool {
    h.len() == 64 && h.bytes().all(|c| c.is_ascii_hexdigit())
}
fn owned(p: &Path, cache: &Path, owner: &str, hash: &str) -> bool {
    valid_hash(hash)
        && valid_hash(owner)
        && p.parent() == Some(cache)
        && p.file_stem()
            .is_some_and(|s| s.to_string_lossy() == format!("{}-{}", &owner[..16], hash))
        && matches!(extension(p).as_str(), "ttf" | "otf" | "ttc" | "otc")
}
pub fn legacy_location(p: &Path, cache: &Path) -> bool {
    let Some(root) = cache.parent() else {
        return false;
    };
    let Ok(short) = p.strip_prefix(root) else {
        return false;
    };
    let parent = short
        .parent()
        .unwrap_or(Path::new(""))
        .to_string_lossy()
        .to_lowercase()
        .replace(['\\', '/', '-', '_', ' '], "");
    matches!(
        parent.as_str(),
        "zfontmanagersync"
            | "zfontmanagersynced"
            | "zfmsync"
            | "zfmsynced"
            | "zfontmanagersyncedfonts"
    ) && matches!(extension(p).as_str(), "ttf" | "otf" | "ttc" | "otc")
}
fn extension(p: &Path) -> String {
    p.extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase()
}
/// The beginning of a file that is still being copied can already look like a
/// font. Leave it alone until everything its directory lists is there.
pub fn whole(data: &[u8]) -> Result<(), String> {
    let number = |at: usize, bytes: usize| {
        let part = data.get(at..at.checked_add(bytes)?)?;
        Some(part.iter().fold(0, |n, &b| n << 8 | usize::from(b)))
    };
    let starts = if data.starts_with(b"ttcf") {
        let faces = number(8, 4).unwrap_or(0).min(256);
        (0..faces).map(|i| number(12 + i * 4, 4)).collect()
    } else {
        vec![Some(0)]
    };
    // Old fonts are often careless about these, and work without them.
    let spare = |tag: &[u8]| {
        [
            b"DSIG", b"FFTM", b"LTSH", b"PCLT", b"VDMX", b"gasp", b"hdmx", b"kern",
        ]
        .iter()
        .any(|t| t[..] == *tag)
    };
    let all_there = |start: usize| -> Option<bool> {
        for i in 0..number(start + 4, 2)? {
            let record = start + 12 + i * 16;
            let end = number(record + 8, 4)?.checked_add(number(record + 12, 4)?)?;
            // Some tools count the padding after the last table, some don't.
            if end > data.len() + 3 && !spare(data.get(record..record + 4)?) {
                return Some(false);
            }
        }
        Some(true)
    };
    if starts
        .into_iter()
        .all(|s| s.and_then(all_there) == Some(true))
    {
        return Ok(());
    }
    Err("Part of this font file is missing. If it is still being copied, the font turns on by itself after that.".into())
}
fn read_font(path: &Path) -> Result<(Vec<u8>, u64), String> {
    let a = fs::metadata(path).map_err(err)?;
    if a.len() > 256 * 1024 * 1024 {
        return Err("Larger than the 256 MB per-font limit.".into());
    }
    let bytes = fs::read(path).map_err(err)?;
    let b = fs::metadata(path).map_err(err)?;
    if a.len() != bytes.len() as u64 || a.len() != b.len() || a.modified().ok() != b.modified().ok()
    {
        return Err("File is still changing. Retry when it is ready.".into());
    }
    if ttf_parser::Face::parse(&bytes, 0).is_err() {
        return Err("No readable desktop font in this file.".into());
    }
    whole(&bytes)?;
    Ok((bytes, b.modified().map(millis).unwrap_or(0)))
}
fn verified(env: &impl Environment, c: &CopyInfo) -> bool {
    env.check(&c.copy_path).is_ok()
        && fs::metadata(&c.copy_path).is_ok_and(|m| m.len() == c.size)
        && fs::read(&c.copy_path).is_ok_and(|data| digest(&data) == c.sha256)
}

/// Under another name until all of it is on the disk, so that a crash or a power
/// cut can't leave half a font where a whole one is expected.
fn write_whole(env: &impl Environment, path: &Path, bytes: &[u8]) -> Result<(), String> {
    let part = path.with_extension("part");
    env.check(&part)?;
    let result = fs::File::create(&part)
        .and_then(|mut out| out.write_all(bytes).and_then(|_| out.sync_all()))
        .and_then(|_| fs::rename(&part, path));
    if result.is_err() {
        let _ = fs::remove_file(&part);
    }
    result.map_err(err)
}

fn install(
    env: &mut impl Environment,
    cache: &Path,
    owner: &str,
    src: &Path,
    old: Option<&CopyInfo>,
    status: &mut Status,
    deep: bool,
) -> Result<CopyInfo, String> {
    env.check(src)?;
    if !deep {
        if let Some(previous) = old {
            let m = fs::metadata(src).map_err(err)?;
            if m.len() == previous.size
                && m.modified().map(millis).ok() == Some(previous.modified_ms)
                && env.check(&previous.copy_path).is_ok()
                && env.registered(&previous.copy_path)
                && fs::metadata(&previous.copy_path).is_ok_and(|m| m.len() == previous.size)
            {
                return Ok(previous.clone());
            }
        }
    }
    let (bytes, modified_ms) = read_font(src)?;
    let hash = digest(&bytes);
    let mut path = cache.join(format!("{}-{}.{}", &owner[..16], hash, extension(src)));
    if let Some(prev) = old.filter(|prev| {
        prev.legacy
            && prev.sha256 == hash
            && legacy_location(&prev.copy_path, cache)
            && verified(env, prev)
    }) {
        path = prev.copy_path.clone()
    }
    env.check(&path)?;
    let info = CopyInfo {
        legacy: path.parent() != Some(cache),
        copy_path: path.clone(),
        sha256: hash,
        size: bytes.len() as u64,
        modified_ms,
    };
    let exists = path.try_exists().map_err(err)?;
    let good = exists && verified(env, &info);
    if exists && !good && env.registered(&path) {
        return Err("Local copy has been modified. It was left untouched.".into());
    }
    // A copy that is damaged and not in use was cut short, so write it again.
    let new = !good;
    if new {
        fs::create_dir_all(cache).map_err(err)?;
        write_whole(env, &path, &bytes)?;
    }
    if new || !env.registered(&path) {
        if let Err(e) = env.activate(&path, new) {
            if new {
                let _ = fs::remove_file(&path);
            }
            return Err(e);
        }
        status.changed = true;
    }
    if new {
        status.created.push(info.clone());
    }
    Ok(info)
}
fn retire(
    env: &mut impl Environment,
    cache: &Path,
    owner: &str,
    copy: &CopyInfo,
    status: &mut Status,
) -> Result<(), String> {
    let p = &copy.copy_path;
    if !owned(p, cache, owner, &copy.sha256)
        && !(copy.legacy && legacy_location(p, cache) && valid_hash(&copy.sha256))
    {
        return Err("Unrecognized copy. No change made.".into());
    }
    env.check(p)?;
    let exists = p.try_exists().map_err(err)?;
    if exists && !verified(env, copy) {
        return Err("Modified copy preserved for review.".into());
    }
    if env.registered(p) {
        env.unregister(p)?;
        status.changed = true;
    }
    if exists {
        fs::remove_file(p).map_err(|e| format!("Local copy locked. Will retry. {e}"))?;
        status.changed = true;
    }
    Ok(())
}
fn kept(relative: &str, c: &CopyInfo, reason: &str) -> Entry {
    Entry {
        relative: relative.into(),
        content_hash: Some(c.sha256.clone()),
        copy_path: Some(c.copy_path.clone()),
        kind: "cached".into(),
        message: Some(reason.into()),
    }
}
pub fn reconcile(
    env: &mut impl Environment,
    cache: &Path,
    root: Option<&Path>,
    before: &Records,
    switching: bool,
    deep: bool,
) -> Result<Status, String> {
    let mut report = Status {
        path: root.map(Path::to_path_buf),
        ..Default::default()
    };
    if let Some(root) = root {
        if let Err(e) = env.check(root).and_then(|_| {
            if root.is_dir() {
                Ok(())
            } else {
                Err("Folder unavailable. Reconnect it and sync again.".into())
            }
        }) {
            if switching {
                return Err(e);
            }
            report.problems.push(e);
            report.entries = before
                .files
                .iter()
                .map(|(n, c)| kept(n, c, "Source folder unavailable. Last copy retained."))
                .collect();
            return Ok(report);
        }
    }
    env.check(cache)?;
    let mut next = before.clone();
    if next.owner.is_empty() {
        next.owner = digest(format!("{:?}-{}", SystemTime::now(), std::process::id()).as_bytes());
    }
    if !valid_hash(&next.owner) {
        return Err("Invalid profile ID. No files were changed.".into());
    }
    if &next != before && before.files.is_empty() {
        env.persist(if switching { None } else { root }, &next)?;
    }
    next.files.clear();
    let mut incomplete = false;
    let mut work = Vec::new();
    if let Some(folder) = root {
        let mut dirs = vec![folder.to_owned()];
        while let Some(dir) = dirs.pop() {
            let listing = match env
                .check(&dir)
                .and_then(|_| fs::read_dir(&dir).map_err(err))
            {
                Ok(list) => list,
                Err(e) => {
                    incomplete = true;
                    env.request(&dir);
                    report.problems.push(format!("{} — {e}", dir.display()));
                    continue;
                }
            };
            if let Ok(relative) = dir.strip_prefix(folder) {
                if !relative.as_os_str().is_empty() {
                    report.folders.push(relative.to_string_lossy().into_owned());
                }
            }
            for item in listing {
                let item = match item {
                    Ok(item) => item,
                    Err(e) => {
                        incomplete = true;
                        report.problems.push(e.to_string());
                        continue;
                    }
                };
                let p = item.path();
                let Ok(rel) = p.strip_prefix(folder) else {
                    incomplete = true;
                    continue;
                };
                let Some(rel) = rel.to_str() else {
                    incomplete = true;
                    report
                        .problems
                        .push("An invalid file name was skipped.".into());
                    continue;
                };
                let ty = match item.file_type() {
                    Ok(t) => t,
                    Err(e) => {
                        incomplete = true;
                        report.problems.push(format!("{rel} — {e}"));
                        continue;
                    }
                };
                if ty.is_dir() && !ty.is_symlink() {
                    if !crate::watched::is_recycle_bin(&item.file_name()) {
                        dirs.push(p);
                    }
                    continue;
                }
                if ty.is_symlink() {
                    incomplete = true;
                    report.problems.push(format!("{rel} — Link skipped."));
                    continue;
                }
                let ext = extension(&p);
                if !ty.is_file()
                    || !matches!(
                        ext.as_str(),
                        "ttf" | "otf" | "ttc" | "otc" | "woff" | "woff2"
                    )
                {
                    continue;
                }
                work.push((rel.to_owned(), p, ext));
            }
        }
        if env.check(folder).is_err() || !folder.is_dir() {
            incomplete = true;
            report
                .problems
                .push("Folder disconnected during the scan.".into());
        }
        if incomplete && switching && !before.files.is_empty() {
            return Err("Could not read the entire replacement folder. The previous folder is still in use.".into());
        }
        for (relative, p, ext) in work {
            let rel = relative.as_str();
            let old = before.files.get(rel).filter(|_| !switching);
            let mut row = Entry {
                relative: rel.into(),
                ..Default::default()
            };
            if ext.starts_with("woff") {
                if env.check(&p).is_ok() {
                    row.content_hash = fs::read(&p).ok().map(|data| digest(&data));
                }
                row.kind = "skipped".into();
                row.message = Some("Web font. Windows cannot use it as a desktop font.".into());
            } else {
                match install(env, cache, &next.owner, &p, old, &mut report, deep) {
                    Ok(info) => {
                        row.content_hash = Some(info.sha256.clone());
                        row.copy_path = Some(info.copy_path.clone());
                        row.kind = "active".into();
                        next.files.insert(rel.into(), info);
                    }
                    Err(e) => {
                        let coming = env.request(&p);
                        if let Some(c) = old {
                            next.files.insert(rel.into(), c.clone());
                            row = kept(rel, c, &e);
                        } else {
                            row.kind = if coming { "waiting" } else { "error" }.into();
                            row.message = Some(e);
                        }
                    }
                }
            }
            report.entries.push(row);
        }
        if env.check(folder).is_err() || !folder.is_dir() {
            incomplete = true;
        }
        if incomplete && !switching {
            for (n, c) in &before.files {
                if !next.files.contains_key(n) {
                    next.files.insert(n.clone(), c.clone());
                    report
                        .entries
                        .push(kept(n, c, "Incomplete scan. Last copy retained."));
                }
            }
        }
        if !incomplete {
            report.last_sync = Some(millis(SystemTime::now()));
        }
    }
    let live: BTreeSet<_> = next.files.values().map(|c| c.copy_path.clone()).collect();
    let mut queued = BTreeSet::new();
    next.pending = before
        .files
        .values()
        .chain(&before.pending)
        .filter(|c| !live.contains(&c.copy_path) && queued.insert(c.copy_path.clone()))
        .cloned()
        .collect();
    if switching || &next != before {
        let result = if switching && root.is_some() && incomplete && !before.files.is_empty() {
            Err("Replacement folder disconnected. Kept the previous folder.".to_owned())
        } else {
            env.persist(root, &next)
        };
        if let Err(e) = result {
            // A failed profile write must not leave new Windows fonts behind.
            for copy in std::mem::take(&mut report.created) {
                if !before.files.values().any(|x| x.copy_path == copy.copy_path) {
                    let _ = retire(env, cache, &next.owner, &copy, &mut report);
                }
            }
            return Err(e);
        }
        report.changed = true;
    }
    report.created.clear();
    let n = next.pending.len();
    next.pending
        .retain(|c| match retire(env, cache, &next.owner, c, &mut report) {
            Ok(()) => false,
            Err(e) => {
                report
                    .problems
                    .push(format!("{} — {e}", c.copy_path.display()));
                true
            }
        });
    if next.pending.len() != n {
        env.persist(root, &next)?;
    }
    report
        .entries
        .sort_by_cached_key(|e| e.relative.to_lowercase());
    Ok(report)
}
