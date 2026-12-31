//! The cleaner's view of Windows: the Fonts keys, the font folders and the
//! files in them.
use super::{apply::System, fontinfo, model::*, rules};
use crate::{local, registry, scanner, shipped};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, OpenOptions},
    os::windows::{ffi::OsStrExt, fs::OpenOptionsExt, io::AsRawHandle},
    path::{Path, PathBuf},
    ptr::null_mut,
};
use windows_sys::Win32::{
    Foundation::LPARAM,
    Graphics::Gdi::{
        AddFontResourceExW, EnumFontFamiliesExW, GetDC, ReleaseDC, RemoveFontResourceExW,
        DEFAULT_CHARSET, FR_NOT_ENUM, FR_PRIVATE, LOGFONTW, TEXTMETRICW,
    },
    Storage::FileSystem::{
        GetDriveTypeW, GetFileAttributesW, GetFileInformationByHandle, MoveFileExW,
        BY_HANDLE_FILE_INFORMATION, MOVEFILE_DELAY_UNTIL_REBOOT,
    },
    System::Registry::{HKEY, REG_EXPAND_SZ, REG_MULTI_SZ, REG_SZ},
};

pub const FONTS_KEY: &str = r"Software\Microsoft\Windows NT\CurrentVersion\Fonts";
const SUBSTITUTES: &str = r"Software\Microsoft\Windows NT\CurrentVersion\FontSubstitutes";
const LINKS: &str = r"Software\Microsoft\Windows NT\CurrentVersion\FontLink\SystemLink";
const TYPE1: &str = r"Software\Microsoft\Windows NT\CurrentVersion\Type 1 Installer\Type 1 Fonts";
const SFNT: &[&str] = &["ttf", "otf", "ttc", "otc"];
pub const LISTED: &[&str] = &[
    "ttf", "otf", "ttc", "otc", "fon", "fnt", "pfm", "pfb", "pfa", "mmm",
];
// OFFLINE, RECALL_ON_OPEN and RECALL_ON_DATA_ACCESS: reading would download.
const ONLINE_ONLY: u32 = 0x1000 | 0x40000 | 0x400000;

pub fn windows_dir() -> PathBuf {
    PathBuf::from(std::env::var_os("WINDIR").unwrap_or_else(|| r"C:\Windows".into()))
}
pub fn system_fonts() -> String {
    windows_dir().join("Fonts").to_string_lossy().into_owned()
}
pub fn account_fonts() -> String {
    scanner::user_font_dir().to_string_lossy().into_owned()
}
fn root(hive: Hive) -> HKEY {
    match hive {
        Hive::Account => registry::USER,
        Hive::Machine => registry::MACHINE,
    }
}

/// The full path that the data of a Fonts value stands for. A bare file name
/// means the Windows font folder.
pub fn resolve(hive: Hive, data: &str) -> String {
    let data = expand(data, |name| std::env::var(name).ok());
    if data.contains('\\') || data.contains('/') {
        return data.replace('/', "\\");
    }
    if hive == Hive::Account {
        let mine = format!("{}\\{data}", account_fonts());
        if Path::new(&mine).exists() {
            return mine;
        }
    }
    format!("{}\\{data}", system_fonts())
}

pub fn entries(hive: Hive) -> Vec<Entry> {
    registry::values(root(hive), FONTS_KEY)
        .into_iter()
        .filter(|(_, kind, _)| *kind == REG_SZ || *kind == REG_EXPAND_SZ)
        .filter_map(|(name, kind, data)| {
            let data = registry::string(&data);
            (!data.trim().is_empty()).then(|| Entry {
                hive,
                path: resolve(hive, &data),
                expand: kind == REG_EXPAND_SZ,
                name,
                data,
            })
        })
        .collect()
}

/// The names of the installed programs, to tell whose fonts are whose.
fn programs() -> Vec<String> {
    let mut names = Vec::new();
    for hive in [registry::MACHINE, registry::USER] {
        for key in [
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
            r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
        ] {
            for program in registry::subkeys(hive, key) {
                names.extend(registry::text(hive, &format!("{key}\\{program}"), "DisplayName"));
            }
        }
    }
    names
}

unsafe extern "system" fn family(
    font: *const LOGFONTW,
    _: *const TEXTMETRICW,
    _: u32,
    into: LPARAM,
) -> i32 {
    let names = &mut *(into as *mut HashSet<String>);
    let face = &(*font).lfFaceName;
    let length = face.iter().position(|&c| c == 0).unwrap_or(face.len());
    names.insert(String::from_utf16_lossy(&face[..length]).to_lowercase());
    1
}

