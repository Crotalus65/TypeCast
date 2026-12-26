use crate::font_types::{Classification, FontFace, FontFormat, FontSource, VariationAxis};
use std::fs;
use std::path::Path;

const FONT_EXTENSIONS: &[&str] = &["ttf", "otf", "ttc", "otc", "woff", "woff2"];

pub fn is_font_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| FONT_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn detect_format(data: &[u8], path: &Path) -> FontFormat {
    if data.len() >= 4 {
        match &data[0..4] {
            b"OTTO" => return FontFormat::Otf,
            [0x00, 0x01, 0x00, 0x00] | b"true" | b"ttcf" => return FontFormat::Ttf,
            b"wOFF" => return FontFormat::Woff,
            b"wOF2" => return FontFormat::Woff2,
            _ => {}
        }
    }
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("otf" | "otc") => FontFormat::Otf,
        Some("ttf" | "ttc") => FontFormat::Ttf,
        Some("woff") => FontFormat::Woff,
        Some("woff2") => FontFormat::Woff2,
        _ => FontFormat::Unknown,
    }
}

const FOREIGN: u8 = 3;
fn language(name: &ttf_parser::name::Name) -> u8 {
    use ttf_parser::PlatformId::{Unicode, Windows};
    match (name.platform_id, name.language_id) {
        (Windows, 0x409) => 0,
        // English elsewhere. The low ten bits are the language.
        (Windows, id) if id & 0x3ff == 9 => 1,
        // These don't say. In practice they are English.
        (Unicode, _) => 2,
        _ => FOREIGN,
    }
}
/// A name in English if there is one, and whether it is. Fonts sort their names
/// by language number, so Catalan, German or Chinese often comes first.
fn best_name(face: &ttf_parser::Face, id: u16) -> Option<(String, bool)> {
    face.names()
        .into_iter()
        .filter(|n| n.name_id == id)
        .filter_map(|n| Some((language(&n), n.to_string()?)))
        .filter(|(_, text)| !text.trim().is_empty())
        .min_by_key(|(rank, _)| *rank)
        .map(|(rank, text)| (text, rank < FOREIGN))
}
fn name_string(face: &ttf_parser::Face, id: u16) -> Option<String> {
    best_name(face, id).map(|(text, _)| text)
}

fn family_and_style(face: &ttf_parser::Face) -> (Option<String>, Option<String>) {
    use ttf_parser::name_id::{
        FAMILY, SUBFAMILY, TYPOGRAPHIC_FAMILY, TYPOGRAPHIC_SUBFAMILY,
    };
    let (full, plain) = (best_name(face, TYPOGRAPHIC_FAMILY), best_name(face, FAMILY));
    // Some have the full name in Chinese only, next to a plain one in English.
    if let (Some((_, false)), Some((_, true))) = (&full, &plain) {
        return (plain.map(|(text, _)| text), name_string(face, SUBFAMILY));
    }
    (
        full.or(plain).map(|(text, _)| text),
        name_string(face, TYPOGRAPHIC_SUBFAMILY).or_else(|| name_string(face, SUBFAMILY)),
    )
}
/// What TypeCast called the family before 0.27.2: the first name in the file.
fn former_family(face: &ttf_parser::Face) -> Option<String> {
    let first = |id| {
        let mut names = face.names().into_iter().filter(|n| n.name_id == id);
        names.find_map(|n| n.to_string())
    };
    first(ttf_parser::name_id::TYPOGRAPHIC_FAMILY).or_else(|| first(ttf_parser::name_id::FAMILY))
}

const SCRIPT_PROBES: &[(&str, &[u32])] = &[
    ("latin", &[0x0041, 0x007A]),
    ("cyrillic", &[0x0410, 0x044F]),
    ("greek", &[0x0391, 0x03C9]),
    ("arabic", &[0x0627, 0x0645]),
    ("hebrew", &[0x05D0, 0x05EA]),
    ("devanagari", &[0x0915, 0x093E]),
    ("thai", &[0x0E01, 0x0E32]),
    ("cjk", &[0x4E00, 0x3042]),
    ("korean", &[0xAC00, 0xD55C]),
    ("vietnamese", &[0x1EA1, 0x01B0]),
];

