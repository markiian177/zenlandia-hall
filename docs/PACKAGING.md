# Пакування, підпис та оновлення

Цей документ описує локальну збірку інсталяторів «Залу підрахунку», генерацію іконок і опційне підключення
цифрового підпису та автооновлення.

## Локальна збірка (без ключів і сертифікатів)

За замовчуванням **цифровий підпис** і **автооновлення** вимкнені, щоб локальна збірка працювала відразу:

```bash
npm install
npx tsc --noEmit
npm test
npm run check
npm run tauri build
```

Готові артефакти для Windows (NSIS та MSI) з’являться у:

- `src-tauri/target/release/bundle/nsis/` — `.exe`-інсталятор (встановлення для поточного користувача без прав адміністратора, мови: українська та англійська).
- `src-tauri/target/release/bundle/msi/` — `.msi`-пакет (Windows Installer).

## Регенерація іконок

Вихідна векторна іконка лежить у `src-tauri/icons/source.svg`. Щоб оновити повний набір іконок для всіх платформ
(`icon.ico`, `icon.icns`, PNG, StoreLogo, iOS/Android):

```bash
npx tauri icon src-tauri/icons/source.svg
```

## CI через GitHub Actions

Шаблон знаходиться в `.github/workflows/release.yml`:

- На кожен `push` / `pull_request` у `main` виконуються `npx tsc --noEmit`, `npm test`, `npm run check`, `npm run build` і `cargo check`.
- На пуш тега `v*` або ручний запуск (`workflow_dispatch`) створюється чернетка релізу й збираються пакети для Windows (`nsis`, `msi`), macOS і Linux (`appimage`, `deb`).

## Опційний цифровий підпис (Code Signing)

### Windows

1. Отримайте EV/OV-сертифікат (або використовуйте Azure Trusted Signing).
2. Додайте в налаштування CI або локально задайте змінні середовища й `bundle.windows.certificateThumbprint` (або `signCommand`) у `src-tauri/tauri.conf.json`.
3. Не комітьте файли `.pfx` та паролі в репозиторій.

### macOS

1. Отримайте Developer ID Application сертифікат Apple.
2. Задайте секрети `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` у GitHub Actions.

## Опційне автооновлення (`tauri-plugin-updater`)

Плагін автооновлення навмисно **не** увімкнений у `tauri.conf.json`, щоб не вимагати публічних ключів під час локальних збірок.
Коли знадобиться увімкнути його для продакшну:

1. Додайте залежність: `npm run tauri add updater`.
2. Згенеруйте пару ключів: `npx tauri signer generate -w ~/.tauri/zenlandia.key`.
3. Пропишіть публічний ключ у `plugins.updater.pubkey` та URL маніфесту (`latest.json`) у `plugins.updater.endpoints`.
4. Зберігайте приватний ключ лише в секретах CI (`TAURI_SIGNING_PRIVATE_KEY` і `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`).
