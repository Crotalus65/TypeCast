//! The lists behind the cleaner's caution.
use super::model::{extension, file_name, path_key};

/// Files that Windows itself brings. File ownership is the first test (see
/// shipped.rs); this list stands behind it.
const WINDOWS_FILES: &str = "
ahronbd arial arialbd arialbi ariali ariblk bahnschrift batang calibri calibrib calibrii calibril
calibrili calibriz cambria cambriab cambriai cambriaz candara candarab candarai candaral candarali
candaraz comic comicbd comici comicz consola consolab consolai consolaz constan constanb constani
constanz corbel corbelb corbeli corbell corbelli corbelz cour courbd courbi couri david davidbd
ebrima ebrimabd frank framd framdit gabriola gadugi gadugib georgia georgiab georgiai georgiaz
gisha gishabd gulim himalaya holomdl2 impact inkfree javatext kaiu l_10646 leelauib leelawui
leeluisl lucon lvnm lvnmbd malgun malgunbd malgunsl marlett meiryo meiryob micross mingliu
mingliub mmrtext mmrtextb monbaiti mriam mriamc msgothic msjh msjhbd msjhl msyh msyhbd msyhl msyi
mvboli nirmala nirmalab nirmalas nrkis ntailu ntailub pala palab palabi palai phagspa phagspab rod
sanssercollection sanssserifcollection segmdl2 segoeicons segoepr segoeprb segoesc segoescb
segoeui segoeuib segoeuii segoeuil segoeuisl segoeuiz seguibl seguibli seguiemj seguihis seguili
seguisb seguisbi seguisli seguisym seguivar simfang simhei simkai simsun simsunb simsunextg
sitkavf sitkavf-italic sylfaen symbol tahoma tahomabd taile taileb times timesbd timesbi timesi
trebuc trebucbd trebucbi trebucit verdana verdanab verdanai verdanaz webdings wingding yugothb
yugothl yugothm yugothr
";

pub fn windows_file(path: &str) -> bool {
    let name = file_name(path).to_ascii_lowercase();
    let stem = name.rsplit_once('.').map_or(name.as_str(), |(stem, _)| stem);
    matches!(extension(path).as_str(), "ttf" | "ttc") && WINDOWS_FILES.split_whitespace().any(|w| w == stem)
}

/// Programs that put fonts into Windows, and the families they bring. Their
/// fonts are shown, but never checked in advance.
pub struct Bundle {
    pub program: &'static str,
    /// Words in the name under which the program is listed for uninstalling.
    pub listed_as: &'static [&'static str],
    /// Lowercase. A trailing * stands for anything.
    pub families: &'static [&'static str],
}

pub const BUNDLES: &[Bundle] = &[
    Bundle {
        program: "LibreOffice",
        listed_as: &["libreoffice", "openoffice"],
        families: &[
            "alef", "amiri*", "caladea", "carlito", "david clm", "david libre", "dejavu*",
            "emojione*", "frank ruehl clm", "frank ruhl*", "gentium*", "kacst*", "karla",
            "liberation*", "linux biolinum*", "linux libertine*", "miriam*", "nachlieli*",
            "noto kufi*", "noto naskh*", "noto sans*", "noto serif*", "opensymbol", "reem kufi",
            "rubik", "scheherazade*", "source code*", "source sans*", "source serif*",
        ],
    },
    Bundle {
        program: "Microsoft Office",
        listed_as: &["microsoft office", "microsoft 365"],
        families: &[
            "agency fb", "algerian", "arial narrow", "arial rounded mt*", "baskerville old face",
            "bauhaus 93", "bell mt", "berlin sans fb*", "bernard mt*", "blackadder itc",
            "bodoni mt*", "book antiqua", "bookman old style", "bookshelf symbol 7",
            "bradley hand itc", "britannic*", "broadway", "brush script mt", "californian fb",
            "calisto mt", "castellar", "centaur", "century", "century gothic",
            "century schoolbook", "chiller", "colonna mt", "cooper black", "copperplate gothic*",
            "curlz mt", "dubai*", "edwardian script itc", "elephant", "engravers mt",
            "eras*itc", "eras bold itc", "eras demi itc", "eras light itc", "eras medium itc",
            "felix titling", "footlight mt light", "forte", "franklin gothic book",
            "franklin gothic demi*", "franklin gothic heavy", "franklin gothic medium cond",
            "freestyle script", "french script mt", "garamond", "gigi", "gill sans*",
            "gloucester mt*", "goudy old style", "goudy stout", "haettenschweiler",
            "harlow solid italic", "harrington", "high tower text", "imprint mt shadow",
            "informal roman", "jokerman", "juice itc", "kristen itc", "kunstler script",
            "lucida bright", "lucida calligraphy", "lucida fax", "lucida handwriting",
            "lucida sans", "lucida sans typewriter", "magneto", "maiandra gd", "matura mt*",
            "mistral", "modern no. 20", "monotype corsiva", "ms outlook", "ms reference*",
            "niagara*", "ocr a extended", "old english text mt", "onyx", "palace script mt",
            "papyrus", "parchment", "perpetua*", "playbill", "poor richard", "pristina",
            "rage italic", "ravie", "rockwell*", "script mt bold", "showcard gothic", "snap itc",
            "stencil", "tempus sans itc", "tw cen mt*", "viner hand itc", "vivaldi",
            "vladimir script", "wide latin", "wingdings 2", "wingdings 3",
        ],
    },
    Bundle {
        program: "SPSS",
        listed_as: &["spss"],
        families: &["spss*"],
    },
    Bundle {
        program: "Mathematica",
        listed_as: &["mathematica", "wolfram"],
        families: &["mathematica*"],
    },
];

