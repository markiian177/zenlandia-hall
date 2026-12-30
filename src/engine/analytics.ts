import type { ParliamentResult } from './parliament.ts';
import type { SenateResult } from './senate.ts';
import { rankParties, simpleMajority } from './seats.ts';

/** Чиста аналітика архіву виборів і життєвого циклу урядів (без Svelte, DOM та БД). */

export interface StoredParliamentEntry {
  id: string;
  heldAt: number;
  label: string;
  result: ParliamentResult;
}

export interface StoredSenateEntry {
  id: string;
  heldAt: number;
  label: string;
  result: SenateResult;
}

export interface PartyTrendSeries {
  partyId: string;
  shares: (number | null)[];
  seats: (number | null)[];
}

export interface ChamberTrends {
  labels: string[];
  electionIds: string[];
  heldAt: number[];
  turnout: number[];
  totalSeats: number[];
  parties: PartyTrendSeries[];
}

function partySharesFromVotes(votes: Readonly<Record<string, number>>, totalValid: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [partyId, count] of Object.entries(votes)) {
    out[partyId] = totalValid > 0 ? (count / totalValid) * 100 : 0;
  }
  return out;
}

function nationalSharesOfParliament(result: ParliamentResult): Record<string, number> {
  if (result.national.shares) return { ...result.national.shares };
  return partySharesFromVotes(result.national.votes, result.national.validVotes);
}

function nationalSharesOfSenate(result: SenateResult): Record<string, number> {
  let validTotal = 0;
  const votes: Record<string, number> = {};
  for (const region of result.regions) {
    for (const partyId of result.partyOrder) {
      const count = region.votes[partyId] ?? 0;
      votes[partyId] = (votes[partyId] ?? 0) + count;
      validTotal += count;
    }
  }
  return partySharesFromVotes(votes, validTotal);
}

function nationalVotesOfSenate(result: SenateResult): { votes: Record<string, number>; validVotes: number; turnout: number } {
  const votes: Record<string, number> = {};
  let validVotes = 0;
  let eligible = 0;
  for (const region of result.regions) {
    validVotes += region.validVotes;
    eligible += region.population;
    for (const partyId of result.partyOrder) {
      votes[partyId] = (votes[partyId] ?? 0) + (region.votes[partyId] ?? 0);
    }
  }
  return { votes, validVotes, turnout: eligible > 0 ? validVotes / eligible : 0 };
}

/** Тренди парламентських виборів (від найстаріших до найновіших). */
export function computeParliamentTrends(entries: readonly StoredParliamentEntry[]): ChamberTrends {
  const sorted = [...entries].sort((a, b) => a.heldAt - b.heldAt || (a.id < b.id ? -1 : 1));
  const partyIds = [...new Set(sorted.flatMap((entry) => entry.result.partyOrder))];
  const shareMaps = sorted.map((entry) => nationalSharesOfParliament(entry.result));

  return {
    labels: sorted.map((entry) => entry.label),
    electionIds: sorted.map((entry) => entry.id),
    heldAt: sorted.map((entry) => entry.heldAt),
    turnout: sorted.map((entry) => entry.result.national.turnout * 100),
    totalSeats: sorted.map((entry) => entry.result.totalSeats),
    parties: partyIds.map((partyId) => ({
      partyId,
      shares: sorted.map((entry, idx) => (entry.result.partyOrder.includes(partyId) ? (shareMaps[idx]?.[partyId] ?? 0) : null)),
      seats: sorted.map((entry) => (entry.result.partyOrder.includes(partyId) ? (entry.result.national.seats[partyId] ?? 0) : null)),
    })),
  };
}

