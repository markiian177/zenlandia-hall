import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PathParseError,
  areaAndCentroid,
  boundingBox,
  computeRegionGeometry,
  flattenPath,
  labelPoint,
  pathHash,
  pointInShape,
} from '../src/engine/geometry.ts';
import { tileCartogram } from '../src/engine/cartogram.ts';
import { clampView, fitTo, formatViewBox, panBy, parseViewBox, zoomAt, zoomLevel } from '../src/engine/viewbox.ts';
import { seed } from './helpers.ts';

const close = (a: number, b: number, tolerance = 1e-6): boolean => Math.abs(a - b) <= tolerance;

test('flattenPath: абсолютні й відносні команди, H/V, неявні повтори, закриття', () => {
  assert.deepEqual(flattenPath('M0 0 L10 0 L10 10 L0 10 Z'), [[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]]);
  assert.deepEqual(flattenPath('m 5 5 10 0 0 10 -10 0 z'), [[{ x: 5, y: 5 }, { x: 15, y: 5 }, { x: 15, y: 15 }, { x: 5, y: 15 }]]);
  assert.deepEqual(flattenPath('M0,0 h10 v10 H0 V0'), [[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 0 }]]);
  const two = flattenPath('M0 0 L1 0 L1 1 Z M5 5 L6 5 L6 6 Z');
  assert.equal(two.length, 2);
  assert.equal(two[1]?.[0]?.x, 5);
});

test('flattenPath: криві Безьє й дуги дають точки на кривій', () => {
  const cubicCurve = flattenPath('M0 0 C0 10 10 10 10 0')[0] ?? [];
  assert.equal(cubicCurve.length, 13);
  assert.ok(close(cubicCurve[6]?.y ?? 0, 7.5));
  assert.deepEqual(cubicCurve[cubicCurve.length - 1], { x: 10, y: 0 });
  assert.ok(flattenPath('M0 0 S5 5 10 0')[0]?.length === 13);
  assert.ok(flattenPath('M0 0 Q5 10 10 0')[0]?.length === 13);
  assert.ok(flattenPath('M0 0 Q5 10 10 0 T20 0')[0]?.length === 25);

  const circle = flattenPath('M10 0 A10 10 0 1 1 -10 0 A10 10 0 1 1 10 0 Z');
  const found = areaAndCentroid(circle);
  assert.ok(found);
  assert.ok(Math.abs(found.area - Math.PI * 100) < 5, `area=${found.area}`);
  assert.ok(Math.hypot(found.centroid.x, found.centroid.y) < 0.2);
  const compact = flattenPath('M0 0 a5 5 0 0110 0')[0] ?? [];
  assert.ok(compact.length > 4);
  assert.deepEqual(compact[compact.length - 1], { x: 10, y: 0 });
});

test('flattenPath відхиляє некоректні шляхи', () => {
  assert.throws(() => flattenPath('10 10 L5 5'), PathParseError);
  assert.throws(() => flattenPath('M0 0 X5 5'), PathParseError);
  assert.throws(() => flattenPath('M0'), PathParseError);
  assert.throws(() => flattenPath('M0 0 A5 5 0 2 1 10 0'), PathParseError);
  assert.deepEqual(flattenPath(''), []);
  assert.equal(boundingBox([]), null);
});

test('площа, центроїд, дірки й точка всередині', () => {
  const square = flattenPath('M0 0 H10 V10 H0 Z');
  assert.deepEqual(areaAndCentroid(square), { area: 100, centroid: { x: 5, y: 5 } });
  const withHole = flattenPath('M0 0 H10 V10 H0 Z M3 3 V7 H7 V3 Z');
  const holed = areaAndCentroid(withHole);
  assert.ok(holed && close(holed.area, 84));
  assert.equal(pointInShape({ x: 5, y: 5 }, withHole), false);
  assert.equal(pointInShape({ x: 1, y: 1 }, withHole), true);
  assert.equal(areaAndCentroid([[{ x: 0, y: 0 }, { x: 1, y: 1 }]]), null);
});

test('точка підпису лежить усередині навіть увігнутої фігури', () => {
  const shape = flattenPath('M0 0 H30 V30 H20 V10 H10 V30 H0 Z'); // літера «П»
  const box = boundingBox(shape);
  assert.ok(box);
  const label = labelPoint(shape, box, { x: 15, y: 20 });
  assert.equal(pointInShape(label, shape), true);
  assert.equal(pointInShape({ x: 15, y: 20 }, shape), false);
});

test('сусідство: близькі фігури сусіди, далекі ні, відношення симетричне', () => {
  const geometry = computeRegionGeometry([
    { id: 'a', pathD: 'M0 0 H10 V10 H0 Z' },
    { id: 'b', pathD: 'M11 0 H21 V10 H11 Z' },
    { id: 'c', pathD: 'M100 100 H110 V110 H100 Z' },
    { id: 'empty', pathD: '   ' },
  ]);
  assert.equal(geometry.length, 3);
  const byId = new Map(geometry.map((entry) => [entry.regionId, entry]));
  assert.deepEqual(byId.get('a')?.neighbors, ['b']);
  assert.deepEqual(byId.get('b')?.neighbors, ['a']);
  assert.deepEqual(byId.get('c')?.neighbors, []);
  assert.equal(byId.get('a')?.pathHash, pathHash('M0 0 H10 V10 H0 Z'));
  assert.notEqual(pathHash('M0 0'), pathHash('M0 1'));
});

