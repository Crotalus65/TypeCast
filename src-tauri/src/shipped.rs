//! C:\Windows\Fonts holds the fonts of Windows itself, and those that other
//! programs installed for all users. TypeCast can't turn off either kind, but
//! only the second kind is yours to move. This tells them apart.
use std::{
    fs::OpenOptions,
    os::windows::{ffi::OsStrExt, fs::OpenOptionsExt, io::AsRawHandle},
    path::Path,
};
use windows_sys::Win32::{
    Security::{
        EqualSid, GetFileSecurityW, GetSecurityDescriptorOwner, OWNER_SECURITY_INFORMATION, PSID,
    },
    Storage::FileSystem::{GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION},
};

/// NT SERVICE\TrustedInstaller, the account that installs Windows. In numbers:
/// S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464, the same on
/// every PC. The first two words are the revision, the count and the authority.
const INSTALLER: [u32; 8] = [
    0x0000_0601,
    0x0500_0000,
    80,
    956008885,
    3418522649,
    1831038044,
    1853292631,
    2271478464,
];
fn is_installer(owner: PSID) -> bool {
    !owner.is_null() && unsafe { EqualSid(owner, INSTALLER.as_ptr() as PSID) } != 0
}

/// None if Windows doesn't say.
fn installer_owns(path: &Path) -> Option<bool> {
    let name: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    // Room for a descriptor with nothing but an owner in it, and aligned for one.
    let mut data = [0u32; 64];
    let (mut needed, mut owner, mut default) = (0, std::ptr::null_mut(), 0);
    let descriptor = data.as_mut_ptr().cast();
    unsafe {
        let size = std::mem::size_of_val(&data) as u32;
        (GetFileSecurityW(
            name.as_ptr(),
            OWNER_SECURITY_INFORMATION,
            descriptor,
            size,
            &mut needed,
        ) != 0
            && GetSecurityDescriptorOwner(descriptor, &mut owner, &mut default) != 0)
            .then(|| is_installer(owner))
    }
}

/// How many names the file has on its drive. Nothing in it is read.
fn names(path: &Path) -> Option<u32> {
    let file = OpenOptions::new().access_mode(0).open(path).ok()?;
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    let done = unsafe { GetFileInformationByHandle(file.as_raw_handle().cast(), &mut info) };
    (done != 0).then_some(info.nNumberOfLinks)
}

/// Windows Setup owns the files it installs, and keeps each of them under a
/// second name in its component store (WinSxS). Either sign will do. Without
/// an answer say yes, so that nobody removes a font that Windows needs.
pub fn with_windows(path: &Path) -> bool {
    installer_owns(path).unwrap_or(true) || names(path).is_none_or(|n| n > 1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use windows_sys::Win32::Security::{GetLengthSid, IsValidSid};

    #[test]
    fn fonts_of_windows_are_told_from_those_of_other_programs() {
        let sid = INSTALLER.as_ptr() as PSID;
        assert!(unsafe { IsValidSid(sid) } != 0);
        assert_eq!(
            unsafe { GetLengthSid(sid) } as usize,
            std::mem::size_of_val(&INSTALLER)
        );
        assert!(is_installer(sid));
        let mut other = INSTALLER;
        other[7] += 1;
        assert!(!is_installer(other.as_ptr() as PSID));
        assert!(!is_installer(std::ptr::null_mut()));

        let dir = std::env::temp_dir().join(format!("tc-shipped-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("WinSxS")).unwrap();
        let file = dir.join("Font.ttf");
        fs::write(&file, b"x").unwrap();
        // Installed by a person or another program.
        assert_eq!(installer_owns(&file), Some(false));
        assert_eq!(names(&file), Some(1));
        assert!(!with_windows(&file));
        // Also in the component store.
        fs::hard_link(&file, dir.join("WinSxS").join("Font.ttf")).unwrap();
        assert_eq!(names(&file), Some(2));
        assert!(with_windows(&file));
        // No answer.
        assert!(with_windows(&dir.join("Gone.ttf")));
        fs::remove_dir_all(dir).unwrap();
    }
}