/** Тренди виборів до Сенату (від найстаріших до найновіших). */
export function computeSenateTrends(entries: readonly StoredSenateEntry[]): ChamberTrends {
  const sorted = [...entries].sort((a, b) => a.heldAt - b.heldAt || (a.id < b.id ? -1 : 1));
  const partyIds = [...new Set(sorted.flatMap((entry) => entry.result.partyOrder))];
  const shareMaps = sorted.map((entry) => nationalSharesOfSenate(entry.result));
  const voteTotals = sorted.map((entry) => nationalVotesOfSenate(entry.result));

  return {
    labels: sorted.map((entry) => entry.label),
    electionIds: sorted.map((entry) => entry.id),
    heldAt: sorted.map((entry) => entry.heldAt),
    turnout: voteTotals.map((t) => t.turnout * 100),
    totalSeats: sorted.map((entry) => entry.result.totalSeats),
    parties: partyIds.map((partyId) => ({
      partyId,
      shares: sorted.map((entry, idx) => (entry.result.partyOrder.includes(partyId) ? (shareMaps[idx]?.[partyId] ?? 0) : null)),
      seats: sorted.map((entry) => (entry.result.partyOrder.includes(partyId) ? (entry.result.seats[partyId] ?? 0) : null)),
    })),
  };
}

export interface RegionalSnapshot {
  regionId: string;
  shares: Record<string, number>;
  turnout: number;
  seats: Record<string, number>;
  totalSeats: number;
}

export function regionsOfParliament(result: ParliamentResult): RegionalSnapshot[] {
  return result.regions.map((region) => ({
    regionId: region.regionId,
    shares: { ...region.shares },
    turnout: region.turnout,
    seats: { ...region.seats },
    totalSeats: region.totalSeats,
  }));
}

export function regionsOfSenate(result: SenateResult): RegionalSnapshot[] {
  return result.regions.map((region) => ({
    regionId: region.regionId,
    shares: { ...region.shares },
    turnout: region.turnout,
    seats: { ...region.seats },
    totalSeats: region.senators.length,
  }));
}

export interface RegionalSwingRow {
  regionId: string;
  prevLeaderId: string | null;
  currLeaderId: string | null;
  prevMargin: number;
  currMargin: number;
  flipped: boolean;
  prevTurnout: number | null;
  currTurnout: number | null;
  turnoutDelta: number | null;
  shareDeltas: Record<string, number | null>;
}

/** Порегіональне порівняння двох виборів (виявлення «свопів» — зміни лідера регіону). */
export function computeRegionalSwings(
  previous: readonly RegionalSnapshot[],
  current: readonly RegionalSnapshot[],
): RegionalSwingRow[] {
  const prevMap = new Map(previous.map((r) => [r.regionId, r]));
  const currMap = new Map(current.map((r) => [r.regionId, r]));
  const allIds = [...new Set([...current.map((r) => r.regionId), ...previous.map((r) => r.regionId)])];

  return allIds.map((regionId) => {
    const prev = prevMap.get(regionId) ?? null;
    const curr = currMap.get(regionId) ?? null;
    const prevRanked = prev ? rankParties(prev.shares) : [];
    const currRanked = curr ? rankParties(curr.shares) : [];
    const prevLeader = prevRanked[0] && prevRanked[0].popularity > 0 ? prevRanked[0].partyId : null;
    const currLeader = currRanked[0] && currRanked[0].popularity > 0 ? currRanked[0].partyId : null;
    const prevMargin = prevRanked[0] ? prevRanked[0].popularity - (prevRanked[1]?.popularity ?? 0) : 0;
    const currMargin = currRanked[0] ? currRanked[0].popularity - (currRanked[1]?.popularity ?? 0) : 0;
    const partyIds = [...new Set([...Object.keys(prev?.shares ?? {}), ...Object.keys(curr?.shares ?? {})])];
    const shareDeltas: Record<string, number | null> = {};
    for (const partyId of partyIds) {
      const pVal = prev?.shares[partyId];
      const cVal = curr?.shares[partyId];
      shareDeltas[partyId] = pVal !== undefined && cVal !== undefined ? cVal - pVal : null;
    }
    return {
      regionId,
      prevLeaderId: prevLeader,
      currLeaderId: currLeader,
      prevMargin,
      currMargin,
      flipped: prevLeader !== null && currLeader !== null && prevLeader !== currLeader,
      prevTurnout: prev ? prev.turnout * 100 : null,
      currTurnout: curr ? curr.turnout * 100 : null,
      turnoutDelta: prev && curr ? (curr.turnout - prev.turnout) * 100 : null,
      shareDeltas,
    };
  });
}

