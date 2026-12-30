import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Перевіряє й нормалізує номер версії (відкидає початковий префікс `v`, якщо передано).
 * Кидає помилку, якщо формат не відповідає SemVer.
 */
export function normalizeVersion(input) {
  const trimmed = String(input ?? '').trim().replace(/^v/, '');
  if (!SEMVER_RE.test(trimmed)) {
    throw new Error(`Некоректний формат версії "${input}". Очікується SemVer, наприклад 1.0.1`);
  }
  return trimmed;
}

/** Оновлює поле `version` у тексті `package.json`, зберігаючи форматування та переноси рядків. */
export function bumpPackageJson(content, nextVersion) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const parsed = JSON.parse(content);
  parsed.version = nextVersion;
  return `${JSON.stringify(parsed, null, 2).replace(/\n/g, eol)}${eol}`;
}

/** Оновлює поле `version` у тексті `src-tauri/tauri.conf.json`, зберігаючи форматування та переноси рядків. */
export function bumpTauriConf(content, nextVersion) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const parsed = JSON.parse(content);
  parsed.version = nextVersion;
  return `${JSON.stringify(parsed, null, 2).replace(/\n/g, eol)}${eol}`;
}

/** Оновлює `version = "..."` виключно в секції `[package]` файлу `src-tauri/Cargo.toml`. */
export function bumpCargoToml(content, nextVersion) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  let inPackage = false;
  let foundPackage = false;
  let updated = false;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (/^\[.*\]$/.test(trimmed)) {
      if (trimmed === '[package]') {
        inPackage = true;
        foundPackage = true;
        continue;
      }
      if (inPackage) break;
      continue;
    }

    if (inPackage && /^version\s*=\s*"[^"]*"/.test(trimmed)) {
      lines[i] = lines[i].replace(/^(\s*version\s*=\s*")([^"]*)(")/, `$1${nextVersion}$3`);
      updated = true;
      break;
    }
  }

  if (!foundPackage) {
    throw new Error('У Cargo.toml не знайдено секцію [package].');
  }
  if (!updated) {
    throw new Error('У секції [package] файлу Cargo.toml не знайдено поле version.');
  }

  return lines.join(eol);
}

/** Синхронно оновлює версію у всіх трьох конфігураційних файлах у вказаній кореневій теці. */
export function bumpVersionInDir(rootDir, rawVersion) {
  const nextVersion = normalizeVersion(rawVersion);
  const targets = [
    { rel: 'package.json', transform: bumpPackageJson },
    { rel: path.join('src-tauri', 'Cargo.toml'), transform: bumpCargoToml },
    { rel: path.join('src-tauri', 'tauri.conf.json'), transform: bumpTauriConf },
  ];

  const updated = [];
  for (const target of targets) {
    const abs = path.join(rootDir, target.rel);
    const before = readFileSync(abs, 'utf8');
    const after = target.transform(before, nextVersion);
    writeFileSync(abs, after, 'utf8');
    updated.push(target.rel);
  }

  return { version: nextVersion, files: updated };
}

function main() {
  const arg = process.argv[2];
  if (!arg) {
    console.error('Використання: npm run bump <version>  (наприклад: npm run bump 1.0.1)');
    process.exit(1);
  }

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const rootDir = path.resolve(scriptDir, '..');
  const result = bumpVersionInDir(rootDir, arg);
  console.log(`Версію оновлено до ${result.version}:`);
  for (const file of result.files) {
    console.log(`  - ${file}`);
  }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
