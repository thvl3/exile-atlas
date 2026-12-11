use super::{PobGem, PobGroup, PobItem, PobSnapshot, MAX_POB_BYTES};
use atlas_core::NodeId;
use quick_xml::events::{BytesStart, Event};
use quick_xml::{Reader, XmlVersion};
use std::borrow::Cow;
use std::collections::BTreeMap;

const MALFORMED: &str = "Malformed Path of Building XML.";
const UNSAFE: &str = "The Path of Building save contains unsupported text.";
const LIMIT: &str = "The Path of Building save exceeds a parser limit.";
const MAX_DEPTH: usize = 32;
const MAX_ELEMENTS: usize = 65_536;
const MAX_ATTRIBUTES: usize = 128;
const MAX_ATTRIBUTE_BYTES: usize = 128 * 1024;
const MAX_NODES: usize = 8192;
const MAX_ITEM_TEXT: usize = 32 * 1024;
const MAX_ITEM_LINES: usize = 512;
const MAX_GROUPS: usize = 256;
const MAX_GEMS: usize = 64;
const MAX_STATS: usize = 512;

type Parsed<T> = Result<T, &'static str>;

/// Read a Path of Building Community PoE2 save, without retaining its source XML.
pub fn parse_pob(xml: &str) -> Result<PobSnapshot, String> {
    parse(xml).map_err(str::to_owned)
}

fn parse(xml: &str) -> Parsed<PobSnapshot> {
    let root = document(xml)?;
    let build = root
        .one("Build")?
        .ok_or("The save is missing its Build section.")?;
    let class_name = display(
        &build
            .attr("className")
            .ok_or("The save has no character class.")?,
        64,
    )?
    .ok_or("The save has no character class.")?
    .to_owned();
    let ascendancy = match build.attr("ascendClassName").as_deref() {
        Some(raw) if !raw.eq_ignore_ascii_case("none") && raw != "nil" => {
            display(raw, 64)?.map(str::to_owned)
        }
        _ => None,
    };
    let level = build
        .number("level")?
        .filter(|level| (1..=100).contains(level))
        .ok_or("The save has no valid character level.")?;
    let mut snapshot = PobSnapshot {
        class_name,
        ascendancy,
        level,
        auto_level: build.flag("characterLevelAutoMode")?.unwrap_or(false),
        ..PobSnapshot::default()
    };

    let spec = match (root.one("Tree")?, root.one("Spec")?) {
        (Some(tree), None) => tree.children("Spec").nth(
            tree.number::<usize>("activeSpec")?
                .unwrap_or(1)
                .checked_sub(1)
                .ok_or("The active passive tree is missing from the save.")?,
        ),
        (None, Some(spec)) => Some(spec), // Older single-spec saves.
        (None, None) => None,
        (Some(_), Some(_)) => return Err(MALFORMED),
    }
    .ok_or("The active passive tree is missing from the save.")?;
    parse_spec(spec, &mut snapshot)?;
    parse_stats(build, &mut snapshot)?;
    let equipment = parse_equipment(root.one("Items")?, &mut snapshot)?;
    parse_skills(root.one("Skills")?, &equipment, &mut snapshot)?;
    Ok(snapshot)
}

// Only retain the small portion of the XML whose schema we interpret. Unknown
// sections still have their structure and entity references validated.
struct Element<'a> {
    start: BytesStart<'a>,
    children: Vec<Element<'a>>,
    text: String,
}

impl Element<'_> {
    fn name(&self) -> &str {
        self.start.name().into_inner()
    }

    fn children<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Self> {
        self.children
            .iter()
            .filter(move |child| child.name() == name)
    }

    fn one<'a>(&'a self, name: &'a str) -> Parsed<Option<&'a Self>> {
        let mut matches = self.children(name);
        let first = matches.next();
        if matches.next().is_some() {
            return Err(MALFORMED);
        }
        Ok(first)
    }

    fn attr(&self, key: &str) -> Option<Cow<'_, str>> {
        // All attributes are checked once, including those we do not read.
        self.start
            .try_get_attribute(key)
            .ok()
            .flatten()
            .and_then(|attribute| attribute.normalized_value(XmlVersion::Implicit1_0).ok())
    }

    fn number<T: std::str::FromStr>(&self, key: &str) -> Parsed<Option<T>> {
        self.attr(key)
            .as_deref()
            .map(|raw| raw.parse().map_err(|_| MALFORMED))
            .transpose()
    }

    fn flag(&self, key: &str) -> Parsed<Option<bool>> {
        match self.attr(key).as_deref() {
            None | Some("nil") => Ok(None),
            Some("true") => Ok(Some(true)),
            Some("false") => Ok(Some(false)),
            _ => Err(MALFORMED),
        }
    }
}

fn keep(parent: &str, name: &str) -> bool {
    matches!(
        (parent, name),
        (
            "PathOfBuilding2",
            "Build" | "Tree" | "Spec" | "Items" | "Skills"
        ) | ("Build", "PlayerStat")
            | ("Tree", "Spec")
            | (
                "Spec",
                "WeaponSet1" | "WeaponSet2" | "WeaponSet3" | "Overrides"
            )
            | ("Overrides", "AttributeOverride" | "VariantOverride")
            | ("AttributeOverride", "other")
            | ("Items", "Item" | "ItemSet" | "Slot")
            | ("ItemSet", "Slot")
            | ("Skills", "SkillSet" | "Skill")
            | ("SkillSet", "Skill")
            | ("Skill", "Gem")
    )
}

