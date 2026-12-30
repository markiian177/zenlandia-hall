import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRegionGeometry, flattenPath } from '../src/engine/geometry.ts';
import {
  findSnapTarget,
  fitViewBoxToImage,
  fitViewBoxToPolygons,
  isClosedNear,
  isValidPolygonPath,
  midpoint,
  parsePathToPolygons,
  serializePolygon,
  serializePolygons,
  simplifyPoints,
} from '../src/engine/tracer.ts';
import { ulid } from '../src/lib/ids.ts';
import { createServices, exportScenario } from '../src/services/index.ts';
import { seededDb } from './db-node.ts';
import { seed } from './helpers.ts';

test('tracer: парсинг і серіалізація простих M/L/Z та кривих Безьє', () => {
  const simple = 'M 10.123 20.89 L 110 20 L 110 120 L 10 120 Z';
  const polys = parsePathToPolygons(simple);
  assert.equal(polys.length, 1);
  assert.equal(polys[0]?.length, 4);

  const out = serializePolygon(polys[0]!, 1);
  assert.equal(out, 'M 10.1 20.9 L 110 20 L 110 120 L 10 120 Z');
  assert.equal(isValidPolygonPath(out), true);

  // Складна крива розгортається через flattenPath та залишається валідною для computeRegionGeometry.
  const curved = 'M 0 0 C 40 0 60 20 80 60 L 0 80 Z';
  const curvedPolys = parsePathToPolygons(curved);
  assert.ok((curvedPolys[0]?.length ?? 0) > 4);
  const serialized = serializePolygons(curvedPolys, 1);
  assert.doesNotThrow(() => flattenPath(serialized));
  const geom = computeRegionGeometry([{ id: 'r1', pathD: serialized }]);
  assert.equal(geom.length, 1);
  assert.ok(geom[0]!.area > 0);
});

test('tracer: simplifyPoints (Douglas–Peucker) зменшує шумні точки й зберігає замкнений контур', () => {
  const squareWithNoise = [
    { x: 0, y: 0 },
    { x: 50, y: 0.3 },
    { x: 100, y: 0 },
    { x: 100.2, y: 50 },
    { x: 100, y: 100 },
    { x: 50, y: 99.8 },
    { x: 0, y: 100 },
    { x: -0.2, y: 50 },
  ];
  const simplified = simplifyPoints(squareWithNoise, 1.5, true);
  assert.equal(simplified.length, 4);
  const pathD = serializePolygon(simplified, 1);
  assert.equal(isValidPolygonPath(pathD), true);
  assert.doesNotThrow(() => flattenPath(pathD));

  // Відкрита ламана.
  const open = [
    { x: 0, y: 0 },
    { x: 10, y: 0.1 },
    { x: 20, y: 0 },
    { x: 30, y: 15 },
  ];
  const openSimp = simplifyPoints(open, 1.0, false);
  assert.equal(openSimp.length, 3);
});

test('tracer: findSnapTarget надає пріоритет вершинам над ребрами й поважає excludeId', () => {
  const targets = [
    {
      id: 'region:a',
      polygons: [
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
          { x: 0, y: 100 },
        ],
      ],
    },
  ];

  // Близько до вершини (100, 0).
  const vHit = findSnapTarget({ x: 98, y: 2 }, targets, 10);
  assert.ok(vHit);
  assert.equal(vHit.kind, 'vertex');
  assert.deepEqual(vHit.point, { x: 100, y: 0 });

  // Близько до середини верхнього ребра (50, 0).
  const eHit = findSnapTarget({ x: 50, y: 4 }, targets, 10);
  assert.ok(eHit);
  assert.equal(eHit.kind, 'edge');
  assert.ok(Math.abs(eHit.point.x - 50) < 0.01 && Math.abs(eHit.point.y) < 0.01);

  // З excludeId — жодного прилипання.
  assert.equal(findSnapTarget({ x: 98, y: 2 }, targets, 10, { excludeId: 'region:a' }), null);

  // Занадто далеко — null.
  assert.equal(findSnapTarget({ x: 200, y: 200 }, targets, 10), null);

  assert.equal(isClosedNear({ x: 2, y: 2 }, { x: 0, y: 0 }, 5), true);
  assert.deepEqual(midpoint({ x: 0, y: 0 }, { x: 10, y: 20 }), { x: 5, y: 10 });
  assert.deepEqual(fitViewBoxToImage(1920, 1080), { x: 0, y: 0, w: 1920, h: 1080 });
  assert.deepEqual(fitViewBoxToPolygons([[{ x: 10, y: 20 }, { x: 110, y: 120 }]], 10), { x: 0, y: 10, w: 120, h: 120 });
});