fn script_coverage(face: &ttf_parser::Face) -> Vec<String> {
    SCRIPT_PROBES
        .iter()
        .filter(|(_, probes)| {
            probes.iter().all(|&cp| {
                char::from_u32(cp)
                    .and_then(|c| face.glyph_index(c))
                    .is_some()
            })
        })
        .map(|(name, _)| (*name).to_string())
        .collect()
}

fn classify(face: &ttf_parser::Face, family: &str) -> Classification {
    if face.is_monospaced() {
        return Classification::Mono;
    }
    if let Some(os2) = face.raw_face().table(ttf_parser::Tag::from_bytes(b"OS/2")) {
        if os2.len() >= 42 {
            let class = os2[30];
            match class {
                1..=5 | 7 => return Classification::Serif,
                8 => return Classification::Sans,
                9 | 12 => return Classification::Display,
                10 => return Classification::Script,
                _ => {}
            }
            let panose = &os2[32..42];
            if panose[0] == 2 && panose[3] == 9 {
                return Classification::Mono;
            }
            match panose[0] {
                3 => return Classification::Script,
                4 | 5 => return Classification::Display,
                2 => {
                    return if (11..=15).contains(&panose[1]) {
                        Classification::Sans
                    } else if (2..=10).contains(&panose[1]) {
                        Classification::Serif
                    } else {
                        Classification::Unknown
                    };
                }
                _ => {}
            }
        }
    }
    let name = family.to_lowercase();
    if name.contains("mono") {
        Classification::Mono
    } else if name.contains("script") || name.contains("hand") {
        Classification::Script
    } else if name.contains("sans") {
        Classification::Sans
    } else if name.contains("serif") {
        Classification::Serif
    } else {
        Classification::Unknown
    }
}

fn layout_features(face: &ttf_parser::Face) -> Vec<String> {
    const KEEP: [&str; 18] = [
        "liga", "dlig", "calt", "smcp", "c2sc", "onum", "lnum", "tnum", "pnum", "frac", "ordn",
        "sups", "subs", "zero", "salt", "swsh", "titl", "hist",
    ];
    let mut tags: Vec<String> = Vec::new();
    let mut collect = |table: Option<ttf_parser::opentype_layout::LayoutTable>| {
        if let Some(t) = table {
            for f in t.features {
                let tag = String::from_utf8_lossy(&f.tag.to_bytes()).into_owned();
                let stylistic_set = tag.len() == 4
                    && tag.starts_with("ss")
                    && tag[2..].chars().all(|c| c.is_ascii_digit())
                    && tag[2..] != *"00";
                if KEEP.contains(&tag.as_str()) || stylistic_set {
                    tags.push(tag);
                }
            }
        }
    };
    collect(face.tables().gsub);
    collect(face.tables().gpos);
    tags.sort_unstable();
    tags.dedup();
    tags
}

fn parse_face(
    data: &[u8],
    index: u32,
    path: &Path,
    format: FontFormat,
    file_size: u64,
    source: FontSource,
) -> Option<FontFace> {
    let face = ttf_parser::Face::parse(data, index).ok()?;

    let (family, style) = family_and_style(&face);
    let family = family.unwrap_or_else(|| fallback_family(path));
    let style = style.unwrap_or_else(|| "Regular".to_string());
    let formerly = former_family(&face).filter(|name| *name != family);
    let postscript_name = name_string(&face, ttf_parser::name_id::POST_SCRIPT_NAME);
    let foundry = name_string(&face, ttf_parser::name_id::MANUFACTURER)
        .or_else(|| name_string(&face, ttf_parser::name_id::DESIGNER));

    let axes: Vec<VariationAxis> = face
        .variation_axes()
        .into_iter()
        .map(|a| VariationAxis {
            tag: String::from_utf8_lossy(&a.tag.to_bytes()).into_owned(),
            min: a.min_value,
            default: a.def_value,
            max: a.max_value,
        })
        .collect();

    let classification = classify(&face, &family);
    let scripts = script_coverage(&face);
    let features = layout_features(&face);
    let path_str = path.to_string_lossy().into_owned();
    Some(FontFace {
        id: format!("{}#{}", path_str, index),
        path: path_str,
        preview_path: None,
        content_hash: String::new(),
        synced_source: None,
        face_index: index,
        family,
        formerly,
        style,
        postscript_name,
        foundry,
        format,
        is_variable: face.is_variable(),
        axes,
        weight: face.weight().to_number(),
        italic: face.is_italic(),
        monospaced: face.is_monospaced(),
        classification,
        scripts,
        features,
        glyph_count: face.number_of_glyphs(),
        file_size,
        source,
        part_of_windows: false,
        installable: installable(format),
        active: true,
    })
}

