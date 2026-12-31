use super::cleaner::analyze::{analyze, shown_version, version_number, Context};
use super::cleaner::model::*;
use std::collections::HashSet;

const SYS: &str = r"C:\Windows\Fonts";
const ACC: &str = r"C:\Users\Me\AppData\Local\Microsoft\Windows\Fonts";

fn sys(name: &str) -> String {
    format!(r"{SYS}\{name}")
}
fn acc(name: &str) -> String {
    format!(r"{ACC}\{name}")
}
fn face(family: &str, style: &str, version: &str) -> Face {
    Face {
        index: 0,
        family: family.into(),
        style: style.into(),
        listed_as: vec![family.into()],
        postscript: format!("{}-{}", family.replace(' ', ""), style),
        version: format!("Version {version}"),
        revision: version.parse().unwrap_or(1.0),
        glyphs: 100,
        characters: 90,
        cff: false,
        variable: false,
        italic: style.contains("Italic"),
    }
}
fn place(path: &str) -> Place {
    if is_below(path, SYS) {
        Place::System
    } else if is_below(path, ACC) {
        Place::Account
    } else {
        Place::Elsewhere
    }
}
fn file(path: &str, hash: &str, faces: Vec<Face>) -> FontFile {
    FontFile {
        path: path.into(),
        place: place(path),
        presence: Presence::Here,
        fragile: None,
        size: 1000,
        modified: 1,
        identity: None,
        hash: hash.into(),
        faces,
        loads: None,
        windows: false,
        owner: None,
    }
}
fn font(path: &str, hash: &str, family: &str, style: &str, version: &str) -> FontFile {
    file(path, hash, vec![face(family, style, version)])
}
fn entry(hive: Hive, name: &str, path: &str) -> Entry {
    Entry {
        hive,
        name: name.into(),
        data: path.into(),
        expand: false,
        path: path.into(),
    }
}
fn user(name: &str, path: &str) -> Entry {
    entry(Hive::Account, name, path)
}
fn all(name: &str, path: &str) -> Entry {
    entry(Hive::Machine, name, path)
}
fn run(inv: &Inventory) -> Vec<Finding> {
    analyze(
        inv,
        &Context {
            system: SYS,
        },
    )
}
fn of(findings: &[Finding], category: Category) -> Vec<&Finding> {
    findings.iter().filter(|f| f.category == category).collect()
}
fn one(findings: &[Finding], category: Category) -> &Finding {
    let found = of(findings, category);
    assert_eq!(found.len(), 1, "{category:?}: {found:#?}");
    found[0]
}
fn quarantined(choice: &Choice) -> Vec<String> {
    choice
        .ops
        .iter()
        .filter_map(|op| match op {
            Op::Quarantine { path, .. } => Some(path.clone()),
            _ => None,
        })
        .collect()
}
fn unregistered(choice: &Choice) -> Vec<(Hive, String)> {
    choice
        .ops
        .iter()
        .filter_map(|op| match op {
            Op::Unregister { hive, name, .. } => Some((*hive, name.clone())),
            _ => None,
        })
        .collect()
}
fn inventory(files: Vec<FontFile>, entries: Vec<Entry>) -> Inventory {
    Inventory {
        files,
        entries,
        ..Default::default()
    }
}

#[test]
fn a_missing_file_leaves_only_its_entry_to_remove() {
    let mut gone = file(&acc("Gone.ttf"), "", Vec::new());
    gone.presence = Presence::Missing;
    let found = run(&inventory(
        vec![gone],
        vec![user("Gone (TrueType)", &acc("Gone.ttf"))],
    ));
    let finding = one(&found, Category::Missing);
    assert_eq!(finding.handling, Handling::Safe);
    assert!(finding.checked && !finding.choices[0].admin);
    assert_eq!(finding.choices[0].ops.len(), 1);
    assert_eq!(unregistered(&finding.choices[0]).len(), 1);
}

