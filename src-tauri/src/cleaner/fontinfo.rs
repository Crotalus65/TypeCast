//! What a font file says about itself.
use super::model::Face;
use crate::names::{family_and_style, name_string};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use ttf_parser::{name_id, Tag};

pub fn digest(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}

fn count(data: &[u8]) -> u32 {
    ttf_parser::fonts_in_collection(data).unwrap_or(1).min(512)
}

/// Every face of a TrueType or OpenType file. Empty if it can't be read as one.
/// `fallback` names a font that doesn't name itself.
pub fn faces(data: &[u8], fallback: &str) -> Vec<Face> {
    (0..count(data))
        .filter_map(|index| face(data, index, fallback))
        .collect()
}

fn face(data: &[u8], index: u32, fallback: &str) -> Option<Face> {
    let face = ttf_parser::Face::parse(data, index).ok()?;
    let (family, style) = family_and_style(&face);
    let family = family.unwrap_or_else(|| fallback.to_string());
    let style = style.unwrap_or_else(|| "Regular".to_string());

    // Windows lists a font under one of these.
    let mut listed_as: Vec<String> = Vec::new();
    for record in face.names() {
        let kind = record.name_id;
        if kind == name_id::FAMILY
            || kind == name_id::TYPOGRAPHIC_FAMILY
            || kind == name_id::FULL_NAME
        {
            if let Some(text) = record.to_string() {
                let text = text.trim().to_string();
                if !text.is_empty() && !listed_as.contains(&text) {
                    listed_as.push(text);
                }
            }
        }
    }

    let mut mapped = HashSet::new();
    if let Some(cmap) = face.tables().cmap {
        for table in cmap.subtables {
            if table.is_unicode() {
                table.codepoints(|c| {
                    mapped.insert(c);
                });
            }
        }
    }
    let has = |tag: &[u8; 4]| face.raw_face().table(Tag::from_bytes(tag)).is_some();
    let revision = face
        .raw_face()
        .table(Tag::from_bytes(b"head"))
        .and_then(|head| head.get(4..8))
        .map_or(0.0, |b| {
            f64::from(i32::from_be_bytes([b[0], b[1], b[2], b[3]])) / 65536.0
        });
    Some(Face {
        index,
        family,
        style,
        listed_as,
        postscript: name_string(&face, name_id::POST_SCRIPT_NAME).unwrap_or_default(),
        version: name_string(&face, name_id::VERSION).unwrap_or_default(),
        revision,
        glyphs: u32::from(face.number_of_glyphs()),
        characters: mapped.len() as u32,
        cff: has(b"CFF ") || has(b"CFF2"),
        variable: face.is_variable(),
        italic: face.is_italic() || face.is_oblique(),
    })
}

/// One of Adobe's own fonts, which Creative Cloud looks after. Adobe's open
/// fonts, such as the Source family, are free for anyone to tidy.
pub fn adobe(data: &[u8]) -> bool {
    (0..count(data)).any(|index| {
        let Ok(face) = ttf_parser::Face::parse(data, index) else {
            return false;
        };
        let says = |id| name_string(&face, id).unwrap_or_default().to_lowercase();
        let license = says(name_id::LICENSE) + &says(name_id::LICENSE_URL);
        if license.contains("open font license")
            || license.contains("sil.org/ofl")
            || license.contains("openfontlicense")
        {
            return false;
        }
        let vendor = face
            .raw_face()
            .table(Tag::from_bytes(b"OS/2"))
            .and_then(|os2| os2.get(58..62));
        let marked = [
            name_id::COPYRIGHT_NOTICE,
            name_id::TRADEMARK,
            name_id::MANUFACTURER,
        ]
        .iter()
        .any(|&id| says(id).contains("adobe"));
        vendor == Some(b"ADBE") || marked
    })
}