test('tracer: PNG-підкладка в БД не вважається сиротою й не експортується у .zenscenario за замовчуванням', async () => {
  const db = await seededDb();
  let clock = 1_800_002_000_000;
  const services = createServices({ db, now: () => (clock += 1000), newId: (ms) => ulid(ms) });

  const assetId = await services.registry.setMapUnderlay({
    mime: 'image/png',
    bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    origin: 'underlay.png',
  });
  assert.ok(assetId);

  // Перевірка цілісності не позначає підкладку як orphan_assets.
  const report = await services.integrity.check();
  assert.equal(report.issues.some((i) => i.code === 'orphan_assets'), false);

  // Експорт за замовчуванням пропускає kind='map'.
  const slim = await exportScenario(db, 'Без підкладки', { now: clock });
  assert.equal(slim.assets.some((a) => a.kind === 'map'), false);

  // З прапором includeUnderlay — включає.
  const full = await exportScenario(db, 'З підкладкою', { now: clock, includeUnderlay: true });
  assert.equal(full.assets.some((a) => a.kind === 'map'), true);

  // Undo прибирає і посилання, і сам запис у assets.
  await services.journal.undo();
  assert.equal(db.count('assets'), 0);
});

test('tracer: регресія ReDoS — усі реальні шляхи Зенляндії розбираються миттєво', () => {
  const start = performance.now();
  const targets = [
    ...seed.regions.map((r) => ({ id: `region:${r.id}`, polygons: parsePathToPolygons(r.pathD) })),
    ...seed.shapes.map((s) => ({ id: `shape:${s.id}`, polygons: parsePathToPolygons(s.pathD) })),
  ];
  const parseMs = performance.now() - start;
  assert.equal(targets.length, seed.regions.length + seed.shapes.length);
  assert.ok(targets.every((t) => t.polygons.length > 0));
  assert.ok(parseMs < 500, `Парсинг зайняв задовго: ${parseMs.toFixed(1)} мс`);

  const snapStart = performance.now();
  for (let i = 0; i < 20; i++) {
    findSnapTarget({ x: 500 + i * 20, y: 400 + i * 10 }, targets, 15);
  }
  const snapMs = performance.now() - snapStart;
  assert.ok(snapMs < 200, `findSnapTarget зайняв задовго: ${snapMs.toFixed(1)} мс`);
});

test('tracer: перетягування вершини не прилипає до себе та зберігає всі субшляхи (острови)', () => {
  const multiPath = 'M 0 0 L 100 0 L 100 100 L 0 100 Z M 200 10 L 240 10 L 240 50 L 200 50 Z';
  const polys = parsePathToPolygons(multiPath);
  assert.equal(polys.length, 2);

  const targets = [
    { id: 'region:main', polygons: polys },
    {
      id: 'region:neighbor',
      polygons: [
        [
          { x: 105, y: 0 },
          { x: 180, y: 0 },
          { x: 180, y: 100 },
          { x: 105, y: 100 },
        ],
      ],
    },
  ];

  // Курсор біля старої вершини (100, 0) і сусідньої (105, 0) з виключенням 'region:main':
  // НЕ має прилипати до власної старої вершини (100, 0), а має прилипнути до сусіда (105, 0).
  const hit = findSnapTarget({ x: 101, y: 0 }, targets, 10, { excludeId: 'region:main' });
  assert.ok(hit);
  assert.equal(hit.sourceId, 'region:neighbor');
  assert.deepEqual(hit.point, { x: 105, y: 0 });

  // Перетягуємо вершину (100, 0) -> (105, 0) у першому субшляху; острів (другий субшлях) лишається неушкодженим.
  const updated = polys.map((poly, pi) => (pi === 0 ? poly.map((pt, vi) => (vi === 1 ? hit.point : pt)) : poly));
  const serialized = serializePolygons(updated, 1);
  const reparsed = parsePathToPolygons(serialized);
  assert.equal(reparsed.length, 2);
  assert.deepEqual(reparsed[0]?.[1], { x: 105, y: 0 });
  assert.equal(reparsed[1]?.length, 4);
  assert.doesNotThrow(() => flattenPath(serialized));
});
