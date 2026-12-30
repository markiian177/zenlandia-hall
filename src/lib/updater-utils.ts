export type UpdateStatus = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'up-to-date' | 'error';

export interface UpdateEnvironment {
  isProd: boolean;
  isTauri: boolean;
}

/**
 * Безпечно визначає, чи код зібрано у production-режимі Vite.
 * Звертається безпосередньо до `import.meta.env.PROD`, щоб Vite статично підставив `true`/`false`
 * у production/dev-збірках (без псевдонімів чи optional chaining).
 * У Node-тестах `import.meta.env` відсутній, тому `try/catch` повертає `false`.
 */
export function isProdBuild(): boolean {
  try {
    return import.meta.env.PROD === true;
  } catch {
    return false;
  }
}

/**
 * Перевіряє, чи середовище є Tauri 2 (без залежності від `withGlobalTauri` / `window.__TAURI__`).
 * Працює і з офіційним прапорцем `isTauri`, і з `__TAURI_INTERNALS__`.
 */
export function isTauriRuntime(scope: unknown = typeof window !== 'undefined' ? window : undefined): boolean {
  if (!scope || typeof scope !== 'object') return false;
  const target = scope as { __TAURI_INTERNALS__?: unknown; isTauri?: unknown };
  return '__TAURI_INTERNALS__' in target || target.isTauri === true;
}

/**
 * Автоперевірка оновлень дозволена лише у production-збірці всередині Tauri.
 * У `tauri dev`, звичайному браузері та Node-тестах мережеві запити блокуються.
 */
export function canCheckForUpdates(env: UpdateEnvironment): boolean {
  return env.isProd && env.isTauri;
}

/** Обчислює відсоток завантаження (0..100) або null, якщо загальний розмір невідомий. */
export function calcProgressPercent(downloadedBytes: number, totalBytes: number | null): number | null {
  if (totalBytes === null || !Number.isFinite(totalBytes) || totalBytes <= 0) return null;
  if (!Number.isFinite(downloadedBytes) || downloadedBytes <= 0) return 0;
  return Math.min(100, Math.round((downloadedBytes / totalBytes) * 100));
}

/** Чи схожа помилка на відсутній реліз (404) або відсутній інтернет. */
export function isTransientOrMissingReleaseError(error: unknown): boolean {
  const msg = rawErrorMessage(error).toLowerCase();
  if (!msg) return true;
  return (
    msg.includes('404') ||
    msg.includes('not found') ||
    msg.includes('no update') ||
    msg.includes('could not fetch') ||
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('dns') ||
    msg.includes('connect') ||
    msg.includes('offline')
  );
}

/** Перетворює помилку перевірки/встановлення на короткий зрозумілий текст. */
export function formatUpdateError(error: unknown, locale: 'uk' | 'en'): string {
  const raw = rawErrorMessage(error);
  const lower = raw.toLowerCase();
  if (lower.includes('404') || lower.includes('not found')) {
    return locale === 'uk' ? 'Опубліковані релізи ще не знайдено.' : 'No published releases found yet.';
  }
  if (lower.includes('network') || lower.includes('dns') || lower.includes('connect') || lower.includes('offline')) {
    return locale === 'uk' ? 'Немає з’єднання із сервером оновлень.' : 'Could not reach the update server.';
  }
  if (lower.includes('timeout') || lower.includes('timed out')) {
    return locale === 'uk' ? 'Час очікування відповіді вичерпано.' : 'Update request timed out.';
  }
  if (lower.includes('signature') || lower.includes('pubkey') || lower.includes('minisign')) {
    return locale === 'uk'
      ? 'Не вдалося перевірити цифровий підпис оновлення.'
      : 'Failed to verify the update signature.';
  }
  if (raw.trim().length > 0) return raw;
  return locale === 'uk' ? 'Невідома помилка оновлення.' : 'Unknown update error.';
}

/** Форматує байти у компактний рядок (КБ / МБ). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function rawErrorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return '';
}