test('геометрія сценарію Зенляндії: усі регіони розібрано, центроїди й підписи всередині меж', () => {
  const geometry = computeRegionGeometry(seed.regions.map((region) => ({ id: region.id, pathD: region.pathD })));
  assert.equal(geometry.length, 21);
  const viewBox = parseViewBox(seed.mapViewBox);
  for (const entry of geometry) {
    assert.ok(entry.area > 0, entry.regionId);
    assert.ok(entry.bbox.x >= viewBox.x && entry.bbox.y >= viewBox.y, entry.regionId);
    assert.ok(entry.bbox.x + entry.bbox.w <= viewBox.x + viewBox.w && entry.bbox.y + entry.bbox.h <= viewBox.y + viewBox.h, entry.regionId);
    const lines = flattenPath(seed.regions.find((region) => region.id === entry.regionId)?.pathD ?? '');
    assert.equal(pointInShape(entry.label, lines), true, `label ${entry.regionId}`);
    for (const other of entry.neighbors) {
      assert.ok(geometry.find((candidate) => candidate.regionId === other)?.neighbors.includes(entry.regionId), `${entry.regionId}~${other}`);
    }
  }
  const capital = geometry.find((entry) => entry.regionId === 'capital');
  assert.ok((capital?.neighbors.length ?? 0) >= 5);
  assert.deepEqual(geometry.find((entry) => entry.regionId === 'mini_island')?.neighbors, []);
});

test('картограма: усі регіони в різних клітинках, порядок схожий на географію, результат стабільний', () => {
  const items = seed.regions.map((region, index) => ({ id: region.id, x: (index * 37) % 100, y: (index * 53) % 100, weight: region.population }));
  const first = tileCartogram(items);
  const again = tileCartogram([...items].reverse());
  assert.deepEqual(first, again);
  const keys = new Set(Object.values(first.cells).map((cell) => `${cell.col},${cell.row}`));
  assert.equal(keys.size, items.length);
  for (const cell of Object.values(first.cells)) {
    assert.ok(cell.col >= 0 && cell.col < first.columns && cell.row >= 0 && cell.row < first.rows);
  }
  assert.ok(first.columns * first.rows >= items.length);

  const line = tileCartogram([{ id: 'w', x: 0, y: 0 }, { id: 'e', x: 100, y: 0 }, { id: 'm', x: 50, y: 0 }]);
  assert.ok((line.cells.w?.col ?? 9) < (line.cells.m?.col ?? 0) && (line.cells.m?.col ?? 9) < (line.cells.e?.col ?? 0));
  assert.deepEqual(tileCartogram([]), { cells: {}, columns: 0, rows: 0 });
  assert.throws(() => tileCartogram([{ id: 'a', x: 0, y: 0 }, { id: 'a', x: 1, y: 1 }]), RangeError);
});

test('картограма Зенляндії за справжніми центроїдами зберігає відносне розташування', () => {
  const geometry = computeRegionGeometry(seed.regions.map((region) => ({ id: region.id, pathD: region.pathD })));
  const items = geometry.map((entry) => ({ id: entry.regionId, x: entry.centroid.x, y: entry.centroid.y, weight: seed.regions.find((region) => region.id === entry.regionId)?.population ?? 0 }));
  const tiles = tileCartogram(items);
  assert.equal(new Set(Object.values(tiles.cells).map((cell) => `${cell.col},${cell.row}`)).size, 21);
  assert.ok((tiles.cells.tihakvasko?.col ?? 99) < (tiles.cells.main_colony?.col ?? 0));
  assert.ok((tiles.cells.admincity?.row ?? 99) < (tiles.cells.far_centre_green?.row ?? 0));
});

test('viewBox: розбір, форматування, масштаб у точці, панорама й межі', () => {
  const base = parseViewBox('0 0 1920 1080');
  assert.deepEqual(base, { x: 0, y: 0, w: 1920, h: 1080 });
  assert.equal(formatViewBox({ x: 1.234, y: 0, w: 100, h: 50 }), '1.23 0 100 50');
  assert.throws(() => parseViewBox('0 0 0 10'), RangeError);
  assert.throws(() => parseViewBox('abc'), RangeError);
  assert.throws(() => parseViewBox('0 0 10'), RangeError);

  const zoomed = zoomAt(base, 2, { x: 960, y: 540 }, base);
  assert.deepEqual(zoomed, { x: 480, y: 270, w: 960, h: 540 });
  assert.equal(zoomLevel(zoomed, base), 2);
  const focus = { x: 400, y: 300 };
  const atFocus = zoomAt(base, 4, focus, base);
  assert.ok(close((focus.x - atFocus.x) / atFocus.w, focus.x / base.w, 1e-9));
  assert.deepEqual(zoomAt(zoomed, 0.1, { x: 960, y: 540 }, base), base);
  assert.equal(zoomAt(base, 1000, focus, base).w, base.w / 12);
  assert.deepEqual(zoomAt(base, Number.NaN, focus, base), base);

  const panned = panBy(zoomed, -5000, 5000, base);
  assert.deepEqual(panned, { x: 0, y: 540, w: 960, h: 540 });
  assert.deepEqual(clampView({ x: -10, y: -10, w: 5000, h: (5000 * 1080) / 1920 }, base), base);
  assert.ok(clampView({ x: 0, y: 0, w: 5000, h: 5000 }, base).h <= base.h);

  const fitted = fitTo({ x: 100, y: 100, w: 100, h: 50 }, base);
  assert.ok(close(fitted.w / fitted.h, base.w / base.h, 1e-9));
  assert.ok(fitted.x <= 100 && fitted.x + fitted.w >= 200);
});
