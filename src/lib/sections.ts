import type { IconName } from './ui/icons.ts';

export type SectionId =
  | 'dashboard'
  | 'chamber'
  | 'senate'
  | 'head'
  | 'votes'
  | 'map'
  | 'registry'
  | 'archive'
  | 'analytics'
  | 'campaign';

/** Номер етапу реалізації, на якому зараз проєкт: розділи з більшим номером ще закриті. */
export const CURRENT_STAGE = 10;

export interface SectionMeta {
  id: SectionId;
  label: string;
  icon: IconName;
  /** Номер етапу реалізації, на якому розділ стає робочим. 1 = уже працює. */
  stage: number;
  group: number;
  summary: string;
  details: string[];
}

export const SECTIONS: readonly SectionMeta[] = [
  {
    id: 'dashboard',
    label: 'Панель',
    icon: 'panel',
    stage: 1,
    group: 0,
    summary: 'Паспорт світу: карта, цифри держави, партії та останні події.',
    details: [],
  },
  {
    id: 'chamber',
    label: 'Палата',
    icon: 'chamber',
    stage: 5,
    group: 1,
    summary: 'Парламентські вибори в режимі «Виборча ніч».',
    details: [],
  },
  {
    id: 'senate',
    label: 'Сенат',
    icon: 'senate',
    stage: 5,
    group: 1,
    summary: 'Вибори до Сенату на тій самій моделі електорату, що й Палата.',
    details: [],
  },
  {
    id: 'head',
    label: 'Глава держави',
    icon: 'head',
    stage: 5,
    group: 1,
    summary: 'Президентські вибори з реєстрацією кандидатів і турами.',
    details: [],
  },
  {
    id: 'votes',
    label: 'Зал голосувань',
    icon: 'votes',
    stage: 6,
    group: 1,
    summary: 'Закони, вето, імпічмент, вотум недовіри й референдум.',
    details: [],
  },
  {
    id: 'map',
    label: 'Карта',
    icon: 'map',
    stage: 4,
    group: 2,
    summary: 'Шари карти, картограма, історія виборів і напівколо палати.',
    details: [],
  },
  {
    id: 'registry',
    label: 'Реєстр',
    icon: 'registry',
    stage: 1,
    group: 2,
    summary: 'Редагування партій, політиків, регіонів, стосунків, карти та сценаріїв.',
    details: [],
  },
  {
    id: 'archive',
    label: 'Архів',
    icon: 'archive',
    stage: 8,
    group: 2,
    summary: 'Усі вибори й голосування у вигляді протоколів.',
    details: [
      'Єдиний журнал із фільтрами, пошуком і закріпленням записів.',
      'Протокол ЦВК у PDF для будь-яких виборів.',
    ],
  },
  {
    id: 'analytics',
    label: 'Аналітика',
    icon: 'analytics',
    stage: 8,
    group: 2,
    summary: 'Тренди партій, регіональний своп, життєвий цикл урядів.',
    details: ['Порівняння циклів виборів, експорт CSV та зображень графіків.'],
  },
  {
    id: 'campaign',
    label: 'Кампанія',
    icon: 'calendar',
    stage: 9,
    group: 2,
    summary: 'Календар, ігрова дата, опитування громадської думки та події кампанії.',
    details: [],
  },
];

export function isReady(section: SectionMeta): boolean {
  return section.stage <= CURRENT_STAGE;
}

export function sectionById(id: SectionId): SectionMeta {
  const found = SECTIONS.find((section) => section.id === id);
  if (!found) throw new Error(`Невідомий розділ: ${id}`);
  return found;
}
