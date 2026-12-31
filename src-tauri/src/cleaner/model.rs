//! What the cleaner knows about the fonts of this PC, what it found wrong, and
//! what a fix consists of. Plain data: nothing here touches Windows.
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

/// The two lists of installed fonts that Windows keeps.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Hive {
    /// For your account only. HKEY_CURRENT_USER.
    Account,
    /// For all users. HKEY_LOCAL_MACHINE.
    Machine,
}

/// One value in a Fonts key.
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub hive: Hive,
    pub name: String,
    /// As stored.
    pub data: String,
    /// REG_EXPAND_SZ rather than REG_SZ.
    pub expand: bool,
    /// The full path that the data stands for.
    pub path: String,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Place {
    /// The fonts folder of your account.
    Account,
    /// C:\Windows\Fonts.
    System,
    Elsewhere,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Presence {
    Here,
    /// No file at that path.
    Missing,
    /// A sync app keeps the contents online. Reading would download them.
    Online,
    /// On a network drive, or a drive that isn't connected. Not looked at.
    Away,
    /// Present, but Windows won't let us read it.
    Locked,
}

/// Why a font may stop working although it is installed.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Fragile {
    Network,
    Removable,
    Downloads,
    Temporary,
    Online,
    NoDrive,
}

/// One face, as named inside the file.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Face {
    pub index: u32,
    pub family: String,
    pub style: String,
    /// The names under which Windows may list it.
    pub listed_as: Vec<String>,
    pub postscript: String,
    pub version: String,
    pub revision: f64,
    pub glyphs: u32,
    pub characters: u32,
    /// PostScript outlines (OpenType-CFF) rather than TrueType.
    pub cff: bool,
    pub variable: bool,
    pub italic: bool,
}

#[derive(Clone, Debug)]
pub struct FontFile {
    pub path: String,
    pub place: Place,
    pub presence: Presence,
    pub fragile: Option<Fragile>,
    pub size: u64,
    pub modified: u64,
    /// The same for two paths of one file.
    pub identity: Option<(u32, u64)>,
    /// SHA-256 of the whole file. Empty if it wasn't read.
    pub hash: String,
    pub faces: Vec<Face>,
    /// Whether Windows can load it, if it was asked.
    pub loads: Option<bool>,
    /// Came with Windows.
    pub windows: bool,
    /// The program that brought it, if it is one of those we know.
    pub owner: Option<String>,
}

#[derive(Clone, Debug)]
pub struct Substitute {
    pub from: String,
    pub to: String,
    /// From FontLink rather than FontSubstitutes.
    pub link: bool,
}

#[derive(Clone, Debug, Default)]
pub struct Inventory {
    pub entries: Vec<Entry>,
    pub files: Vec<FontFile>,
    /// Lowercase names of the families Windows has loaded. None if unknown.
    pub loaded: Option<HashSet<String>>,
    pub substitutes: Vec<Substitute>,
    /// PostScript Type 1 fonts have a list of their own.
    pub type1: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Category {
    Missing,
    Damaged,
    Twice,
    Leftover,
    Clash,
    Versions,
    Fragile,
    NotLoaded,
    Unused,
    Unmatched,
    Substitution,
    OldFormat,
}

/// Safe fixes are checked in advance, choices wait, reports change nothing.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Handling {
    Safe,
    Choose,
    Report,
}

/// One file as the cleaner shows it.
#[derive(Serialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    pub path: String,
    pub place: Place,
    /// The lists that have it: none, one or both.
    pub installed: Vec<Hive>,
    pub presence: Presence,
    pub fragile: Option<Fragile>,
    pub title: String,
    pub version: String,
    pub glyphs: u32,
    pub characters: u32,
    pub format: String,
    pub variable: bool,
    pub size: u64,
    pub modified: u64,
    pub face: u32,
    pub windows: bool,
    pub owner: Option<String>,
    /// Whether TypeCast can show a sample.
    pub readable: bool,
}

