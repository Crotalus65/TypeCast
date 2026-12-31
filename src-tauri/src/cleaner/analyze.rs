//! Turns an inventory of installed fonts into findings. Nothing here touches the
//! computer: it only reads the inventory and says what could be done.
//!
//! Two rules hold throughout. A file that came with Windows is never removed.
//! A file is only ever moved if it lies in one of the two Windows font folders;
//! anywhere else the most the cleaner does is take it off the list.
use super::model::*;
use super::rules;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

pub struct Context<'a> {
    /// The all-users font folder.
    pub system: &'a str,
}

const FONT_FILES: &[&str] = &["ttf", "otf", "ttc", "otc"];
const OLD_FORMATS: &[&str] = &["fon", "fnt", "pfm", "pfb", "pfa", "mmm"];

/// Steps that take fonts away, in words and in deeds.
#[derive(Default)]
struct Removal {
    ops: Vec<Op>,
    lines: Vec<String>,
    drops: Vec<String>,
}
impl Removal {
    fn extend(&mut self, other: Removal) {
        self.ops.extend(other.ops);
        self.lines.extend(other.lines);
        self.drops.extend(other.drops);
    }
}

struct Scan<'a> {
    inv: &'a Inventory,
    ctx: &'a Context<'a>,
    /// The entries that point at each file.
    uses: Vec<Vec<&'a Entry>>,
    findings: Vec<Finding>,
}

pub fn analyze(inv: &Inventory, ctx: &Context) -> Vec<Finding> {
    let by_path: HashMap<String, usize> = inv
        .files
        .iter()
        .enumerate()
        .map(|(i, f)| (path_key(&f.path), i))
        .collect();
    let mut uses: Vec<Vec<&Entry>> = vec![Vec::new(); inv.files.len()];
    for entry in &inv.entries {
        if let Some(&i) = by_path.get(&path_key(&entry.path)) {
            uses[i].push(entry);
        }
    }
    let mut scan = Scan {
        inv,
        ctx,
        uses,
        findings: Vec::new(),
    };
    scan.missing();
    let damaged = scan.damaged();
    let same = scan.same(&damaged);
    scan.versions(&same);
    scan.formats(&same);
    scan.variable(&same);
    scan.unused(&damaged, &same);
    scan.fragile(&same);
    scan.not_loaded(&same);
    scan.substitutions();
    scan.old_formats();
    let mut findings = scan.findings;
    findings.sort_by(|a, b| {
        (a.handling as u8, a.category, a.title.to_lowercase(), &a.key).cmp(&(
            b.handling as u8,
            b.category,
            b.title.to_lowercase(),
            &b.key,
        ))
    });
    findings
}

/// Which files are spare copies of which, and which files stand for each other.
#[derive(Default)]
struct Same {
    /// Files with identical contents, by the one that would be kept.
    sets: BTreeMap<usize, Vec<usize>>,
    /// For every file in a set, the one that stands for it.
    stands: HashMap<usize, usize>,
    /// The installed fonts that answer to each name.
    named: HashMap<String, Vec<usize>>,
}
impl Same {
    fn spare(&self, i: usize) -> bool {
        self.stands.get(&i).is_some_and(|&keep| keep != i)
    }
    fn all(&self, keep: usize) -> Vec<usize> {
        self.sets.get(&keep).cloned().unwrap_or_else(|| vec![keep])
    }
}

fn norm(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}
/// What makes two faces the same font to Windows and its apps.
fn names(face: &Face) -> Vec<String> {
    let mut out = vec![format!("f:{}|{}", norm(&face.family), norm(&face.style))];
    if !face.postscript.is_empty() {
        out.push(format!("p:{}", face.postscript.to_lowercase()));
    }
    out
}

/// The first number in a version string, such as 2.015.
pub fn version_number(version: &str) -> Option<f64> {
    let start = version.find(|c: char| c.is_ascii_digit())?;
    let mut dot = false;
    let number: String = version[start..]
        .chars()
        .take_while(|&c| c.is_ascii_digit() || (c == '.' && !std::mem::replace(&mut dot, true)))
        .collect();
    number.trim_end_matches('.').parse().ok()
}
pub fn shown_version(face: &Face) -> String {
    let text = face.version.split(';').next().unwrap_or("").trim();
    let text = text
        .strip_prefix("Version ")
        .or_else(|| text.strip_prefix("version "))
        .unwrap_or(text)
        .trim();
    if text.is_empty() && face.revision > 0.0 {
        format!("{:.3}", face.revision)
    } else {
        text.to_string()
    }
}
fn newness(file: &FontFile) -> (i64, i64, u64) {
    let face = file.faces.first();
    let revision = face.map_or(0.0, |f| f.revision);
    let number = face
        .and_then(|f| version_number(&f.version))
        .unwrap_or(revision);
    (
        (number * 1_000_000.0) as i64,
        (revision * 65536.0) as i64,
        file.modified,
    )
}