fn document(xml: &str) -> Parsed<Element<'_>> {
    if xml.len() > MAX_POB_BYTES {
        return Err(LIMIT);
    }
    if !safe_xml_text(xml) {
        return Err(UNSAFE);
    }
    let mut reader = Reader::from_str(xml);
    reader.config_mut().check_comments = true;
    let mut stack: Vec<Option<Element<'_>>> = Vec::new();
    let mut root = None;
    let mut seen_event = false;
    let mut elements = 0;
    loop {
        let event = reader.read_event().map_err(|_| MALFORMED)?;
        match event {
            Event::Start(_) | Event::Empty(_) => {
                let empty = matches!(&event, Event::Empty(_));
                let (Event::Start(start) | Event::Empty(start)) = event else {
                    unreachable!()
                };
                elements += 1;
                if elements > MAX_ELEMENTS || stack.len() == MAX_DEPTH {
                    return Err(LIMIT);
                }
                let name = start.name().into_inner();
                if !xml_name(name) {
                    return Err(MALFORMED);
                }
                for (index, attribute) in start.attributes().enumerate() {
                    let attribute = attribute.map_err(|_| MALFORMED)?;
                    if index >= MAX_ATTRIBUTES || attribute.value.len() > MAX_ATTRIBUTE_BYTES {
                        return Err(LIMIT);
                    }
                    if !xml_name(attribute.key.into_inner()) || attribute.value.contains('<') {
                        return Err(MALFORMED);
                    }
                    let value = attribute
                        .normalized_value(XmlVersion::Implicit1_0)
                        .map_err(|_| MALFORMED)?;
                    if !safe_xml_text(&value) {
                        return Err(UNSAFE);
                    }
                }
                let retained = match stack.last() {
                    None => {
                        if root.is_some() {
                            return Err(MALFORMED);
                        }
                        if name != "PathOfBuilding2" {
                            return Err("Expected a Path of Building Community PoE2 save.");
                        }
                        true
                    }
                    Some(parent) => parent
                        .as_ref()
                        .is_some_and(|parent| keep(parent.name(), name)),
                };
                stack.push(retained.then(|| Element {
                    start,
                    children: Vec::new(),
                    text: String::new(),
                }));
                if empty {
                    close(&mut stack, &mut root)?;
                }
            }
            Event::End(end) => {
                if !xml_name(end.name().into_inner()) {
                    return Err(MALFORMED);
                }
                close(&mut stack, &mut root)?;
            }
            Event::Text(text) => {
                if text.contains("]]>") {
                    return Err(MALFORMED);
                }
                append_text(&mut stack, &text.xml10_content())?;
            }
            Event::CData(text) => {
                if stack.is_empty() {
                    return Err(MALFORMED);
                }
                append_text(&mut stack, &text.xml10_content())?;
            }
            Event::GeneralRef(reference) => {
                if stack.is_empty() {
                    return Err(MALFORMED);
                }
                let decoded =
                    if let Some(character) = reference.resolve_char_ref().map_err(|_| MALFORMED)? {
                        character
                    } else {
                        match reference.as_ref() {
                            "amp" => '&',
                            "lt" => '<',
                            "gt" => '>',
                            "quot" => '"',
                            "apos" => '\'',
                            _ => {
                                return Err(
                                    "The Path of Building save contains an unsupported XML entity.",
                                )
                            }
                        }
                    };
                let mut bytes = [0; 4];
                let text = decoded.encode_utf8(&mut bytes);
                if !safe_xml_text(text) {
                    return Err(UNSAFE);
                }
                append_text(&mut stack, text)?;
            }
            Event::Decl(decl) => {
                if seen_event {
                    return Err(MALFORMED);
                }
                let declaration = BytesStart::from_content(decl.as_ref(), 3);
                let mut attributes = declaration.attributes();
                let version = attributes.next().ok_or(MALFORMED)?.map_err(|_| MALFORMED)?;
                if version.key.into_inner() != "version" || version.value != "1.0" {
                    return Err(MALFORMED);
                }
                let mut standalone = false;
                for attribute in attributes {
                    let attribute = attribute.map_err(|_| MALFORMED)?;
                    match attribute.key.into_inner() {
                        "encoding"
                            if !standalone && attribute.value.eq_ignore_ascii_case("utf-8") => {}
                        "standalone" if matches!(attribute.value.as_ref(), "yes" | "no") => {
                            standalone = true
                        }
                        _ => return Err(MALFORMED),
                    }
                }
            }
            Event::DocType(_) | Event::PI(_) => {
                return Err("Document types and processing instructions are not supported in Path of Building saves.");
            }
            Event::Comment(_) => {}
            Event::Eof => break,
        }
        seen_event = true;
    }
    if !stack.is_empty() {
        return Err(MALFORMED);
    }
    root.ok_or("Expected a Path of Building Community PoE2 save.")
}

fn close<'a>(stack: &mut Vec<Option<Element<'a>>>, root: &mut Option<Element<'a>>) -> Parsed<()> {
    if let Some(element) = stack.pop().ok_or(MALFORMED)? {
        if let Some(parent) = stack.last_mut() {
            parent.as_mut().ok_or(MALFORMED)?.children.push(element);
        } else {
            *root = Some(element);
        }
    }
    Ok(())
}