fn matches(pattern: &str, family: &str) -> bool {
    match pattern.split_once('*') {
        Some((start, end)) => {
            family.len() >= start.len() + end.len()
                && family.starts_with(start)
                && family.ends_with(end)
        }
        None => pattern == family,
    }
}

/// The installed program, if any, that brought a family.
pub fn owner(family: &str, programs: &[String]) -> Option<&'static str> {
    let family = family.to_lowercase();
    BUNDLES
        .iter()
        .find(|b| {
            programs.iter().any(|p| {
                let p = p.to_lowercase();
                b.listed_as.iter().any(|w| p.contains(w))
            }) && b.families.iter().any(|f| matches(f, &family))
        })
        .map(|b| b.program)
}

/// Adobe's own folders: Creative Cloud looks after what is there.
pub fn in_adobe_folder(path: &str) -> bool {
    let key = path_key(path);
    key.contains("\\adobe\\") || key.contains("\\common files\\adobe")
}

/// Families of Windows whose replacement by another font is worth a mention.
const WATCHED: &[&str] = &[
    "arial", "arial black", "calibri", "cambria", "candara", "comic sans ms", "consolas",
    "constantia", "corbel", "courier new", "georgia", "impact", "lucida console",
    "microsoft sans serif", "segoe ui", "segoe ui semibold", "symbol", "tahoma",
    "times new roman", "trebuchet ms", "verdana", "webdings", "wingdings",
];

/// Whether a FontSubstitutes value replaces a font that you would expect to see.
/// Names may end in a character set, as in "Arial CE,238".
pub fn replaces(from: &str, to: &str) -> bool {
    let name = |s: &str| s.split(',').next().unwrap_or(s).trim().to_lowercase();
    let (from, to) = (name(from), name(to));
    match from.as_str() {
        "ms shell dlg" => to != "microsoft sans serif" && to != "ms sans serif",
        "ms shell dlg 2" => to != "tahoma",
        _ => WATCHED.contains(&from.as_str()) && from != to,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn windows_fonts_are_known_by_name() {
        assert!(windows_file(r"C:\Windows\Fonts\ARIALBD.TTF"));
        assert!(windows_file(r"C:\Windows\Fonts\msgothic.ttc"));
        assert!(!windows_file(r"C:\Windows\Fonts\arial_0.ttf"));
        assert!(!windows_file(r"C:\Windows\Fonts\arial.otf"));
    }
    #[test]
    fn bundled_fonts_need_the_program_to_be_there() {
        let lo = vec!["LibreOffice 25.8".to_string()];
        assert_eq!(owner("Noto Serif", &lo), Some("LibreOffice"));
        assert_eq!(owner("Noto Serif", &[]), None);
        assert_eq!(owner("Lobster", &lo), None);
        let office = vec!["Microsoft 365 Apps for enterprise - en-us".to_string()];
        assert_eq!(owner("Gill Sans MT Condensed", &office), Some("Microsoft Office"));
        assert_eq!(owner("Century", &office), Some("Microsoft Office"));
        assert_eq!(owner("Century Pro", &office), None);
    }
    #[test]
    fn only_surprising_replacements_are_reported() {
        assert!(replaces("Segoe UI", "Comic Sans MS"));
        assert!(!replaces("Arial CE,238", "Arial,238"));
        assert!(!replaces("Helv", "MS Sans Serif"));
        assert!(!replaces("MS Shell Dlg 2", "Tahoma"));
        assert!(replaces("MS Shell Dlg 2", "Impact"));
    }
}
