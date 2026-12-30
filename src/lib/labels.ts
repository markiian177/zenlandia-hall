import type { Regime, SecurityState } from '../engine/types.ts';

export const REGIME_LABEL: Record<Regime, string> = {
  democracy: 'Демократія',
  authoritarian: 'Авторитарний режим',
};

export const SECURITY_LABEL: Record<SecurityState, string> = {
  peace: 'Мирний час',
  emergency: 'Надзвичайний стан',
  martial: 'Воєнний стан',
};
