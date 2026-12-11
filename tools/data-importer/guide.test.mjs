import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const readFixture = path => readFile(new URL(`../../${path}`, import.meta.url));
const [manifestBytes, routeBytes] = await Promise.all([
  readFixture('data/manifests/guide.json'),
  readFixture('data/routes.json'),
]);
const manifest = JSON.parse(manifestBytes);
const routes = JSON.parse(routeBytes);
const [guideBytes, legacyBytes] = await Promise.all([
  readFixture(manifest.file),
  readFixture(manifest.legacy.file),
]);
const guide = JSON.parse(guideBytes);
const legacy = JSON.parse(legacyBytes);
const gems = new Map(guide.gems.map(gem => [gem.name, gem]));

function links(stage, name) {
  return stage.loadout.find(skill => skill.name === name)?.supports;
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function assertDistinct(values, context) {
  assert.equal(new Set(values).size, values.length, context);
}

function verifiedGemFields(name) {
  const { tier, level = 0, intelligence = 0, spirit = 0, strength = 0, dexterity = 0 } = gems.get(name);
  return { tier, level, intelligence, spirit, strength, dexterity };
}

test('the playable guide and untouched legacy snapshot are independently pinned', () => {
  assert.equal(sha256(guideBytes), manifest.sha256);
  assert.equal(sha256(legacyBytes), manifest.legacy.sha256);
  assert.equal(guide.version, routes.version);
  assert.equal(legacy.version, guide.version);
});

test('the eight playable stages follow the regular route through its actual end', () => {
  const checkpoints = guide.stages.map(stage => stage.checkpoint);
  assert.deepEqual(checkpoints, [5, 12, 16, 39, 56, 69, 81, routes.regular89.length]);

  const objectives = guide.stages.flatMap(stage => stage.objectiveIds);
  assertDistinct(objectives, 'checklist keys must be globally unambiguous');
  for (const stage of guide.stages) {
    assert.equal(stage.objectiveIds.length, stage.objectives.length, stage.title);
    assert.deepEqual(stage.loadout.map(skill => skill.name), stage.skills, stage.title);
    assertDistinct(stage.skills, stage.title);
    assertDistinct(stage.granted, stage.title);
    for (const name of stage.granted) assert.ok(!gems.has(name), `${name} is a gear skill, not a cut gem`);
    for (const name of ['Archmage', 'Snap']) assert.ok(!stage.skills.includes(name), `${name} is optional`);
  }

  // These checked objectives keep their identities even as the Spark setup is
  // consolidated and the third Arc socket moves to the Act 2 plan.
  assert.deepEqual(guide.stages[0].objectiveIds.slice(0, 4), ['0:0', '0:1', '0:2', '1:0']);
  assert.ok(guide.stages[3].objectiveIds.includes('5:2'));
  assert.ok(!objectives.includes('5:3'), 'legacy Tempest Caller must not complete the Strike Twice objective');
});

test('the early loadouts prioritize support moves, then keep later link upgrades legal', () => {
  const [starter, freythorn, arc, actTwo, actThree, actFour, lastActs, maps] = guide.stages;
  assert.deepEqual(starter.skills, ['Spark', 'Frost Bomb', 'Flame Wall']);
  assert.deepEqual(links(starter, 'Spark'), ['Unleash', 'Efficiency I']);
  assert.deepEqual(links(starter, 'Frost Bomb'), ['Rapid Casting I']);
  assert.deepEqual(freythorn.loadout.slice(0, -1), starter.loadout);
  assert.deepEqual(freythorn.loadout.at(-1), { name: 'Mana Remnants', supports: [] });
  assert.deepEqual(arc.skills, ['Arc', 'Orb of Storms', 'Frost Bomb', 'Mana Remnants']);
  assert.deepEqual(links(arc, 'Arc'), links(starter, 'Spark'));
  assert.deepEqual(links(actTwo, 'Arc'), [...links(arc, 'Arc'), 'Considered Casting']);
  assert.deepEqual(links(actThree, 'Orb of Storms'), ['Overabundance I', 'Zenith II', 'Considered Casting']);
  assert.ok(links(actFour, 'Arc').includes('Efficiency II'));
  assert.equal(links(lastActs, 'Arc')[4], 'Lightning Mastery');
  assert.deepEqual(links(maps, 'Orb of Storms'), ['Overabundance II', ...links(lastActs, 'Orb of Storms').slice(1)]);

  for (const stage of guide.stages) {
    for (const { name, supports } of stage.loadout) {
      const entry = gems.get(name);
      assert.ok(entry && !entry.support, `${stage.title}: ${name} must be a known skill`);
      assert.ok(supports.length <= 5, `${stage.title}: ${name} exceeds five sockets`);
      // Each ranked category in this curated catalog uses a common base name.
      assertDistinct(supports.map(support => support.replace(/ (?:I|II)$/u, '')), `${stage.title}: duplicate category for ${name}`);
      for (const support of supports) {
        const gem = gems.get(support);
        assert.ok(gem?.support && gem.compatible.includes(name), `${stage.title}: ${support} must support ${name}`);
      }
    }
  }
});

test('the new catalog can still read legacy skill and support choices', () => {
  assertDistinct(guide.gems.map(gem => gem.name), 'catalog gem names');
  for (const old of legacy.gems) {
    const gem = gems.get(old.name);
    assert.ok(gem, `missing legacy gem: ${old.name}`);
    assert.equal(gem.support, old.support, old.name);
    for (const name of old.compatible) assert.ok(gem.compatible.includes(name), `lost ${old.name} on ${name}`);
  }
  const records = new Set(manifest.sources.flatMap(source => source.records ?? []));
  for (const gem of guide.gems) {
    const record = `https://poe2db.tw/us/${gem.name.replaceAll(' ', '_')}`;
    assert.ok(records.has(record), `missing individual source for ${gem.name}`);
  }
});

test('sustain and transition gems retain the right tier, attribute and reservation gates', () => {
  const active = (tier, level, intelligence, spirit = 0) => ({ tier, level, intelligence, spirit, strength: 0, dexterity: 0 });
  assert.deepEqual(verifiedGemFields('Arc'), active(5, 14, 28));
  assert.deepEqual(verifiedGemFields('Orb of Storms'), active(5, 14, 28));
  assert.deepEqual(verifiedGemFields('Mana Remnants'), active(4, 10, 21, 30));
  assert.deepEqual(verifiedGemFields('Siphon Elements'), active(8, 26, 48, 30));
  assert.deepEqual(verifiedGemFields('Archmage'), active(14, 58, 103, 100));

  const support = (tier, attribute) => ({ tier, level: 0, intelligence: 0, spirit: 0, strength: 0, dexterity: 0, [attribute]: 5 });
  assert.deepEqual(verifiedGemFields('Efficiency I'), support(1, 'strength'));
  assert.deepEqual(verifiedGemFields('Efficiency II'), support(4, 'strength'));
  assert.deepEqual(verifiedGemFields('Zenith II'), support(3, 'intelligence'));
  assert.deepEqual(verifiedGemFields('Cooldown Recovery II'), support(4, 'dexterity'));
  assert.deepEqual(verifiedGemFields('Overabundance II'), support(4, 'dexterity'));
});