#[test]
fn a_missing_windows_font_is_only_reported() {
    let mut gone = file(&sys("arial.ttf"), "", Vec::new());
    gone.presence = Presence::Missing;
    let found = run(&inventory(
        vec![gone],
        vec![all("Arial (TrueType)", &sys("arial.ttf"))],
    ));
    let finding = one(&found, Category::Missing);
    assert_eq!(finding.handling, Handling::Report);
    assert!(finding.choices.is_empty() && !finding.checked);
}

#[test]
fn installed_both_ways_keeps_your_copy() {
    let (mine, theirs) = (acc("Lobster.ttf"), sys("Lobster.ttf"));
    let found = run(&inventory(
        vec![
            font(&theirs, "aa", "Lobster", "Regular", "2.0"),
            font(&mine, "aa", "Lobster", "Regular", "2.0"),
        ],
        vec![
            all("Lobster (TrueType)", &theirs),
            user("Lobster (TrueType)", &mine),
        ],
    ));
    let finding = one(&found, Category::Twice);
    assert!(finding.checked);
    assert_eq!(finding.choices.len(), 2);
    let keep_mine = &finding.choices[0];
    assert_eq!(keep_mine.label, "Keep the copy in your fonts folder");
    assert_eq!(quarantined(keep_mine), vec![theirs.clone()]);
    assert_eq!(unregistered(keep_mine), vec![(Hive::Machine, "Lobster (TrueType)".into())]);
    assert!(keep_mine.admin);
    assert!(keep_mine.ops.contains(&Op::Keep { path: mine.clone() }));
    // The other way round needs no administrator.
    let keep_theirs = &finding.choices[1];
    assert_eq!(quarantined(keep_theirs), vec![mine]);
    assert!(!keep_theirs.admin);
}

#[test]
fn one_file_on_both_lists_loses_only_the_spare_entry() {
    let path = sys("Lobster.ttf");
    let found = run(&inventory(
        vec![font(&path, "aa", "Lobster", "Regular", "2.0")],
        vec![all("Lobster (TrueType)", &path), user("Lobster (TrueType)", &path)],
    ));
    let finding = one(&found, Category::Twice);
    let choice = &finding.choices[0];
    assert_eq!(unregistered(choice), vec![(Hive::Account, "Lobster (TrueType)".into())]);
    assert!(quarantined(choice).is_empty() && !choice.admin);
}

#[test]
fn windows_entries_for_windows_fonts_stay() {
    let path = sys("arial.ttf");
    let mut arial = font(&path, "aa", "Arial", "Regular", "7.0");
    arial.windows = true;
    let found = run(&inventory(
        vec![arial],
        vec![all("Arial (TrueType)", &path), all("Arial again (TrueType)", &path)],
    ));
    assert!(found.is_empty(), "{found:#?}");
}

#[test]
fn a_second_path_to_the_same_file_is_never_moved() {
    let (a, b) = (sys("Lobster.ttf"), acc("Lobster.ttf"));
    let mut first = font(&a, "aa", "Lobster", "Regular", "2.0");
    let mut second = font(&b, "aa", "Lobster", "Regular", "2.0");
    first.identity = Some((1, 7));
    second.identity = Some((1, 7));
    let found = run(&inventory(
        vec![first, second],
        vec![all("Lobster (TrueType)", &a), user("Lobster (TrueType)", &b)],
    ));
    for choice in &one(&found, Category::Twice).choices {
        assert!(quarantined(choice).is_empty());
    }
}

#[test]
fn an_uninstalled_copy_is_a_leftover() {
    let (kept, spare) = (acc("Lobster.ttf"), sys("Lobster_0.ttf"));
    let found = run(&inventory(
        vec![
            font(&kept, "aa", "Lobster", "Regular", "2.0"),
            font(&spare, "aa", "Lobster", "Regular", "2.0"),
        ],
        vec![user("Lobster (TrueType)", &kept)],
    ));
    let finding = one(&found, Category::Leftover);
    assert!(finding.checked && finding.choices[0].admin);
    assert_eq!(finding.choices.len(), 1);
    assert_eq!(quarantined(&finding.choices[0]), vec![spare]);
    assert!(unregistered(&finding.choices[0]).is_empty());
}

