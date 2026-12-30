import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  calcProgressPercent,
  canCheckForUpdates,
  formatBytes,
  formatUpdateError,
  isProdBuild,
  isTauriRuntime,
  isTransientOrMissingReleaseError,
} from '../src/lib/updater-utils.ts';
import { isTauri } from '../src/lib/bridge.ts';
import {
  bumpCargoToml,
  bumpPackageJson,
  bumpTauriConf,
  bumpVersionInDir,
  normalizeVersion,
} from '../scripts/bump-version.mjs';

test('updater-utils: безпечне середовище поза Tauri та production', () => {
  // У Node-тестах import.meta.env відсутній, тож isProdBuild() має безпечно повертати false.
  assert.equal(isProdBuild(), false);
  assert.equal(isTauriRuntime(undefined), false);
  assert.equal(isTauriRuntime({}), false);
  assert.equal(isTauriRuntime({ __TAURI__: {} }), false);
  assert.equal(isTauriRuntime({ __TAURI_INTERNALS__: {} }), true);
  assert.equal(isTauriRuntime({ isTauri: true }), true);
  assert.equal(canCheckForUpdates({ isProd: false, isTauri: false }), false);
  assert.equal(canCheckForUpdates({ isProd: false, isTauri: true }), false);
  assert.equal(canCheckForUpdates({ isProd: true, isTauri: false }), false);
  assert.equal(canCheckForUpdates({ isProd: true, isTauri: true }), true);
});

test('bridge.isTauri: коректно працює поза Tauri і з моком __TAURI_INTERNALS__', () => {
  const g = globalThis as unknown as { window?: Record<string, unknown>; isTauri?: unknown };
  const prevWindow = g.window;
  const prevIsTauri = g.isTauri;
  try {
    delete g.window;
    delete g.isTauri;
    assert.equal(isTauri(), false);

    g.window = {};
    assert.equal(isTauri(), false);

    // Імітація Tauri 2 без withGlobalTauri (є лише __TAURI_INTERNALS__)
    g.window = { __TAURI_INTERNALS__: {} };
    assert.equal(isTauri(), true);

    // Імітація офіційного глобального прапорця Tauri 2
    g.window = {};
    g.isTauri = true;
    assert.equal(isTauri(), true);
  } finally {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
    if (prevIsTauri === undefined) delete g.isTauri;
    else g.isTauri = prevIsTauri;
  }
});

test('updater-utils: isProdBuild звертається напряму до import.meta.env.PROD для статичної підстановки Vite', () => {
  const src = readFileSync('src/lib/updater-utils.ts', 'utf8');
  assert.match(src, /import\.meta\.env\.PROD\s*===\s*true/);
  assert.doesNotMatch(src, /const\s+meta\s*=\s*import\.meta/);
});

test('updater-utils: обчислення прогресу та форматування байтів і помилок', () => {
  assert.equal(calcProgressPercent(100, null), null);
  assert.equal(calcProgressPercent(100, 0), null);
  assert.equal(calcProgressPercent(0, 100), 0);
  assert.equal(calcProgressPercent(50, 200), 25);
  assert.equal(calcProgressPercent(350, 200), 100);

  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');

  assert.equal(isTransientOrMissingReleaseError('HTTP 404 Not Found'), true);
  assert.equal(isTransientOrMissingReleaseError(new Error('network error')), true);
  assert.equal(isTransientOrMissingReleaseError('Request timed out'), true);
  assert.equal(isTransientOrMissingReleaseError('Invalid signature'), false);

  assert.match(formatUpdateError('404 not found', 'uk'), /релізи/);
  assert.match(formatUpdateError('404 not found', 'en'), /releases/i);
  assert.match(formatUpdateError('network offline', 'uk'), /з’єднання/);
  assert.match(formatUpdateError('Invalid signature', 'uk'), /підпис/);
  assert.match(formatUpdateError('Invalid signature', 'en'), /signature/i);
  assert.match(formatUpdateError('Some unexpected failure', 'en'), /Some unexpected failure/);
});