fn append_text(stack: &mut [Option<Element<'_>>], text: &str) -> Parsed<()> {
    match stack.last_mut() {
        Some(Some(parent)) if parent.name() == "Item" => {
            if parent.text.len() + text.len() > MAX_ITEM_TEXT {
                return Err(LIMIT);
            }
            parent.text.push_str(text);
        }
        None | Some(Some(_))
            if !text
                .bytes()
                .all(|b| matches!(b, b' ' | b'\t' | b'\r' | b'\n')) =>
        {
            return Err(MALFORMED);
        }
        _ => {}
    }
    Ok(())
}

fn xml_name(name: &str) -> bool {
    let mut bytes = name.bytes();
    bytes
        .next()
        .is_some_and(|b| b.is_ascii_alphabetic() || b == b'_')
        && bytes.all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-' | b':'))
}

fn safe_xml_text(text: &str) -> bool {
    text.chars().all(|c| {
        (!c.is_control() || matches!(c, '\t' | '\r' | '\n'))
            && !matches!(c, '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}'
            | '\u{2066}'..='\u{2069}' | '\u{fffe}' | '\u{ffff}')
    })
}

fn display(text: &str, max: usize) -> Parsed<Option<&str>> {
    let text = text.trim();
    if text.len() > max {
        return Err(LIMIT);
    }
    if text.chars().any(char::is_control) || !item_text(text) {
        return Err(UNSAFE);
    }
    Ok((!text.is_empty()).then_some(text))
}

fn node_ids(raw: &str) -> impl Iterator<Item = Parsed<NodeId>> + '_ {
    raw.split(',')
        .take(if raw.trim().is_empty() {
            0
        } else {
            MAX_NODES + 1
        })
        .enumerate()
        .map(|(index, raw)| {
            if index >= MAX_NODES {
                return Err(LIMIT);
            }
            node_id(raw.trim()).map(NodeId)
        })
}

fn node_id(raw: &str) -> Parsed<u32> {
    if raw.is_empty() || !raw.bytes().all(|b| b.is_ascii_digit()) {
        return Err(MALFORMED);
    }
    raw.parse().map_err(|_| MALFORMED)
}

fn parse_spec(spec: &Element<'_>, snapshot: &mut PobSnapshot) -> Parsed<()> {
    if let Some(version) = spec.attr("treeVersion") {
        if version.len() > 32 {
            return Err(LIMIT);
        }
        if !version.is_empty() {
            if !version
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
            {
                return Err(MALFORMED);
            }
            snapshot.tree_version = Some(version.into_owned());
        }
    }
    let nodes = spec
        .attr("nodes")
        .ok_or("The active passive tree does not export a node list.")?;
    snapshot.nodes = node_ids(&nodes).collect::<Parsed<_>>()?;
    for set in ["WeaponSet1", "WeaponSet2", "WeaponSet3"] {
        if let Some(set) = spec.one(set)? {
            let nodes = set.attr("nodes").ok_or(MALFORMED)?;
            for node in node_ids(&nodes) {
                if snapshot.weapon_nodes.len() == MAX_NODES {
                    return Err(LIMIT);
                }
                snapshot.weapon_nodes.push(node?);
            }
        }
    }
    if let Some(effects) = spec.attr("masteryEffects") {
        let mut rest = effects.trim();
        while !rest.is_empty() {
            let (pair, after) = rest
                .strip_prefix('{')
                .and_then(|raw| raw.split_once('}'))
                .ok_or(MALFORMED)?;
            let (node, effect) = pair.split_once(',').ok_or(MALFORMED)?;
            choice(
                snapshot,
                node_id(node.trim())?,
                format!("Mastery {}", node_id(effect.trim())?),
            )?;
            rest = if after.trim().is_empty() {
                ""
            } else {
                let next = after
                    .trim_start()
                    .strip_prefix(',')
                    .ok_or(MALFORMED)?
                    .trim_start();
                if next.is_empty() {
                    return Err(MALFORMED);
                }
                next
            };
        }
    }
    if let Some(overrides) = spec.one("Overrides")? {
        for attribute in overrides.children("AttributeOverride") {
            for (key, label) in [
                ("strNodes", "Strength"),
                ("dexNodes", "Dexterity"),
                ("intNodes", "Intelligence"),
            ] {
                if let Some(raw) = attribute.attr(key) {
                    for node in node_ids(&raw) {
                        choice(snapshot, node?.0, label.to_owned())?;
                    }
                }
            }
            for other in attribute.children("other") {
                let id = other.number("id")?.ok_or(MALFORMED)?;
                let name = other.attr("dn").ok_or(MALFORMED)?;
                if let Some(name) = display(&name, 64)? {
                    choice(snapshot, id, name.to_owned())?;
                }
            }
        }
        for variant in overrides.children("VariantOverride") {
            let node = variant.number("nodeId")?.ok_or(MALFORMED)?;
            let effect = variant.number::<u32>("effectId")?.ok_or(MALFORMED)?;
            choice(snapshot, node, format!("Variant {effect}"))?;
        }
    }
    if snapshot.tree_version.is_none() {
        warn(
            snapshot,
            "The save did not identify its passive tree version.",
        );
    }
    Ok(())
}

fn choice(snapshot: &mut PobSnapshot, node: u32, effect: String) -> Parsed<()> {
    if snapshot.choices.len() == MAX_NODES {
        return Err(LIMIT);
    }
    if snapshot.choices.insert(node.to_string(), effect).is_some() {
        return Err(MALFORMED);
    }
    Ok(())
}

fn parse_stats(build: &Element<'_>, snapshot: &mut PobSnapshot) -> Parsed<()> {
    let mut skipped = false;
    for (index, stat) in build.children("PlayerStat").enumerate() {
        if index == MAX_STATS {
            return Err(LIMIT);
        }
        let name = stat.attr("stat").ok_or(MALFORMED)?;
        let raw = stat.attr("value").ok_or(MALFORMED)?;
        if name.len() > 96 || raw.len() > 64 {
            return Err(LIMIT);
        }
        if !name.split(':').all(|part| {
            part.bytes().next().is_some_and(|b| b.is_ascii_alphabetic())
                && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
        }) {
            return Err(MALFORMED);
        }
        match raw.parse::<f64>() {
            Ok(value) if value.is_finite() => {
                // PoB can export a display stat again in its extra stats list.
                snapshot.stats.entry(name.into_owned()).or_insert(value);
            }
            _ => skipped = true,
        }
    }
    if skipped {
        warn(
            snapshot,
            "Some saved PoB player stats were not finite numbers.",
        );
    }
    Ok(())
}

