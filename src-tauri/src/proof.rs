//! In-memory proof data. Never register, modify or write a font.
use crate::{repair, sync_core::digest};

pub fn verify(data: &[u8], expected: Option<&str>) -> Result<(), String> {
    if expected.is_some_and(|hash| !hash.is_empty() && digest(data) != hash) {
        return Err("This file has just changed. Close this window and try again.".into());
    }
    Ok(())
}

/// The one face that a page shows, as a font file of its own.
pub fn standalone(data: Vec<u8>, index: u32, repaired: bool) -> Result<Vec<u8>, String> {
    let sfnt = if repaired {
        repair::rebuild(&data, index).ok_or("Unsupported font outlines.")?
    } else if ttf_parser::fonts_in_collection(&data).is_some() {
        repair::standalone(&data, index).ok_or("Cannot isolate the chosen collection face.")?
    } else if index == 0 {
        data
    } else {
        return Err("Unknown font face.".into());
    };
    ttf_parser::Face::parse(&sfnt, 0).map_err(|_| "Invalid font data.")?;
    Ok(repair::readable(sfnt))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> Vec<u8> {
        let path = std::env::var("ZFM_TEST_FONT").unwrap_or_else(|_| {
            if cfg!(windows) {
                r"C:\Windows\Fonts\arial.ttf".into()
            } else {
                "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf".into()
            }
        });
        std::fs::read(path).unwrap()
    }
    #[test]
    fn hands_over_the_file_that_was_scanned_and_no_other() {
        let bytes = fixture();
        verify(&bytes, Some(&digest(&bytes))).unwrap();
        assert!(verify(&bytes, Some(&"a".repeat(64))).is_err());
        assert_eq!(standalone(bytes.clone(), 0, false).unwrap(), bytes);
        assert!(standalone(bytes, 1, false).is_err());
        assert!(standalone(b"not a font".to_vec(), 0, false).is_err());
    }
    #[test]
    fn can_proof_a_nonzero_face_without_installing_it() {
        let mut font = fixture();
        let count = u16::from_be_bytes([font[4], font[5]]) as usize;
        for n in 0..count {
            let offset = &mut font[20 + n * 16..24 + n * 16];
            let old = u32::from_be_bytes(offset[..].try_into().unwrap());
            offset.copy_from_slice(&(old + 20).to_be_bytes());
        }
        // The other record is intentionally unusable. Only index 1 is valid.
        let mut ttc = b"ttcf\0\x01\0\0\0\0\0\x02\0\0\0\0\0\0\0\x14".to_vec();
        ttc.extend_from_slice(&font);
        assert!(standalone(ttc.clone(), 2, false).is_err());
        let page = standalone(ttc, 1, false).unwrap();
        assert!(ttf_parser::Face::parse(&page, 0)
            .unwrap()
            .glyph_index('A')
            .is_some());
    }
}