export interface CyclePartyDiff {
  partyId: string;
  prevVotes: number;
  currVotes: number;
  votesDelta: number;
  prevShare: number;
  currShare: number;
  shareDelta: number;
  prevSeats: number;
  currSeats: number;
  seatsDelta: number;
}

export interface CycleComparison {
  prevTurnout: number;
  currTurnout: number;
  turnoutDelta: number;
  prevTotalSeats: number;
  currTotalSeats: number;
  totalSeatsDelta: number;
  /** Індекс волатильності Педерсена: половина суми модулів змін часток (0–100 п. п.). */
  volatility: number;
  flippedRegions: number;
  parties: CyclePartyDiff[];
}

/** Порівняння двох виборчих циклів (для Палати або Сенату). */
export function computeCycleComparison(
  prev: { votes: Record<string, number>; shares: Record<string, number>; seats: Record<string, number>; turnout: number; totalSeats: number; regions: RegionalSnapshot[] },
  curr: { votes: Record<string, number>; shares: Record<string, number>; seats: Record<string, number>; turnout: number; totalSeats: number; regions: RegionalSnapshot[] },
): CycleComparison {
  const partyIds = [...new Set([...Object.keys(prev.shares), ...Object.keys(curr.shares), ...Object.keys(prev.seats), ...Object.keys(curr.seats)])];
  let sumAbsDelta = 0;
  const parties: CyclePartyDiff[] = partyIds
    .map((partyId) => {
      const prevVotes = prev.votes[partyId] ?? 0;
      const currVotes = curr.votes[partyId] ?? 0;
      const prevShare = prev.shares[partyId] ?? 0;
      const currShare = curr.shares[partyId] ?? 0;
      const prevSeats = prev.seats[partyId] ?? 0;
      const currSeats = curr.seats[partyId] ?? 0;
      const shareDelta = currShare - prevShare;
      sumAbsDelta += Math.abs(shareDelta);
      return {
        partyId,
        prevVotes,
        currVotes,
        votesDelta: currVotes - prevVotes,
        prevShare,
        currShare,
        shareDelta,
        prevSeats,
        currSeats,
        seatsDelta: currSeats - prevSeats,
      };
    })
    .sort((a, b) => b.currSeats - a.currSeats || b.currShare - a.currShare || (a.partyId < b.partyId ? -1 : 1));

  const swings = computeRegionalSwings(prev.regions, curr.regions);
  return {
    prevTurnout: prev.turnout * 100,
    currTurnout: curr.turnout * 100,
    turnoutDelta: (curr.turnout - prev.turnout) * 100,
    prevTotalSeats: prev.totalSeats,
    currTotalSeats: curr.totalSeats,
    totalSeatsDelta: curr.totalSeats - prev.totalSeats,
    volatility: sumAbsDelta / 2,
    flippedRegions: swings.filter((row) => row.flipped).length,
    parties,
  };
}

export function extractParliamentCycleData(result: ParliamentResult) {
  return {
    votes: { ...result.national.votes },
    shares: nationalSharesOfParliament(result),
    seats: { ...result.national.seats },
    turnout: result.national.turnout,
    totalSeats: result.totalSeats,
    regions: regionsOfParliament(result),
  };
}