/// A name that Windows or an installer made up to avoid a clash.
fn suffixed(path: &str) -> bool {
    let name = file_name(path);
    let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
    let numbered = stem
        .rsplit_once('_')
        .is_some_and(|(_, n)| !n.is_empty() && n.len() <= 2 && n.bytes().all(|b| b.is_ascii_digit()));
    let bracketed = stem
        .strip_suffix(')')
        .and_then(|s| s.rsplit_once(" ("))
        .is_some_and(|(_, n)| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
    numbered || bracketed || stem.to_lowercase().contains(" - copy")
}

fn hive_words(hive: Hive) -> &'static str {
    match hive {
        Hive::Account => "your list of installed fonts",
        Hive::Machine => "the list for all users (Windows asks for approval)",
    }
}

impl<'a> Scan<'a> {
    fn file(&self, i: usize) -> &'a FontFile {
        &self.inv.files[i]
    }
    fn installed(&self, i: usize) -> bool {
        !self.uses[i].is_empty()
    }
    fn folder_words(&self, i: usize) -> String {
        let file = self.file(i);
        match file.place {
            Place::Account => "your fonts folder".into(),
            Place::System => "Windows\\Fonts".into(),
            Place::Elsewhere => {
                let path = &file.path;
                path[..path.len() - file_name(path).len()]
                    .trim_end_matches(['\\', '/'])
                    .to_string()
            }
        }
    }

    fn title(&self, i: usize) -> String {
        let file = self.file(i);
        match file.faces.first() {
            Some(face) if file.faces.len() > 1 => {
                format!("{} {} and {} more", face.family, face.style, file.faces.len() - 1)
            }
            Some(face) => format!("{} {}", face.family, face.style),
            None => file_name(&file.path).to_string(),
        }
    }

    fn shown(&self, i: usize) -> Shown {
        let file = self.file(i);
        let face = file.faces.first();
        let mut installed: Vec<Hive> = self.uses[i].iter().map(|e| e.hive).collect();
        installed.sort_unstable();
        installed.dedup();
        let format = match (extension(&file.path).as_str(), face) {
            ("ttc" | "otc", _) => "Collection",
            (_, Some(f)) if f.cff => "OpenType (CFF)",
            (_, Some(_)) => "TrueType",
            (ext, None) if OLD_FORMATS.contains(&ext) => "Old format",
            _ => "Unreadable",
        };
        Shown {
            path: file.path.clone(),
            place: file.place,
            installed,
            presence: file.presence,
            fragile: file.fragile,
            title: self.title(i),
            version: face.map(shown_version).unwrap_or_default(),
            glyphs: face.map_or(0, |f| f.glyphs),
            characters: face.map_or(0, |f| f.characters),
            format: format.to_string(),
            variable: face.is_some_and(|f| f.variable),
            size: file.size,
            modified: file.modified,
            face: face.map_or(0, |f| f.index),
            windows: file.windows,
            owner: file.owner.clone(),
            readable: face.is_some() && file.presence == Presence::Here,
        }
    }

    /// The steps that uninstall a file, and move it out of the way if it lies
    /// in a Windows font folder. `keep` is the file that stays, if any.
    fn remove(&self, i: usize, keep: Option<usize>) -> Removal {
        let file = self.file(i);
        let mut ops = Vec::new();
        let mut lines = Vec::new();
        if file.windows {
            return Removal::default();
        }
        for entry in &self.uses[i] {
            ops.push(Op::Unregister {
                hive: entry.hive,
                name: entry.name.clone(),
                data: entry.data.clone(),
            });
            lines.push(format!(
                "Take “{}” off {}",
                entry.name,
                hive_words(entry.hive)
            ));
        }
        let one_file = keep.is_some_and(|k| {
            let k = self.file(k);
            k.identity.is_some() && k.identity == file.identity
        });
        if file.place != Place::Elsewhere && file.presence == Presence::Here && !one_file {
            ops.push(Op::Quarantine {
                path: file.path.clone(),
                hash: file.hash.clone(),
            });
            lines.push(format!("Move {} to quarantine", file.path));
        }
        let drops = if ops.is_empty() {
            Vec::new()
        } else {
            vec![file.path.clone()]
        };
        Removal { ops, lines, drops }
    }

    fn choice(&self, label: String, removal: Removal) -> Choice {
        let admin = removal
            .ops
            .iter()
            .any(|op| op.needs_admin(self.ctx.system));
        Choice {
            label,
            changes: removal.lines,
            admin,
            ops: removal.ops,
            needs: Vec::new(),
            drops: removal.drops,
        }
    }

    /// The note for fonts that another program brought.
    fn brought_by(&self, files: &[usize]) -> Option<String> {
        files.iter().find_map(|&i| {
            let file = self.file(i);
            file.owner.as_ref().map(|program| {
                format!(
                    "{} came with {program}, which may put it back or miss it.",
                    file_name(&file.path)
                )
            })
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn add(
        &mut self,
        key: String,
        category: Category,
        handling: Handling,
        title: String,
        explain: &str,
        files: &[usize],
        choices: Vec<Choice>,
        suggested: usize,
        note: Option<String>,
    ) {
        let files: Vec<Shown> = files.iter().map(|&i| self.shown(i)).collect();
        self.findings.push(Finding {
            key,
            category,
            handling,
            title,
            explain: explain.to_string(),
            files,
            checked: handling == Handling::Safe && !choices.is_empty(),
            choices,
            suggested,
            note,
        });
    }

    fn missing(&mut self) {
        for i in 0..self.inv.files.len() {
            let file = self.file(i);
            if file.presence != Presence::Missing || !self.installed(i) {
                continue;
            }
            let key = format!("missing|{}", path_key(&file.path));
            let title = self.uses[i][0].name.clone();
            let windows = is_below(&file.path, self.ctx.system)
                && (rules::windows_file(&file.path) || extension(&file.path) == "fon");
            if windows {
                self.add(
                    key,
                    Category::Missing,
                    Handling::Report,
                    title,
                    "A font that comes with Windows is listed, but its file is gone. Windows can \
                     repair itself: run “sfc /scannow” as administrator.",
                    &[i],
                    Vec::new(),
                    0,
                    None,
                );
                continue;
            }
            let choice = self.choice("Remove the leftover entry".into(), self.remove(i, None));
            self.add(
                key,
                Category::Missing,
                Handling::Safe,
                title,
                "Windows still lists this font, but its file is gone. Removing the entry changes \
                 nothing you can see.",
                &[i],
                vec![choice],
                0,
                None,
            );
        }
    }

    fn damaged(&mut self) -> HashSet<usize> {
        let mut damaged = HashSet::new();
        for i in 0..self.inv.files.len() {
            let file = self.file(i);
            let font = FONT_FILES.contains(&extension(&file.path).as_str());
            let broken = file.faces.is_empty() && (file.size == 0 || file.loads == Some(false));
            if file.presence != Presence::Here || !font || !broken || file.windows {
                continue;
            }
            if !self.installed(i) && file.place == Place::Elsewhere {
                continue;
            }
            damaged.insert(i);
            let choice = self.choice(
                "Uninstall it and set the file aside".into(),
                self.remove(i, None),
            );
            let note = self.brought_by(&[i]);
            let handling = if note.is_some() {
                Handling::Choose
            } else {
                Handling::Safe
            };
            self.add(
                format!("damaged|{}", path_key(&file.path)),
                Category::Damaged,
                handling,
                file_name(&file.path).to_string(),
                "Windows can’t load this file. It is empty, cut short or not a font.",
                &[i],
                vec![choice],
                0,
                note,
            );
        }
        damaged
    }

    /// The order in which copies are kept: what came with Windows, then what is
    /// installed, in a place that will still be there, in a fonts folder,
    /// installed for your account, under its own name.
    fn rank(&self, i: usize) -> impl Ord {
        let file = self.file(i);
        (
            !file.windows,
            !self.installed(i),
            file.fragile.is_some(),
            file.place == Place::Elsewhere,
            !self.uses[i].iter().any(|e| e.hive == Hive::Account),
            file.place,
            suffixed(&file.path),
            path_key(&file.path),
        )
    }

    /// Of several entries for one file, the one to keep.
    fn best_entry(&self, i: usize) -> Option<&'a Entry> {
        let system = self.file(i).place == Place::System;
        self.uses[i].iter().copied().min_by_key(|e| {
            (
                (e.hive == Hive::Machine) != system,
                suffixed(&e.name),
                e.name.len(),
                e.name.clone(),
            )
        })
    }

    /// What it takes to end up with one installed copy: the one in `keep`.
    fn single(&self, set: &[usize], keep: usize) -> (Removal, Vec<usize>) {
        let (mut all, mut gone) = (Removal::default(), Vec::new());
        for &i in set {
            if i == keep {
                continue;
            }
            // A spare copy that isn't installed and isn't in a fonts folder
            // is of no concern.
            if !self.installed(i) && self.file(i).place == Place::Elsewhere {
                continue;
            }
            let more = self.remove(i, Some(keep));
            if !more.ops.is_empty() {
                gone.push(i);
                all.extend(more);
            }
        }
        if self.uses[keep].len() > 1 {
            let best = self.best_entry(keep);
            let windows = self.file(keep).windows;
            for entry in self.uses[keep].iter().copied() {
                // Windows' own entries for its own fonts stay as they are.
                if Some(entry) != best && !(windows && entry.hive == Hive::Machine) {
                    all.ops.push(Op::Unregister {
                        hive: entry.hive,
                        name: entry.name.clone(),
                        data: entry.data.clone(),
                    });
                    all.lines.push(format!(
                        "Take the second entry “{}” off {}",
                        entry.name,
                        hive_words(entry.hive)
                    ));
                }
            }
        }
        if !all.ops.is_empty() {
            all.ops.push(Op::Keep {
                path: self.file(keep).path.clone(),
            });
        }
        (all, gone)
    }

    fn same(&mut self, damaged: &HashSet<usize>) -> Same {
        let mut by_hash: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
        for i in 0..self.inv.files.len() {
            let file = self.file(i);
            if file.presence == Presence::Here
                && !file.faces.is_empty()
                && !file.hash.is_empty()
                && !damaged.contains(&i)
            {
                by_hash.entry(&file.hash).or_default().push(i);
            }
        }
        let mut same = Same::default();
        for (hash, mut set) in by_hash {
            set.sort_by_key(|&i| self.rank(i));
            let keep = set[0];
            for &i in &set {
                same.stands.insert(i, keep);
            }
            same.sets.insert(keep, set.clone());
            let entries: usize = set.iter().map(|&i| self.uses[i].len()).sum();
            if entries == 0 || (set.len() < 2 && entries < 2) {
                continue;
            }
            let (removal, gone) = self.single(&set, keep);
            if removal.ops.is_empty() {
                continue;
            }
            let twice = removal
                .ops
                .iter()
                .any(|op| matches!(op, Op::Unregister { .. }));
            let mut involved = vec![keep];
            involved.extend(gone.iter().copied());
            let program = self.brought_by(&involved);
            // Another installed copy in a fonts folder may be kept instead.
            let mut others: Vec<usize> = Vec::new();
            if !self.file(keep).windows {
                others.extend(set.iter().skip(1).take(3).copied().filter(|&i| {
                    let f = self.file(i);
                    self.installed(i) && f.place != Place::Elsewhere && f.fragile.is_none()
                }));
            }
            // The folder says which copy, unless two of them are in it.
            let which = |i: usize| {
                let mut all = others.iter().copied().chain([keep]);
                if all.any(|j| j != i && self.file(j).place == self.file(i).place) {
                    format!(
                        "Keep {} in {}",
                        file_name(&self.file(i).path),
                        self.folder_words(i)
                    )
                } else {
                    format!("Keep the copy in {}", self.folder_words(i))
                }
            };
            let label = if self.file(keep).windows {
                "Keep the copy that came with Windows".to_string()
            } else if gone.is_empty() {
                "Keep one entry".to_string()
            } else {
                which(keep)
            };
            let mut choices = vec![self.choice(label, removal)];
            for &other in &others {
                let (removal, _) = self.single(&set, other);
                if !removal.ops.is_empty() {
                    choices.push(self.choice(which(other), removal));
                }
            }
            let (category, explain) = if twice {
                (
                    Category::Twice,
                    "The same font, byte for byte, is installed more than once. One copy is enough.",
                )
            } else {
                (
                    Category::Leftover,
                    "A spare copy of an installed font lies in a fonts folder. Windows doesn’t use it.",
                )
            };
            let handling = if program.is_some() {
                Handling::Choose
            } else {
                Handling::Safe
            };
            let title = self.title(keep);
            self.add(
                format!("same|{hash}"),
                category,
                handling,
                title,
                explain,
                &set,
                choices,
                0,
                program,
            );
        }
        for k in self.installed_fonts(&same) {
            for face in &self.file(k).faces {
                for name in names(face) {
                    same.named.entry(name).or_default().push(k);
                }
            }
        }
        same
    }

    /// Installed fonts, one for each distinct content.
    fn installed_fonts(&self, same: &Same) -> Vec<usize> {
        same.sets
            .keys()
            .copied()
            .filter(|&k| same.all(k).iter().any(|&i| self.installed(i)))
            .collect()
    }

    /// An installed font, other than those to go, that answers to a face.
    fn namesake(&self, same: &Same, face: &Face, gone: &[usize]) -> Option<usize> {
        names(face)
            .iter()
            .filter_map(|name| same.named.get(name))
            .flatten()
            .copied()
            .find(|k| !gone.contains(k))
    }

    /// Whether every face of the files to go has a namesake among those left.
    fn covered(&self, same: &Same, gone: &[usize]) -> bool {
        gone.iter().all(|&g| {
            self.file(g)
                .faces
                .iter()
                .all(|face| self.namesake(same, face, gone).is_some())
        })
    }

    /// Remove every copy of the fonts in `gone`, and count on `stay`.
    fn replace(
        &self,
        same: &Same,
        label: String,
        gone: &[usize],
        stay: &[usize],
    ) -> Option<Choice> {
        let mut all = Removal::default();
        for &k in gone {
            for i in same.all(k) {
                if !self.installed(i) && self.file(i).place == Place::Elsewhere {
                    continue;
                }
                if self.file(i).windows {
                    return None;
                }
                all.extend(self.remove(i, stay.first().copied()));
            }
        }
        if all.ops.is_empty() {
            return None;
        }
        for &k in stay {
            all.ops.push(Op::Keep {
                path: self.file(k).path.clone(),
            });
        }
        let mut choice = self.choice(label, all);
        choice.needs = vec![self.copies(same, stay)];
        Some(choice)
    }

    /// Every installed copy of the fonts in `files`.
    fn copies(&self, same: &Same, files: &[usize]) -> Vec<String> {
        files
            .iter()
            .flat_map(|&k| same.all(k))
            .filter(|&i| self.installed(i))
            .map(|i| self.file(i).path.clone())
            .collect()
    }

    /// The same font in different versions.
    fn versions(&mut self, same: &Same) {
        // Variable fonts and the two kinds of outlines are matters of their own.
        let mut named: BTreeMap<(bool, bool, String), BTreeSet<usize>> = BTreeMap::new();
        for k in self.installed_fonts(same) {
            for face in &self.file(k).faces {
                for name in names(face) {
                    named
                        .entry((face.variable, face.cff, name))
                        .or_default()
                        .insert(k);
                }
            }
        }
        let mut done: BTreeSet<Vec<usize>> = BTreeSet::new();
        let groups: Vec<BTreeSet<usize>> = named.into_values().filter(|g| g.len() > 1).collect();
        for group in groups {
            let mut group: Vec<usize> = group.into_iter().collect();
            if !done.insert(group.clone()) || group.iter().all(|&i| self.file(i).windows) {
                continue;
            }
            group.sort_by(|&a, &b| {
                newness(self.file(b))
                    .cmp(&newness(self.file(a)))
                    .then_with(|| self.rank(a).cmp(&self.rank(b)))
            });
            let mut choices = Vec::new();
            for &keep in group.iter().take(5) {
                let gone: Vec<usize> = group.iter().copied().filter(|&i| i != keep).collect();
                if !self.covered(same, &gone) {
                    continue;
                }
                let version = shown_version(&self.file(keep).faces[0]);
                let mut place = self.folder_words(keep);
                // Two files can share a version number and a folder.
                let shared = group.iter().any(|&j| {
                    j != keep
                        && shown_version(&self.file(j).faces[0]) == version
                        && self.folder_words(j) == place
                });
                if shared {
                    place = format!("{} in {place}", file_name(&self.file(keep).path));
                }
                let label = if !version.is_empty() {
                    format!("Keep version {version} ({place})")
                } else if shared {
                    format!("Keep {place}")
                } else {
                    format!("Keep the copy in {place}")
                };
                choices.extend(self.replace(same, label, &gone, &[keep]));
            }
            let files: Vec<usize> = group.iter().flat_map(|&k| same.all(k)).collect();
            let note = self.brought_by(&files).or_else(|| {
                choices
                    .is_empty()
                    .then(|| "Neither can go alone: these files also hold other fonts.".to_string())
            });
            let title = self.title(group[0]);
            let mut hashes: Vec<&str> = group.iter().map(|&i| self.file(i).hash.as_str()).collect();
            hashes.sort_unstable();
            let handling = if choices.is_empty() {
                Handling::Report
            } else {
                Handling::Choose
            };
            self.add(
                format!("versions|{}", hashes.join(",")),
                Category::Versions,
                handling,
                title,
                "Different versions of one font are installed. Apps pick one of them, and you \
                 can’t tell which.",
                &files,
                choices,
                0,
                note,
            );
        }
    }

    /// Installed fonts by family, with those of their faces that belong to it.
    fn families(&self, same: &Same) -> BTreeMap<String, Vec<usize>> {
        let mut families: BTreeMap<String, Vec<usize>> = BTreeMap::new();
        for k in self.installed_fonts(same) {
            let mut seen = HashSet::new();
            for face in &self.file(k).faces {
                let family = norm(&face.family);
                if seen.insert(family.clone()) {
                    families.entry(family).or_default().push(k);
                }
            }
        }
        families
    }

    fn family_name(&self, i: usize, family: &str) -> String {
        self.file(i)
            .faces
            .iter()
            .find(|f| norm(&f.family) == family)
            .map_or_else(|| family.to_string(), |f| f.family.clone())
    }

    /// The styles of one family that a file holds, by a property of the face.
    fn styles(&self, i: usize, family: &str, wanted: impl Fn(&Face) -> bool) -> BTreeSet<String> {
        self.file(i)
            .faces
            .iter()
            .filter(|f| norm(&f.family) == family && wanted(f))
            .map(|f| norm(&f.style))
            .collect()
    }

    /// TrueType and OpenType (CFF) files of one family under the same names.
    fn formats(&mut self, same: &Same) {
        for (family, members) in self.families(same) {
            for variable in [false, true] {
                let of = |cff: bool| -> Vec<usize> {
                    members
                        .iter()
                        .copied()
                        .filter(|&i| {
                            !self
                                .styles(i, &family, |f| f.cff == cff && f.variable == variable)
                                .is_empty()
                        })
                        .collect()
                };
                let (truetype, opentype) = (of(false), of(true));
                let styles = |files: &[usize]| -> BTreeSet<String> {
                    files
                        .iter()
                        .flat_map(|&i| self.styles(i, &family, |f| f.variable == variable))
                        .collect()
                };
                let (tt, ot) = (styles(&truetype), styles(&opentype));
                let ours = |i: &usize| self.file(*i).windows;
                if tt.intersection(&ot).next().is_none()
                    || truetype.iter().chain(&opentype).all(ours)
                {
                    continue;
                }
                // Only the files that have a namesake on the other side go.
                let doubled = |files: &[usize], other: &BTreeSet<String>| -> Vec<usize> {
                    files
                        .iter()
                        .copied()
                        .filter(|&i| {
                            let mine = self.styles(i, &family, |f| f.variable == variable);
                            !mine.is_empty()
                                && mine.is_subset(other)
                                && self.file(i).faces.iter().all(|f| norm(&f.family) == family)
                        })
                        .collect()
                };
                let mut choices = Vec::new();
                for (label, stay, gone) in [
                    ("Keep the OpenType set", &opentype, doubled(&truetype, &ot)),
                    ("Keep the TrueType set", &truetype, doubled(&opentype, &tt)),
                ] {
                    if let Some(mut choice) = self.replace(same, label.into(), &gone, stay) {
                        // For each style that goes, one of the other kind
                        // has to stay.
                        choice.needs = styles(&gone)
                            .iter()
                            .map(|style| {
                                let having: Vec<usize> = stay
                                    .iter()
                                    .copied()
                                    .filter(|&i| {
                                        self.styles(i, &family, |f| f.variable == variable)
                                            .contains(style)
                                    })
                                    .collect();
                                self.copies(same, &having)
                            })
                            .collect();
                        choices.push(choice);
                    }
                }
                // Suggest the fuller set, and TrueType if neither is.
                let suggested = usize::from(choices.len() > 1 && tt.len() >= ot.len());
                let files: Vec<usize> = truetype
                    .iter()
                    .chain(&opentype)
                    .flat_map(|&k| same.all(k))
                    .collect::<BTreeSet<_>>()
                    .into_iter()
                    .collect();
                let note = self.brought_by(&files).or_else(|| {
                    (tt != ot && !choices.is_empty())
                        .then(|| "Styles that only one set has are left where they are.".to_string())
                });
                let title = self.family_name(truetype[0], &family);
                let handling = if choices.is_empty() {
                    Handling::Report
                } else {
                    Handling::Choose
                };
                self.add(
                    format!("formats|{family}|{variable}"),
                    Category::Clash,
                    handling,
                    title,
                    "This family is installed both as TrueType and as OpenType. They use the same \
                     names, so apps mix them up.",
                    &files,
                    choices,
                    suggested,
                    note,
                );
            }
        }
    }

    /// A variable font and separate styles under one family name.
    fn variable(&mut self, same: &Same) {
        for (family, members) in self.families(same) {
            let of = |variable: bool| -> Vec<usize> {
                members
                    .iter()
                    .copied()
                    .filter(|&i| !self.styles(i, &family, |f| f.variable == variable).is_empty())
                    .collect()
            };
            let (variables, statics) = (of(true), of(false));
            if variables.is_empty()
                || statics.is_empty()
                || variables.iter().chain(&statics).all(|&i| self.file(i).windows)
            {
                continue;
            }
            let slants = |files: &[usize]| -> BTreeSet<bool> {
                files
                    .iter()
                    .flat_map(|&i| &self.file(i).faces)
                    .filter(|f| norm(&f.family) == family)
                    .map(|f| f.italic)
                    .collect()
            };
            // A file can go if the other side has its slant, upright or italic.
            let spare = |files: &[usize], other: &BTreeSet<bool>| -> Vec<usize> {
                files
                    .iter()
                    .copied()
                    .filter(|&i| {
                        self.file(i)
                            .faces
                            .iter()
                            .all(|f| norm(&f.family) == family && other.contains(&f.italic))
                    })
                    .collect()
            };
            let mut choices = Vec::new();
            for (label, stay, gone) in [
                (
                    "Keep the separate styles",
                    &statics,
                    spare(&variables, &slants(&statics)),
                ),
                (
                    "Keep the variable font",
                    &variables,
                    spare(&statics, &slants(&variables)),
                ),
            ] {
                if let Some(mut choice) = self.replace(same, label.into(), &gone, stay) {
                    // For upright and italic alike, something has to stay.
                    choice.needs = slants(&gone)
                        .into_iter()
                        .map(|slant| {
                            let having: Vec<usize> = stay
                                .iter()
                                .copied()
                                .filter(|&i| slants(&[i]).contains(&slant))
                                .collect();
                            self.copies(same, &having)
                        })
                        .collect();
                    choices.push(choice);
                }
            }
            let few = statics.len() < 4;
            let suggested = usize::from(few && choices.len() > 1);
            let files: Vec<usize> = variables
                .iter()
                .chain(&statics)
                .flat_map(|&k| same.all(k))
                .collect::<BTreeSet<_>>()
                .into_iter()
                .collect();
            let note = self.brought_by(&files).or_else(|| {
                Some("A variable font may offer weights that the separate styles lack.".to_string())
            });
            let title = self.family_name(variables[0], &family);
            let handling = if choices.is_empty() {
                Handling::Report
            } else {
                Handling::Choose
            };
            self.add(
                format!("variable|{family}"),
                Category::Clash,
                handling,
                title,
                "This family is installed as a variable font and as separate styles under one \
                 name. Some apps show only one of the two.",
                &files,
                choices,
                suggested,
                note,
            );
        }
    }

    /// Files in a fonts folder that aren't installed.
    fn unused(&mut self, damaged: &HashSet<usize>, same: &Same) {
        let installed: Vec<usize> = self.installed_fonts(same);
        for i in 0..self.inv.files.len() {
            let file = self.file(i);
            if file.place == Place::Elsewhere
                || file.presence != Presence::Here
                || file.windows
                || self.installed(i)
                || damaged.contains(&i)
                || !FONT_FILES.contains(&extension(&file.path).as_str())
            {
                continue;
            }
            // Identical to an installed font: already listed as a spare copy.
            if let Some(&keep) = same.stands.get(&i) {
                if installed.contains(&keep) {
                    continue;
                }
            }
            let namesake = file
                .faces
                .iter()
                .find_map(|face| self.namesake(same, face, &[i]));
            let key = path_key(&file.path);
            let title = self.title(i);
            match namesake {
                Some(other) if self.covered(same, &[i]) => {
                    let choice =
                        self.choice("Move it to quarantine".into(), self.remove(i, None));
                    let note = self.brought_by(&[i]);
                    self.add(
                        format!("unused|{key}"),
                        Category::Unused,
                        Handling::Choose,
                        title,
                        "A different copy of an installed font lies in a fonts folder. Windows \
                         doesn’t use it.",
                        &[i, other],
                        vec![choice],
                        0,
                        note,
                    );
                }
                _ => self.add(
                    format!("unmatched|{key}"),
                    Category::Unmatched,
                    Handling::Report,
                    title,
                    "This file is in a fonts folder but isn’t installed, and no installed font \
                     replaces it. Nothing is done with it.",
                    &[i],
                    Vec::new(),
                    0,
                    None,
                ),
            }
        }
    }

    /// Installed from a place that may not be there tomorrow.
    fn fragile(&mut self, same: &Same) {
        for i in 0..self.inv.files.len() {
            let file = self.file(i);
            let Some(why) = file.fragile else { continue };
            if !self.installed(i)
                || same.spare(i)
                || file.windows
                || matches!(file.presence, Presence::Missing)
            {
                continue;
            }
            let mut choices = Vec::new();
            if matches!(file.presence, Presence::Here | Presence::Online) {
                let name = self.best_entry(i).map(|e| e.name.clone()).unwrap_or_default();
                // The font stays installed, from somewhere else: nothing is
                // dropped, but the file has to be there to be copied.
                let mut adopt = Removal::default();
                adopt.ops.push(Op::Adopt {
                    from: file.path.clone(),
                    name: name.clone(),
                });
                adopt.lines.push(format!(
                    "Copy {} into your fonts folder and install it from there",
                    file_name(&file.path)
                ));
                for entry in &self.uses[i] {
                    // The new entry takes the place of one with the same name.
                    if entry.hive == Hive::Account && entry.name == name {
                        continue;
                    }
                    adopt.ops.push(Op::Unregister {
                        hive: entry.hive,
                        name: entry.name.clone(),
                        data: entry.data.clone(),
                    });
                    adopt.lines.push(format!(
                        "Take “{}” off {}",
                        entry.name,
                        hive_words(entry.hive)
                    ));
                }
                let mut choice = self.choice("Copy it into your fonts folder".into(), adopt);
                choice.needs = vec![vec![file.path.clone()]];
                choices.push(choice);
            }
            choices.push(self.choice("Uninstall it".into(), self.remove(i, None)));
            let explain = match why {
                Fragile::Network => "This font is installed from a network drive. It disappears whenever the network does.",
                Fragile::Removable => "This font is installed from a removable drive. It disappears when the drive does.",
                Fragile::Downloads => "This font is installed from your Downloads folder. Tidying that folder would remove it.",
                Fragile::Temporary => "This font is installed from a folder for temporary files, which get cleared.",
                Fragile::Online => "This font’s file is kept online only, so Windows can’t count on it.",
                Fragile::NoDrive => "This font is installed from a drive that isn’t connected.",
            };
            let title = if file.faces.is_empty() {
                self.uses[i][0].name.clone()
            } else {
                self.title(i)
            };
            let note = self.brought_by(&[i]);
            self.add(
                format!("fragile|{}", path_key(&file.path)),
                Category::Fragile,
                Handling::Choose,
                title,
                explain,
                &[i],
                choices,
                0,
                note,
            );
        }
    }

    fn not_loaded(&mut self, same: &Same) {
        let Some(loaded) = &self.inv.loaded else {
            return;
        };
        // Windows cuts family names off after 31 characters.
        let short = |name: &str| -> String {
            let units: Vec<u16> = name.encode_utf16().take(31).collect();
            String::from_utf16_lossy(&units)
        };
        for i in 0..self.inv.files.len() {
            let file = self.file(i);
            if !self.installed(i)
                || same.spare(i)
                || file.windows
                || file.presence != Presence::Here
                || file.fragile.is_some()
                || file.faces.is_empty()
                || !FONT_FILES.contains(&extension(&file.path).as_str())
            {
                continue;
            }
            let known = file.faces.iter().any(|face| {
                face.listed_as
                    .iter()
                    .chain([&face.family])
                    .any(|name| loaded.contains(&short(&name.to_lowercase())))
            });
            if known {
                continue;
            }
            let entries = self.uses[i]
                .iter()
                .map(|e| (e.hive, e.name.clone(), e.data.clone()))
                .collect();
            let ops = vec![Op::TryLoad {
                path: file.path.clone(),
                entries,
            }];
            let lines = vec![format!(
                "Try to load {}; uninstall it only if Windows refuses",
                file_name(&file.path)
            )];
            let attempt = Removal {
                ops,
                lines,
                drops: Vec::new(),
            };
            let choice = self.choice("Try loading it".into(), attempt);
            let title = self.title(i);
            let note = self.brought_by(&[i]);
            self.add(
                format!("notloaded|{}", path_key(&file.path)),
                Category::NotLoaded,
                Handling::Choose,
                title,
                "This font is on the list, but Windows hasn’t loaded it, so apps don’t show it.",
                &[i],
                vec![choice],
                0,
                note,
            );
        }
    }

    fn substitutions(&mut self) {
        for substitute in &self.inv.substitutes {
            let (from, to) = (&substitute.from, &substitute.to);
            if !substitute.link && !rules::replaces(from, to) {
                continue;
            }
            let (title, explain) = if substitute.link {
                (
                    format!("{from} borrows from {to}"),
                    "Windows takes missing characters of one font from another, which did not \
                     come with Windows. Nothing is changed here.",
                )
            } else {
                (
                    format!("{from} is shown as {to}"),
                    "Windows shows another font in place of this one. Nothing is changed here.",
                )
            };
            self.findings.push(Finding {
                key: format!("sub|{}|{}", from.to_lowercase(), to.to_lowercase()),
                category: Category::Substitution,
                handling: Handling::Report,
                title,
                explain: explain.to_string(),
                files: Vec::new(),
                choices: Vec::new(),
                suggested: 0,
                checked: false,
                note: None,
            });
        }
    }

    fn old_formats(&mut self) {
        let old: Vec<usize> = (0..self.inv.files.len())
            .filter(|&i| {
                let file = self.file(i);
                !file.windows
                    && file.presence == Presence::Here
                    && OLD_FORMATS.contains(&extension(&file.path).as_str())
            })
            .collect();
        if old.is_empty() && self.inv.type1.is_empty() {
            return;
        }
        let note = (!self.inv.type1.is_empty())
            .then(|| format!("PostScript Type 1: {}", self.inv.type1.join(", ")));
        self.add(
            "oldformats".into(),
            Category::OldFormat,
            Handling::Report,
            "Old kinds of fonts".into(),
            "PostScript Type 1 and bitmap fonts, which many apps no longer use. Nothing is changed \
             here.",
            &old,
            Vec::new(),
            0,
            note,
        );
    }
}

/// Doubles in a folder of your own: identical files, and one font in several
/// versions. Each group lists positions in `files`.
pub fn duplicates(files: &[FontFile]) -> Vec<(bool, Vec<usize>)> {
    let mut by_hash: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for (i, file) in files.iter().enumerate() {
        if !file.faces.is_empty() && !file.hash.is_empty() {
            by_hash.entry(&file.hash).or_default().push(i);
        }
    }
    let mut groups: Vec<(bool, Vec<usize>)> = by_hash
        .values()
        .filter(|set| set.len() > 1)
        .map(|set| (true, set.clone()))
        .collect();
    // One of each, to compare the versions.
    let mut named: BTreeMap<(bool, bool, String), BTreeSet<usize>> = BTreeMap::new();
    for set in by_hash.values() {
        let i = set[0];
        for face in &files[i].faces {
            for name in names(face) {
                named
                    .entry((face.variable, face.cff, name))
                    .or_default()
                    .insert(i);
            }
        }
    }
    let mut done: BTreeSet<Vec<usize>> = BTreeSet::new();
    for group in named.into_values().filter(|g| g.len() > 1) {
        let mut group: Vec<usize> = group.into_iter().collect();
        if done.insert(group.clone()) {
            group.sort_by_key(|&i| std::cmp::Reverse(newness(&files[i])));
            groups.push((false, group));
        }
    }
    groups
}
