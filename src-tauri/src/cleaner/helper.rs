//! The changes that need administrator rights. TypeCast starts a second copy of
//! itself with Windows asking you first, and that copy does only what is written
//! in the job it is given: take entries off the list for all users, set aside
//! files in Windows\Fonts that didn't come with Windows, or take such changes
//! back. TypeCast itself never runs with those rights.
use super::{
    apply::{self, Journal, Outcome, Step},
    fontinfo,
    model::*,
    windows::{self, Machine},
};
use crate::local;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};

pub const FLAG: &str = "--cleaner-helper";

#[derive(Serialize, Deserialize, Default)]
pub struct Job {
    pub unregister: Vec<Op>,
    pub quarantine: Vec<Op>,
    /// Steps to take back instead.
    pub undo: Vec<Step>,
    /// Clear the Windows font caches.
    pub caches: bool,
    pub journal: PathBuf,
    pub quarantine_dir: PathBuf,
    pub result: PathBuf,
}

#[derive(Serialize, Deserialize, Default)]
pub struct JobResult {
    pub outcome: Outcome,
    /// Files that came back under another name.
    pub moved: HashMap<String, String>,
}

pub enum Failure {
    /// You said no to Windows.
    Declined,
    Failed(String),
}

/// The elevated copy writes only inside the cleaner's own data folder, and
/// never by way of a link or junction that leads out of it.
fn own(path: &Path) -> bool {
    path_key(&path.to_string_lossy()).contains("\\typecast\\cleaner\\")
        && !path.components().any(|c| c.as_os_str() == "..")
        && local::check(path).is_ok()
}

/// Refuse anything that this helper has no business doing.
fn check(job: &Job) -> Result<(), String> {
    let system = windows::system_fonts();
    let font = |path: &str| {
        matches!(extension(path).as_str(), "ttf" | "otf" | "ttc" | "otc") && !path.contains("..")
    };
    // What an entry that was on the list may say: any kind of font, or nothing
    // that looks like a file name, as broken entries do.
    let listed = |data: &str| {
        let kind = extension(data);
        kind.is_empty() || windows::LISTED.contains(&kind.as_str())
    };
    let in_system = |path: &str| is_below(path, &system) && font(path);
    if !(own(&job.journal) && own(&job.quarantine_dir) && own(&job.result)) {
        return Err("The job points outside the cleaner's folder.".into());
    }
    let fine = job.unregister.iter().all(|op| {
        matches!(op, Op::Unregister { hive: Hive::Machine, .. })
    }) && job.quarantine.iter().all(|op| {
        matches!(op, Op::Quarantine { path, .. } if in_system(path))
    }) && job.undo.iter().all(|step| match step {
        Step::Unregistered { hive, data, .. } => *hive == Hive::Machine && listed(data),
        Step::Quarantined {
            original, stored, ..
        } => in_system(original) && own(Path::new(stored)),
        _ => false,
    });
    fine.then_some(())
        .ok_or_else(|| "The job asks for something the helper doesn't do.".into())
}

/// Do a job. Called in the elevated copy, and by the tests.
pub fn perform(job: &Job) -> Result<JobResult, String> {
    check(job)?;
    let mut machine = Machine {
        lists: vec![Hive::Machine],
        elevated: true,
        folder: None,
    };
    let mut result = JobResult::default();
    if job.caches {
        clear_caches(&mut result.outcome);
    }
    if !job.undo.is_empty() {
        apply::undo(&mut machine, &job.undo, &mut result.moved, &mut result.outcome);
    }
    if !(job.unregister.is_empty() && job.quarantine.is_empty()) {
        let mut journal = Journal::open(job.journal.clone())?;
        apply::unregister(&mut machine, &mut journal, &job.unregister, &mut result.outcome);
        apply::quarantine(
            &mut machine,
            &mut journal,
            &job.quarantine,
            &job.quarantine_dir,
            &mut result.outcome,
        );
    }
    Ok(result)
}

