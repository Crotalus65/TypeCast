use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

/// Raised when a profile needs converting. 26 is TypeCast 0.26.
const SCHEMA: u32 = 26;

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppState {
    pub schema: u32,

    pub deactivated: HashSet<String>,

    pub tags: HashMap<String, Vec<String>>,
    pub tag_workspace: Option<serde_json::Value>,

    // Read once and turned into tags. Kept as they were, never written again.
    pub collections: HashMap<String, Vec<String>>,
    pub favorites: HashSet<String>,

    pub extra_dirs: Vec<String>,

    pub notes: HashMap<String, String>,

    pub prefs: serde_json::Value,

    pub parked: HashMap<String, String>,

    pub registry_backup: HashMap<String, String>,

    pub linked: HashSet<String>,

    pub synced_folder: Option<String>,
    pub local_sync: crate::synced::Records,

    /// Fields this version does not know, or no longer uses.
    #[serde(flatten)]
    pub retained: std::collections::BTreeMap<String, serde_json::Value>,
}

pub struct Store(pub Mutex<AppState>);

pub const PORTABLE_MARKER: &str = "portable.txt";

pub fn portable_data_for(exe_dir: &std::path::Path) -> Option<PathBuf> {
    if crate::local::check(exe_dir.join(PORTABLE_MARKER)).is_err()
        || !exe_dir.join(PORTABLE_MARKER).is_file()
    {
        return None;
    }
    let data = exe_dir.join("data");
    crate::local::check(&data).ok()?;
    fs::create_dir_all(&data).ok()?;
    let probe = data.join(format!(".zfm-write-test-{}", std::process::id()));
    fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&probe)
        .ok()?;
    let _ = fs::remove_file(&probe);
    Some(data)
}

pub fn portable_dir() -> Option<&'static std::path::Path> {
    static DIR: std::sync::OnceLock<Option<PathBuf>> = std::sync::OnceLock::new();
    DIR.get_or_init(|| {
        let exe = std::env::current_exe().ok()?;
        portable_data_for(exe.parent()?)
    })
    .as_deref()
}

fn state_path() -> PathBuf {
    if let Some(dir) = portable_dir() {
        return dir.join("state.json");
    }
    dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("ZFontManager")
        .join("state.json")
}

pub fn app_data_dir() -> PathBuf {
    if let Some(dir) = portable_dir() {
        return dir.to_path_buf();
    }
    dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("ZFontManager")
}

pub fn trash_dir() -> PathBuf {
    app_data_dir().join("Trash")
}

pub fn prepare_profile() -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = exe.parent().ok_or("Executable folder unavailable.")?;
    crate::local::check(dir)?;
    let marker = dir.join(PORTABLE_MARKER);
    crate::local::check(&marker)?;
    if marker.is_file() && portable_dir().is_none() {
        return Err(
            "Extract all files to a writable local folder. Portable data could not be opened."
                .into(),
        );
    }
    crate::local::check(app_data_dir())?;
    if let Some(p) = portable_dir() {
        crate::local::check(p.join("WebView2"))?;
    }
    Ok(())
}
pub fn load() -> Result<AppState, String> {
    load_from(state_path())
}

/// The profile as it was before the last change to it.
fn previous(path: &std::path::Path) -> PathBuf {
    path.with_extension("previous.json")
}

fn load_from(path: PathBuf) -> Result<AppState, String> {
    crate::local::check(&path)?;
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        // A save was cut short between its two renames.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && previous(&path).is_file() => {
            crate::local::check(previous(&path))?;
            fs::read(previous(&path)).map_err(|e| e.to_string())?
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(AppState {
                schema: SCHEMA,
                ..Default::default()
            })
        }
        Err(e) => return Err(e.to_string()),
    };
    let value: serde_json::Value = serde_json::from_slice(&bytes).map_err(|e| {
        format!(
            "Cannot read {}. Existing settings left untouched. {e}",
            path.display()
        )
    })?;
    if value["schema"].as_u64().unwrap_or(0) < u64::from(SCHEMA) {
        keep(&path.with_extension("before-0.26.json"), &bytes)?;
    }
    decode(value)
}
/// If the profile is damaged, the version from before its last change. Any
/// other trouble, such as a profile from a newer TypeCast, is not for this.
pub fn spare() -> Option<AppState> {
    spare_for(&state_path())
}
fn spare_for(path: &std::path::Path) -> Option<AppState> {
    let bytes = fs::read(path).ok()?;
    if serde_json::from_slice::<serde_json::Value>(&bytes).is_ok() {
        return None;
    }
    let spare = previous(path);
    if spare.is_file() {
        load_from(spare).ok()
    } else {
        None
    }
}
/// Continue with the spare. The damaged file stays, under another name.
pub fn replace_damaged(state: &AppState) -> Result<(), String> {
    replace_damaged_at(state, state_path())
}
fn replace_damaged_at(state: &AppState, path: PathBuf) -> Result<(), String> {
    fs::rename(&path, path.with_extension("damaged.json")).map_err(|e| e.to_string())?;
    save_to(state, path)
}