fn warn(snapshot: &mut PobSnapshot, message: &'static str) {
    if !snapshot.warnings.iter().any(|warning| warning == message) {
        snapshot.warnings.push(message.to_owned());
    }
}

fn active_set<'a, 'xml>(
    section: &'a Element<'xml>,
    selection: &str,
    tag: &'static str,
) -> Parsed<&'a Element<'xml>> {
    let id = section.number::<u32>(selection)?.unwrap_or(1);
    let mut sets = section.children(tag);
    let Some(first) = sets.next() else {
        return if id <= 1 {
            Ok(section)
        } else {
            Err("An active loadout is missing from the save.")
        };
    };
    let mut selected = None;
    for set in std::iter::once(first).chain(sets) {
        if set.number::<u32>("id")?.ok_or(MALFORMED)? == id && selected.replace(set).is_some() {
            return Err(MALFORMED);
        }
    }
    selected.ok_or("An active loadout is missing from the save.")
}

struct Equipment {
    active_weapon_set: u8,
    slots: BTreeMap<&'static str, bool>,
}

fn weapon_set(element: &Element<'_>) -> Parsed<Option<u8>> {
    if let Some(set) = element.number("weaponSet")? {
        return if (1..=3).contains(&set) {
            Ok(Some(set))
        } else {
            Err(MALFORMED)
        };
    }
    Ok(element
        .flag("useSecondWeaponSet")?
        .map(|second| if second { 2 } else { 1 }))
}

fn normalize_slot(raw: &str, active: u8) -> Option<(&'static str, Option<u8>)> {
    let (hand, set) = match raw {
        "Weapon 1" => (0, 1),
        "Weapon 2" => (1, 1),
        "Weapon 1 Swap" => (0, 2),
        "Weapon 2 Swap" => (1, 2),
        "Weapon 1 Set 3" => (0, 3),
        "Weapon 2 Set 3" => (1, 3),
        _ => {
            let slot = match raw {
                "Helmet" => "Helm",
                "Body Armour" => "BodyArmour",
                "Ring 1" => "Ring1",
                "Ring 2" => "Ring2",
                "Flask 1" => "Flask1",
                "Flask 2" => "Flask2",
                "Charm 1" => "Charm1",
                "Charm 2" => "Charm2",
                "Charm 3" => "Charm3",
                _ => crate::SLOTS.iter().copied().find(|slot| *slot == raw)?,
            };
            return Some((slot, None));
        }
    };
    let slots = if set == active {
        ["Weapon", "Offhand"]
    } else if set == 3 || (set == 2 && active == 3) {
        ["WeaponSwap2", "OffhandSwap2"]
    } else {
        ["WeaponSwap", "OffhandSwap"]
    };
    Some((slots[hand], Some(set)))
}

fn parse_equipment(items: Option<&Element<'_>>, snapshot: &mut PobSnapshot) -> Parsed<Equipment> {
    let mut equipment = Equipment {
        active_weapon_set: 1,
        slots: BTreeMap::new(),
    };
    let Some(items) = items else {
        return Ok(equipment);
    };
    let set = active_set(items, "activeItemSet", "ItemSet")?;
    equipment.active_weapon_set = weapon_set(set)?.or(weapon_set(items)?).unwrap_or(1);
    let mut by_id = BTreeMap::new();
    for item in items.children("Item") {
        let id = item
            .number::<u32>("id")?
            .filter(|id| *id > 0)
            .ok_or(MALFORMED)?;
        if by_id.insert(id, item).is_some() {
            return Err(MALFORMED);
        }
    }
    for slot in set.children("Slot") {
        let id = slot.number::<u32>("itemId")?.ok_or(MALFORMED)?;
        let name = slot.attr("name").ok_or(MALFORMED)?;
        let Some((slot, _)) = normalize_slot(&name, equipment.active_weapon_set) else {
            if id != 0 {
                warn(
                    snapshot,
                    "PoB has equipped items in slots Atlas does not track.",
                );
            }
            continue;
        };
        let item = by_id.get(&id);
        if equipment.slots.insert(slot, item.is_some()).is_some() {
            return Err(MALFORMED);
        }
        if let Some(item) = item {
            if let Some(item) = parse_item(item, slot)? {
                snapshot.items.push(item);
            } else {
                warn(
                    snapshot,
                    "Some equipped PoB item text could not be interpreted.",
                );
            }
        } else if id != 0 {
            warn(
                snapshot,
                "An equipped item reference was missing from the save.",
            );
        }
    }
    Ok(equipment)
}