fn fallback_family(path: &Path) -> String {
    path.file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Unknown".to_string())
}

pub fn is_web_format(format: FontFormat) -> bool {
    matches!(format, FontFormat::Woff | FontFormat::Woff2)
}

/// Windows does not accept web fonts as desktop fonts.
pub fn installable(format: FontFormat) -> bool {
    !is_web_format(format)
}
#[derive(serde::Serialize)]
pub struct License {
    pub text: Option<String>,
    pub url: Option<String>,
}
// Licenses can be long and are read one at a time, so scans leave them out.
pub fn license(path: &Path, index: u32) -> Result<License, String> {
    let data = read_sfnt(path)?;
    let face = ttf_parser::Face::parse(&data, index).map_err(|e| e.to_string())?;
    Ok(License {
        text: name_string(&face, ttf_parser::name_id::LICENSE),
        url: name_string(&face, ttf_parser::name_id::LICENSE_URL),
    })
}

pub fn is_web_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("woff") || e.eq_ignore_ascii_case("woff2"))
}

pub fn to_sfnt(data: Vec<u8>) -> Option<Vec<u8>> {
    match data.get(0..4) {
        Some(b"wOFF") => wuff::decompress_woff1(&data).ok(),
        Some(b"wOF2") => wuff::decompress_woff2(&data).ok(),
        _ => Some(data),
    }
}

pub fn read_sfnt(path: &Path) -> Result<Vec<u8>, String> {
    crate::local::check(path)?;
    let data = fs::read(path).map_err(|e| e.to_string())?;
    to_sfnt(data).ok_or_else(|| format!("couldn't decode this web font: {}", path.display()))
}

pub fn parse_font_file(path: &Path, source: FontSource) -> Vec<FontFace> {
    if crate::local::check(path).is_err() {
        return vec![];
    }
    fs::read(path).map_or_else(|_| vec![], |raw| parse_bytes(raw, path, source))
}