#[test]
fn a_copy_in_your_own_folders_is_uninstalled_but_left_where_it_is() {
    let (kept, mine) = (acc("Lobster.ttf"), r"D:\Fonts\Lobster.ttf".to_string());
    let found = run(&inventory(
        vec![
            font(&kept, "aa", "Lobster", "Regular", "2.0"),
            font(&mine, "aa", "Lobster", "Regular", "2.0"),
        ],
        vec![user("Lobster (TrueType)", &kept), user("Lobster 2 (TrueType)", &mine)],
    ));
    let finding = one(&found, Category::Twice);
    assert_eq!(finding.choices.len(), 1);
    assert!(quarantined(&finding.choices[0]).is_empty());
    assert_eq!(
        unregistered(&finding.choices[0]),
        vec![(Hive::Account, "Lobster 2 (TrueType)".into())]
    );
}

#[test]
fn two_versions_wait_for_you_and_suggest_the_newer() {
    let (old, new) = (sys("NotoSans.ttf"), acc("NotoSans-Regular.ttf"));
    let found = run(&inventory(
        vec![
            font(&old, "aa", "Noto Sans", "Regular", "2.007"),
            font(&new, "bb", "Noto Sans", "Regular", "2.015"),
        ],
        vec![all("Noto Sans (TrueType)", &old), user("Noto Sans (TrueType)", &new)],
    ));
    let finding = one(&found, Category::Versions);
    assert_eq!(finding.handling, Handling::Choose);
    assert!(!finding.checked);
    assert_eq!(finding.suggested, 0);
    assert_eq!(finding.choices.len(), 2);
    assert_eq!(finding.choices[0].label, "Keep version 2.015 (your fonts folder)");
    assert_eq!(quarantined(&finding.choices[0]), vec![old]);
    assert_eq!(finding.choices[0].needs, vec![vec![new]]);
    assert_eq!(found.len(), 1);
}

#[test]
fn every_copy_of_a_rejected_version_goes() {
    let (a, b, c) = (sys("N.ttf"), sys("N_0.ttf"), acc("N.ttf"));
    let found = run(&inventory(
        vec![
            font(&a, "old", "Noto Sans", "Bold", "2.0"),
            font(&b, "old", "Noto Sans", "Bold", "2.0"),
            font(&c, "new", "Noto Sans", "Bold", "3.0"),
        ],
        vec![all("Noto Sans Bold (TrueType)", &a), user("Noto Sans Bold (TrueType)", &c)],
    ));
    let finding = one(&found, Category::Versions);
    let mut gone = quarantined(&finding.choices[0]);
    gone.sort();
    assert_eq!(gone, vec![a.clone(), b.clone()]);
    one(&found, Category::Leftover);
}

#[test]
fn windows_fonts_are_never_offered_for_removal() {
    let (windows, mine) = (sys("arial.ttf"), acc("arial.ttf"));
    let mut arial = font(&windows, "aa", "Arial", "Regular", "7.0");
    arial.windows = true;
    let found = run(&inventory(
        vec![arial, font(&mine, "bb", "Arial", "Regular", "9.0")],
        vec![all("Arial (TrueType)", &windows), user("Arial (TrueType)", &mine)],
    ));
    let finding = one(&found, Category::Versions);
    assert_eq!(finding.choices.len(), 1);
    assert_eq!(quarantined(&finding.choices[0]), vec![mine]);
    for choice in &finding.choices {
        assert!(!quarantined(choice).contains(&windows));
        assert!(unregistered(choice).iter().all(|(hive, _)| *hive == Hive::Account));
    }
}