/// Save the profile exactly as it was found, once, before converting it.
fn keep(backup: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    crate::local::check(backup)?;
    if backup.try_exists().map_err(|e| e.to_string())? {
        return Ok(());
    }
    let mut out = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(backup)
        .map_err(|e| e.to_string())?;
    out.write_all(bytes)
        .and_then(|_| out.sync_all())
        .map_err(|e| e.to_string())
}
fn decode(mut value: serde_json::Value) -> Result<AppState, String> {
    if let Some(map) = value.as_object_mut() {
        for field in [
            "affinityEnabled",
            "affinityDeactivateOnQuit",
            "onlineFontsEnabled",
            "editors",
        ] {
            map.remove(field);
        }
        if let Some(v) = map.get("syncedFolder").cloned().filter(|v| v.is_object()) {
            map.insert("legacySyncedFolder".into(), v.clone());
            map.insert("syncedFolder".into(), v["path"].clone());
        }
    }
    let mut state: AppState = serde_json::from_value(value)
        .map_err(|e| format!("Incompatible profile. No changes were made. {e}"))?;
    if state.schema < SCHEMA {
        // Imported fonts used to go to a folder of their own that was not
        // watched. List it like any other folder, so they stay in view.
        let library = state.retained.get("libraryDir").and_then(|v| v.as_str());
        let enabled = state.retained.get("libraryDirEnabled") == Some(&true.into());
        if let Some(dir) = library.filter(|_| enabled) {
            state.extra_dirs.push(dir.to_owned());
        }
        state.schema = SCHEMA;
    }
    Ok(state)
}

pub fn save(state: &AppState) -> Result<(), String> {
    save_to(state, state_path())
}

fn save_to(state: &AppState, path: PathBuf) -> Result<(), String> {
    crate::local::check(&path)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    crate::local::check(&tmp)?;
    let json = serde_json::to_vec_pretty(state).map_err(|e| e.to_string())?;
    // It has to be on the disk before it takes the place of the last one.
    let mut out = fs::File::create(&tmp).map_err(|e| e.to_string())?;
    std::io::Write::write_all(&mut out, &json)
        .and_then(|_| out.sync_all())
        .map_err(|e| e.to_string())?;
    drop(out);
    let spare = previous(&path);
    crate::local::check(&spare)?;
    let kept = fs::rename(&path, &spare).is_ok();
    fs::rename(&tmp, &path).map_err(|e| {
        if kept {
            let _ = fs::rename(&spare, &path);
        }
        e.to_string()
    })
}

#[cfg(test)]
mod portable_tests {
    use super::*;

