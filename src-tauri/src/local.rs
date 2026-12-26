// Windows paths must be on a physical local volume. Check each component in
// order so looking up the leaf cannot first walk through a junction to a share.
use std::os::windows::{ffi::OsStrExt, process::CommandExt};
use std::path::{Component, Path, PathBuf, Prefix};
use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
use windows_sys::Win32::Storage::FileSystem::{
    FindClose, FindFirstFileW, GetDriveTypeW, GetFileAttributesW, SetFileAttributesW,
    WIN32_FIND_DATAW,
};

const LOCAL_ONLY: &str = "Choose a folder or file on a local drive.";
pub const NOT_HERE: &str = "Not downloaded to this PC yet.";
// OFFLINE, RECALL_ON_OPEN and RECALL_ON_DATA_ACCESS. Reading any of these
// would make the sync app fetch the file, so leave that to keep_here().
const NEEDS_DATA: u32 = 0x1000 | 0x40000 | 0x400000;
// "Always keep on this device" and its opposite, "Free up space".
const PINNED: u32 = 0x80000;
const UNPINNED: u32 = 0x100000;
// FILE_ATTRIBUTE_VALID_SET_FLAGS from the Windows driver headers.
const SETTABLE: u32 = 0x1a31a7;
fn drive(p: &Path) -> Result<u8, String> {
    let Some(Component::Prefix(prefix)) = p.components().next() else {
        return Err(LOCAL_ONLY.into());
    };
    let d = match prefix.kind() {
        Prefix::Disk(c) | Prefix::VerbatimDisk(c) => c,
        _ => return Err(LOCAL_ONLY.into()),
    };
    if !p.is_absolute() || !d.is_ascii_alphabetic() {
        return Err(LOCAL_ONLY.into());
    }
    if p.components().skip(1).any(|c| match c {
        Component::RootDir => false,
        Component::Normal(n) => {
            let s = n.to_string_lossy();
            s.contains([':', '\0', '*', '?']) || s.ends_with(['.', ' '])
        }
        _ => true,
    }) {
        return Err(LOCAL_ONLY.into());
    }
    Ok(d)
}
fn wide(p: &Path) -> Vec<u16> {
    p.as_os_str().encode_wide().chain([0]).collect()
}
// One component whose parents are known to be good. False: it does not exist.
fn component(p: &Path) -> Result<bool, String> {
    let v = wide(p);
    let attrs = unsafe { GetFileAttributesW(v.as_ptr()) };
    if attrs == u32::MAX {
        let e = std::io::Error::last_os_error();
        if matches!(e.raw_os_error(), Some(2 | 3)) {
            return Ok(false);
        }
        return Err(e.to_string());
    }
    if attrs & NEEDS_DATA != 0 {
        return Err(NOT_HERE.into());
    }
    if attrs & 0x400 != 0 {
        let mut fd: WIN32_FIND_DATAW = unsafe { std::mem::zeroed() };
        let handle = unsafe { FindFirstFileW(v.as_ptr(), &mut fd) };
        if handle == INVALID_HANDLE_VALUE {
            return Err(LOCAL_ONLY.into());
        }
        unsafe {
            FindClose(handle);
        }
        // Allow local Cloud Files items only. Reject junctions, symlinks and other redirects.
        if (fd.dwReserved0 & !0xf000) != 0x9000001a {
            return Err("Links and junctions are skipped.".into());
        }
    }
    Ok(true)
}
pub fn check(path: impl AsRef<Path>) -> Result<(), String> {
    let p = path.as_ref();
    let d = drive(p)?;
    let root = [d as u16, 58, 92, 0];
    if !matches!(unsafe { GetDriveTypeW(root.as_ptr()) }, 2 | 3 | 5 | 6) {
        return Err(LOCAL_ONLY.into());
    }
    let mut cur = PathBuf::from(format!("{}:\\", d as char));
    for part in p.components().skip(2) {
        cur.push(part);
        if !component(&cur)? {
            break; // New local destination
        }
    }
    Ok(())
}
/// The last component only, for a top-down walk that already checked the folder.
pub fn check_child(path: &Path) -> Result<(), String> {
    drive(path)?;
    component(path).map(|_| ())
}
/// Looks at the entry only, so it never makes a sync app download anything.
pub fn is_folder(path: &Path) -> bool {
    let attrs = unsafe { GetFileAttributesW(wide(path).as_ptr()) };
    attrs != u32::MAX && attrs & 0x10 != 0
}
/// Ask the sync app to download an item and keep it, exactly like choosing
/// "Always keep on this device" in Explorer. Windows defines this for every
/// provider, so it works for OneDrive, kDrive and others. Does not wait.
pub fn keep_here(path: &Path) -> Result<(), String> {
    let v = wide(path);
    let attrs = unsafe { GetFileAttributesW(v.as_ptr()) };
    if attrs == u32::MAX {
        return Err(std::io::Error::last_os_error().to_string());
    }
    if attrs & PINNED != 0 && attrs & UNPINNED == 0 {
        return Ok(());
    }
    let next = (attrs | PINNED) & !UNPINNED & SETTABLE;
    if unsafe { SetFileAttributesW(v.as_ptr(), next) } == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(())
}
/// Explorer splits what it gets at commas, unless there are quotes around it.
fn explorer_argument(path: &str, is_file: bool) -> String {
    if is_file {
        return format!("/select,\"{path}\"");
    }
    match path.trim_end_matches('\\') {
        drive if drive.ends_with(':') => format!("{drive}\\"),
        folder => format!("\"{folder}\""),
    }
}
#[tauri::command]
pub fn reveal_local(path: String) -> Result<(), String> {
    check(&path)?;
    let p = Path::new(&path);
    let dir = std::env::var_os("WINDIR").ok_or("Windows folder not found")?;
    let exe = PathBuf::from(dir).join("explorer.exe");
    check(&exe)?;
    if !p.is_file() && !p.is_dir() {
        return Err("This item is unavailable.".into());
    }
    std::process::Command::new(exe)
        .raw_arg(explorer_argument(&path, p.is_file()))
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explorer_gets_a_path_with_commas_in_one_piece() {
        for (path, is_file, expected) in [
            (r"D:\My fonts\Arial,Bold.ttf", true, r#"/select,"D:\My fonts\Arial,Bold.ttf""#),
            (r"D:\Sans,Serif", false, r#""D:\Sans,Serif""#),
            (r"D:\My fonts\", false, r#""D:\My fonts""#),
            (r"D:\", false, r"D:\"),
        ] {
            assert_eq!(explorer_argument(path, is_file), expected);
        }
    }
    #[test]
    fn rejects_remote_and_ambiguous_paths_before_disk_access() {
        for p in [
            r"\\server\fonts",
            r"\\?\UNC\host\share",
            r"\\.\pipe\xyz",
            "//nas/share",
            "F:file",
            "https://example.test",
            "file://host/foo",
            r"C:\To\..\some",
            r"C:\Font:stream",
        ] {
            assert!(drive(Path::new(p)).is_err(), "{p}");
        }
        for p in [r"C:\Fonts", r"\\?\C:\Users\Me\Font", r"E:\"] {
            assert!(drive(Path::new(p)).is_ok(), "{p}");
        }
    }
}
