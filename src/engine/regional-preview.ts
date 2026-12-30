import { candidateAdjust, partyAdjust } from './overrides.ts';
import type { GodMode } from './overrides.ts';
import type { Region } from './types.ts';

export type ElectionPreviewKind = 'parliament' | 'senate' | 'presidential';

export interface PreviewSubject {
  id: string;
  name: string;
  color: string;
  /** Для президентських виборів: партія, від якої йде кандидат (якщо є). */
  partyId?: string | null;
}

export interface LiveShiftPreview {
  regionId: string;
  subjectId: string;
  delta: number;
}

export interface RegionLeaderPreview {
  regionId: string;
  leaderId: string | null;
  leaderName: string | null;
  leaderColor: string;
  leaderShare: number;
  margin: number;
  baseLeaderId: string | null;
  flipped: boolean;
  /** Чи накладено вже тимчасовий регіональний зсув у `godMode.regionShift` на цей регіон. */
  hasActiveShift: boolean;
  /** Кількість активних регіональних зсувів на цьому регіоні. */
  activeShiftCount: number;
  /** Чи відрізняється поточне прев'ю повзунка від збереженого стану `godMode.regionShift`. */
  hasPreviewDelta: boolean;
}

const NEUTRAL_COLOR = '#8a8f94';
const NATIVE_BONUS = 30;
const MIN_PRESIDENTIAL_WEIGHT = 0.1;

function scoreSubject(
  kind: ElectionPreviewKind,
  region: Region,
  subject: PreviewSubject,
  godMode: GodMode,
  shiftLookup: Readonly<Record<string, number>>,
): number | null {
  if (kind === 'presidential') {
    const adjust = candidateAdjust(godMode, subject.id);
    if (adjust.status === 'withdrawn') return null;
    const partyPop = subject.partyId ? (region.popularity[subject.partyId] ?? 0) : 0;
    const nativeBonus = region.nativeLeaderId === subject.id ? NATIVE_BONUS : 0;
    const directShift = shiftLookup[subject.id] ?? 0;
    const partyShift = subject.partyId && subject.partyId !== subject.id ? (shiftLookup[subject.partyId] ?? 0) : 0;
    const score = adjust.rating * 2 + (adjust.modifier + adjust.influence) * 2 + partyPop + nativeBonus + directShift + partyShift;
    return Math.max(MIN_PRESIDENTIAL_WEIGHT, score);
  }

  const adjust = partyAdjust(godMode, subject.id);
  if (adjust.status === 'withdrawn') return null;
  const basePop = region.popularity[subject.id] ?? 0;
  const shift = shiftLookup[subject.id] ?? 0;
  return Math.max(0, basePop + adjust.influence + adjust.modifier + shift);
}

function pickLeader(
  kind: ElectionPreviewKind,
  region: Region,
  subjects: readonly PreviewSubject[],
  godMode: GodMode,
  shiftLookup: Readonly<Record<string, number>>,
): { leader: PreviewSubject | null; leaderShare: number; margin: number } {
  const scored: { subject: PreviewSubject; score: number; index: number }[] = [];
  let sum = 0;
  subjects.forEach((subject, index) => {
    const val = scoreSubject(kind, region, subject, godMode, shiftLookup);
    if (val === null) return;
    scored.push({ subject, score: val, index });
    sum += val;
  });
  if (scored.length === 0 || sum <= 0) {
    return { leader: null, leaderShare: 0, margin: 0 };
  }
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  const first = scored[0]!;
  const second = scored[1];
  const share1 = (first.score / sum) * 100;
  const share2 = second ? (second.score / sum) * 100 : 0;
  return {
    leader: first.subject,
    leaderShare: share1,
    margin: Math.max(0, share1 - share2),
  };
}

/**
 * Обчислює чисте прев'ю лідера кожного регіону з урахуванням тимчасових зсувів `godMode.regionShift`
 * та поточного положення повзунка (`preview`). Жодним чином НЕ мутує `regions`, `subjects` чи `godMode`.
 */
export function computeRegionalLeaderPreviews(args: {
  kind: ElectionPreviewKind;
  regions: readonly Region[];
  subjects: readonly PreviewSubject[];
  godMode: GodMode;
  preview?: LiveShiftPreview | null;
}): Record<string, RegionLeaderPreview> {
  const { kind, regions, subjects, godMode, preview } = args;
  const out: Record<string, RegionLeaderPreview> = {};

  for (const region of regions) {
    const savedShifts = godMode.regionShift[region.id] ?? {};
    const activeEntries = Object.entries(savedShifts).filter(([, value]) => value !== 0);
    const hasActiveShift = activeEntries.length > 0;

    const effectiveShifts: Record<string, number> = { ...savedShifts };
    let hasPreviewDelta = false;
    if (preview && preview.regionId === region.id && preview.subjectId && preview.delta !== 0) {
      if ((savedShifts[preview.subjectId] ?? 0) !== preview.delta) {
        hasPreviewDelta = true;
      }
      effectiveShifts[preview.subjectId] = preview.delta;
    }

    const basePick = pickLeader(kind, region, subjects, godMode, {});
    const livePick = pickLeader(kind, region, subjects, godMode, effectiveShifts);

    out[region.id] = {
      regionId: region.id,
      leaderId: livePick.leader?.id ?? null,
      leaderName: livePick.leader?.name ?? null,
      leaderColor: livePick.leader?.color ?? NEUTRAL_COLOR,
      leaderShare: livePick.leaderShare,
      margin: livePick.margin,
      baseLeaderId: basePick.leader?.id ?? null,
      flipped: Boolean(livePick.leader && basePick.leader && livePick.leader.id !== basePick.leader.id),
      hasActiveShift,
      activeShiftCount: activeEntries.length,
      hasPreviewDelta,
    };
  }

  return out;
}