/// The font families Windows offers to programs right now.
pub fn loaded_families() -> Option<HashSet<String>> {
    let mut names = HashSet::new();
    unsafe {
        let screen = GetDC(null_mut());
        if screen.is_null() {
            return None;
        }
        let mut every: LOGFONTW = std::mem::zeroed();
        every.lfCharSet = DEFAULT_CHARSET as _;
        EnumFontFamiliesExW(
            screen,
            &every,
            Some(family),
            &mut names as *mut _ as LPARAM,
            0,
        );
        ReleaseDC(null_mut(), screen);
    }
    (!names.is_empty()).then_some(names)
}

/// Whether Windows can load a file. It is unloaded again at once.
fn loads(path: &str) -> bool {
    let name = registry::wide(path);
    let private = FR_PRIVATE | FR_NOT_ENUM;
    unsafe {
        let count = AddFontResourceExW(name.as_ptr(), private, std::ptr::null());
        if count > 0 {
            RemoveFontResourceExW(name.as_ptr(), private, std::ptr::null());
        }
        count > 0
    }
}

/// The same for every path that leads to one file.
fn identity(path: &str) -> Option<(u32, u64)> {
    let file = OpenOptions::new().access_mode(0).open(path).ok()?;
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    let done = unsafe { GetFileInformationByHandle(file.as_raw_handle().cast(), &mut info) };
    (done != 0).then(|| {
        (
            info.dwVolumeSerialNumber,
            (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow),
        )
    })
}

fn attributes(path: &str) -> Result<u32, std::io::Error> {
    let name: Vec<u16> = Path::new(path).as_os_str().encode_wide().chain([0]).collect();
    match unsafe { GetFileAttributesW(name.as_ptr()) } {
        u32::MAX => Err(std::io::Error::last_os_error()),
        found => Ok(found),
    }
}

fn place(path: &str) -> Place {
    if is_below(path, &account_fonts()) {
        Place::Account
    } else if is_below(path, &system_fonts()) {
        Place::System
    } else {
        Place::Elsewhere
    }
}

/// Network and unplugged drives aren't touched at all.
fn drive(path: &str) -> (Option<Fragile>, bool) {
    if path.starts_with(r"\\") && !path.starts_with(r"\\?\") {
        return (Some(Fragile::Network), false);
    }
    let Some(letter) = path.chars().next().filter(|c| c.is_ascii_alphabetic()) else {
        return (None, true);
    };
    let root = registry::wide(&format!("{letter}:\\"));
    match unsafe { GetDriveTypeW(root.as_ptr()) } {
        1 => (Some(Fragile::NoDrive), false),
        4 => (Some(Fragile::Network), false),
        2 | 5 => (Some(Fragile::Removable), true),
        _ => (None, true),
    }
}

fn passing_place(path: &str) -> Option<Fragile> {
    let within = |dir: Option<PathBuf>| {
        dir.is_some_and(|d| is_below(path, &d.to_string_lossy()))
    };
    if within(dirs::download_dir()) {
        Some(Fragile::Downloads)
    } else if within(Some(std::env::temp_dir())) {
        Some(Fragile::Temporary)
    } else {
        None
    }
}

/// What is known about one font file. None if it is one of Adobe's.
pub fn examine(path: &str) -> Option<FontFile> {
    let mut file = FontFile {
        path: path.to_string(),
        place: place(path),
        presence: Presence::Here,
        fragile: None,
        size: 0,
        modified: 0,
        identity: None,
        hash: String::new(),
        faces: Vec::new(),
        loads: None,
        windows: false,
        owner: None,
    };
    let (fragile, reachable) = drive(path);
    file.fragile = fragile;
    if !reachable {
        file.presence = Presence::Away;
        return Some(file);
    }
    match attributes(path) {
        Ok(found) if found & ONLINE_ONLY != 0 => {
            file.presence = Presence::Online;
            file.fragile = Some(Fragile::Online);
            return Some(file);
        }
        Ok(_) => {}
        Err(e) => {
            file.presence = if matches!(e.raw_os_error(), Some(2 | 3)) {
                Presence::Missing
            } else {
                Presence::Locked
            };
            if file.presence == Presence::Missing {
                file.fragile = None;
            }
            return Some(file);
        }
    }
    // Junctions and links lead who knows where: such files are left alone.
    if local::check(path).is_err() {
        file.presence = Presence::Locked;
        return Some(file);
    }
    if file.fragile.is_none() && file.place == Place::Elsewhere {
        file.fragile = passing_place(path);
    }
    let (Ok(meta), Ok(data)) = (fs::metadata(path), fs::read(path)) else {
        file.presence = Presence::Locked;
        return Some(file);
    };
    file.size = meta.len();
    file.modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs());
    file.identity = identity(path);
    file.hash = fontinfo::digest(&data);
    let sfnt = SFNT.contains(&extension(path).as_str());
    if sfnt {
        if fontinfo::adobe(&data) {
            return None;
        }
        let name = file_name(path);
        let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
        file.faces = fontinfo::faces(&data, stem);
        if file.faces.is_empty() {
            file.loads = Some(!data.is_empty() && loads(path));
        }
    }
    if file.place == Place::System {
        file.windows = rules::windows_file(path) || shipped::with_windows(Path::new(path));
    }
    Some(file)
}

