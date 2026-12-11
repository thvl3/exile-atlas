mod build;
mod changes;
mod compare;
mod item;
mod pob;

pub use build::*;
pub use changes::*;
pub use compare::*;
pub use item::*;
pub use pob::*;

use atlas_core::Progress;

pub const MAX_BUILD_BYTES: usize = 262_144;
pub const MAX_ITEM_BYTES: usize = 16_384;
pub const SLOTS: &[&str] = &[
    "Weapon",
    "Offhand",
    "Helm",
    "BodyArmour",
    "Gloves",
    "Boots",
    "Amulet",
    "Ring1",
    "Ring2",
    "Belt",
    "Flask1",
    "Flask2",
    "Charm1",
    "Charm2",
    "Charm3",
];

/// The desktop and assistant both consume the same versioned, validated inputs.
/// Keep the source text for explicit replacement and lossless undo.
pub fn validate_imports(progress: &Progress) -> Result<(), String> {
    if let Some(source) = &progress.target {
        parse_build(source)?;
    }
    for (slot, source) in &progress.equipment {
        if !SLOTS.contains(&slot.as_str()) {
            return Err(format!("Unknown equipment slot: {slot}"));
        }
        let item = parse_item(source).map_err(|e| format!("{slot}: {e}"))?;
        if !item.slots.contains(slot) {
            return Err(format!("{} cannot be tracked in {slot}", item.name));
        }
    }
    Ok(())
}
