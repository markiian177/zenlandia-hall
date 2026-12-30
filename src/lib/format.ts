const intFormat = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 0 });
const decimalFormat = new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const dateTimeFormat = new Intl.DateTimeFormat('uk-UA', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const timeFormat = new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function fmtInt(value: number): string {
  return intFormat.format(value);
}

export function fmtDecimal(value: number): string {
  return decimalFormat.format(value);
}

export function fmtPercent(value: number): string {
  return `${decimalFormat.format(value)}%`;
}

export function fmtDateTime(ms: number): string {
  return dateTimeFormat.format(new Date(ms));
}

export function fmtTime(ms: number): string {
  return timeFormat.format(new Date(ms));
}

export function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${decimalFormat.format(bytes / 1024)} КБ`;
  return `${decimalFormat.format(bytes / (1024 * 1024))} МБ`;
}

/** Ініціали для запасного портрета: перші літери перших двох слів. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((part) => Array.from(part)[0] ?? '');
  return letters.join('').toUpperCase();
}

/** Число зі знаком для координат: +3, −6, 0 (справжній мінус). */
export function fmtSigned(value: number): string {
  if (value === 0) return '0';
  const body = intFormat.format(Math.abs(value));
  return value > 0 ? `+${body}` : `−${body}`;
}