/// Stop the font cache services, delete what they built and start them again.
fn clear_caches(out: &mut Outcome) {
    use std::os::windows::process::CommandExt;
    const NO_WINDOW: u32 = 0x0800_0000;
    let system = windows::windows_dir().join("System32");
    let net = |action: &str, service: &str| {
        std::process::Command::new(system.join("net.exe"))
            .args([action, service, "/y"])
            .creation_flags(NO_WINDOW)
            .status()
    };
    // The WPF cache first: the other service restarts it.
    let services = ["FontCache3.0.0.0", "FontCache"];
    let running: Vec<&str> = services
        .into_iter()
        .filter(|s| net("stop", s).is_ok_and(|status| status.success()))
        .collect();
    let profile = windows::windows_dir().join(r"ServiceProfiles\LocalService\AppData\Local");
    let mut removed = 0;
    for folder in [profile.join("FontCache"), profile.clone()] {
        let Ok(items) = fs::read_dir(&folder) else {
            continue;
        };
        for item in items.flatten() {
            let name = item.file_name().to_string_lossy().to_lowercase();
            if (name.starts_with("fontcache") || name.starts_with("~fontcache"))
                && name.ends_with(".dat")
                && fs::remove_file(item.path()).is_ok()
            {
                removed += 1;
            }
        }
    }
    let table = system.join("FNTCACHE.DAT");
    if table.exists() && fs::remove_file(&table).is_err() {
        // In use: Windows deletes it while restarting.
        let name = crate::registry::wide(&table.to_string_lossy());
        unsafe {
            windows_sys::Win32::Storage::FileSystem::MoveFileExW(
                name.as_ptr(),
                std::ptr::null(),
                windows_sys::Win32::Storage::FileSystem::MOVEFILE_DELAY_UNTIL_REBOOT,
            );
        }
    }
    for service in running.iter().rev() {
        let _ = net("start", service);
    }
    out.done.push(format!(
        "Cleared the Windows font caches ({removed} files). Restart the computer to finish."
    ));
}

/// The entry point of the elevated copy: the job file and its fingerprint.
pub fn run(job: &str, hash: &str) -> i32 {
    let Ok(data) = fs::read(job) else {
        return 2;
    };
    if fontinfo::digest(&data) != hash || !own(Path::new(job)) {
        return 3;
    }
    let Ok(job) = serde_json::from_slice::<Job>(&data) else {
        return 4;
    };
    let _batch = crate::registry::batch();
    let Ok(result) = perform(&job) else {
        return 5;
    };
    match serde_json::to_vec(&result)
        .map_err(|e| e.to_string())
        .and_then(|data| apply::replace_file(&job.result, &data))
    {
        Ok(()) => 0,
        Err(_) => 6,
    }
}

/// Ask Windows to run a job with administrator rights, and wait for it.
pub fn elevate(job: &Job, file: &Path) -> Result<JobResult, Failure> {
    let data = serde_json::to_vec(job).map_err(|e| Failure::Failed(e.to_string()))?;
    apply::replace_file(file, &data).map_err(Failure::Failed)?;
    let _ = fs::remove_file(&job.result);
    let exe = std::env::current_exe().map_err(|e| Failure::Failed(e.to_string()))?;
    let parameters = format!(
        "{FLAG} \"{}\" {}",
        file.to_string_lossy(),
        fontinfo::digest(&data)
    );
    let code = run_as_administrator(&exe, &parameters)?;
    let _ = fs::remove_file(file);
    let result = fs::read(&job.result)
        .ok()
        .and_then(|data| serde_json::from_slice(&data).ok());
    let _ = fs::remove_file(&job.result);
    result.ok_or_else(|| {
        Failure::Failed(format!(
            "The part that needs administrator rights didn't finish (code {code})."
        ))
    })
}

fn run_as_administrator(exe: &Path, parameters: &str) -> Result<u32, Failure> {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, GetLastError, ERROR_CANCELLED},
        System::{
            Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE},
            Threading::{GetExitCodeProcess, WaitForSingleObject, INFINITE},
        },
        UI::Shell::{ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW},
    };
    let wide = crate::registry::wide;
    let (verb, file, parameters) = (
        wide("runas"),
        wide(&exe.to_string_lossy()),
        wide(parameters),
    );
    unsafe {
        let com = CoInitializeEx(
            std::ptr::null(),
            (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as _,
        );
        let mut info: SHELLEXECUTEINFOW = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
        info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
        info.lpVerb = verb.as_ptr();
        info.lpFile = file.as_ptr();
        info.lpParameters = parameters.as_ptr();
        info.nShow = 0;
        let started = ShellExecuteExW(&mut info) != 0;
        let error = GetLastError();
        let result = if !started || info.hProcess.is_null() {
            Err(if error == ERROR_CANCELLED {
                Failure::Declined
            } else {
                Failure::Failed(format!("Windows couldn't start the helper (error {error})."))
            })
        } else {
            WaitForSingleObject(info.hProcess, INFINITE);
            let mut code = 1;
            GetExitCodeProcess(info.hProcess, &mut code);
            CloseHandle(info.hProcess);
            Ok(code)
        };
        if com >= 0 {
            CoUninitialize();
        }
        result
    }
}
