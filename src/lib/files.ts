// Допоміжні функції для роботи з файлами (нативний діалог ОС у Tauri + браузерний фолбек).
import { bridge, isTauri } from './bridge.ts';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 МБ
export const MAX_SCENARIO_BYTES = 40 * 1024 * 1024; // 40 МБ

export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.png,.jpg,.jpeg,.webp,.gif,.svg';
export const SCENARIO_ACCEPT = '.zenscenario,.json,application/json';

const EXT_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
};

const ALLOWED_IMAGE_MIMES = new Set(Object.values(EXT_MIME));

export interface PickedImage {
  mime: string;
  bytes: Uint8Array;
  fileName: string;
}

/** Відкриває стандартний системний вибір файлу через тимчасовий <input type="file">. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    input.style.opacity = '0';

    let settled = false;
    const finish = (file: File | null): void => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(file);
    };

    input.addEventListener('change', () => {
      finish(input.files?.[0] ?? null);
    });
    input.addEventListener('cancel', () => {
      finish(null);
    });

    document.body.appendChild(input);
    input.click();
  });
}

export async function readFileAsBytes(file: File): Promise<Uint8Array> {
  const buffer = await file.arrayBuffer();
  return new Uint8Array(buffer);
}

export async function readFileAsText(file: File): Promise<string> {
  return file.text();
}

export function detectImageMime(file: File, bytes: Uint8Array): string {
  const raw = file.type.trim().toLowerCase();
  if (ALLOWED_IMAGE_MIMES.has(raw)) return raw;

  // Сигнатури поширених растрових форматів
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (ext in EXT_MIME) return EXT_MIME[ext] ?? 'application/octet-stream';
  return raw || 'application/octet-stream';
}

/** Пропонує користувачеві обрати файл зображення, перевіряє розмір і тип. */
export async function pickImageFile(): Promise<PickedImage | null> {
  const file = await pickFile(IMAGE_ACCEPT);
  if (!file) return null;
  if (file.size === 0) throw new Error('Вибраний файл порожній');
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error(`Зображення завелике (${Math.round(file.size / 1024)} КБ). Максимум — 5 МБ.`);
  }
  const bytes = await readFileAsBytes(file);
  const mime = detectImageMime(file, bytes);
  if (!ALLOWED_IMAGE_MIMES.has(mime)) {
    throw new Error(`Непідтримуваний формат зображення: ${mime}. Дозволені PNG, JPEG, WebP, GIF, SVG.`);
  }
  return { mime, bytes, fileName: file.name };
}

/** Завантажує Blob як файл через тимчасове посилання <a download>. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Відкладене вивільнення, щоб браузер встиг ініціювати збереження.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Завантажує об'єкт як відформатований JSON-файл. */
export function downloadJson(data: unknown, filename: string): void {
  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  downloadBlob(blob, filename);
}

export interface SaveJsonResult {
  saved: boolean;
  path?: string;
  fileName?: string;
}

/** Витягує назву файлу зі шляху незалежно від роздільника (`/` або `\`). */
export function baseFileName(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

/**
 * Зберігає JSON через нативний діалог «Зберегти як» у Tauri 2.
 * У звичайному браузері використовує стандартний blob-download.
 */
export async function saveJsonWithDialog(
  data: unknown,
  defaultFilename: string,
  options?: { title?: string; filterName?: string; extensions?: string[] },
): Promise<SaveJsonResult> {
  if (!isTauri()) {
    downloadJson(data, defaultFilename);
    return { saved: true, fileName: defaultFilename };
  }

  const { save } = await import('@tauri-apps/plugin-dialog');
  const selected = await save({
    defaultPath: defaultFilename,
    title: options?.title,
    filters: [
      {
        name: options?.filterName ?? 'Zenlandia Scenario',
        extensions: options?.extensions ?? ['zenscenario', 'json'],
      },
    ],
  });

  if (!selected) return { saved: false };

  // На Linux (GTK) користувач може ввести назву без розширення — акуратно додаємо основне.
  const primaryExt = options?.extensions?.[0];
  let finalPath = selected;
  if (primaryExt && !/\.[a-z0-9]+$/i.test(baseFileName(finalPath))) {
    finalPath = `${finalPath}.${primaryExt}`;
  }

  const json = JSON.stringify(data, null, 2);
  await bridge.saveTextFile(finalPath, json);
  return { saved: true, path: finalPath, fileName: baseFileName(finalPath) };
}

/** Готує безпечне ім'я файлу (кирилиця, латиниця, цифри, дефіс, підкреслення). */
export function slugifyFileName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]+/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || 'scenario';
}

export interface ParsedSvgPath {
  id: string;
  label: string;
  pathD: string;
}

export interface ParsedSvgMap {
  viewBox: string;
  paths: ParsedSvgPath[];
}

export const SVG_ACCEPT = 'image/svg+xml,.svg';

/** Розбирає SVG-файл карти, дістає viewBox та всі валідні елементи <path d="...">. */
export function extractSvgPaths(svgText: string): ParsedSvgMap {
  if (typeof DOMParser === 'undefined') {
    throw new Error('DOMParser недоступний у цьому середовищі');
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, 'image/svg+xml');
  const svgEl = doc.querySelector('svg');
  if (!svgEl) {
    throw new Error('Файл не містить кореневого елемента <svg>');
  }

  let viewBox = svgEl.getAttribute('viewBox')?.trim() ?? '';
  if (!viewBox) {
    const w = Number.parseFloat(svgEl.getAttribute('width') ?? '');
    const h = Number.parseFloat(svgEl.getAttribute('height') ?? '');
    viewBox = Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0 ? `0 0 ${w} ${h}` : '0 0 1000 600';
  }

  const paths: ParsedSvgPath[] = [];
  const rawPaths = svgEl.querySelectorAll('path');
  rawPaths.forEach((node, index) => {
    const d = node.getAttribute('d')?.trim() ?? '';
    if (!d) return;
    const rawId = node.getAttribute('id')?.trim() || `region-${index + 1}`;
    const titleEl = node.querySelector('title');
    const label =
      node.getAttribute('data-name')?.trim() ||
      node.getAttribute('aria-label')?.trim() ||
      titleEl?.textContent?.trim() ||
      rawId;
    paths.push({ id: rawId, label, pathD: d });
  });

  return { viewBox, paths };
}

