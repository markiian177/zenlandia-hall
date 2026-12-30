import { BILL_COORDINATES, BILL_GROUPS, HEAD_OF_STATE_TITLES } from './bills.generated.ts';
import type { BillCategory, BillCoordinates, BillGroup } from './bills.generated.ts';

export { BILL_COORDINATES, BILL_GROUPS, HEAD_OF_STATE_TITLES };
export type { BillCategory, BillCoordinates, BillGroup };

/** Ідентифікатори законопроєктів з особливою процедурою. */
export const SPECIAL = {
  impeachment: 'impeachment',
  noConfidence: 'no_confidence_vote',
  referendum: 'referendum',
  restoreDemocracy: 'restore_democracy',
  moveCapital: 'move_capital',
  electoralSystem: 'electoral_system_change',
  constitutionalReform: 'constitutional_reform',
  powerGrab: 'authoritarian_power_grab',
  martialLaw: 'martial_law',
  cancelMartialLaw: 'cancel_martial_law',
  stateOfEmergency: 'state_of_emergency',
  cancelStateOfEmergency: 'cancel_state_of_emergency',
  annexation: 'annexation',
} as const;

export const DECREE_GROUP = 'Укази Вождя';
export const STATE_GROUP = 'Державний Устрій';

/** Групи, доступні в поточному режимі: за авторитаризму лише укази, без нього всі, крім указів. */
export function visibleBillGroups(authoritarian: boolean): BillGroup[] {
  return BILL_GROUPS.filter((group) => (authoritarian ? group.name !== STATE_GROUP : group.name !== DECREE_GROUP));
}

export function findBill(id: string): { group: BillGroup; category: BillCategory } | null {
  for (const group of BILL_GROUPS) {
    const category = group.categories.find((entry) => entry.id === id);
    if (category) return { group, category };
  }
  return null;
}

/** Чи потрібен законопроєкту ініціатор (коаліція чи опозиція) в мирній демократії. */
export function needsInitiator(categoryId: string): boolean {
  return categoryId !== SPECIAL.impeachment && categoryId !== SPECIAL.noConfidence && categoryId !== SPECIAL.referendum;
}

/** Назва за замовчуванням для законопроєктів, у яких вона випливає з категорії. */
export function defaultBillTitle(categoryId: string, context: { headOfStateTitle: string; presidentName?: string; regionName?: string; threshold?: number }): string | null {
  switch (categoryId) {
    case SPECIAL.noConfidence:
      return 'Вотум недовіри уряду';
    case SPECIAL.impeachment:
      return `Імпічмент (${context.headOfStateTitle}${context.presidentName ? ` ${context.presidentName}` : ''})`;
    case SPECIAL.restoreDemocracy:
      return 'Указ про відновлення демократії';
    case SPECIAL.moveCapital:
      return context.regionName ? `Перенесення столиці до регіону ${context.regionName}` : null;
    case SPECIAL.electoralSystem:
    case SPECIAL.constitutionalReform:
      return context.threshold !== undefined ? `Зміна прохідного бар'єру до ${context.threshold}%` : null;
    default:
      return null;
  }
}
