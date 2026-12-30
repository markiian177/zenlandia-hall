import type { PartyRelation, RelationKind } from '../engine/types.ts';

/** Спрямований стосунок «від партії до партії»; відсутній запис означає нейтральний. */
export function relationLookup(relations: readonly PartyRelation[]): (from: string, to: string) => RelationKind {
  const map = new Map(relations.map((entry) => [`${entry.fromPartyId}>${entry.toPartyId}`, entry.relation]));
  return (from, to) => map.get(`${from}>${to}`) ?? 'neutral';
}

/** Взаємні стосунки для коаліцій: конкуренція в будь-який бік має пріоритет над союзом. */
export function mutualRelation(relations: readonly PartyRelation[]): (a: string, b: string) => RelationKind {
  const directed = relationLookup(relations);
  return (a, b) => {
    const forward = directed(a, b);
    const backward = directed(b, a);
    if (forward === 'competitor' || backward === 'competitor') return 'competitor';
    if (forward === 'ally' || backward === 'ally') return 'ally';
    return 'neutral';
  };
}
