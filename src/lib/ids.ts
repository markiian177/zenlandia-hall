// Ідентифікатори: ULID (час + випадковість) замість міток часу як первинних ключів.

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function randomBytes(count: number): Uint8Array {
  const out = new Uint8Array(count);
  globalThis.crypto.getRandomValues(out);
  return out;
}

/** ULID: 10 символів часу + 16 символів випадковості (Crockford base32), без BigInt. */
export function ulid(nowMs: number = Date.now()): string {
  if (!Number.isFinite(nowMs) || nowMs < 0) {
    throw new RangeError('Некоректний час для ULID');
  }
  let time = Math.floor(nowMs);
  let timePart = '';
  for (let i = 0; i < 10; i++) {
    timePart = ALPHABET[time % 32] + timePart;
    time = Math.floor(time / 32);
  }
  const bytes = randomBytes(10);
  let randomPart = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      randomPart += ALPHABET[(buffer >> (bits - 5)) & 31];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  return timePart + randomPart;
}

/** Ідентифікатор файлу світу: нижній регістр, дозволений Rust-шаром (a-z, 0-9, '-', '_'). */
export function newWorldId(nowMs: number = Date.now()): string {
  return `w-${ulid(nowMs).toLowerCase()}`;
}