export function extractSenateCycleData(result: SenateResult) {
  const national = nationalVotesOfSenate(result);
  return {
    votes: national.votes,
    shares: nationalSharesOfSenate(result),
    seats: { ...result.seats },
    turnout: national.turnout,
    totalSeats: result.totalSeats,
    regions: regionsOfSenate(result),
  };
}

export type GovernmentLifecycleStatus = 'active' | 'unformed' | 'dissolved' | 'superseded';

export interface GovernmentLifecycleInput {
  id: string;
  heldAt: number;
  totalSeats: number;
  status: string;
  governmentFormed: boolean;
  parties: { partyId: string; seats: number; status: 'coalition' | 'opposition' | null; loyalty: number | null }[];
}

export interface VoteLinkInput {
  id: string;
  kind: string;
  heldAt: number;
  verdict: string;
  parliamentElectionId: string | null;
}

export interface GovernmentLifecycle {
  electionId: string;
  index: number;
  startedAt: number;
  endedAt: number | null;
  totalSeats: number;
  majorityNeeded: number;
  coalitionSeats: number;
  coalitionParties: string[];
  oppositionParties: string[];
  lifecycleStatus: GovernmentLifecycleStatus;
  votesCount: number;
  enactedCount: number;
  endReason: string | null;
}

/** Побудова хронології життєвого циклу урядів із парламентських виборів і пов’язаних голосувань. */
export function computeGovernmentLifecycles(
  elections: readonly GovernmentLifecycleInput[],
  votes: readonly VoteLinkInput[],
): GovernmentLifecycle[] {
  const sorted = [...elections].sort((a, b) => a.heldAt - b.heldAt || (a.id < b.id ? -1 : 1));
  const votesByElection = new Map<string, VoteLinkInput[]>();
  for (const vote of votes) {
    if (!vote.parliamentElectionId) continue;
    const list = votesByElection.get(vote.parliamentElectionId) ?? [];
    list.push(vote);
    votesByElection.set(vote.parliamentElectionId, list);
  }

  return sorted.map((election, idx) => {
    const next = sorted[idx + 1] ?? null;
    const linked = votesByElection.get(election.id) ?? [];
    const fellVote = linked.find((v) => v.verdict === 'government_fell') ?? null;
    const coalition = election.parties.filter((p) => p.status === 'coalition');
    const opposition = election.parties.filter((p) => p.status === 'opposition');
    const coalitionSeats = coalition.reduce((acc, p) => acc + p.seats, 0);

    let lifecycleStatus: GovernmentLifecycleStatus;
    let endedAt: number | null = null;
    let endReason: string | null = null;

    if (election.status === 'dissolved') {
      lifecycleStatus = 'dissolved';
      endedAt = fellVote?.heldAt ?? next?.heldAt ?? null;
      endReason = fellVote ? 'Вотум недовіри' : 'Палату розпущено';
    } else if (next) {
      lifecycleStatus = 'superseded';
      endedAt = next.heldAt;
      endReason = 'Наступні вибори';
    } else if (election.governmentFormed) {
      lifecycleStatus = 'active';
    } else {
      lifecycleStatus = 'unformed';
    }

    const enactedCount = linked.filter((v) =>
      v.verdict === 'signed' || v.verdict === 'override_passed' || v.verdict === 'decree_issued' || v.verdict === 'referendum_passed',
    ).length;

    return {
      electionId: election.id,
      index: idx + 1,
      startedAt: election.heldAt,
      endedAt,
      totalSeats: election.totalSeats,
      majorityNeeded: simpleMajority(election.totalSeats),
      coalitionSeats,
      coalitionParties: coalition.map((p) => p.partyId),
      oppositionParties: opposition.map((p) => p.partyId),
      lifecycleStatus,
      votesCount: linked.length,
      enactedCount,
      endReason,
    };
  });
}

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\r\n;]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Формує CSV (UTF-8 BOM для Excel) із безпечним екрануванням. */
export function toCsv(headers: readonly string[], rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) lines.push(row.map(escapeCsvCell).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