    #[test]
    fn portable_mode_needs_the_marker_and_keeps_data_beside_the_app() {
        let dir = std::env::temp_dir().join(format!("zfm-portable-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        assert_eq!(portable_data_for(&dir), None);
        assert!(!dir.join("data").exists());

        fs::write(dir.join(PORTABLE_MARKER), b"").unwrap();
        assert_eq!(portable_data_for(&dir), Some(dir.join("data")));
        assert!(dir.join("data").is_dir());
        assert!(!dir.join("data/.zfm-write-test").exists());
        let _ = fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod spare_tests {
    use super::*;

    fn noted(text: &str) -> AppState {
        AppState {
            schema: SCHEMA,
            notes: HashMap::from([("Roman".into(), text.into())]),
            ..Default::default()
        }
    }
    #[test]
    fn a_damaged_profile_can_go_back_one_change() {
        let dir = std::env::temp_dir().join(format!("typecast-spare-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join("state.json");
        save_to(&noted("one"), path.clone()).unwrap();
        assert!(!previous(&path).exists());
        save_to(&noted("two"), path.clone()).unwrap();
        let note = |state: AppState| state.notes["Roman"].clone();
        assert_eq!(note(load_from(path.clone()).unwrap()), "two");
        assert!(spare_for(&path).is_none(), "nothing is wrong");
        // What a power cut leaves behind: the right length, and nothing in it.
        for damage in [vec![0u8; 400], b"{\"notes\": {\"Ro".to_vec(), vec![]] {
            fs::write(&path, &damage).unwrap();
            assert!(load_from(path.clone()).is_err());
            let state = spare_for(&path).unwrap();
            assert_eq!(note(state), "one");
        }
        replace_damaged_at(&spare_for(&path).unwrap(), path.clone()).unwrap();
        assert_eq!(note(load_from(path.clone()).unwrap()), "one");
        assert_eq!(fs::read(dir.join("state.damaged.json")).unwrap(), b"");
        assert_eq!(note(load_from(previous(&path)).unwrap()), "one", "the spare stays good");
        // Between the two renames of a save, only the spare is there.
        fs::remove_file(&path).unwrap();
        assert_eq!(note(load_from(path.clone()).unwrap()), "one");
        // A profile from a newer version is not damage.
        fs::write(&path, br#"{"notes":7}"#).unwrap();
        assert!(load_from(path.clone()).is_err() && spare_for(&path).is_none());
        let _ = fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod migration_tests {
    use super::*;

    #[test]
    fn an_upgrade_backs_up_the_profile_once_and_loses_nothing() {
        let dir = std::env::temp_dir().join(format!("typecast-migrate-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let profile = dir.join("state.json");
        let backup = dir.join("state.before-0.26.json");
        load_from(profile.clone()).unwrap();
        assert!(!backup.exists(), "nothing to back up on a new PC");
        let old = serde_json::json!({
            "extraDirs":["E:/Archive"], "syncedFolder":"D:/Fonts",
            "favorites":["Roman"], "notes":{"Roman":"keep"},
            "collections":{"Books":["Roman"]}, "tags":{"Roman":["Classic"]}, "localSync":{},
            "covers":{"Roman":"cover.png"}, "watchEnabled":true, "autoActivateImports":true,
            "libraryDir":"E:/Imported", "libraryDirEnabled":true, "keepStaticStyles":true
        });
        let bytes = serde_json::to_vec(&old).unwrap();
        fs::write(&profile, &bytes).unwrap();
        let mut state = load_from(profile.clone()).unwrap();
        assert_eq!(fs::read(&backup).unwrap(), bytes);
        assert_eq!(state.extra_dirs, ["E:/Archive", "E:/Imported"]);
        assert!(state.tag_workspace.is_none());
        let ws = serde_json::json!({
            "version":1, "share":null,
            "book":{"labels":[{"id":"t","name":"Classic","color":"#228877"}],
                "family":{"Roman":["t"]},"file":{},"folder":{"sync:/serif":["t"]}}
        });
        state.tag_workspace = Some(ws.clone());
        save_to(&state, profile.clone()).unwrap();
        // A second start converts nothing and leaves the backup alone.
        let again = load_from(profile).unwrap();
        assert_eq!(again.extra_dirs, ["E:/Archive", "E:/Imported"]);
        assert_eq!(fs::read(&backup).unwrap(), bytes);
        let saved = serde_json::to_value(again).unwrap();
        for (key, value) in old.as_object().unwrap() {
            if key != "extraDirs" && key != "localSync" {
                assert_eq!(value, &saved[key], "{key}");
            }
        }
        assert_eq!(saved["tagWorkspace"], ws);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn old_sync_records_and_personal_metadata_survive() {
        let old = serde_json::json!({
           "favorites":["Keep"],"notes":{"Keep":"Note"},"tags":{"Keep":["Tag"]},"collections":{"List":["Keep"]},
           "onlineFontsEnabled":true,"affinityEnabled":true,"editors":[{"name":"Old"}],
           "syncedFolder":"D:/My Fonts","syncedManifest":{"Keep.ttf":{"copyPath":"old-copy"}},
           "syncedPendingDelete":["old-copy"],"unknownField":["saved"]
        });
        let profile = decode(old.clone()).unwrap();
        let new = serde_json::to_value(profile).unwrap();
        for k in [
            "favorites",
            "tags",
            "notes",
            "collections",
            "syncedFolder",
            "syncedManifest",
            "syncedPendingDelete",
            "unknownField",
        ] {
            assert_eq!(old[k], new[k]);
        }
        for k in ["onlineFontsEnabled", "affinityEnabled", "editors"] {
            assert!(new.get(k).is_none());
        }
        assert!(decode(serde_json::json!({"notes":42})).is_err());
    }
}