#[test]
fn a_format_clash_leaves_styles_that_only_one_set_has() {
    let mut otf = font(&acc("Lato-Regular.otf"), "cc", "Lato", "Regular", "2.0");
    otf.faces[0].cff = true;
    let (regular, bold) = (acc("Lato-Regular.ttf"), acc("Lato-Bold.ttf"));
    let found = run(&inventory(
        vec![
            font(&regular, "aa", "Lato", "Regular", "2.0"),
            font(&bold, "bb", "Lato", "Bold", "2.0"),
            otf,
        ],
        vec![
            user("Lato (TrueType)", &regular),
            user("Lato Bold (TrueType)", &bold),
            user("Lato (OpenType)", &acc("Lato-Regular.otf")),
        ],
    ));
    let finding = one(&found, Category::Clash);
    assert!(!finding.checked);
    let keep_otf = finding.choices.iter().find(|c| c.label == "Keep the OpenType set").unwrap();
    assert_eq!(quarantined(keep_otf), vec![regular]);
    let keep_ttf = finding.choices.iter().find(|c| c.label == "Keep the TrueType set").unwrap();
    assert_eq!(quarantined(keep_ttf), vec![acc("Lato-Regular.otf")]);
    assert_eq!(finding.choices[finding.suggested].label, "Keep the TrueType set");
    // Not also "two versions": outlines of two kinds are a matter of their own.
    assert!(of(&found, Category::Versions).is_empty());
}

#[test]
fn variable_and_separate_styles_clash_but_italics_are_not_lost() {
    let mut variable = font(&acc("Inter-VF.ttf"), "vv", "Inter", "Regular", "4.0");
    variable.faces[0].variable = true;
    variable.faces[0].postscript = "Inter-Variable".into();
    let (regular, italic) = (acc("Inter-Regular.ttf"), acc("Inter-Italic.ttf"));
    let found = run(&inventory(
        vec![
            variable,
            font(&regular, "aa", "Inter", "Regular", "4.0"),
            font(&italic, "bb", "Inter", "Italic", "4.0"),
        ],
        vec![
            user("Inter Variable (TrueType)", &acc("Inter-VF.ttf")),
            user("Inter (TrueType)", &regular),
            user("Inter Italic (TrueType)", &italic),
        ],
    ));
    let finding = one(&found, Category::Clash);
    let keep_variable = finding.choices.iter().find(|c| c.label == "Keep the variable font").unwrap();
    // There is no italic variable font, so the italic stays.
    assert_eq!(quarantined(keep_variable), vec![regular]);
    assert_eq!(finding.choices[finding.suggested].label, "Keep the variable font");
    assert!(of(&found, Category::Versions).is_empty());
}

#[test]
fn other_uninstalled_versions_wait_and_strangers_are_only_listed() {
    let (kept, other, stranger) = (acc("N.ttf"), sys("N.ttf"), sys("Stranger.ttf"));
    let found = run(&inventory(
        vec![
            font(&kept, "aa", "Noto Serif", "Italic", "2.0"),
            font(&other, "bb", "Noto Serif", "Italic", "1.0"),
            font(&stranger, "cc", "Stranger", "Regular", "1.0"),
        ],
        vec![user("Noto Serif Italic (TrueType)", &kept)],
    ));
    let unused = one(&found, Category::Unused);
    assert!(!unused.checked && unused.choices[0].admin);
    assert_eq!(quarantined(&unused.choices[0]), vec![other]);
    let unmatched = one(&found, Category::Unmatched);
    assert!(unmatched.choices.is_empty());
}

