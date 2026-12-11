use crate::MAX_ITEM_BYTES;
use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub name: String,
    /// Empty when the clipboard contains only an affixed magic name.
    pub base: String,
    pub rarity: String,
    pub item_class: String,
    pub properties: Vec<String>,
    pub requirements: Vec<String>,
    pub modifiers: Vec<String>,
    pub flags: Vec<String>,
    pub slots: Vec<String>,
}

/// Preserve displayed values and modifier text; do not interpret them as stats.
pub fn parse_item(text: &str) -> Result<Item, String> {
    if text.len() > MAX_ITEM_BYTES {
        return Err(format!("Copied item exceeds {MAX_ITEM_BYTES} bytes."));
    }
    let lines: Vec<_> = text
        .strip_prefix('\u{feff}')
        .unwrap_or(text)
        .lines()
        .filter(|line| !line.trim_matches([' ', '\t']).is_empty())
        .collect();
    if lines.iter().any(|line| {
        line.chars().any(|c| {
            (c.is_control() && c != '\t')
                || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
    }) {
        return Err("Copied item contains unsupported control characters.".into());
    }

    let mut sections = lines.split(|line| line.trim() == "--------");
    let Some([class, rarity, names @ ..]) = sections.next() else {
        return Err("Expected English Path of Exile 2 item text copied in game.".into());
    };
    let item_class = class
        .trim()
        .strip_prefix("Item Class:")
        .ok_or("Expected an English Item Class header.")?
        .trim();
    let slots = item_slots(item_class).ok_or("Unsupported equipment item class.")?;
    let rarity = rarity.trim().strip_prefix("Rarity:").map(str::trim);
    let Some(rarity @ ("Normal" | "Magic" | "Rare" | "Unique")) = rarity else {
        return Err("Expected Normal, Magic, Rare or Unique item rarity.".into());
    };
    if !matches!(names, [_] | [_, _])
        || names
            .iter()
            .any(|line| line.trim().is_empty() || line.contains(':') || is_flag(line.trim()))
    {
        return Err("Expected an item name and base in the copied header.".into());
    }

    let mut properties = Vec::new();
    let mut requirements = Vec::new();
    let mut modifiers = Vec::new();
    let mut flags = Vec::new();
    let mut has_level = false;
    let mut has_unique_mods = false;
    for section in sections {
        let Some(first) = section.first().map(|line| line.trim()) else {
            return Err("Copied item has an empty section.".into());
        };
        if section.iter().any(|line| {
            let line = line.trim_start();
            line.starts_with("Item Class:") || line.starts_with("Rarity:")
        }) {
            return Err("Copy only one item at a time.".into());
        }
        if let Some(level) = first.strip_prefix("Item Level:") {
            let level = level.trim();
            if has_level
                || section.len() != 1
                || level.parse::<u32>().is_err()
                || !level.bytes().all(|b| b.is_ascii_digit())
            {
                return Err("Expected a single numeric Item Level section.".into());
            }
            has_level = true;
            properties.push(section[0].to_owned());
            continue;
        }
        if section
            .iter()
            .any(|line| line.trim_start().starts_with("Item Level:"))
        {
            return Err("Item Level must be in its own section.".into());
        }
        if section.iter().all(|line| is_flag(line.trim())) {
            flags.extend(section.iter().map(|line| line.trim().to_owned()));
            continue;
        }
        if let Some(rest) = first.strip_prefix("Requires:") {
            if has_level || !requirements.is_empty() || section.len() != 1 || rest.trim().is_empty()
            {
                return Err("Malformed Requires section.".into());
            }
            requirements.push(section[0].to_owned());
        } else if first == "Requirements:" {
            if has_level
                || !requirements.is_empty()
                || section.len() == 1
                || !section[1..].iter().all(|line| {
                    line.split_once(':').is_some_and(|(key, value)| {
                        matches!(key.trim(), "Level" | "Str" | "Dex" | "Int")
                            && !value.trim().is_empty()
                    })
                })
            {
                return Err("Malformed Requirements section.".into());
            }
            requirements.extend(section[1..].iter().map(|line| (*line).to_owned()));
        } else if !has_level {
            properties.extend(section.iter().map(|line| (*line).to_owned()));
        } else {
            // Unique flavour follows the main modifier block. Do not drop
            // subsequent blocks with modifier headers or clipboard tags.
            if rarity == "Unique" && !section.iter().any(|line| is_tagged_mod(line.trim())) {
                if has_unique_mods {
                    continue;
                }
                has_unique_mods = true;
            } else if rarity == "Unique" && first.starts_with("{ Unique Modifier") {
                has_unique_mods = true;
            }
            modifiers.extend(section.iter().map(|line| (*line).to_owned()));
        }
    }
    if !has_level {
        return Err("Copied equipment is missing its Item Level section.".into());
    }

    let unidentified = flags.iter().any(|flag| flag == "Unidentified");
    let (name, base) = match (rarity, names, unidentified) {
        ("Rare" | "Unique", [name, base], false) => (name.trim(), base.trim()),
        ("Rare" | "Unique" | "Magic", [base], true) | ("Normal", [base], false) => {
            (base.trim(), base.trim())
        }
        ("Magic", [name], false) => (name.trim(), ""),
        _ => return Err("Item name and base do not match the copied rarity.".into()),
    };

    Ok(Item {
        name: name.to_owned(),
        base: base.to_owned(),
        rarity: rarity.to_owned(),
        item_class: item_class.to_owned(),
        properties,
        requirements,
        modifiers,
        flags,
        slots: slots.iter().map(|slot| (*slot).to_owned()).collect(),
    })
}

fn is_flag(line: &str) -> bool {
    matches!(
        line,
        "Unidentified"
            | "Corrupted"
            | "Twice Corrupted"
            | "Mirrored"
            | "Fractured Item"
            | "Split"
            | "Unmodifiable"
    )
}

fn is_tagged_mod(line: &str) -> bool {
    line.starts_with('{')
        || [
            " (implicit)",
            " (enchant)",
            " (rune)",
            " (augment)",
            " (fractured)",
            " (desecrated)",
            " (crafted)",
        ]
        .into_iter()
        .any(|suffix| line.ends_with(suffix))
}

// Candidates for a single item, not a check of a whole loadout. See items.json.
fn item_slots(item_class: &str) -> Option<&'static [&'static str]> {
    Some(match item_class {
        "One Hand Axes" | "One Hand Maces" | "One Hand Swords" | "Daggers" | "Claws"
        | "Sceptres" => &["Weapon", "Offhand"],
        "Two Hand Axes" | "Two Hand Maces" | "Two Hand Swords" | "Flails" | "Quarterstaves"
        | "Spears" | "Talismans" | "Bows" | "Crossbows" | "Wands" | "Staves" | "Traps" => {
            &["Weapon"]
        }
        "Shields" | "Tower Shields" | "Crest Shields" | "Targes" | "Bucklers" | "Foci"
        | "Quivers" => &["Offhand"],
        "Helmets" => &["Helm"],
        "Body Armours" => &["BodyArmour"],
        "Gloves" => &["Gloves"],
        "Boots" => &["Boots"],
        "Amulets" => &["Amulet"],
        "Rings" => &["Ring1", "Ring2"],
        "Belts" => &["Belt"],
        "Life Flasks" => &["Flask1"],
        "Mana Flasks" => &["Flask2"],
        "Charms" => &["Charm1", "Charm2", "Charm3"],
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // In-game Ctrl+C sample: https://www.pathofexile.com/forum/view-thread/3753678#p26069122
    const RING: &str = "Item Class: Rings\nRarity: Rare\nWrath Eye\nPrismatic Ring\n--------\nQuality (Cold Modifiers): +6% (augmented)\n--------\nRequires: Level 56\n--------\nItem Level: 75\n--------\n+10% to all Elemental Resistances (implicit)\n--------\nAdds 3 to 6 Physical Damage to Attacks\nAdds 9 to 18 Cold damage to Attacks\n10% increased Cold Damage\n+15% to all Elemental Resistances\n+39% to Cold Resistance\n+35% to Lightning Resistance";

    #[test]
    fn parses_real_copied_ring_with_windows_line_endings() {
        let item = parse_item(&RING.replace('\n', "\r\n")).unwrap();
        assert_eq!(item.name, "Wrath Eye");
        assert_eq!(item.base, "Prismatic Ring");
        assert_eq!(item.rarity, "Rare");
        assert_eq!(item.item_class, "Rings");
        assert_eq!(item.slots, ["Ring1", "Ring2"]);
        assert_eq!(
            item.properties,
            [
                "Quality (Cold Modifiers): +6% (augmented)",
                "Item Level: 75"
            ]
        );
        assert_eq!(item.requirements, ["Requires: Level 56"]);
        assert_eq!(
            item.modifiers,
            [
                "+10% to all Elemental Resistances (implicit)",
                "Adds 3 to 6 Physical Damage to Attacks",
                "Adds 9 to 18 Cold damage to Attacks",
                "10% increased Cold Damage",
                "+15% to all Elemental Resistances",
                "+39% to Cold Resistance",
                "+35% to Lightning Resistance",
            ]
        );
    }

    #[test]
    fn keeps_advanced_ranges_and_condition_lines_without_resolving_magic_base() {
        let text = "Item Class: Wands\nRarity: Magic\nConducting Attuned Wand\n--------\nRequirements:\nLevel: 20\nInt: 36 (unmet)\n--------\nItem Level: 23\n--------\n{ Prefix Modifier \"Conducting\" (Tier: 4) — Lightning }\n18(15-19)% increased Lightning Damage while on Full Mana\n  (Full Mana means you have maximum unreserved Mana)\n\n--------\nCorrupted";
        let item = parse_item(text).unwrap();
        assert_eq!(item.name, "Conducting Attuned Wand");
        assert!(item.base.is_empty());
        assert_eq!(item.slots, ["Weapon"]);
        assert_eq!(item.requirements, ["Level: 20", "Int: 36 (unmet)"]);
        assert_eq!(
            item.modifiers,
            [
                "{ Prefix Modifier \"Conducting\" (Tier: 4) — Lightning }",
                "18(15-19)% increased Lightning Damage while on Full Mana",
                "  (Full Mana means you have maximum unreserved Mana)",
            ]
        );
        assert_eq!(item.flags, ["Corrupted"]);
    }

    #[test]
    fn unidentified_item_uses_visible_base_and_preserves_flags() {
        let item = parse_item("Item Class: Crest Shields\nRarity: Rare\nSeer Crest Shield\n--------\nChance to Block: 25%\n--------\nItem Level: 51\n--------\nUnidentified\n--------\nCorrupted").unwrap();
        assert_eq!(item.name, "Seer Crest Shield");
        assert_eq!(item.base, "Seer Crest Shield");
        assert_eq!(item.flags, ["Unidentified", "Corrupted"]);
        assert_eq!(item.slots, ["Offhand"]);
    }

    #[test]
    fn unique_flavour_is_not_a_modifier_but_rune_and_conditional_text_are() {
        let item = parse_item("Item Class: Helmets\nRarity: Unique\nWings of Caelyn\nRusted Greathelm\n--------\nSockets: S\n--------\nItem Level: 65\n--------\n+12% to Fire Resistance (rune)\n--------\nGain 1 Rage on Melee Hit\nEvery Rage also grants 1% increased Stun Threshold\n--------\nThe older brother retained calm in the midst of fury.\n--------\nCorrupted").unwrap();
        assert_eq!(item.slots, ["Helm"]);
        assert_eq!(item.properties, ["Sockets: S", "Item Level: 65"]);
        assert_eq!(
            item.modifiers,
            [
                "+12% to Fire Resistance (rune)",
                "Gain 1 Rage on Melee Hit",
                "Every Rage also grants 1% increased Stun Threshold"
            ]
        );
    }

    #[test]
    fn restricts_hand_and_flask_candidates_and_excludes_other_item_types() {
        for (class, base, slots) in [
            ("Daggers", "Stone Dagger", &["Weapon", "Offhand"][..]),
            ("Sceptres", "Rattling Sceptre", &["Weapon", "Offhand"]),
            ("Spears", "War Spear", &["Weapon"]),
            ("Staves", "Ashen Staff", &["Weapon"]),
            ("Foci", "Twig Focus", &["Offhand"]),
            ("Quivers", "Broadhead Quiver", &["Offhand"]),
            ("Life Flasks", "Lesser Life Flask", &["Flask1"]),
            ("Mana Flasks", "Lesser Mana Flask", &["Flask2"]),
            ("Charms", "Silver Charm", &["Charm1", "Charm2", "Charm3"]),
        ] {
            let text =
                format!("Item Class: {class}\nRarity: Normal\n{base}\n--------\nItem Level: 8");
            assert_eq!(
                parse_item(&text).unwrap().slots.as_slice(),
                slots,
                "{class}"
            );
        }
        assert!(parse_item(
            "Item Class: Jewels\nRarity: Normal\nEmerald\n--------\nItem Level: 30"
        )
        .is_err());
    }

    #[test]
    fn rejects_non_item_truncated_combined_and_oversized_clipboard_text() {
        for text in [
            "",
            "Item Class: Rings\nRarity: Rare\nWrath Eye\n--------\nItem Level: 75",
            "Item Class: Rings\nRarity: Normal\nPrismatic Ring",
            "Item Class: Rings\nRarity: Normal\nPrismatic Ring\n--------\nItem Level: +80",
            "Item Class: Rings\nRarity: Normal\nPrismatic Ring\n--------\nItem Level: 80\nItem Level: 81",
            "Item Class: Rings\nRarity: Normal\nPrismatic Ring\n--------\nRequires: \n--------\nItem Level: 80",
            "Item Class: Rings\nRarity: Normal\nPrismatic Ring\n--------\nItem Level: 80\n--------\n\0",
            &format!("{RING}\n--------\n{RING}"),
            &format!("{RING}\n{}", "é".repeat(MAX_ITEM_BYTES / 2)),
        ] {
            assert!(parse_item(text).is_err());
        }
    }
}