pub fn parse_bytes(raw: Vec<u8>, path: &Path, source: FontSource) -> Vec<FontFace> {
    // Fingerprint the original bytes once, before any web font conversion.
    let content_hash = crate::sync_core::digest(&raw);
    let file_size = raw.len() as u64;
    let format = detect_format(&raw, path);
    let decoded = if is_web_format(format) {
        to_sfnt(raw)
    } else {
        Some(raw)
    };

    let Some(data) = decoded else {
        let path_str = path.to_string_lossy().into_owned();
        return vec![FontFace {
            id: format!("{}#0", path_str),
            path: path_str,
            preview_path: None,
            content_hash,
            synced_source: None,
            face_index: 0,
            family: fallback_family(path),
            formerly: None,
            style: "Regular".to_string(),
            postscript_name: None,
            foundry: None,
            format,
            is_variable: false,
            axes: Vec::new(),
            weight: 400,
            italic: false,
            monospaced: false,
            classification: Classification::Unknown,
            scripts: Vec::new(),
            features: Vec::new(),
            glyph_count: 0,
            file_size,
            source,
            part_of_windows: false,
            installable: installable(format),
            active: true,
        }];
    };

    let count = ttf_parser::fonts_in_collection(&data).unwrap_or(1);
    (0..count)
        .filter_map(|i| parse_face(&data, i, path, format, file_size, source))
        .map(|mut face| {
            face.content_hash = content_hash.clone();
            face
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> std::path::PathBuf {
        std::env::var("ZFM_TEST_FONT")
            .unwrap_or(r"C:\Windows\Fonts\arial.ttf".into())
            .into()
    }

    #[test]
    fn parses_a_real_font() {
        let faces = parse_font_file(&sample(), FontSource::System);
        assert!(!faces.is_empty());
        let f = &faces[0];
        assert!(!f.family.is_empty());
        assert!(f.file_size > 0);
        assert!(license(&sample(), 0).is_ok());
    }

    fn wrap_as_woff1(ttf: &[u8]) -> Vec<u8> {
        let be16 = |o: usize| u16::from_be_bytes([ttf[o], ttf[o + 1]]);
        let be32 = |o: usize| u32::from_be_bytes([ttf[o], ttf[o + 1], ttf[o + 2], ttf[o + 3]]);
        let num = be16(4) as usize;
        let tables: Vec<(u32, u32, usize, usize)> = (0..num)
            .map(|i| {
                let e = 12 + i * 16;
                (
                    be32(e),
                    be32(e + 4),
                    be32(e + 8) as usize,
                    be32(e + 12) as usize,
                )
            })
            .collect();
        let pad = |n: usize| (n + 3) & !3;
        let sfnt_size = 12 + 16 * num + tables.iter().map(|t| pad(t.3)).sum::<usize>();
        let mut offset = 44 + 20 * num;
        let mut dir = Vec::new();
        let mut body = Vec::new();
        for &(tag, sum, start, len) in &tables {
            dir.extend_from_slice(&tag.to_be_bytes());
            dir.extend_from_slice(&(offset as u32).to_be_bytes());
            dir.extend_from_slice(&(len as u32).to_be_bytes());
            dir.extend_from_slice(&(len as u32).to_be_bytes());
            dir.extend_from_slice(&sum.to_be_bytes());
            body.extend_from_slice(&ttf[start..start + len]);
            body.resize(body.len() + pad(len) - len, 0);
            offset += pad(len);
        }
        let mut out = Vec::new();
        out.extend_from_slice(b"wOFF");
        out.extend_from_slice(&be32(0).to_be_bytes());
        out.extend_from_slice(&(offset as u32).to_be_bytes());
        out.extend_from_slice(&(num as u16).to_be_bytes());
        out.extend_from_slice(&0u16.to_be_bytes());
        out.extend_from_slice(&(sfnt_size as u32).to_be_bytes());
        out.extend_from_slice(&[0, 1, 0, 0]);
        out.extend_from_slice(&[0u8; 20]);
        out.extend_from_slice(&dir);
        out.extend_from_slice(&body);
        out
    }

    #[test]
    fn web_fonts_report_their_real_names() {
        let path = sample();
        let ttf = fs::read(&path).unwrap();
        if ttf_parser::fonts_in_collection(&ttf).is_some() {
            return;
        }
        let original = parse_font_file(&path, FontSource::User);
        let tmp = std::env::temp_dir().join(format!("zfm-woff-{}.woff", std::process::id()));
        fs::write(&tmp, wrap_as_woff1(&ttf)).unwrap();
        let web = parse_font_file(&tmp, FontSource::User);
        let _ = fs::remove_file(&tmp);

        assert_eq!(web.len(), 1);
        assert_eq!(web[0].format, FontFormat::Woff);
        assert_eq!(web[0].family, original[0].family);
        assert_eq!(web[0].style, original[0].style);
        assert_eq!(web[0].postscript_name, original[0].postscript_name);
        assert!(web[0].glyph_count > 0);
        assert!(!web[0].installable);
        assert!(original[0].installable);
    }

    #[test]
    fn undecodable_web_fonts_fall_back_to_the_file_name() {
        let tmp = std::env::temp_dir().join(format!("zfm-broken-{}.woff2", std::process::id()));
        fs::write(&tmp, b"wOF2 this is not really a font").unwrap();
        let faces = parse_font_file(&tmp, FontSource::User);
        let _ = fs::remove_file(&tmp);
        assert_eq!(faces.len(), 1);
        assert_eq!(
            faces[0].family,
            format!("zfm-broken-{}", std::process::id())
        );
        assert_eq!(faces[0].format, FontFormat::Woff2);
    }

    /// The sample font with other names: platform, language, kind and text.
    fn renamed(names: &[(u16, u16, u16, &str)]) -> Vec<u8> {
        let font = fs::read(sample()).unwrap();
        let be16 = |v: usize| (v as u16).to_be_bytes();
        let be32 = |v: usize| (v as u32).to_be_bytes();
        let (mut records, mut text) = (Vec::new(), Vec::new());
        for &(platform, language, id, value) in names {
            let utf16: Vec<u8> = value.encode_utf16().flat_map(u16::to_be_bytes).collect();
            let encoding = if platform == 3 { 1 } else { 3 };
            for v in [platform, encoding, language, id] {
                records.extend(v.to_be_bytes());
            }
            records.extend(be16(utf16.len()));
            records.extend(be16(text.len()));
            text.extend(utf16);
        }
        let mut table = Vec::new();
        for v in [0, names.len(), 6 + records.len()] {
            table.extend(be16(v));
        }
        table.extend(records);
        table.extend(text);
        // Put the new table at the end, and point the directory at it.
        let mut out = font.clone();
        while out.len() % 4 != 0 {
            out.push(0);
        }
        let entry = (12..).step_by(16).find(|&at| &font[at..at + 4] == b"name").unwrap();
        let start = be32(out.len());
        out[entry + 8..entry + 12].copy_from_slice(&start);
        out[entry + 12..entry + 16].copy_from_slice(&be32(table.len()));
        out.extend(table);
        out
    }

    #[test]
    fn names_are_english_wherever_the_font_has_them() {
        let read = |names: &[(u16, u16, u16, &str)]| {
            let path = Path::new("Sample.ttf");
            let face = parse_bytes(renamed(names), path, FontSource::User).remove(0);
            (face.family, face.style, face.formerly)
        };
        let is = |family: &str, style: &str, formerly: Option<&str>| {
            (family.to_owned(), style.to_owned(), formerly.map(str::to_owned))
        };
        // Verdana Bold: the family is in English only, the style also in Catalan.
        let names = [
            (3, 0x409, 1, "Verdana"),
            (3, 0x403, 2, "Negreta"),
            (3, 0x407, 2, "Fett"),
            (3, 0x409, 2, "Bold"),
        ];
        assert_eq!(read(&names), is("Verdana", "Bold", None));
        let names = [
            (3, 0x404, 1, "文泉驛正黑"),
            (3, 0x409, 1, "WenQuanYi Zen Hei"),
            (3, 0x409, 2, "Regular"),
        ];
        assert_eq!(read(&names), is("WenQuanYi Zen Hei", "Regular", Some("文泉驛正黑")));
        // The full name in Chinese only, and a plain one in English.
        let names = [
            (3, 0x409, 1, "ZCOOL XiaoWei"),
            (3, 0x409, 2, "Regular"),
            (3, 0x804, 16, "站酷小薇体"),
            (3, 0x804, 17, "常规"),
        ];
        assert_eq!(read(&names), is("ZCOOL XiaoWei", "Regular", Some("站酷小薇体")));
        // British English before German, and no language at all before German.
        let names = [(3, 0x407, 1, "Schrift"), (3, 0x809, 1, "Type"), (3, 0x407, 2, "Mager")];
        assert_eq!(read(&names), is("Type", "Mager", Some("Schrift")));
        let names = [(0, 0, 1, "Type"), (3, 0x407, 1, "Schrift")];
        assert_eq!(read(&names), is("Type", "Regular", None));
        // A font without an English name keeps the one it has.
        let names = [(3, 0x411, 1, "源ノ角"), (3, 0x411, 2, "標準")];
        assert_eq!(read(&names), is("源ノ角", "標準", None));
    }

    #[test]
    fn rejects_non_font_files() {
        assert!(!is_font_file(Path::new("/tmp/readme.txt")));
        assert!(is_font_file(Path::new("/tmp/Inter.ttf")));
        assert!(is_font_file(Path::new("/tmp/Inter.WOFF2")));
    }
}