#[test]
fn a_file_neither_we_nor_windows_can_read_is_damaged() {
    let path = acc("Broken.ttf");
    let mut broken = file(&path, "dd", Vec::new());
    broken.loads = Some(false);
    let entries = vec![user("Broken (TrueType)", &path)];
    let found = run(&inventory(vec![broken.clone()], entries.clone()));
    let finding = one(&found, Category::Damaged);
    assert!(finding.checked);
    assert_eq!(quarantined(&finding.choices[0]), vec![path]);
    // If Windows can use it, it isn't ours to call broken.
    broken.loads = Some(true);
    assert!(of(&run(&inventory(vec![broken], entries)), Category::Damaged).is_empty());
}

#[test]
fn a_font_from_a_network_drive_can_be_brought_home() {
    let path = r"\\server\share\Lobster.ttf".to_string();
    let mut away = font(&path, "aa", "Lobster", "Regular", "2.0");
    away.fragile = Some(Fragile::Network);
    let found = run(&inventory(vec![away], vec![all("Lobster (TrueType)", &path)]));
    let finding = one(&found, Category::Fragile);
    assert!(!finding.checked);
    assert_eq!(finding.choices.len(), 2);
    let adopt = &finding.choices[0];
    assert!(matches!(adopt.ops[0], Op::Adopt { .. }));
    assert!(adopt.admin);
    assert!(quarantined(&finding.choices[1]).is_empty());
}

#[test]
fn a_font_windows_has_not_loaded_is_tried_first() {
    let path = acc("Lobster.ttf");
    let mut inv = inventory(
        vec![font(&path, "aa", "Lobster", "Regular", "2.0")],
        vec![user("Lobster (TrueType)", &path)],
    );
    inv.loaded = Some(HashSet::from(["arial".to_string()]));
    let finding_list = run(&inv);
    let finding = one(&finding_list, Category::NotLoaded);
    assert!(!finding.checked);
    assert!(matches!(finding.choices[0].ops[0], Op::TryLoad { .. }));
    inv.loaded = Some(HashSet::from(["lobster".to_string()]));
    assert!(run(&inv).is_empty());
    inv.loaded = None;
    assert!(run(&inv).is_empty());
}

#[test]
fn long_family_names_are_cut_off_as_windows_does() {
    let path = acc("Long.ttf");
    let family = "A Family Name That Goes On And On Forever";
    let mut inv = inventory(
        vec![font(&path, "aa", family, "Regular", "1.0")],
        vec![user("Long (TrueType)", &path)],
    );
    inv.loaded = Some(HashSet::from([family.to_lowercase().chars().take(31).collect()]));
    assert!(run(&inv).is_empty());
}

#[test]
fn another_programs_fonts_are_never_checked_in_advance() {
    let (theirs, mine) = (sys("NotoSans-Regular.ttf"), acc("NotoSans-Regular.ttf"));
    let mut bundled = font(&theirs, "aa", "Noto Sans", "Regular", "2.0");
    bundled.owner = Some("LibreOffice".into());
    let found = run(&inventory(
        vec![bundled, font(&mine, "aa", "Noto Sans", "Regular", "2.0")],
        vec![all("Noto Sans (TrueType)", &theirs), user("Noto Sans (TrueType)", &mine)],
    ));
    let finding = one(&found, Category::Twice);
    assert_eq!(finding.handling, Handling::Choose);
    assert!(!finding.checked);
    assert!(finding.note.as_deref().unwrap().contains("LibreOffice"));
}

#[test]
fn a_collection_only_goes_if_every_font_in_it_is_replaced() {
    let (ttc, single) = (acc("Pair.ttc"), acc("First.ttf"));
    let pair = file(
        &ttc,
        "cc",
        vec![face("First", "Regular", "1.0"), {
            let mut second = face("Second", "Regular", "1.0");
            second.index = 1;
            second
        }],
    );
    let found = run(&inventory(
        vec![pair, font(&single, "aa", "First", "Regular", "2.0")],
        vec![user("First & Second (TrueType)", &ttc), user("First (TrueType)", &single)],
    ));
    let finding = one(&found, Category::Versions);
    assert_eq!(finding.choices.len(), 1);
    assert_eq!(quarantined(&finding.choices[0]), vec![single]);
}

