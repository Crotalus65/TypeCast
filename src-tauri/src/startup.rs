//! Starting with Windows, and keeping to one running copy per profile.
use crate::{registry, sync_core::digest};
use std::{ffi::c_void, path::Path};
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_ALREADY_EXISTS, WAIT_OBJECT_0},
    System::Threading::{CreateEventW, SetEvent, WaitForSingleObject, INFINITE},
    UI::WindowsAndMessaging::AllowSetForegroundWindow,
};

/// Windows passes this at sign-in, so TypeCast starts without a window.
pub const BACKGROUND: &str = "--background";
const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
// Task Manager's Startup tab keeps its own on/off switch here.
const APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
const ENTRY: &str = "TypeCast";

fn command(exe: &Path) -> String {
    format!("\"{}\" {BACKGROUND}", exe.display())
}
/// The program in a start-up entry. Versions before 0.26 wrote no quotes.
fn program(entry: &str) -> &str {
    if let Some(rest) = entry.trim_start().strip_prefix('"') {
        return rest.split('"').next().unwrap_or(rest);
    }
    let end = entry.to_ascii_lowercase().find(".exe").map(|at| at + 4);
    entry[..end.unwrap_or(entry.len())].trim()
}
fn set(name: &str, exe: &Path, on: bool) -> Result<(), String> {
    if !on {
        registry::delete_value(registry::USER, RUN, name)?;
        if registry::text(registry::MACHINE, RUN, name).is_some() {
            registry::delete_value(registry::MACHINE, RUN, name)?;
        }
        return Ok(());
    }
    registry::set_text(RUN, name, &command(exe))?;
    // Forget an earlier "Disabled" from Task Manager.
    let _ = registry::delete_value(registry::USER, APPROVED, name);
    Ok(())
}
fn is_on(name: &str) -> bool {
    let present = [registry::USER, registry::MACHINE]
        .iter()
        .any(|root| registry::text(*root, RUN, name).is_some());
    // An odd first byte means that Task Manager has it switched off.
    let blocked = registry::bytes(registry::USER, APPROVED, name)
        .and_then(|v| v.first().copied())
        .is_some_and(|flag| flag & 1 == 1);
    present && !blocked
}
/// Bring an entry from an older version, or for a folder that has moved, up to
/// date. An entry for another copy of TypeCast that still exists stays.
fn refresh(name: &str, exe: &Path) {
    let Some(entry) = registry::text(registry::USER, RUN, name) else {
        return;
    };
    let old = program(&entry);
    let same = registry::normalize(old) == registry::normalize(&exe.to_string_lossy());
    if entry != command(exe) && (same || !Path::new(old).exists()) {
        let _ = registry::set_text(RUN, name, &command(exe));
    }
}

#[tauri::command]
pub fn set_autostart(enabled: bool) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    set(ENTRY, &exe, enabled)
}
#[tauri::command]
pub fn get_autostart() -> bool {
    is_on(ENTRY)
}
pub fn refresh_autostart() {
    if let Ok(exe) = std::env::current_exe() {
        refresh(ENTRY, &exe);
    }
}

/// Held by the one running copy that may write to a profile.
pub struct Claim(usize);
pub fn claim(profile: &Path, quiet: bool) -> Option<Claim> {
    let id = digest(registry::normalize(&profile.to_string_lossy()).as_bytes());
    let name = registry::wide(&format!("Local\\TypeCast-{}", &id[..32]));
    unsafe {
        let event = CreateEventW(std::ptr::null(), 0, 0, name.as_ptr());
        if event.is_null() || GetLastError() != ERROR_ALREADY_EXISTS {
            return Some(Claim(event as usize));
        }
        // Another copy has this profile open. Ask it to come forward instead.
        if !quiet {
            AllowSetForegroundWindow(u32::MAX);
            SetEvent(event);
        }
        None
    }
}
impl Claim {
    pub fn on_request(self, show: impl Fn() + Send + 'static) {
        if self.0 != 0 {
            std::thread::spawn(move || {
                while unsafe { WaitForSingleObject(self.0 as *mut c_void, INFINITE) }
                    == WAIT_OBJECT_0
                {
                    show();
                }
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_startup_entry_is_quoted_and_follows_the_app() {
        let name = format!("TypeCast-test-{}", std::process::id());
        let dir = std::env::temp_dir().join(format!("tc startup {}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (here, other) = (dir.join("TypeCast.exe"), dir.join("Other.exe"));
        std::fs::write(&here, "").unwrap();
        let read = || registry::text(registry::USER, RUN, &name).unwrap();
        assert!(!is_on(&name));
        set(&name, &here, true).unwrap();
        assert!(is_on(&name));
        assert_eq!(read(), format!("\"{}\" --background", here.display()));
        assert_eq!(program(&read()), here.to_string_lossy());
        // Version 0.25 wrote the bare path and a trailing space.
        let old = format!("{} ", here.display());
        assert_eq!(program(&old), here.to_string_lossy());
        registry::set_text(RUN, &name, &old).unwrap();
        refresh(&name, &here);
        assert_eq!(read(), command(&here));
        refresh(&name, &other);
        assert_eq!(read(), command(&here), "another copy keeps its entry");
        std::fs::remove_file(&here).unwrap();
        refresh(&name, &other);
        assert_eq!(read(), command(&other), "a moved app takes over");
        registry::set_bytes(APPROVED, &name, &[3, 0, 0, 0, 9, 9, 9, 9, 9, 9, 9, 9]).unwrap();
        assert!(!is_on(&name), "switched off in Task Manager");
        set(&name, &other, true).unwrap();
        assert!(is_on(&name));
        set(&name, &other, false).unwrap();
        set(&name, &other, false).unwrap();
        assert!(!is_on(&name));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_second_copy_wakes_the_first() {
        let profile = std::env::temp_dir().join(format!("tc-claim-{}", std::process::id()));
        let first = claim(&profile, false).expect("nothing else is running");
        let (tx, rx) = std::sync::mpsc::channel();
        assert!(claim(&profile, true).is_none());
        first.on_request(move || tx.send(()).unwrap());
        let wait = std::time::Duration::from_millis(300);
        assert!(
            rx.recv_timeout(wait).is_err(),
            "a sign-in start stays quiet"
        );
        assert!(claim(&profile, false).is_none());
        assert!(rx.recv_timeout(wait * 10).is_ok());
        assert!(claim(&profile.join("other"), false).is_some());
    }
}
