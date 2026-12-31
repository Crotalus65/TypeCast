//! The names inside a font, in English wherever the font has them. The library
//! and the cleaner read them the same way.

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
pub fn name_string(face: &ttf_parser::Face, id: u16) -> Option<String> {
    best_name(face, id).map(|(text, _)| text)
}

pub fn family_and_style(face: &ttf_parser::Face) -> (Option<String>, Option<String>) {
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
