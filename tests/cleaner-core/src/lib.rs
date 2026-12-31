// The cleaner's judgement, exercised against made-up inventories. Nothing on the
// computer is read or changed.
#![allow(dead_code)]
#[cfg(test)]
#[path = "../../../src-tauri/src/names.rs"]
mod names;
#[cfg(test)]
#[path = "../../../src-tauri/src/cleaner"]
mod cleaner {
    pub mod analyze;
    pub mod apply;
    pub mod fontinfo;
    pub mod model;
    pub mod rules;
}
#[cfg(test)]
mod analyze_tests;
#[cfg(test)]
mod apply_tests;