/// One step of a fix.
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Hash, Debug)]
#[serde(tag = "do", rename_all = "camelCase")]
pub enum Op {
    /// Take a value out of a Fonts key.
    Unregister {
        hive: Hive,
        name: String,
        data: String,
    },
    /// Move a file to quarantine.
    Quarantine { path: String, hash: String },
    /// Copy into the fonts folder of your account and install from there.
    Adopt { from: String, name: String },
    /// Load an installed font again. Uninstall it only if Windows refuses.
    TryLoad {
        path: String,
        entries: Vec<(Hive, String, String)>,
    },
    /// Make sure that a font that stays is also loaded.
    Keep { path: String },
}

impl Op {
    /// Whether Windows will ask for approval.
    pub fn needs_admin(&self, system_dir: &str) -> bool {
        match self {
            Op::Unregister { hive, .. } => *hive == Hive::Machine,
            Op::Quarantine { path, .. } => is_below(path, system_dir),
            Op::TryLoad { .. } | Op::Adopt { .. } | Op::Keep { .. } => false,
        }
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    pub label: String,
    /// What happens, one line per change.
    pub changes: Vec<String>,
    pub admin: bool,
    #[serde(skip)]
    pub ops: Vec<Op>,
    /// Fonts this choice counts on keeping: of each group of paths, one must
    /// stay installed. Another choice that removes them all contradicts it.
    #[serde(skip)]
    pub needs: Vec<Vec<String>>,
    /// Files that are no longer installed once this is done.
    #[serde(skip)]
    pub drops: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    /// Stays the same from scan to scan while the problem stays the same.
    pub key: String,
    pub category: Category,
    pub handling: Handling,
    pub title: String,
    pub explain: String,
    pub files: Vec<Shown>,
    pub choices: Vec<Choice>,
    pub suggested: usize,
    pub checked: bool,
    pub note: Option<String>,
}

/// Paths of Windows don't mind capitals, or which way the slashes lean.
pub fn path_key(path: &str) -> String {
    let path = path.strip_prefix(r"\\?\").unwrap_or(path);
    path.replace('/', "\\").to_lowercase()
}
pub fn is_below(path: &str, dir: &str) -> bool {
    let (path, dir) = (path_key(path), path_key(dir));
    let dir = dir.trim_end_matches('\\');
    path.len() > dir.len() && path.starts_with(dir) && path.as_bytes()[dir.len()] == b'\\'
}
pub fn file_name(path: &str) -> &str {
    path.rsplit(['\\', '/']).next().unwrap_or(path)
}
pub fn extension(path: &str) -> String {
    let name = file_name(path);
    match name.rfind('.') {
        Some(at) if at > 0 => name[at + 1..].to_ascii_lowercase(),
        _ => String::new(),
    }
}

/// Registry data may hold variables such as %SystemRoot%.
pub fn expand(data: &str, variable: impl Fn(&str) -> Option<String>) -> String {
    let mut out = String::new();
    let mut rest = data;
    while let Some(start) = rest.find('%') {
        let after = &rest[start + 1..];
        let Some(end) = after.find('%') else {
            break;
        };
        match variable(&after[..end]).filter(|_| end > 0) {
            Some(value) => {
                out.push_str(&rest[..start]);
                out.push_str(&value);
            }
            None => out.push_str(&rest[..start + end + 2]),
        }
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn paths_compare_without_regard_to_capitals_and_slashes() {
        assert_eq!(path_key(r"C:\WINDOWS\Fonts\A.ttf"), path_key("c:/windows/fonts/a.TTF"));
        assert!(is_below(r"C:\Windows\Fonts\a.ttf", r"c:\windows\fonts\"));
        assert!(!is_below(r"C:\Windows\Fonts", r"C:\Windows\Fonts"));
        assert!(!is_below(r"C:\Windows\FontsOld\a.ttf", r"C:\Windows\Fonts"));
        assert_eq!(extension(r"C:\x.y\Font.OTF"), "otf");
        assert_eq!(extension(r"C:\x.y\Font"), "");
    }
    #[test]
    fn variables_in_registry_data_are_filled_in() {
        let env = |name: &str| (name.eq_ignore_ascii_case("windir")).then(|| r"C:\Windows".to_string());
        assert_eq!(expand(r"%WinDir%\Fonts\a.ttf", env), r"C:\Windows\Fonts\a.ttf");
        assert_eq!(expand(r"%Nope%\a.ttf", env), r"%Nope%\a.ttf");
        assert_eq!(expand(r"100% sure.ttf", env), r"100% sure.ttf");
    }
}