#[test]
fn replaced_system_fonts_and_old_formats_are_reported_only() {
    let mut inv = inventory(
        vec![file(&acc("old.fon"), "ff", Vec::new())],
        vec![user("Old", &acc("old.fon"))],
    );
    inv.substitutes.push(Substitute {
        from: "Segoe UI".into(),
        to: "Impact".into(),
        link: false,
    });
    inv.substitutes.push(Substitute {
        from: "Arial CE,238".into(),
        to: "Arial,238".into(),
        link: false,
    });
    let found = run(&inv);
    assert_eq!(found.len(), 2, "{found:#?}");
    assert!(found.iter().all(|f| f.handling == Handling::Report && f.choices.is_empty()));
}

#[test]
fn versions_are_read_from_their_text() {
    assert_eq!(version_number("Version 2.015; ttfautohint (v1.8)"), Some(2.015));
    assert_eq!(version_number("Version 7.00"), Some(7.0));
    assert_eq!(version_number("001.000"), Some(1.0));
    assert_eq!(version_number("none"), None);
    assert_eq!(shown_version(&face("A", "Regular", "2.015;GOOG")), "2.015");
}

#[test]
fn doubles_in_a_folder_of_your_own_are_grouped() {
    let files = vec![
        font(r"D:\F\a.ttf", "1", "Lobster", "Regular", "1.0"),
        font(r"D:\F\copy\a.ttf", "1", "Lobster", "Regular", "1.0"),
        font(r"D:\F\b.ttf", "2", "Lobster", "Regular", "2.0"),
        font(r"D:\F\c.ttf", "3", "Other", "Regular", "1.0"),
    ];
    let groups = super::cleaner::analyze::duplicates(&files);
    assert_eq!(groups, vec![(true, vec![0, 1]), (false, vec![2, 0])]);
}

#[test]
fn choices_name_the_file_when_one_folder_holds_two() {
    let (a, b, theirs) = (acc("Lobster.ttf"), acc("Lobster_0.ttf"), sys("Lobster.ttf"));
    let found = run(&inventory(
        vec![
            font(&a, "aa", "Lobster", "Regular", "2.0"),
            font(&b, "aa", "Lobster", "Regular", "2.0"),
            font(&theirs, "aa", "Lobster", "Regular", "2.0"),
        ],
        vec![
            user("Lobster (TrueType)", &a),
            user("Lobster (2) (TrueType)", &b),
            all("Lobster (TrueType)", &theirs),
        ],
    ));
    let finding = one(&found, Category::Twice);
    let labels: Vec<&str> = finding.choices.iter().map(|c| c.label.as_str()).collect();
    assert_eq!(
        labels,
        [
            "Keep Lobster.ttf in your fonts folder",
            "Keep Lobster_0.ttf in your fonts folder",
            "Keep the copy in Windows\\Fonts",
        ]
    );
}

#[test]
fn two_files_with_one_version_number_are_told_apart() {
    let (a, b) = (acc("Lobster.ttf"), acc("Lobster_0.ttf"));
    let found = run(&inventory(
        vec![
            font(&a, "aa", "Lobster", "Regular", "2.0"),
            font(&b, "bb", "Lobster", "Regular", "2.0"),
        ],
        vec![user("Lobster (TrueType)", &a), user("Lobster (2) (TrueType)", &b)],
    ));
    let finding = one(&found, Category::Versions);
    let labels: Vec<&str> = finding.choices.iter().map(|c| c.label.as_str()).collect();
    assert_eq!(labels.len(), 2);
    assert!(labels.contains(&"Keep version 2.0 (Lobster.ttf in your fonts folder)"));
    assert!(labels.contains(&"Keep version 2.0 (Lobster_0.ttf in your fonts folder)"));
}
