/** Помилка конфігурації виборів: некоректні правила, порожній список кандидатів тощо. */
export class ElectionConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ElectionConfigError';
  }
}

/** Недопустимий перехід між станами держави. */
export class RegimeTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RegimeTransitionError';
  }
}
