#![cfg(target_os = "windows")]

use std::collections::HashSet;
use std::path::Path;
use std::ptr::null_mut;
use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_NO_MORE_ITEMS, ERROR_SUCCESS};
use windows_sys::Win32::Graphics::Gdi::{AddFontResourceW, RemoveFontResourceW};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegEnumKeyExW, RegEnumValueW, RegOpenKeyExW,
    RegQueryValueExW,
    RegSetValueExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_SET_VALUE,
    REG_EXPAND_SZ, REG_SZ,
};
#[cfg(not(test))]
use windows_sys::Win32::UI::WindowsAndMessaging::{
    SendNotifyMessageW, HWND_BROADCAST, WM_FONTCHANGE,
};

const FONTS_KEY: &str = r"Software\Microsoft\Windows NT\CurrentVersion\Fonts";
pub const USER: HKEY = HKEY_CURRENT_USER;
pub const MACHINE: HKEY = HKEY_LOCAL_MACHINE;

pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

struct Key(HKEY);

impl Drop for Key {
    fn drop(&mut self) {
        unsafe {
            RegCloseKey(self.0);
        }
    }
}

fn open(root: HKEY, path: &str, access: u32) -> Result<Key, String> {
    let mut handle: HKEY = null_mut();
    let rc = unsafe {
        if root == HKEY_CURRENT_USER && access == KEY_SET_VALUE {
            RegCreateKeyExW(
                root,
                wide(path).as_ptr(),
                0,
                std::ptr::null(),
                0,
                access,
                std::ptr::null(),
                &mut handle,
                null_mut(),
            )
        } else {
            RegOpenKeyExW(root, wide(path).as_ptr(), 0, access, &mut handle)
        }
    };
    if rc == ERROR_SUCCESS {
        Ok(Key(handle))
    } else {
        Err(format!("couldn't open {path} in the registry (error {rc})"))
    }
}

pub fn bytes(root: HKEY, path: &str, name: &str) -> Option<Vec<u8>> {
    let key = open(root, path, KEY_READ).ok()?;
    let mut data = vec![0u8; 65_536];
    let mut len = data.len() as u32;
    let rc = unsafe {
        RegQueryValueExW(
            key.0,
            wide(name).as_ptr(),
            std::ptr::null(),
            null_mut(),
            data.as_mut_ptr(),
            &mut len,
        )
    };
    data.truncate(len as usize);
    (rc == ERROR_SUCCESS).then_some(data)
}
fn decode(data: &[u8]) -> String {
    let words: Vec<u16> = data
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .take_while(|&w| w != 0)
        .collect();
    String::from_utf16_lossy(&words)
}
pub fn text(root: HKEY, path: &str, name: &str) -> Option<String> {
    bytes(root, path, name).map(|data| decode(&data))
}
fn set(path: &str, name: &str, kind: u32, data: &[u8]) -> Result<(), String> {
    let key = open(HKEY_CURRENT_USER, path, KEY_SET_VALUE)?;
    let len = data.len() as u32;
    match unsafe { RegSetValueExW(key.0, wide(name).as_ptr(), 0, kind, data.as_ptr(), len) } {
        ERROR_SUCCESS => Ok(()),
        rc => Err(format!("couldn't write to the registry (error {rc})")),
    }
}
pub fn set_text(path: &str, name: &str, value: &str) -> Result<(), String> {
    let data: Vec<u8> = wide(value).iter().flat_map(|w| w.to_le_bytes()).collect();
    set(path, name, REG_SZ, &data)
}
#[cfg(test)]
pub fn set_bytes(path: &str, name: &str, value: &[u8]) -> Result<(), String> {
    set(
        path,
        name,
        windows_sys::Win32::System::Registry::REG_BINARY,
        value,
    )
}
/// A value and its type, such as REG_SZ.
pub fn typed(root: HKEY, path: &str, name: &str) -> Option<(u32, Vec<u8>)> {
    let key = open(root, path, KEY_READ).ok()?;
    let mut data = vec![0u8; 65_536];
    let mut len = data.len() as u32;
    let mut kind = 0u32;
    let rc = unsafe {
        RegQueryValueExW(
            key.0,
            wide(name).as_ptr(),
            std::ptr::null(),
            &mut kind,
            data.as_mut_ptr(),
            &mut len,
        )
    };
    data.truncate(len as usize);
    (rc == ERROR_SUCCESS).then_some((kind, data))
}

/// Every value of a key: name, type and data.
pub fn values(root: HKEY, path: &str) -> Vec<(String, u32, Vec<u8>)> {
    let Ok(key) = open(root, path, KEY_READ) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut name_buf = vec![0u16; 16_384];
    let mut data_buf = vec![0u8; 65_536];
    for index in 0.. {
        let mut name_len = name_buf.len() as u32;
        let mut data_len = data_buf.len() as u32;
        let mut kind = 0u32;
        let rc = unsafe {
            RegEnumValueW(
                key.0,
                index,
                name_buf.as_mut_ptr(),
                &mut name_len,
                null_mut(),
                &mut kind,
                data_buf.as_mut_ptr(),
                &mut data_len,
            )
        };
        if rc == ERROR_NO_MORE_ITEMS {
            break;
        }
        if rc == ERROR_SUCCESS {
            let name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
            out.push((name, kind, data_buf[..data_len as usize].to_vec()));
        }
    }
    out
}

