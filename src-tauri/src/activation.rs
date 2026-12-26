//! Local Windows activation. Existing registrations survive restart.
//! The program never rescans the registry to reload unrelated applications' fonts.
use crate::{
    font_types::{FontFace, FontSource},
    registry,
    store::AppState,
};
use std::collections::HashSet;
pub fn probe() -> HashSet<String> {
    registry::registered_paths()
}
pub fn is_active(probe: &HashSet<String>, face: &FontFace) -> bool {
    face.source == FontSource::System || probe.contains(&registry::normalize(&face.path))
}
fn mark(state: &mut AppState, path: &str, deactivated: bool) {
    if deactivated {
        state.deactivated.insert(path.to_string());
    } else {
        state.deactivated.remove(path);
    }
}

pub fn sync(state: &mut AppState, path: &str, active: bool) -> Result<(), String> {
    crate::local::check(path)?;
    crate::synced::guard(state, path)?;
    if !crate::parser::is_font_file(std::path::Path::new(path)) {
        return Err("Choose a font file.".into());
    }
    if crate::parser::is_web_path(std::path::Path::new(path)) {
        return Err(format!(
            "Local web fonts are available for preview only: {path}"
        ));
    }
    let was_deactivated = state.deactivated.contains(path);
    mark(state, path, !active);
    let result = apply(state, path, active);
    crate::diag::activation(path, active, &result);
    if result.is_err() {
        mark(state, path, was_deactivated);
    }
    result
}

#[derive(Default)]
pub struct Batch {
    pub done: Vec<String>,
    pub failed: Vec<String>,
}

pub fn sync_many(state: &mut AppState, paths: &[String], active: bool) -> Batch {
    let _batch = registry::batch();
    let mut batch = Batch::default();
    for path in paths {
        match sync(state, path, active) {
            Ok(()) => batch.done.push(path.clone()),
            Err(e) => batch.failed.push(e),
        }
    }
    batch
}
pub fn batch_error(failed: &[String], total: usize) -> Result<(), String> {
    match failed {
        [] => Ok(()),
        [only] if total == 1 => Err(only.clone()),
        [first, ..] => Err(format!("{} of {total} fonts failed: {first}", failed.len())),
    }
}

fn apply(state: &mut AppState, path: &str, active: bool) -> Result<(), String> {
    if active {
        if !registry::user_entries_for(path).is_empty() || registry::is_machine_registered(path) {
            return Ok(());
        }
        let loaded = registry::add_font_resource(path);
        crate::diag::log(&format!("windows: GDI loaded {loaded} font(s) from {path}"));
        if loaded == 0 {
            return Err(format!("Windows couldn't load this font file: {path}"));
        }

        let remembered = state
            .registry_backup
            .iter()
            .find(|(_, v)| v.as_str() == path)
            .map(|(k, _)| k.clone());
        let name = match remembered {
            Some(name) => registry::unique_user_name(&name, path),
            None => registry::unique_user_name(&registry::value_name_for(path), path),
        };
        let existing = registry::user_entries_for(path);
        if existing.is_empty() {
            if let Err(e) = registry::set_user_entry(&name, path) {
                registry::remove_font_resource(path);
                return Err(e);
            }
            crate::diag::log(&format!("windows: registry value \"{name}\" written"));
        } else {
            crate::diag::log(&format!(
                "windows: already registered as \"{}\"",
                existing.join("\", \"")
            ));
        }
        state.registry_backup.remove(&name);
    } else {
        if registry::is_machine_registered(path) {
            return Err(format!(
                "this font is installed for all users; deactivating it needs administrator rights: {path}"
            ));
        }

        let names = registry::user_entries_for(path);
        if names.is_empty() {
            return Ok(());
        }
        for name in &names {
            registry::delete_user_entry(name)?;
        }
        if let Some(first) = names.into_iter().next() {
            state.registry_backup.insert(first, path.to_string());
        }
        registry::remove_font_resource(path);
    }
    registry::broadcast_font_change();
    Ok(())
}