fn parse_item(element: &Element<'_>, slot: &str) -> Parsed<Option<PobItem>> {
    let mut lines = element
        .text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .peekable();
    if lines.clone().count() > MAX_ITEM_LINES {
        return Err(LIMIT);
    }
    // PoB normally generates a compact format, but older imported items can have clipboard headers.
    let clipboard = lines
        .peek()
        .is_some_and(|line| line.starts_with("Item Class:"));
    if clipboard {
        lines.next();
    }
    let Some(rarity) = lines
        .next()
        .and_then(|line| line.strip_prefix("Rarity:"))
        .map(str::trim)
    else {
        return Ok(None);
    };
    let Some(rarity) = ["Normal", "Magic", "Rare", "Unique", "Relic"]
        .into_iter()
        .find(|known| known.eq_ignore_ascii_case(rarity))
    else {
        return Ok(None);
    };
    let Some(name) = lines
        .next()
        .filter(|line| item_title(line))
        .map(|line| display(line, 256))
        .transpose()?
        .flatten()
    else {
        return Ok(None);
    };
    let base = match rarity {
        "Rare" | "Unique" | "Relic" if lines.peek().is_some_and(|line| item_title(line)) => {
            display(lines.next().unwrap_or_default(), 256)?.unwrap_or_default()
        }
        // A single affixed magic name does not identify a base without the PoB item database.
        "Magic" => "",
        _ => name,
    };
    let mut item = PobItem {
        slot: slot.to_owned(),
        name: name.to_owned(),
        base: base.to_owned(),
        rarity: rarity.to_owned(),
        ..PobItem::default()
    };
    let mut mods = false;
    let mut variants = Variants::default();
    variants.selected[0] = element.number("variant")?;
    for (i, key) in [
        "variantAlt",
        "variantAlt2",
        "variantAlt3",
        "variantAlt4",
        "variantAlt5",
    ]
    .into_iter()
    .enumerate()
    {
        variants.selected[i + 1] = element.number(key)?;
    }
    // Variant selectors precede generated modifiers; a second scan is needed for
    // base properties tagged by variant, which precede other item metadata.
    for line in lines.clone() {
        variants.read(line)?;
    }
    for line in lines {
        if line == "--------" {
            continue;
        }
        if line.starts_with("Implicits:") {
            mods = true;
            continue;
        }
        let Some(line) = variants.visible(line) else {
            continue;
        };
        if line.is_empty() || !item_text(line) {
            continue;
        }
        if item_property(line) {
            if let Some(line) = display(line, 512)? {
                item.properties.push(line.to_owned());
            }
        } else if mods && !private_item_key(line) {
            if let Some(line) = display(line, 512)? {
                item.modifiers.push(line.to_owned());
            }
        }
        if clipboard && line.starts_with("Item Level:") {
            mods = true;
        }
    }
    Ok(Some(item))
}

fn item_title(line: &str) -> bool {
    !line.contains(':')
        && !line.starts_with('{')
        && line != "--------"
        && !item_flag(line)
        && item_text(line)
}

fn item_text(line: &str) -> bool {
    !line.contains(['<', '>', '\\']) && !line.contains("://") && !line.starts_with('/')
}

fn item_flag(line: &str) -> bool {
    matches!(
        line,
        "Corrupted"
            | "Twice Corrupted"
            | "Mirrored"
            | "Sanctified"
            | "Unidentified"
            | "Split"
            | "Fractured Item"
            | "Unmodifiable"
    )
}

fn item_property(line: &str) -> bool {
    item_flag(line)
        || line.starts_with("Requires Class ")
        || line.split_once(':').is_some_and(|(key, _)| {
            key.starts_with("Quality (")
                || matches!(
                    key,
                    "Item Level"
                        | "LevelReq"
                        | "Quality"
                        | "Sockets"
                        | "Rune"
                        | "Armour"
                        | "Evasion"
                        | "Evasion Rating"
                        | "Runic Ward"
                        | "Energy Shield"
                        | "Spirit"
                        | "Charm Slots"
                        | "Requires"
                        | "Requirements"
                        | "Level"
                        | "Str"
                        | "Dex"
                        | "Int"
                        | "Catalyst"
                        | "CatalystQuality"
                        | "Physical Damage"
                        | "Elemental Damage"
                        | "Chaos Damage"
                        | "Critical Hit Chance"
                        | "Attacks per Second"
                        | "Weapon Range"
                        | "Block Chance"
                        | "Chance to Block"
                        | "Radius"
                        | "Limited to"
                        | "Talisman Tier"
                        | "Charges per use"
                        | "Currently has"
                        | "Lasts"
                        | "Recovers"
                        | "Consumes"
                        | "Reload Time"
                        | "Stack Size"
                )
        })
}

fn private_item_key(line: &str) -> bool {
    line.split_once(':').is_some_and(|(key, _)| {
        let key = key.trim();
        key.ends_with(" ID")
            || key.ends_with(" Id")
            || key.ends_with(" URL")
            || key.starts_with("Selected ")
            || key.starts_with("Has Alt Variant")
            || matches!(
                key,
                "Note"
                    | "Notes"
                    | "League"
                    | "Source"
                    | "Account"
                    | "Character"
                    | "Prefix"
                    | "Suffix"
                    | "Crafted"
                    | "Unreleased"
                    | "Version"
                    | "Variant"
                    | "Base Variant"
                    | "Allow Duplicate Variants"
            )
    })
}

#[derive(Default)]
struct Variants {
    selected: [Option<u32>; 6],
    version: Option<u32>,
    base: Option<u32>,
    groups: BTreeMap<u32, u32>,
}

impl Variants {
    fn read(&mut self, line: &str) -> Parsed<()> {
        if let Some((key, value)) = line.split_once(": ") {
            match key {
                "Selected Variant" => self.selected[0] = Some(node_id(value)?),
                "Selected Alt Variant" => self.selected[1] = Some(node_id(value)?),
                "Selected Alt Variant Two" => self.selected[2] = Some(node_id(value)?),
                "Selected Alt Variant Three" => self.selected[3] = Some(node_id(value)?),
                "Selected Alt Variant Four" => self.selected[4] = Some(node_id(value)?),
                "Selected Alt Variant Five" => self.selected[5] = Some(node_id(value)?),
                "Selected Version" => self.version = Some(node_id(value)?),
                "Selected Base Variant" => self.base = Some(node_id(value)?),
                "Selected Variant Group" => {
                    let (group, variant) = value.split_once('=').ok_or(MALFORMED)?;
                    self.groups.insert(node_id(group)?, node_id(variant)?);
                }
                _ => {}
            }
        }
        Ok(())
    }