/// What the scan leaves out, and how much of it there was.
#[derive(Default, Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LeftAlone {
    pub synced: usize,
    pub switched_off: usize,
    pub adobe: usize,
}

/// Fonts that TypeCast itself looks after.
pub struct Ours {
    /// Says whether a path belongs to the synced folder.
    pub synced: Box<dyn Fn(&str) -> bool + Send>,
    /// Lowercase paths of fonts that are switched off or set aside in TypeCast.
    pub off: HashSet<String>,
}

fn folder_files(folder: &str) -> Vec<String> {
    let Ok(dir) = fs::read_dir(folder) else {
        return Vec::new();
    };
    dir.filter_map(|item| {
        let item = item.ok()?;
        if item.file_type().ok()?.is_dir() {
            return None;
        }
        let path = item.path().to_string_lossy().into_owned();
        LISTED.contains(&extension(&path).as_str()).then_some(path)
    })
    .collect()
}

/// Look at every installed font and every file in the two Windows font folders.
/// Nothing is changed.
pub fn inventory(ours: &Ours, progress: &dyn Fn(usize, usize)) -> (Inventory, LeftAlone) {
    let mut listed = entries(Hive::Machine);
    listed.extend(entries(Hive::Account));
    let mut paths: Vec<String> = listed.iter().map(|e| e.path.clone()).collect();
    paths.extend(folder_files(&system_fonts()));
    paths.extend(folder_files(&account_fonts()));
    let mut seen = HashSet::new();
    paths.retain(|p| seen.insert(path_key(p)));

    let installed_programs = programs();
    let mut left = LeftAlone::default();
    let mut skipped = HashSet::new();
    let mut files: Vec<FontFile> = Vec::new();
    for (index, path) in paths.iter().enumerate() {
        if index % 20 == 0 {
            progress(index, paths.len());
        }
        let key = path_key(path);
        if (ours.synced)(path) {
            left.synced += 1;
        } else if ours.off.contains(&key) {
            left.switched_off += 1;
        } else if rules::in_adobe_folder(path) {
            left.adobe += 1;
        } else if let Some(mut file) = examine(path) {
            if file.place == Place::System && !file.windows {
                if let Some(face) = file.faces.first() {
                    file.owner =
                        rules::owner(&face.family, &installed_programs).map(str::to_string);
                }
            }
            files.push(file);
            continue;
        } else {
            left.adobe += 1;
        }
        skipped.insert(key);
    }
    listed.retain(|e| !skipped.contains(&path_key(&e.path)));
    one_per_file(&mut files, &mut listed);
    progress(paths.len(), paths.len());

    let inventory = Inventory {
        entries: listed,
        files,
        loaded: loaded_families(),
        substitutes: substitutes(),
        type1: registry::values(registry::MACHINE, TYPE1)
            .into_iter()
            .map(|(name, _, _)| name)
            .collect(),
    };
    (inventory, left)
}

/// Two paths that lead to one file are one file, however they are spelled.
fn one_per_file(files: &mut Vec<FontFile>, entries: &mut [Entry]) {
    files.sort_by_key(|f| (f.place != Place::System, f.place, f.path.len()));
    let mut known: HashMap<(u32, u64), String> = HashMap::new();
    let mut renamed: HashMap<String, String> = HashMap::new();
    files.retain(|file| {
        let Some(identity) = file.identity else {
            return true;
        };
        match known.get(&identity) {
            Some(first) => {
                renamed.insert(path_key(&file.path), first.clone());
                false
            }
            None => {
                known.insert(identity, file.path.clone());
                true
            }
        }
    });
    for entry in entries {
        if let Some(first) = renamed.get(&path_key(&entry.path)) {
            entry.path = first.clone();
        }
    }
}