test('bump-version: валідація SemVer і оновлення окремих файлів', () => {
  assert.equal(normalizeVersion('1.0.1'), '1.0.1');
  assert.equal(normalizeVersion('v1.2.3'), '1.2.3');
  assert.equal(normalizeVersion('2.0.0-beta.1'), '2.0.0-beta.1');
  assert.throws(() => normalizeVersion(''));
  assert.throws(() => normalizeVersion('1.0'));
  assert.throws(() => normalizeVersion('not-a-version'));

  const pkg = JSON.stringify({ name: 'zenlandia-hall', version: '1.0.0' }, null, 2) + '\n';
  assert.equal(JSON.parse(bumpPackageJson(pkg, '1.0.1')).version, '1.0.1');

  const conf = JSON.stringify({ productName: 'Zenlandia Counting Hall', version: '1.0.0' }, null, 2) + '\n';
  assert.equal(JSON.parse(bumpTauriConf(conf, '1.0.1')).version, '1.0.1');

  const cargo = `[package]\nname = "zenlandia-hall"\n\nversion = "1.0.0"\nedition = "2021"\n\n[dependencies]\ntauri = { version = "2", features = [] }\n`;
  const bumpedCargo = bumpCargoToml(cargo, '1.2.3');
  assert.match(bumpedCargo, /version = "1\.2\.3"/);
  // Залежності не мають змінюватись.
  assert.match(bumpedCargo, /tauri = \{ version = "2", features = \[\] \}/);

  assert.throws(() => bumpCargoToml('[dependencies]\nserde = "1"\n', '1.0.1'));
  assert.throws(() => bumpCargoToml('[package]\nname = "demo"\n', '1.0.1'));
});

test('bump-version: bumpVersionInDir синхронно оновлює всі три файли', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'zenlandia-bump-'));
  try {
    mkdirSync(path.join(dir, 'src-tauri'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), '{\n  "name": "test",\n  "version": "1.0.0"\n}\n', 'utf8');
    writeFileSync(
      path.join(dir, 'src-tauri', 'Cargo.toml'),
      '[package]\nname = "test"\nversion = "1.0.0"\n\n[dependencies]\nserde = { version = "1" }\n',
      'utf8',
    );
    writeFileSync(
      path.join(dir, 'src-tauri', 'tauri.conf.json'),
      '{\n  "productName": "Test",\n  "version": "1.0.0"\n}\n',
      'utf8',
    );

    const result = bumpVersionInDir(dir, '1.0.1');
    assert.equal(result.version, '1.0.1');
    assert.equal(result.files.length, 3);

    assert.equal(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).version, '1.0.1');
    assert.equal(JSON.parse(readFileSync(path.join(dir, 'src-tauri', 'tauri.conf.json'), 'utf8')).version, '1.0.1');
    const cargoAfter = readFileSync(path.join(dir, 'src-tauri', 'Cargo.toml'), 'utf8');
    assert.match(cargoAfter, /\[package\]\nname = "test"\nversion = "1\.0\.1"/);
    assert.match(cargoAfter, /serde = \{ version = "1" \}/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('конфігурація автооновлень Tauri 2 коректно налаштована', () => {
  const tauriConf = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')) as {
    bundle?: { createUpdaterArtifacts?: boolean };
    plugins?: { updater?: { pubkey?: string; endpoints?: string[] } };
  };
  assert.equal(tauriConf.bundle?.createUpdaterArtifacts, true);
  assert.ok(tauriConf.plugins?.updater?.pubkey && tauriConf.plugins.updater.pubkey.length > 20);
  assert.deepEqual(tauriConf.plugins?.updater?.endpoints, [
    'https://github.com/markiian177/zenlandia-hall/releases/latest/download/latest.json',
  ]);

  const caps = JSON.parse(readFileSync('src-tauri/capabilities/default.json', 'utf8')) as {
    permissions?: string[];
  };
  assert.ok(caps.permissions?.includes('updater:default'));
  assert.ok(caps.permissions?.includes('process:allow-restart'));
});
