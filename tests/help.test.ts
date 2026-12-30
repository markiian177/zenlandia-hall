import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SECTION_HELP, TOUR_STEPS } from '../src/lib/help-content.ts';
import { SECTIONS } from '../src/lib/sections.ts';

test('SECTION_HELP: кожен розділ із SECTIONS має повну довідку обома мовами (uk і en)', () => {
  const sectionIds = new Set(SECTIONS.map((s) => s.id));
  const helpIds = new Set(Object.keys(SECTION_HELP));
  assert.deepEqual([...helpIds].sort(), [...sectionIds].sort());

  for (const section of SECTIONS) {
    const entry = SECTION_HELP[section.id];
    assert.ok(entry, `Відсутня довідка для ${section.id}`);
    for (const locale of ['uk', 'en'] as const) {
      const loc = entry[locale];
      assert.ok(loc.title.trim().length > 0, `${section.id}.${locale}.title порожній`);
      assert.ok(loc.summary.trim().length > 0, `${section.id}.${locale}.summary порожній`);
      assert.ok(loc.howTo.length >= 2, `${section.id}.${locale}.howTo має містити мінімум 2 кроки`);
      assert.ok(loc.howTo.every((s) => s.trim().length > 0), `${section.id}.${locale}.howTo містить порожній пункт`);
      assert.ok(loc.tips.length >= 1, `${section.id}.${locale}.tips має містити мінімум 1 пораду`);
      assert.ok(loc.tips.every((s) => s.trim().length > 0), `${section.id}.${locale}.tips містить порожній пункт`);
    }
  }
});

test('TOUR_STEPS: унікальні ID, валідні селектори й розділи, обидві локалі заповнені', () => {
  const validSections = new Set(SECTIONS.map((s) => s.id));
  const seenIds = new Set<string>();
  assert.ok(TOUR_STEPS.length >= 8 && TOUR_STEPS.length <= 12);

  for (const step of TOUR_STEPS) {
    assert.ok(step.id.trim().length > 0);
    assert.ok(!seenIds.has(step.id), `Дубльований id кроку туру: ${step.id}`);
    seenIds.add(step.id);
    assert.ok(step.selector.trim().length > 0, `Порожній селектор для ${step.id}`);
    if (step.section !== undefined) {
      assert.ok(validSections.has(step.section), `Невідомий розділ у кроці ${step.id}: ${step.section}`);
    }
    for (const locale of ['uk', 'en'] as const) {
      assert.ok(step.title[locale].trim().length > 0, `${step.id}.${locale}.title порожній`);
      assert.ok(step.body[locale].trim().length > 0, `${step.id}.${locale}.body порожній`);
    }
  }
});