/// Replacements and links that are worth reporting.
fn substitutes() -> Vec<Substitute> {
    let mut out: Vec<Substitute> = registry::values(registry::MACHINE, SUBSTITUTES)
        .into_iter()
        .filter(|(_, kind, _)| *kind == REG_SZ)
        .map(|(from, _, data)| Substitute {
            from,
            to: registry::string(&data),
            link: false,
        })
        .collect();
    let mut seen = HashSet::new();
    for (base, kind, data) in registry::values(registry::MACHINE, LINKS) {
        if kind != REG_MULTI_SZ {
            continue;
        }
        let words: Vec<u16> = data
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        for line in words.split(|&w| w == 0).filter(|l| !l.is_empty()) {
            let line = String::from_utf16_lossy(line);
            let file = line.split(',').next().unwrap_or("").trim();
            if file.is_empty() {
                continue;
            }
            let path = resolve(Hive::Machine, file);
            let theirs = Path::new(&path).is_file()
                && !(is_below(&path, &system_fonts())
                    && (rules::windows_file(&path) || shipped::with_windows(Path::new(&path))));
            if theirs && seen.insert((base.clone(), path_key(&path))) {
                out.push(Substitute {
                    from: base.clone(),
                    to: file.to_string(),
                    link: true,
                });
            }
        }
    }
    out
}

/// Windows itself, for carrying out and taking back fixes.
pub struct Machine {
    /// The lists whose entries count as uses of a file.
    pub lists: Vec<Hive>,
    /// Running with administrator rights, for the all-users side.
    pub elevated: bool,
    /// A folder of your own that files may be set aside from, when tidying it.
    pub folder: Option<String>,
}
impl Machine {
    pub fn new() -> Self {
        Machine {
            lists: vec![Hive::Account, Hive::Machine],
            elevated: false,
            folder: None,
        }
    }
}

impl System for Machine {
    fn value(&self, hive: Hive, name: &str) -> Option<(String, bool)> {
        let (kind, data) = registry::typed(root(hive), FONTS_KEY, name)?;
        (kind == REG_SZ || kind == REG_EXPAND_SZ)
            .then(|| (registry::string(&data), kind == REG_EXPAND_SZ))
    }
    fn set_value(&mut self, hive: Hive, name: &str, data: &str, expand: bool) -> Result<(), String> {
        registry::write_text(root(hive), FONTS_KEY, name, data, expand)
    }
    fn delete_value(&mut self, hive: Hive, name: &str) -> Result<(), String> {
        registry::delete_value(root(hive), FONTS_KEY, name)
    }
    fn resolve(&self, hive: Hive, data: &str) -> String {
        resolve(hive, data)
    }
    fn referenced(&self, path: &str) -> bool {
        let key = path_key(path);
        let file = identity(path);
        let name = file_name(&key);
        self.lists.iter().any(|&hive| {
            entries(hive).iter().any(|e| {
                let other = path_key(&e.path);
                // Another spelling of the same file has the same name, or a
                // short one such as LOBSTE~1.TTF.
                other == key
                    || (file.is_some()
                        && (file_name(&other) == name || file_name(&other).contains('~'))
                        && identity(&e.path) == file)
            })
        })
    }
    fn load(&mut self, path: &str) -> bool {
        registry::add_font_resource(path) > 0
    }
    fn unload(&mut self, path: &str) {
        registry::remove_font_resource(path);
    }
    fn may_move(&self, path: &str) -> Result<(), String> {
        let system = is_below(path, &system_fonts());
        let account = is_below(path, &account_fonts());
        let chosen = self.folder.as_deref().is_some_and(|f| is_below(path, f));
        if !(system || account || chosen) {
            return Err(format!("{path} is outside the font folders, so it stays."));
        }
        if is_below(path, &format!("{}\\ZFM-Local", account_fonts())) {
            return Err(format!("{path} belongs to the synced folder."));
        }
        if !SFNT.contains(&extension(path).as_str()) {
            return Err(format!("{path} isn’t a font file the cleaner moves."));
        }
        if rules::in_adobe_folder(path) {
            return Err(format!("{path} belongs to Adobe."));
        }
        if system && (rules::windows_file(path) || shipped::with_windows(Path::new(path))) {
            return Err(format!("{path} came with Windows, so it stays."));
        }
        local::check(path).map_err(|e| format!("{path}: {e}"))
    }
    fn delete_file(&mut self, path: &str) -> Result<bool, String> {
        if let Ok(meta) = fs::metadata(path) {
            let mut permissions = meta.permissions();
            if permissions.readonly() {
                #[allow(clippy::permissions_set_readonly_false)]
                permissions.set_readonly(false);
                let _ = fs::set_permissions(path, permissions);
            }
        }
        match fs::remove_file(path) {
            Ok(()) => Ok(true),
            // In use by some program.
            Err(e) if matches!(e.raw_os_error(), Some(5 | 32 | 1224)) => {
                if self.elevated {
                    let name = registry::wide(path);
                    let later = unsafe {
                        MoveFileExW(name.as_ptr(), std::ptr::null(), MOVEFILE_DELAY_UNTIL_REBOOT)
                    };
                    if later == 0 {
                        return Err(e.to_string());
                    }
                }
                Ok(false)
            }
            Err(e) => Err(e.to_string()),
        }
    }
}
