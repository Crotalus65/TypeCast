//! The font cleaner: finds installed fonts that are broken, doubled or in
//! each other's way, and fixes what you pick, with a way back.
pub mod analyze;
pub mod apply;
pub mod commands;
pub mod fontinfo;
pub mod helper;
pub mod model;
pub mod rules;
pub mod windows;