/// The names of the keys directly under a key.
pub fn subkeys(root: HKEY, path: &str) -> Vec<String> {
    let Ok(key) = open(root, path, KEY_READ) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut name_buf = vec![0u16; 512];
    for index in 0.. {
        let mut name_len = name_buf.len() as u32;
        let rc = unsafe {
            RegEnumKeyExW(
                key.0,
                index,
                name_buf.as_mut_ptr(),
                &mut name_len,
                std::ptr::null(),
                null_mut(),
                null_mut(),
                null_mut(),
            )
        };
        if rc != ERROR_SUCCESS {
            break;
        }
        out.push(String::from_utf16_lossy(&name_buf[..name_len as usize]));
    }
    out
}

/// The text of a string value.
pub fn string(data: &[u8]) -> String {
    decode(data)
}

/// Write a string to either root. All users needs administrator rights.
pub fn write_text(
    root: HKEY,
    path: &str,
    name: &str,
    value: &str,
    expand: bool,
) -> Result<(), String> {
    let data: Vec<u8> = wide(value).iter().flat_map(|w| w.to_le_bytes()).collect();
    let key = open(root, path, KEY_SET_VALUE)?;
    let kind = if expand { REG_EXPAND_SZ } else { REG_SZ };
    let len = data.len() as u32;
    match unsafe { RegSetValueExW(key.0, wide(name).as_ptr(), 0, kind, data.as_ptr(), len) } {
        ERROR_SUCCESS => Ok(()),
        rc => Err(format!("couldn't write to the registry (error {rc})")),
    }
}

/// Fine if the value was not there.
pub fn delete_value(root: HKEY, path: &str, name: &str) -> Result<(), String> {
    if bytes(root, path, name).is_none() {
        return Ok(());
    }
    let key = open(root, path, KEY_SET_VALUE)?;
    match unsafe { RegDeleteValueW(key.0, wide(name).as_ptr()) } {
        ERROR_SUCCESS | ERROR_FILE_NOT_FOUND => Ok(()),
        rc => Err(format!("couldn't change the registry (error {rc})")),
    }
}

fn system_font_dir() -> String {
    let windir = std::env::var("WINDIR").unwrap_or_else(|_| "C:\\Windows".to_string());
    format!("{}\\Fonts", windir.trim_end_matches(['\\', '/']))
}

pub fn in_system_folder(path: &str) -> bool {
    let windows = system_font_dir();
    let windows = windows.trim_end_matches("\\Fonts");
    Path::new(&normalize(path)).starts_with(normalize(windows))
}