    fn visible<'a>(&self, mut line: &'a str) -> Option<&'a str> {
        let contains = |list: &str, id: u32| list.split(',').any(|n| n.parse() == Ok(id));
        let mut variants = None;
        let mut groups = None;
        while let Some((tag, rest)) = line.strip_prefix('{').and_then(|raw| raw.split_once('}')) {
            line = rest;
            match tag.split_once(':') {
                None if tag == "disabled" => return None,
                Some(("version", list)) if !self.version.is_some_and(|id| contains(list, id)) => {
                    return None
                }
                Some(("base", list)) if !self.base.is_some_and(|id| contains(list, id)) => {
                    return None
                }
                Some(("variant", list)) => variants = Some(list),
                Some(("group", list)) => groups = Some(list),
                _ => {}
            }
        }
        match (variants, groups) {
            (Some(list), Some(groups))
                if !self
                    .groups
                    .iter()
                    .any(|(&key, &id)| contains(groups, key) && contains(list, id)) =>
            {
                None
            }
            (Some(list), None) if !self.selected.iter().flatten().any(|&id| contains(list, id)) => {
                None
            }
            (None, Some(_)) => None,
            _ => Some(line.trim()),
        }
    }
}

fn parse_skills(
    skills: Option<&Element<'_>>,
    equipment: &Equipment,
    snapshot: &mut PobSnapshot,
) -> Parsed<()> {
    let Some(skills) = skills else {
        return Ok(());
    };
    let set = active_set(skills, "activeSkillSet", "SkillSet")?;
    for (index, skill) in set.children("Skill").enumerate() {
        if index == MAX_GROUPS {
            return Err(LIMIT);
        }
        if skill.flag("removed")? == Some(true) {
            continue;
        }
        let source = skill.attr("source");
        let granted = source
            .as_deref()
            .is_some_and(|source| source == "Item" || source.starts_with("Item:"));
        let slot = skill.attr("slot");
        let slot = slot
            .as_deref()
            .and_then(|raw| normalize_slot(raw, equipment.active_weapon_set));
        let active = skill.flag("enabled")? == Some(true) || skill.flag("active")? == Some(true);
        let applies = match equipment.active_weapon_set {
            1 => skill.flag("set1")?.unwrap_or(true),
            2 => skill.flag("set2")?.unwrap_or(true),
            _ => skill.flag("set3")?.unwrap_or(
                skill.flag("set1")? != Some(false) && skill.flag("set2")? != Some(false),
            ),
        };
        let enabled = active
            && applies
            && slot.is_none_or(|(slot, set)| {
                set.is_none_or(|set| set == equipment.active_weapon_set)
                    && (!granted || equipment.slots.get(slot) != Some(&false))
            });
        let mut group = PobGroup {
            slot: slot.map(|(name, _)| name.to_owned()),
            enabled,
            granted,
            gems: Vec::new(),
        };
        for (index, gem) in skill.children("Gem").enumerate() {
            if index == MAX_GEMS {
                return Err(LIMIT);
            }
            if let Some(gem) = parse_gem(gem)? {
                group.gems.push(gem);
            }
        }
        if !group.gems.is_empty() {
            snapshot.groups.push(group);
        }
    }
    Ok(())
}

fn parse_gem(gem: &Element<'_>) -> Parsed<Option<PobGem>> {
    let name = gem.attr("nameSpec");
    let skill = gem.attr("skillId");
    let id = gem.attr("gemId");
    let support = gem.flag("support")? == Some(true)
        || skill.as_deref().is_some_and(|id| id.starts_with("Support"))
        || id.as_deref().is_some_and(|id| {
            id.rsplit('/')
                .next()
                .is_some_and(|tail| tail.starts_with("SupportGem"))
        })
        || name
            .as_deref()
            .is_some_and(|name| name.ends_with(" Support"));
    let name = match name
        .as_deref()
        .map(|raw| display(raw, 128))
        .transpose()?
        .flatten()
    {
        Some(name) => name.to_owned(),
        None => match skill.as_deref().and_then(skill_name) {
            Some(name) => name,
            None => return Ok(None),
        },
    };
    Ok(Some(PobGem {
        name,
        level: optional_gem_number(gem, "level")?,
        quality: optional_gem_number(gem, "quality")?,
        enabled: gem.flag("enabled")?.unwrap_or(true),
        support,
    }))
}

fn optional_gem_number<T: std::str::FromStr>(gem: &Element<'_>, field: &str) -> Parsed<Option<T>> {
    match gem.attr(field).as_deref() {
        None | Some("" | "nil") => Ok(None), // Lua tostring(nil) on generated gems.
        Some(value) => value.parse().map(Some).map_err(|_| MALFORMED),
    }
}

