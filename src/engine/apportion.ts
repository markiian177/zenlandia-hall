/**
 * Метод найбільших залишків (Хейра): розподіляє `total` цілих одиниць пропорційно вагам.
 * За рівності залишків перевага в більшої ваги, далі в того, хто раніше в списку, тож результат стабільний.
 */
export function largestRemainder(weights: readonly number[], total: number): number[] {
  if (!Number.isInteger(total) || total < 0) {
    throw new RangeError('Кількість одиниць для розподілу має бути невід’ємним цілим числом');
  }
  if (weights.some((weight) => !Number.isFinite(weight) || weight < 0)) {
    throw new RangeError('Ваги мають бути скінченними невід’ємними числами');
  }
  const sum = weights.reduce((acc, weight) => acc + weight, 0);
  if (total === 0) return weights.map(() => 0);
  if (!(sum > 0)) {
    throw new RangeError('Сума ваг має бути додатною');
  }
  const exact = weights.map((weight) => (weight * total) / sum);
  const result = exact.map((value) => Math.floor(value));
  let left = total - result.reduce((acc, value) => acc + value, 0);
  const order = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value), weight: weights[index] ?? 0 }))
    .sort((a, b) => b.remainder - a.remainder || b.weight - a.weight || a.index - b.index);
  for (const entry of order) {
    if (left <= 0) break;
    result[entry.index] = (result[entry.index] ?? 0) + 1;
    left -= 1;
  }
  return result;
}
