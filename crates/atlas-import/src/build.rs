use crate::MAX_BUILD_BYTES;
use atlas_core::NodeId;
use serde::de::{value::MapAccessDeserializer, MapAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::HashMap;
use std::fmt;
use std::marker::PhantomData;
use std::sync::LazyLock;

const IDS: &str = include_str!("../../../data/native-ids.json");
const MAX_LEVEL: u32 = 100;
const MAX_ID: usize = 240;
const MAX_LABEL: usize = 256;
const MAX_NOTE: usize = 4096;
const MAX_WARNINGS: usize = 32;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Build {
    pub name: String,
    pub author: Option<String>,
    pub description: Option<String>,
    pub ascendancy: Option<String>,
    pub passives: Vec<BuildEntry>,
    pub skills: Vec<BuildSkill>,
    pub slots: Vec<BuildSlot>,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildEntry {
    pub id: String,
    pub name: Option<String>,
    pub node: Option<NodeId>,
    pub from: u32,
    pub to: u32,
    pub weapon_set: Option<u32>,
    pub note: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildSkill {
    pub gem: BuildEntry,
    pub supports: Vec<BuildEntry>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildSlot {
    pub id: String,
    pub slot: Option<String>,
    pub unique: Option<String>,
    pub note: Option<String>,
    pub from: u32,
    pub to: u32,
}

#[derive(Deserialize)]
struct NativeIds {
    passives: HashMap<String, (String, Option<NodeId>)>,
    ascendancies: HashMap<String, String>,
    skills: HashMap<String, String>,
    supports: HashMap<String, String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NativeBuild {
    name: String,
    version: Option<u32>,
    author: Option<String>,
    #[serde(rename = "link")]
    _link: Option<String>,
    description: Option<String>,
    ascendancy: Option<String>,
    passives: Option<Vec<Entry<NativePassive>>>,
    skills: Option<Vec<Entry<NativeSkill>>>,
    inventory_slots: Option<Vec<Object<NativeSlot>>>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Entry<T> {
    Short(String),
    Full(Object<T>),
}

// Serde's default struct visitor also accepts positional arrays. The published
// format uses named objects, even when all optional fields are present.
struct Object<T>(T);

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Object<T> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct ObjectVisitor<T>(PhantomData<T>);

        impl<'de, T: Deserialize<'de>> Visitor<'de> for ObjectVisitor<T> {
            type Value = Object<T>;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a JSON object")
            }

            fn visit_map<M: MapAccess<'de>>(self, map: M) -> Result<Self::Value, M::Error> {
                T::deserialize(MapAccessDeserializer::new(map)).map(Object)
            }
        }

        deserializer.deserialize_map(ObjectVisitor(PhantomData))
    }
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Interval {
    Start(u32),
    Bounds(Vec<u32>),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NativePassive {
    id: String,
    level_interval: Option<Interval>,
    weapon_set: Option<u32>,
    additional_text: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NativeSkill {
    id: String,
    level_interval: Option<Interval>,
    additional_text: Option<String>,
    support_skills: Option<Vec<Entry<NativeSupport>>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NativeSupport {
    id: String,
    level_interval: Option<Interval>,
    additional_text: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NativeSlot {
    inventory_id: String,
    slot_x: Option<u32>,
    slot_y: Option<u32>,
    level_interval: Option<Interval>,
    unique_name: Option<String>,
    additional_text: Option<String>,
}

#[derive(Default)]
struct Warnings {
    messages: Vec<String>,
}

impl Warnings {
    fn push(&mut self, message: String) {
        if self.messages.len() > MAX_WARNINGS || self.messages.contains(&message) {
            return;
        }
        self.messages.push(if self.messages.len() == MAX_WARNINGS {
            "Additional import warnings omitted.".into()
        } else {
            message
        });
    }
}

pub fn parse_build(text: &str) -> Result<Build, String> {
    if text.len() > MAX_BUILD_BYTES {
        return Err(format!("Build exceeds {MAX_BUILD_BYTES} bytes"));
    }
    let json = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Object(raw): Object<NativeBuild> =
        serde_json::from_str(json).map_err(|err| format!("Invalid PoE2 .build JSON: {err}"))?;
    if raw.version.is_some_and(|version| version != 1) {
        return Err("Only the experimental PoE2 .build version 1 schema is supported".into());
    }
    let name = plain(raw.name, MAX_LABEL)?.ok_or("Build name is required")?;
    let author = optional_plain(raw.author, MAX_LABEL)?;
    let description = optional_plain(raw.description, MAX_NOTE)?;

    static NATIVE_IDS: LazyLock<Result<NativeIds, serde_json::Error>> =
        LazyLock::new(|| serde_json::from_str(IDS));
    let ids = NATIVE_IDS
        .as_ref()
        .map_err(|err| format!("Invalid bundled native ID catalog: {err}"))?;
    let mut warnings = Warnings::default();
    let ascendancy = raw
        .ascendancy
        .map(|id| {
            validate_id(&id, "ascendancy")?;
            if let Some(name) = ids.ascendancies.get(&id) {
                Ok::<_, String>(name.clone())
            } else {
                warnings.push(format!("Unknown ascendancy ID: {id}"));
                Ok(id)
            }
        })
        .transpose()?;

    let passives = limited(raw.passives, 5120, "passives")?
        .into_iter()
        .map(|entry| {
            let (id, interval, weapon_set, note) = match entry {
                Entry::Short(id) => (id, None, None, None),
                Entry::Full(Object(row)) => (
                    row.id,
                    row.level_interval,
                    row.weapon_set,
                    row.additional_text,
                ),
            };
            if weapon_set.is_some_and(|set| set > 2) {
                return Err("Passive weapon_set must be between 0 and 2".into());
            }
            let mut entry = build_entry(id, interval, weapon_set, note, "passive")?;
            match ids.passives.get(&entry.id) {
                Some((name, node)) => {
                    entry.name = Some(name.clone());
                    entry.node = *node;
                    if node.is_none() {
                        warnings.push(format!("Passive is not allocatable in Atlas: {}", entry.id));
                    }
                }
                None => warnings.push(format!("Unknown passive ID: {}", entry.id)),
            }
            Ok(entry)
        })
        .collect::<Result<_, String>>()?;

    let skills = limited(raw.skills, 128, "skills")?
        .into_iter()
        .map(|entry| {
            let (id, interval, note, supports) = match entry {
                Entry::Short(id) => (id, None, None, None),
                Entry::Full(Object(row)) => (
                    row.id,
                    row.level_interval,
                    row.additional_text,
                    row.support_skills,
                ),
            };
            let gem = named_gem(id, interval, note, &ids.skills, "skill", &mut warnings)?;
            let supports = limited(supports, 64, "supports on one skill")?
                .into_iter()
                .map(|entry| {
                    let (id, interval, note) = match entry {
                        Entry::Short(id) => (id, None, None),
                        Entry::Full(Object(row)) => {
                            (row.id, row.level_interval, row.additional_text)
                        }
                    };
                    named_gem(id, interval, note, &ids.supports, "support", &mut warnings)
                })
                .collect::<Result<_, String>>()?;
            Ok(BuildSkill { gem, supports })
        })
        .collect::<Result<_, String>>()?;

    let slots = limited(raw.inventory_slots, 128, "inventory hints")?
        .into_iter()
        .map(|Object(raw)| {
            let id = raw.inventory_id;
            validate_id(&id, "inventory")?;
            let (x, y) = (
                raw.slot_x.unwrap_or_default(),
                raw.slot_y.unwrap_or_default(),
            );
            let slot = equipment_slot(&id, x, y);
            if slot.is_none() {
                warnings.push(format!("Unsupported inventory slot: {id} ({x}, {y})"));
            }
            let (from, to) = level_bounds(raw.level_interval)?;
            Ok(BuildSlot {
                id,
                slot: slot.map(str::to_owned),
                unique: optional_plain(raw.unique_name, MAX_LABEL)?,
                note: optional_plain(raw.additional_text, MAX_NOTE)?,
                from,
                to,
            })
        })
        .collect::<Result<_, String>>()?;

    Ok(Build {
        name,
        author,
        description,
        ascendancy,
        passives,
        skills,
        slots,
        warnings: warnings.messages,
    })
}

fn limited<T>(entries: Option<Vec<T>>, max: usize, label: &str) -> Result<Vec<T>, String> {
    let entries = entries.unwrap_or_default();
    if entries.len() > max {
        Err(format!("Build contains more than {max} {label}"))
    } else {
        Ok(entries)
    }
}

fn validate_id(id: &str, label: &str) -> Result<(), String> {
    if id.len() > MAX_ID
        || !id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_/+-".contains(&b))
        || id.contains("//")
    {
        return Err(format!("Invalid {label} ID in Build"));
    }
    Ok(())
}

fn level_bounds(interval: Option<Interval>) -> Result<(u32, u32), String> {
    let (from, to) = match interval {
        None => (0, MAX_LEVEL),
        Some(Interval::Start(from)) => (from, MAX_LEVEL),
        Some(Interval::Bounds(bounds)) => match bounds.as_slice() {
            [from] => (*from, MAX_LEVEL),
            [from, to] => (*from, *to),
            _ => return Err("level_interval must contain one or two levels".into()),
        },
    };
    if from > to || to > MAX_LEVEL {
        return Err(format!(
            "level_interval must be ordered within 0–{MAX_LEVEL}"
        ));
    }
    Ok((from, to))
}

fn build_entry(
    id: String,
    interval: Option<Interval>,
    weapon_set: Option<u32>,
    note: Option<String>,
    label: &str,
) -> Result<BuildEntry, String> {
    validate_id(&id, label)?;
    let (from, to) = level_bounds(interval)?;
    Ok(BuildEntry {
        id,
        name: None,
        node: None,
        from,
        to,
        weapon_set,
        note: optional_plain(note, MAX_NOTE)?,
    })
}

fn named_gem(
    id: String,
    interval: Option<Interval>,
    note: Option<String>,
    names: &HashMap<String, String>,
    role: &str,
    warnings: &mut Warnings,
) -> Result<BuildEntry, String> {
    let mut entry = build_entry(id, interval, None, note, role)?;
    entry.name = names.get(&entry.id).cloned();
    if entry.name.is_none() {
        warnings.push(format!(
            "Unknown or unsupported {role} gem ID: {}",
            entry.id
        ));
    }
    Ok(entry)
}

fn equipment_slot(id: &str, x: u32, y: u32) -> Option<&'static str> {
    match (id, x, y) {
        ("Weapon1", 0, 0) => Some("Weapon"),
        ("Offhand1", 0, 0) => Some("Offhand"),
        ("Helm1", 0, 0) => Some("Helm"),
        ("BodyArmour1", 0, 0) => Some("BodyArmour"),
        ("Gloves1", 0, 0) => Some("Gloves"),
        ("Boots1", 0, 0) => Some("Boots"),
        ("Amulet1", 0, 0) => Some("Amulet"),
        ("Ring1", 0, 0) => Some("Ring1"),
        ("Ring2", 0, 0) => Some("Ring2"),
        ("Belt1", 0, 0) => Some("Belt"),
        ("Flask1", 0, 0) => Some("Flask1"),
        ("Flask1", 1, 0) => Some("Flask2"),
        ("Charm1", 0, 0) => Some("Charm1"),
        ("Charm1", 1, 0) => Some("Charm2"),
        ("Charm1", 2, 0) => Some("Charm3"),
        _ => None,
    }
}

fn optional_plain(text: Option<String>, max: usize) -> Result<Option<String>, String> {
    text.map(|text| plain(text, max))
        .transpose()
        .map(Option::flatten)
}

fn plain(text: String, max: usize) -> Result<Option<String>, String> {
    if text.len() > max {
        return Err(format!("Build text field exceeds {max} bytes"));
    }
    let text = if text.bytes().any(|b| b == b'<' || b.is_ascii_control())
        || text.chars().any(unsafe_control)
    {
        strip_markup(&text)
    } else {
        text
    };
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let tokens = || trimmed.split_inclusive(char::is_whitespace);
    if tokens().any(|token| has_link(token.trim_end())) {
        let mut redacted = String::with_capacity(trimmed.len());
        for token in tokens() {
            let word = token.trim_end();
            if has_link(word) {
                redacted.push_str("[link omitted]");
                redacted.push_str(&token[word.len()..]);
            } else {
                redacted.push_str(token);
            }
        }
        Ok(Some(redacted))
    } else if trimmed.len() == text.len() {
        Ok(Some(text))
    } else {
        Ok(Some(trimmed.to_owned()))
    }
}

fn unsafe_control(ch: char) -> bool {
    (ch.is_control() && !matches!(ch, '\n' | '\r' | '\t'))
        || matches!(ch, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}

fn has_link(token: &str) -> bool {
    let token = token.trim_start_matches(|ch: char| !ch.is_ascii_alphanumeric() && ch != '/');
    token.contains("://")
        || token.starts_with("//")
        || ["www.", "mailto:", "javascript:", "data:"]
            .iter()
            .any(|prefix| {
                token
                    .get(..prefix.len())
                    .is_some_and(|start| start.eq_ignore_ascii_case(prefix))
            })
}

fn format_tag(tag: &str) -> bool {
    matches!(
        tag,
        "r" | "b"
            | "i"
            | "u"
            | "s"
            | "m"
            | "l"
            | "red"
            | "orange"
            | "yellow"
            | "green"
            | "blue"
            | "indigo"
            | "violet"
            | "black"
            | "white"
            | "grey"
            | "bronze"
            | "silver"
            | "gold"
            | "unique"
    ) || tag
        .strip_prefix("rgb(")
        .and_then(|rgb| rgb.strip_suffix(')'))
        .is_some_and(|rgb| {
            let mut parts = rgb.split(',');
            (0..3).all(|_| {
                parts
                    .next()
                    .is_some_and(|part| part.trim().parse::<u8>().is_ok())
            }) && parts.next().is_none()
        })
}

fn strip_markup(mut text: &str) -> String {
    let mut plain = String::with_capacity(text.len());
    let mut depth = 0;
    let mut native_braces = Vec::new();
    while let Some(ch) = text.chars().next() {
        text = &text[ch.len_utf8()..];
        if ch == '<'
            && text.starts_with(|c: char| c.is_ascii_alphabetic() || matches!(c, '/' | '!' | '?'))
        {
            if let Some(end) = text
                .find(['<', '>'])
                .filter(|&end| text.as_bytes()[end] == b'>')
            {
                let (tag, rest) = text.split_at(end);
                text = &rest[1..];
                if let Some(rest) = text.strip_prefix('{').filter(|_| format_tag(tag)) {
                    text = rest;
                    depth += 1;
                    native_braces.push(depth);
                }
                continue;
            }
        }
        if ch == '{' {
            depth += 1;
        } else if ch == '}' && depth != 0 {
            let native = native_braces.last() == Some(&depth);
            depth -= 1;
            if native {
                native_braces.pop();
                continue;
            }
        }
        if !unsafe_control(ch) {
            plain.push(ch);
        }
    }
    plain
}

#[cfg(test)]
mod tests {
    use super::*;

    // Authored fixture using strings from GGG's 1.0.0 tree and exact gameId fields.
    const SPARK_STORMWEAVER: &str = r#"{
        "name": "Spark Stormweaver",
        "author": "Atlas fixture",
        "link": "https://example.invalid/guide",
        "description": "<i>{A <rgb(40, 120, 255)>{lightning} target} for Act 2.",
        "ascendancy": "Sorceress1",
        "passives": [
            "spells18",
            {"id":"AscendancySorceress1Small1","level_interval":22},
            {"id":"AscendancySorceress1Notable1","level_interval":[22,100],"additional_text":"<gold>{Arcane Surge}"},
            {"id":"strength89","level_interval":[24],"weapon_set":2,"additional_text":"<red>{Strength +5}"}
        ],
        "skills": [
            {
                "id":"Metadata/Items/Gems/SkillGemSpark",
                "level_interval":[1,21],
                "support_skills":[
                    "Metadata/Items/Gems/SupportGemUnleash",
                    {"id":"Metadata/Items/Gems/SupportGemInspiration","level_interval":6}
                ]
            },
            "Metadata/Items/Gem/SkillGemColdSnap",
            "Metadata/Items/Gems/SkillGemArc"
        ],
        "inventory_slots": [
            {"inventory_id":"Weapon1","level_interval":[1,32],"additional_text":"<silver>{Look for +Lightning gem levels}"},
            {"inventory_id":"Ring2","unique_name":"Kalandra's Touch","level_interval":60},
            {"inventory_id":"Flask1","slot_x":1},
            {"inventory_id":"Charm1","slot_x":2}
        ]
    }"#;

    // Small subset of the official Titan example, with a misspelled gem ID from
    // that example. Matching remains exact instead of guessing a corrected path.
    const TITAN: &str = r#"{
        "name":"Titan Warrior",
        "ascendancy":"Warrior1",
        "passives":["melee17","AscendancyWarrior1Notable4"],
        "skills":[
            {
                "id":"Metadata/Items/Gems/SkillGemEarthquake",
                "support_skills":[
                    "Metadata/Items/Gems/SupportGemFastForward",
                    "Metadata/Items/Gem/SupportGemTireless"
                ]
            }
        ],
        "inventory_slots":[{"inventory_id":"Weapon2","additional_text":"Alternate weapon"}]
    }"#;

    #[test]
    fn native_spell_build_resolves_exact_passives_gems_and_slots() {
        let build = parse_build(SPARK_STORMWEAVER).unwrap();
        assert_eq!(build.ascendancy.as_deref(), Some("Stormweaver"));
        assert_eq!(
            build.description.as_deref(),
            Some("A lightning target for Act 2.")
        );
        assert_eq!(build.passives[0].node, Some(NodeId(4739)));
        assert_eq!(build.passives[0].name.as_deref(), Some("Spell Damage"));
        assert_eq!((build.passives[0].from, build.passives[0].to), (0, 100));
        assert_eq!(build.passives[2].node, Some(NodeId(8867)));
        assert_eq!(build.passives[2].note.as_deref(), Some("Arcane Surge"));
        assert_eq!(build.passives[3].from, 24);
        assert_eq!(build.passives[3].weapon_set, Some(2));
        assert_eq!(build.skills[0].gem.name.as_deref(), Some("Spark"));
        assert_eq!(build.skills[0].gem.to, 21);
        assert_eq!(build.skills[0].supports[0].name.as_deref(), Some("Unleash"));
        assert_eq!(
            build.skills[0].supports[1].name.as_deref(),
            Some("Efficiency I")
        );
        assert_eq!(
            (
                build.skills[0].supports[1].from,
                build.skills[0].supports[1].to
            ),
            (6, 100)
        );
        assert_eq!(build.skills[1].gem.name.as_deref(), Some("Snap"));
        assert_eq!(build.skills[2].gem.name.as_deref(), Some("Arc"));
        assert_eq!(build.slots[0].slot.as_deref(), Some("Weapon"));
        assert_eq!(build.slots[0].to, 32);
        assert_eq!(build.slots[1].unique.as_deref(), Some("Kalandra's Touch"));
        assert_eq!(build.slots[1].from, 60);
        assert_eq!(build.slots[2].slot.as_deref(), Some("Flask2"));
        assert_eq!(build.slots[3].slot.as_deref(), Some("Charm3"));
        assert!(build.warnings.is_empty(), "{:?}", build.warnings);
        let serialized = serde_json::to_string(&build).unwrap();
        assert!(!serialized.contains("example.invalid"));
    }

    #[test]
    fn unsupported_native_entries_are_advisory_not_guessed() {
        let build = parse_build(TITAN).unwrap();
        assert_eq!(build.ascendancy.as_deref(), Some("Titan"));
        assert_eq!(build.passives[0].node, Some(NodeId(3936)));
        assert_eq!(build.passives[1].node, None);
        assert_eq!(build.passives[1].name.as_deref(), Some("Crushing Impacts"));
        assert_eq!(build.skills[0].gem.name.as_deref(), Some("Earthquake"));
        assert_eq!(
            build.skills[0].supports[0].name.as_deref(),
            Some("Compressed Duration I")
        );
        assert_eq!(
            build.skills[0].supports[1].name.as_deref(),
            Some("Tireless")
        );
        assert_eq!(build.slots[0].slot, None);
        assert_eq!(
            build.warnings,
            [
                "Passive is not allocatable in Atlas: AscendancyWarrior1Notable4",
                "Unsupported inventory slot: Weapon2 (0, 0)",
            ]
        );
    }

    #[test]
    fn unknown_ids_and_weapon_indexes_survive_without_becoming_tracked() {
        let build = parse_build(r#"{
            "name":"Future target",
            "ascendancy":"Future1",
            "passives":[{"id":"future11","weapon_set":0},"future11"],
            "skills":["Metadata/Items/Gems/SupportGemUnleash","Metadata/Items/Gems/SkillGemCastOnCritical"]
        }"#).unwrap();
        assert_eq!(build.ascendancy.as_deref(), Some("Future1"));
        assert_eq!(build.passives[0].weapon_set, Some(0));
        assert_eq!(build.passives[0].node, None);
        assert_eq!(build.passives[1].weapon_set, None);
        assert!(build.skills.iter().all(|skill| skill.gem.name.is_none()));
        assert_eq!(
            build
                .warnings
                .iter()
                .filter(|warning| warning.ends_with("future11"))
                .count(),
            1
        );
    }

    #[test]
    fn native_text_keeps_literals_but_drops_active_markup_controls_and_links() {
        let build = parse_build(r#"{
            "name":"\u202eSpell <b>{tips {1}}",
            "description":"1 < 2. <a href=\"https://example.invalid\">Guide</a> https://example.invalid/x\n<red>{Mana}",
            "passives":[{"id":"spells18","additional_text":"<rgb(0, 25, 255)>{<b>{cast}} \u0000safe"}]
        }"#).unwrap();
        assert_eq!(build.name, "Spell tips {1}");
        assert_eq!(
            build.description.as_deref(),
            Some("1 < 2. Guide [link omitted]\nMana")
        );
        assert_eq!(build.passives[0].note.as_deref(), Some("cast safe"));
    }

    #[test]
    fn schema_rejects_incompatible_shapes_versions_and_bounds() {
        for invalid in [
            r#"{}"#,
            r#"{"name":" "}"#,
            r#"["x",null,null,null,null,null,null,null,null]"#,
            r#"{"name":"PoB","version":2}"#,
            r#"{"name":"x","passives":[["spells18",null,1,null]]}"#,
            r#"{"name":"x","passives":[{"id":"spells18","weapon_set":3}]}"#,
            r#"{"name":"x","passives":[{"id":"spells18","level_interval":[]}]}"#,
            r#"{"name":"x","passives":[{"id":"spells18","level_interval":[35,3]}]}"#,
            r#"{"name":"x","skills":[{"id":"Metadata/Items/Gems/SkillGemSpark","level_interval":[0,101]}]}"#,
            r#"{"name":"x","inventory_slots":[{"inventory_id":"Charm1","slot_x":-1}]}"#,
            r#"{"name":"x","inventory_slots":[["Weapon1",0,0,null,null,null]]}"#,
            r#"{"name":"x","description":["not text"]}"#,
            r#"{"name":"x","passives":["https://example.invalid"]}"#,
            r#"{"name":"x","name":"y"}"#,
            r#"{"name":"x"}{}"#,
        ] {
            assert!(parse_build(invalid).is_err(), "{invalid}");
        }
        assert!(parse_build(&" ".repeat(MAX_BUILD_BYTES + 1))
            .unwrap_err()
            .contains("exceeds"));
        let note = "x".repeat(MAX_NOTE + 1);
        assert!(parse_build(&format!(r#"{{"name":"x","description":"{note}"}}"#)).is_err());
        let target = parse_build("\u{feff}{\"name\":\"name only\",\"version\":1}").unwrap();
        assert!(target.passives.is_empty() && target.slots.is_empty());
    }

    #[test]
    fn actionable_ids_match_the_embedded_tree() {
        let native_ids: NativeIds = serde_json::from_str(IDS).unwrap();
        let atlas = atlas_core::Atlas::embedded().unwrap();
        let catalog = atlas.catalog();
        let expected: HashMap<_, _> = catalog
            .nodes
            .iter()
            .chain(&catalog.ascendancy.nodes)
            .filter(|node| node.allocatable)
            .map(|node| (node.id, node.name.as_str()))
            .collect();
        let actual: HashMap<_, _> = native_ids
            .passives
            .values()
            .filter_map(|(name, id)| id.map(|id| (id, name.as_str())))
            .collect();
        assert_eq!(actual, expected);
    }
}