fn skill_name(id: &str) -> Option<String> {
    if id.is_empty()
        || id.len() > 96
        || !id.bytes().any(|byte| byte.is_ascii_alphabetic())
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    {
        return None;
    }
    let mut name = String::with_capacity(id.len());
    let mut lower = false;
    for c in id.chars() {
        if c == '_' || (lower && c.is_ascii_uppercase()) {
            if !name.is_empty() && !name.ends_with(' ') {
                name.push(' ');
            }
        }
        if c != '_' {
            name.push(c);
        }
        lower = c.is_ascii_lowercase();
    }
    name.truncate(name.trim_end().len());
    Some(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    const BUILD: &str = r#"<Build className="Ranger" level="12" characterLevelAutoMode="true" ascendClassName="None" targetVersion="1.0">
      <PlayerStat stat="Life" value="300.5"/>
      <PlayerStat stat="TotalDPS" value="1.2e3"/>
      <PlayerStat stat="Spec:LifeInc" value="12"/>
      <PlayerStat stat="Life" value="100"/>
      <PlayerStat stat="TotalEHP" value="inf"/>
      <MinionStat stat="Life" value="9"/>
    </Build>"#;
    const SPEC: &str = r#"<Tree activeSpec="2">
      <Spec treeVersion="0_4" nodes="777"/>
      <Spec treeVersion="0_5" nodes="123,456,0" masteryEffects="{123,8}">
        <WeaponSet1 nodes="456"/><WeaponSet2 nodes="312"/>
        <Overrides><AttributeOverride strNodes="" dexNodes="456" intNodes=""/>
          <VariantOverride nodeId="312" effectId="99"/>
        </Overrides>
      </Spec>
    </Tree>"#;
    const ITEMS: &str = r#"<Items activeItemSet="8" useSecondWeaponSet="nil">
      <Item id="1">
Rarity: MAGIC
Prolonged Ash Staff
Unique ID: internal-only
Item Level: 8
LevelReq: 4
Implicits: 1
{tags:caster}+2 to Level of Spell Skills
      <ModRange id="1" range="0.5"/></Item>
      <Item id="2" variant="1"><![CDATA[
Rarity: RARE
Glass Call
Ash Staff
Unique ID: internal-only
Item Level: 12
Quality: 10
Variant: A
Variant: B
Selected Variant: 2
Implicits: 1
{variant:1}30% increased Lightning Damage
{variant:2}{range:0.4}40% increased Cold Damage
{disabled}100% increased Fire Damage
Corrupted
      ]]></Item>
      <ItemSet id="3"><Slot name="Weapon 2" itemId="1"/></ItemSet>
      <ItemSet id="8" useSecondWeaponSet="true" title="internal-only">
        <Slot name="Weapon 1" itemId="1"/>
        <Slot name="Weapon 1 Swap" itemId="2" itemPbURL="https://example.test/hidden"/>
        <Slot name="Weapon 2 Swap" itemId="0"/>
      </ItemSet>
    </Items>"#;
    const SKILLS: &str = r#"<Skills activeSkillSet="8">
      <SkillSet id="3"><Skill enabled="true"><Gem nameSpec="Inactive skill"/></Skill></SkillSet>
      <SkillSet id="8">
        <Skill enabled="true" source="Item" slot="Weapon 1" set1="true" set2="false">
          <Gem nameSpec="Frost Bolt" level="3"/>
        </Skill>
        <Skill enabled="true" source="Item" slot="Weapon 1 Swap" set1="false" set2="true">
          <Gem nameSpec="Spark &amp; Arc" level="4" quality="-2"/>
          <Gem nameSpec="Pierce I" skillId="SupportPiercePlayer" quality="0" enabled="false"/>
        </Skill>
        <Skill enabled="true" source="Item" slot="Weapon 2 Swap"><Gem nameSpec="Unheld"/></Skill>
        <Skill enabled="true" source="Tree:789" label="internal-only"><Gem skillId="OrbOfStorms" level="nil"/></Skill>
        <Skill enabled="true" removed="true"><Gem nameSpec="Removed skill"/></Skill>
      </SkillSet>
    </Skills>"#;

    fn save(contents: &str) -> String {
        format!("<PathOfBuilding2>{contents}</PathOfBuilding2>")
    }

    #[test]
    fn selects_saved_spec_and_item_skill_sets_without_exporting_metadata() {
        let xml = save(&format!(
            "{ITEMS}<Notes>internal-only</Notes>{SPEC}{BUILD}{SKILLS}"
        ));
        let snapshot = parse_pob(&format!(
            "\u{feff}<?xml version=\"1.0\" encoding=\"UTF-8\"?>{xml}"
        ))
        .unwrap();
        assert_eq!(snapshot.class_name, "Ranger");
        assert_eq!(snapshot.level, 12);
        assert!(snapshot.auto_level);
        assert_eq!(snapshot.ascendancy, None);
        assert_eq!(snapshot.tree_version.as_deref(), Some("0_5"));
        assert_eq!(snapshot.nodes, [NodeId(123), NodeId(456), NodeId(0)]);
        assert_eq!(snapshot.weapon_nodes, [NodeId(456), NodeId(312)]);
        assert_eq!(
            snapshot.choices,
            BTreeMap::from([
                ("123".into(), "Mastery 8".into()),
                ("312".into(), "Variant 99".into()),
                ("456".into(), "Dexterity".into()),
            ])
        );
        assert_eq!(
            snapshot.stats,
            BTreeMap::from([
                ("Life".into(), 300.5),
                ("Spec:LifeInc".into(), 12.0),
                ("TotalDPS".into(), 1200.0),
            ])
        );
        assert!(snapshot
            .warnings
            .iter()
            .any(|warning| warning.contains("finite")));
        let [standby, current] = snapshot.items.as_slice() else {
            panic!("expected two equipped items")
        };
        assert_eq!(
            (
                standby.slot.as_str(),
                standby.name.as_str(),
                standby.base.as_str()
            ),
            ("WeaponSwap", "Prolonged Ash Staff", "")
        );
        assert_eq!(standby.modifiers, ["+2 to Level of Spell Skills"]);
        assert_eq!(
            (
                current.slot.as_str(),
                current.name.as_str(),
                current.base.as_str()
            ),
            ("Weapon", "Glass Call", "Ash Staff")
        );
        assert_eq!(
            current.properties,
            ["Item Level: 12", "Quality: 10", "Corrupted"]
        );
        assert_eq!(current.modifiers, ["40% increased Cold Damage"]);
        let [standby, current, unheld, tree] = snapshot.groups.as_slice() else {
            panic!("expected four named groups")
        };
        assert!(standby.granted && !standby.enabled);
        assert!(current.granted && current.enabled);
        assert!(unheld.granted && !unheld.enabled);
        assert!(tree.enabled && !tree.granted);
        assert_eq!(current.gems[0].name, "Spark & Arc");
        assert_eq!(current.gems[0].quality, Some(-2));
        assert!(current.gems[1].support && !current.gems[1].enabled);
        assert_eq!(tree.gems[0].name, "Orb Of Storms");
        assert_eq!(tree.gems[0].level, None);
        let output = serde_json::to_string(&snapshot).unwrap();
        for secret in [
            "internal-only",
            "example.test",
            "Inactive skill",
            "Removed skill",
        ] {
            assert!(!output.contains(secret));
        }
    }

    #[test]
    fn preserves_three_weapon_sets_and_uses_the_active_one() {
        let items = ITEMS
            .replace("useSecondWeaponSet=\"true\"", "weaponSet=\"3\"")
            .replace(
                "<Slot name=\"Weapon 2 Swap\" itemId=\"0\"/>",
                "<Slot name=\"Weapon 1 Set 3\" itemId=\"2\"/>",
            );
        let skills = r#"<Skills><Skill enabled="true" source="Item" slot="Weapon 1 Set 3">
            <Gem nameSpec="New skill"/></Skill>
            <Skill enabled="true" set1="true" set2="false"><Gem nameSpec="Set one only"/></Skill></Skills>"#;
        let snapshot = parse_pob(&save(&format!("{BUILD}{SPEC}{items}{skills}"))).unwrap();
        assert_eq!(
            snapshot
                .items
                .iter()
                .map(|item| item.slot.as_str())
                .collect::<Vec<_>>(),
            ["WeaponSwap", "WeaponSwap2", "Weapon"]
        );
        assert_eq!(snapshot.groups[0].slot.as_deref(), Some("Weapon"));
        assert!(snapshot.groups[0].enabled);
        assert!(!snapshot.groups[1].enabled);
    }

    #[test]
    fn legacy_spec_version_is_not_inferred_from_build() {
        let xml = save(&format!("{BUILD}<Spec nodes=\"\"/>"));
        let snapshot = parse_pob(&xml).unwrap();
        assert_eq!(snapshot.tree_version, None);
        assert!(snapshot.nodes.is_empty());
        assert!(!snapshot.warnings.is_empty());
    }

    #[test]
    fn rejects_wrong_incomplete_or_unsafe_xml() {
        let valid = save(&format!("{BUILD}{SPEC}"));
        for bad in [
            "<PathOfBuilding/>".into(),
            save(BUILD),
            save(SPEC),
            save(&format!(
                "{BUILD}<Tree><Spec><URL>https://example.test</URL></Spec></Tree>"
            )),
            valid.replace("activeSpec=\"2\"", "activeSpec=\"3\""),
            valid.replace("level=\"12\"", "level=\"\""),
            valid.replace("nodes=\"123,456,0\"", "nodes=\"123,-456\""),
            valid.replace("</Build>", "</Wrong>"),
            valid.replace("level=\"12\"", "level=\"12\" level=\"15\""),
            valid.replace("level=\"12\"", "level=\"12\" ignored=\"&unknown;\""),
            valid.replace("</Build>", "</Build><Notes>&unknown;</Notes>"),
            valid.replace("</Build>", "</Build><Notes>&#x202e;</Notes>"),
            valid.replace("Ranger", "Rang\u{0000}er"),
            valid.replace("</Build>", "</Build><Notes>&#1;</Notes>"),
            valid.replace(
                "</Build>",
                "</Build><Notes><!-- unsafe -- comment --></Notes>",
            ),
            format!("<!DOCTYPE PathOfBuilding2 [<!ENTITY x SYSTEM 'hidden'>]>{valid}"),
            format!("<?xml version=\"1.0\" bogus=\"yes\"?>{valid}"),
            format!("{valid}<PathOfBuilding2/>"),
            format!("{valid}extra"),
        ] {
            let error = parse_pob(&bad).unwrap_err();
            assert!(!error.contains("hidden"));
        }
    }

    #[test]
    fn rejects_over_limit_saves_even_in_ignored_sections() {
        let too_large = " ".repeat(MAX_POB_BYTES + 1);
        assert_eq!(parse_pob(&too_large).unwrap_err(), LIMIT);
        let deep = save(&format!(
            "{BUILD}{SPEC}{}{}",
            "<Other>".repeat(MAX_DEPTH),
            "</Other>".repeat(MAX_DEPTH)
        ));
        assert_eq!(parse_pob(&deep).unwrap_err(), LIMIT);
        let wide = save(&format!("{BUILD}{SPEC}{}", "<Other/>".repeat(MAX_ELEMENTS)));
        assert_eq!(parse_pob(&wide).unwrap_err(), LIMIT);
        let nodes = "1,".repeat(MAX_NODES);
        let tree = save(&format!("{BUILD}<Spec nodes=\"{nodes}1\"/>"));
        assert_eq!(parse_pob(&tree).unwrap_err(), LIMIT);
    }
}