pub fn normalize(path: &str) -> String {
    let p = path.strip_prefix(r"\\?\").unwrap_or(path);
    p.replace('/', "\\").to_lowercase()
}

fn entries(root: HKEY) -> Vec<(String, String)> {
    let Ok(key) = open(root, FONTS_KEY, KEY_READ) else {
        return Vec::new();
    };
    let system_dir = system_font_dir();
    let mut out = Vec::new();
    let mut name_buf = vec![0u16; 16_384];
    let mut data_buf = vec![0u8; 65_536];
    let mut index = 0u32;
    loop {
        let mut name_len = name_buf.len() as u32;
        let mut data_len = data_buf.len() as u32;
        let mut kind = 0u32;
        let rc = unsafe {
            RegEnumValueW(
                key.0,
                index,
                name_buf.as_mut_ptr(),
                &mut name_len,
                null_mut(),
                &mut kind,
                data_buf.as_mut_ptr(),
                &mut data_len,
            )
        };
        if rc == ERROR_NO_MORE_ITEMS {
            break;
        }
        index += 1;
        if rc != ERROR_SUCCESS || (kind != REG_SZ && kind != REG_EXPAND_SZ) {
            continue;
        }
        let name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
        let value = decode(&data_buf[..data_len as usize]);
        if value.trim().is_empty() {
            continue;
        }
        let path = if value.contains('\\') || value.contains('/') {
            value
        } else {
            format!("{system_dir}\\{value}")
        };
        out.push((name, path));
    }
    out
}

pub fn user_entries() -> Vec<(String, String)> {
    entries(HKEY_CURRENT_USER)
}

pub fn registered_paths() -> HashSet<String> {
    entries(HKEY_LOCAL_MACHINE)
        .into_iter()
        .chain(entries(HKEY_CURRENT_USER))
        .map(|(_, p)| normalize(&p))
        .collect()
}

pub fn is_machine_registered(path: &str) -> bool {
    let wanted = normalize(path);
    entries(HKEY_LOCAL_MACHINE)
        .iter()
        .any(|(_, p)| normalize(p) == wanted)
}

pub fn user_entries_for(path: &str) -> Vec<String> {
    let wanted = normalize(path);
    user_entries()
        .into_iter()
        .filter(|(_, p)| normalize(p) == wanted)
        .map(|(name, _)| name)
        .collect()
}

pub fn set_user_entry(name: &str, path: &str) -> Result<(), String> {
    set_text(FONTS_KEY, name, path)
}

pub fn delete_user_entry(name: &str) -> Result<(), String> {
    delete_value(HKEY_CURRENT_USER, FONTS_KEY, name)
}

pub fn value_name_for(path: &str) -> String {
    let p = Path::new(path);
    let fallback = || {
        p.file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| "Font".to_string())
    };
    let Ok(data) = std::fs::read(p) else {
        return format!("{} (TrueType)", fallback());
    };
    let flavour = if data.starts_with(b"OTTO") {
        "OpenType"
    } else {
        "TrueType"
    };
    let count = ttf_parser::fonts_in_collection(&data).unwrap_or(1);
    let mut names: Vec<String> = Vec::new();
    for index in 0..count {
        let Ok(face) = ttf_parser::Face::parse(&data, index) else {
            continue;
        };
        let pick = |id: u16| {
            face.names()
                .into_iter()
                .filter(|n| n.name_id == id)
                .find_map(|n| n.to_string())
        };
        let Some(family) = pick(ttf_parser::name_id::TYPOGRAPHIC_FAMILY)
            .or_else(|| pick(ttf_parser::name_id::FAMILY))
        else {
            continue;
        };
        let style = pick(ttf_parser::name_id::TYPOGRAPHIC_SUBFAMILY)
            .or_else(|| pick(ttf_parser::name_id::SUBFAMILY))
            .unwrap_or_default();
        let full = if style.is_empty() || style.eq_ignore_ascii_case("regular") {
            family
        } else {
            format!("{family} {style}")
        };
        if !names.contains(&full) {
            names.push(full);
        }
    }
    let base = if names.is_empty() {
        fallback()
    } else {
        names.join(" & ")
    };
    format!("{base} ({flavour})")
}

pub fn unique_user_name(base: &str, path: &str) -> String {
    let wanted = normalize(path);
    let existing = user_entries();
    let taken = |name: &str| {
        existing
            .iter()
            .any(|(n, p)| n.eq_ignore_ascii_case(name) && normalize(p) != wanted)
    };
    if !taken(base) {
        return base.to_string();
    }
    let (stem, suffix) = match base.rfind(" (") {
        Some(at) => (&base[..at], &base[at..]),
        None => (base, ""),
    };
    (2..)
        .map(|n| format!("{stem} ({n}){suffix}"))
        .find(|candidate| !taken(candidate))
        .unwrap_or_else(|| base.to_string())
}

pub fn add_font_resource(path: &str) -> i32 {
    let w = wide(path);
    unsafe { AddFontResourceW(w.as_ptr()) }
}

pub fn remove_font_resource(path: &str) {
    let w = wide(path);
    unsafe {
        for _ in 0..16 {
            if RemoveFontResourceW(w.as_ptr()) == 0 {
                break;
            }
        }
    }
}

// A batch changes a process-wide Windows font table. Coalesce nested operations.
thread_local! {
    static DEPTH: std::cell::Cell<usize> = const {std::cell::Cell::new(0)};
    static DIRTY: std::cell::Cell<bool> = const {std::cell::Cell::new(false)};
}
pub struct Batch;
pub fn batch() -> Batch {
    DEPTH.set(DEPTH.get() + 1);
    Batch
}
impl Drop for Batch {
    fn drop(&mut self) {
        DEPTH.set(DEPTH.get() - 1);
        if DEPTH.get() == 0 && DIRTY.replace(false) {
            broadcast_font_change();
        }
    }
}
pub fn broadcast_font_change() {
    if DEPTH.get() > 0 {
        DIRTY.set(true);
        return;
    }
    #[cfg(test)]
    NOTICES.set(NOTICES.get() + 1);
    #[cfg(not(test))]
    unsafe {
        SendNotifyMessageW(HWND_BROADCAST, WM_FONTCHANGE, 0, 0);
    }
}
#[cfg(test)]
thread_local! { pub static NOTICES: std::cell::Cell<usize> = const {std::cell::Cell::new(0)}; }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_op_and_nested_batches_notify_only_on_change() {
        let start = NOTICES.get();
        drop(batch());
        assert_eq!(NOTICES.get(), start);
        let first = batch();
        broadcast_font_change();
        {
            let _second = batch();
            broadcast_font_change();
            broadcast_font_change();
        }
        assert_eq!(NOTICES.get(), start);
        drop(first);
        assert_eq!(NOTICES.get(), start + 1);
    }
}
